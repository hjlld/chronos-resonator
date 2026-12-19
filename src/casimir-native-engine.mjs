/**
 * Casimir Native Direct3D 12 Engine v2.3 (Handles BOTH Tier 2: Casimir Base without Streamline
 * AND Tier 3: Casimir with NVIDIA Streamline DLSS / Ray Reconstruction / Reflex).
 *
 * Loads all 6 Blender glTF 2.0 assemblies (294 discrete named 3D meshes + 40 GPU-computed 3D
 * branching plasma lightning filaments + 84 dynamic C++ Jolt Physics rigid bodies = 418+ discrete
 * 3D scene entities) and 30 Nano Banana 3 PBR/UI/Equirectangular textures.
 */

import * as THREE from '@casimir-gpu/three';
import { BlendMode } from '@casimir-gpu/gpu';
import { getPhysicsCapabilities, requestPhysics } from '@casimir-gpu/jolt-physics';
import { createClient, publishRuntimeHealth } from '@casimir-gpu/sdk';

import { OrbitControls } from '@casimir-gpu/three/addons/controls/OrbitControls.mjs';
import { GLTFLoader } from '@casimir-gpu/three/addons/loaders/GLTFLoader.mjs';
import { PhysicsWorld } from '@casimir-gpu/three/addons/physics/PhysicsWorld.mjs';

import { DXRShadowPass } from '@casimir-gpu/three/addons/passes/DXRShadowPass.mjs';
import { DXRReflectionPass } from '@casimir-gpu/three/addons/passes/DXRReflectionPass.mjs';
import { RTAOPass } from '@casimir-gpu/three/addons/passes/RTAOPass.mjs';
import { ReSTIRGIPass } from '@casimir-gpu/three/addons/passes/ReSTIRGIPass.mjs';
import { ATrousDenoisePass } from '@casimir-gpu/three/addons/passes/ATrousDenoisePass.mjs';
import { PathTracingPass } from '@casimir-gpu/three/addons/passes/PathTracingPass.mjs';
import { AutoExposurePass } from '@casimir-gpu/three/addons/passes/AutoExposurePass.mjs';
import { DepthOfFieldPass } from '@casimir-gpu/three/addons/passes/DepthOfFieldPass.mjs';
import { MotionBlurPass } from '@casimir-gpu/three/addons/passes/MotionBlurPass.mjs';
import { ToneMappingPass } from '@casimir-gpu/three/addons/passes/ToneMappingPass.mjs';
import { TAAPass } from '@casimir-gpu/three/addons/passes/TAAPass.mjs';
import { HLSLPostPass } from '@casimir-gpu/three/addons/passes/HLSLPostPass.mjs';

import { DLSS } from '@casimir-gpu/three/addons/vendor/DLSS.mjs';
import { FSR3 } from '@casimir-gpu/three/addons/vendor/FSR3.mjs';
import { Reflex } from '@casimir-gpu/three/addons/vendor/Reflex.mjs';

import { buildEngineTextures } from './texture-decode.mjs';
import {
	CAMERA_PRESETS,
	CORE_CENTER,
	LIGHTING_REGIMES,
	bindChronosAssemblies,
	createChronosMaterialPalette,
	generateKineticCellSpawnLayout,
	updateGyroscopeKinematics,
} from './scene-spec.mjs';
import {
	createChronosHDRBloomPass,
	createChronosLightningArcSystem,
	createLorentzPlasmaSystem,
	createOpticalVolumetricPostPass,
	createQuantumCoreShell,
} from './custom-gpu-passes.mjs';

export async function createCasimirNativeEngine( { canvas, rawTextures, onBootProgress } ) {

	const report = ( pct, label ) => typeof onBootProgress === 'function' && onBootProgress( pct, label );

	report( 0.42, 'Initializing Direct3D 12 NativeRenderer & SM 6.6 device...' );
	const renderer = new THREE.NativeRenderer( { canvas, clearColor: 0x04070c } );
	const device = renderer.device;
	if ( ! device?.isNative ) {

		renderer.dispose?.();
		const err = new Error( 'Native Direct3D 12 device unavailable on this host' );
		err.fallbackToWebGL = true;
		throw err;

	}

	const sdkClient = createClient();
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera( CAMERA_PRESETS.overview.fov, 1, 0.08, 140 );
	camera.position.set( ...CAMERA_PRESETS.overview.position );

	const controls = new OrbitControls( camera, canvas );
	controls.enableDamping = true;
	controls.dampingFactor = 0.06;
	controls.minDistance = 2.4;
	controls.maxDistance = 20.5;
	controls.maxPolarAngle = Math.PI * 0.495;
	controls.autoRotate = false;
	controls.autoRotateSpeed = 0.25;
	controls.target.set( ...CAMERA_PRESETS.overview.target );

	// 1. Build 30 D3D12 DataTextures & PBR Material Palette
	report( 0.48, 'Uploading 30 Nano Banana 3 RGBA8 PBR & UI textures to D3D12 heap...' );
	const textures = buildEngineTextures( THREE, rawTextures, { isWebGL: false } );
	scene.environment = textures.foundryEnv;
	scene.environmentIntensity = LIGHTING_REGIMES.twilight.envIntensity;

	const palette = createChronosMaterialPalette( THREE, textures );

	const skyMat = new THREE.MeshBasicMaterial( {
		map: textures.foundryEnv,
		side: 1,
		depthWrite: false,
	} );
	const skyDome = new THREE.Mesh( new THREE.SphereGeometry( 52, 40, 24 ), skyMat );
	skyDome.name = 'FoundrySkylightPanoramaDome';
	skyDome.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };
	scene.add( skyDome );

	// 2. Load all 6 multi-part Blender glTF 2.0 assemblies (294 discrete named meshes)
	report( 0.56, 'Streaming 6 Blender glTF 2.0 assemblies (294 discrete 3D objects)...' );
	const loader = new GLTFLoader( { device } );
	const [
		chamberGltf,
		gyroGltf,
		pylonsGltf,
		cryoGltf,
		controlDeckGltf,
		ingotGltf,
	] = await Promise.all( [
		loader.loadAsync( './assets/models/foundry_chamber.glb' ),
		loader.loadAsync( './assets/models/chronos_gyroscope.glb' ),
		loader.loadAsync( './assets/models/containment_pylons.glb' ),
		loader.loadAsync( './assets/models/cryo_infrastructure.glb' ),
		loader.loadAsync( './assets/models/control_deck.glb' ),
		loader.loadAsync( './assets/models/kinetic_ingot.glb' ),
	] );

	const assemblies = {
		chamber: chamberGltf.scene,
		gyroscope: gyroGltf.scene,
		pylons: pylonsGltf.scene,
		cryo: cryoGltf.scene,
		controlDeck: controlDeckGltf.scene,
	};
	scene.add(
		assemblies.chamber,
		assemblies.gyroscope,
		assemblies.pylons,
		assemblies.cryo,
		assemblies.controlDeck,
	);
	const { nodes, totalTriangles, meshCount } = bindChronosAssemblies( assemblies, palette );

	let ingotGeometry = null;
	ingotGltf.scene.traverse( ( child ) => {

		if ( child.isMesh && ! ingotGeometry ) ingotGeometry = child.geometry;

	} );
	if ( ! ingotGeometry ) ingotGeometry = new THREE.BoxGeometry( 0.36, 0.36, 0.36 );

	// 3. Multi-Zone Illumination Rig calibrated to Nano Banana 3 Concept Art
	const reg0 = LIGHTING_REGIMES.twilight;
	const ambientLight = new THREE.AmbientLight( reg0.ambientColor, reg0.ambientIntensity );

	const sunLight = new THREE.DirectionalLight( reg0.sunColor, reg0.sunIntensity );
	sunLight.position.set( ...reg0.sunPosition );

	const coreLight = new THREE.PointLight( reg0.coreColor, reg0.coreIntensity, 16, 2 );
	coreLight.position.set( ...CORE_CENTER );

	const pitLight = new THREE.PointLight( reg0.pitColor, reg0.pitIntensity, 10, 2 );
	pitLight.position.set( 0, - 1.85, 0 );

	const westForgeLight = new THREE.PointLight( reg0.westBounceColor, reg0.westBounceIntensity, 11.5, 2 );
	westForgeLight.position.set( - 9.15, 1.85, - 1.05 );

	const eastCherenkovLight = new THREE.PointLight( reg0.eastBounceColor, reg0.eastBounceIntensity, 11.5, 2 );
	eastCherenkovLight.position.set( 9.15, 1.85, - 1.05 );

	scene.add( ambientLight, sunLight, coreLight, pitLight, westForgeLight, eastCherenkovLight );

	// 4. Multi-threaded Native C++ Jolt Physics Simulation
	report( 0.65, 'Booting multi-threaded C++ Jolt Physics world...' );
	const physicsFactory = requestPhysics();
	const physicsCaps = getPhysicsCapabilities();
	const physics = new PhysicsWorld( { maxBodies: 512, gravity: [ 0, - 9.81, 0 ] } );

	const addStaticBox = ( size, pos, rotY = 0 ) => {

		const proxy = new THREE.Mesh( new THREE.BoxGeometry( ...size ), palette.concreteVault );
		proxy.position.set( ...pos );
		if ( rotY ) proxy.rotation.y = rotY;
		return physics.addBody( proxy, { motionType: 'static', friction: 0.70, restitution: 0.26 } );

	};

	addStaticBox( [ 26, 0.4, 9.5 ], [ 0, - 0.2, 7.8 ] );
	addStaticBox( [ 26, 0.4, 9.5 ], [ 0, - 0.2, - 7.8 ] );
	addStaticBox( [ 9.5, 0.4, 6.2 ], [ - 7.8, - 0.2, 0 ] );
	addStaticBox( [ 9.5, 0.4, 6.2 ], [ 7.8, - 0.2, 0 ] );
	addStaticBox( [ 8.0, 0.5, 8.0 ], [ 0, - 2.95, 0 ] );
	addStaticBox( [ 7.4, 2.8, 0.6 ], [ 0, - 1.4, - 2.85 ] );
	addStaticBox( [ 7.4, 2.8, 0.6 ], [ 0, - 1.4, 2.85 ] );
	addStaticBox( [ 0.6, 2.8, 7.4 ], [ - 2.85, - 1.4, 0 ] );
	addStaticBox( [ 0.6, 2.8, 7.4 ], [ 2.85, - 1.4, 0 ] );

	addStaticBox( [ 0.6, 8, 26 ], [ - 9.8, 4.0, 0 ] );
	addStaticBox( [ 0.6, 8, 26 ], [ 9.8, 4.0, 0 ] );
	addStaticBox( [ 22, 8, 0.6 ], [ 0, 4.0, - 9.6 ] );
	addStaticBox( [ 22, 8, 0.6 ], [ 0, 4.0, 14.5 ] );
	addStaticBox( [ 4.2, 1.2, 1.4 ], [ - 3.3, 0.6, 9.3 ], 0.35 );
	addStaticBox( [ 4.2, 1.2, 1.4 ], [ 3.3, 0.6, 9.3 ], - 0.35 );

	for ( const deg of [ - 52, - 8, 42, 138, 188, 232 ] ) {

		const rad = deg * Math.PI / 180;
		const px = Math.cos( rad ) * 4.28;
		const pz = - Math.sin( rad ) * 4.28;
		addStaticBox( [ 1.35, 2.1, 1.15 ], [ px, 1.05, pz ], rad );

	}

	const CELL_COUNT = 84;
	const cellInstancedMesh = new THREE.InstancedMesh( ingotGeometry, palette.kineticCell, CELL_COUNT );
	cellInstancedMesh.name = 'KineticContainmentCells';
	cellInstancedMesh.frustumCulled = false;
	scene.add( cellInstancedMesh );

	const cellBoxProxyGeom = new THREE.BoxGeometry( 0.36, 0.36, 0.36 );
	const cellEntries = [];
	const scratchColor = new THREE.Color();

	const spawnKineticCells = () => {

		for ( const entry of cellEntries ) {

			physics.removeBody( entry );

		}

		cellEntries.length = 0;
		const layout = generateKineticCellSpawnLayout( CELL_COUNT );

		for ( let i = 0; i < layout.length; i ++ ) {

			const item = layout[ i ];
			const proxy = new THREE.Mesh( cellBoxProxyGeom, palette.kineticCell );
			proxy.position.set( item.x, item.y, item.z );
			proxy.rotation.set( item.angle * 0.3, item.angle, item.angle * 0.2 );

			const bodyEntry = physics.addBody( proxy, {
				motionType: 'dynamic',
				mass: 2.4,
				friction: 0.56,
				restitution: 0.30,
			} );
			cellEntries.push( bodyEntry );

			proxy.updateMatrixWorld( true );
			cellInstancedMesh.setMatrixAt( i, proxy.matrixWorld );

			if ( item.heat === 'cyan' ) scratchColor.setRGB( 0.62, 0.94, 1.0 );
			else if ( item.heat === 'amber' ) scratchColor.setRGB( 1.0, 0.78, 0.45 );
			else scratchColor.setRGB( 0.84, 0.88, 0.93 );
			cellInstancedMesh.setColorAt( i, scratchColor );

		}

		cellInstancedMesh.count = cellEntries.length;
		cellInstancedMesh.instanceMatrix.needsUpdate = true;
		if ( cellInstancedMesh.instanceColor ) cellInstancedMesh.instanceColor.needsUpdate = true;

	};

	spawnKineticCells();

	const projectiles = [];
	const projectileGeom = new THREE.SphereGeometry( 0.24, 32, 24 );
	let contactCount = 0;
	physics.onContact( () => {

		contactCount ++;

	} );

	const firePlasmaSphere = ( targetWorldPoint = null ) => {

		while ( projectiles.length >= 8 ) {

			const oldest = projectiles.shift();
			scene.remove( oldest.object );
			physics.removeBody( oldest );

		}

		const dir = new THREE.Vector3();
		if ( targetWorldPoint ) {

			dir.subVectors( targetWorldPoint, camera.position ).normalize();

		} else {

			camera.getWorldDirection( dir );

		}

		const spawnPos = camera.position.clone().addScaledVector( dir, 1.35 );
		const sphere = new THREE.Mesh( projectileGeom, palette.plasmaProjectile );
		sphere.name = 'PlasmaImpulseSphere';
		sphere.position.copy( spawnPos );
		scene.add( sphere );

		const entry = physics.addBody( sphere, {
			motionType: 'dynamic',
			mass: 26.0,
			friction: 0.35,
			restitution: 0.48,
		} );
		physics.world.setBodyVelocity(
			entry.body,
			[ dir.x * 22.0, dir.y * 22.0 + 1.4, dir.z * 22.0 ],
			[ 0, 0, 0 ],
		);
		projectiles.push( entry );

	};

	let pulseBoost = 0;
	const triggerMagneticPulse = () => {

		pulseBoost = 1.0;
		for ( const entry of cellEntries ) {

			const p = entry.object.position;
			const dx = p.x - CORE_CENTER[ 0 ];
			const dz = p.z - CORE_CENTER[ 2 ];
			const dist = Math.max( 0.4, Math.hypot( dx, dz ) );
			const tangX = - dz / dist;
			const tangZ = dx / dist;
			const lift = ( p.y < 0 ? 9.2 : 6.4 ) + Math.random() * 2.8;
			physics.world.setBodyVelocity(
				entry.body,
				[ tangX * 6.2 - ( dx / dist ) * 1.4, lift, tangZ * 6.2 - ( dz / dist ) * 1.4 ],
				[ ( Math.random() - 0.5 ) * 7, ( Math.random() - 0.5 ) * 7, ( Math.random() - 0.5 ) * 7 ],
			);

		}

	};

	// 5. Custom @casimir-gpu/gpu SM 6.6 Effects:
	//    - 40 GPU-computed 3D branching electrical lightning filaments
	//    - 1,536 refined Lorentz micro-sparks (zero white-cloud occlusion of the 4 metal rings)
	//    - Bindless .Load() Thin-Film Interference Containment Halo
	report( 0.72, 'Compiling custom @casimir-gpu/gpu SM 6.6 Compute & HLSL shaders...' );
	const lightningSystem = createChronosLightningArcSystem( THREE, device, { arcCount: 40 } );
	scene.add( lightningSystem.mesh );
	renderer.renderGraph.insertPassBefore( 'OpaqueForwardPass', lightningSystem.computePass );

	const plasmaSystem = createLorentzPlasmaSystem( THREE, device, { ribbonCount: 1536 } );
	scene.add( plasmaSystem.mesh );
	renderer.renderGraph.insertPassBefore( 'OpaqueForwardPass', plasmaSystem.computePass );

	const coreShell = createQuantumCoreShell( THREE, textures.waveguideEmissive );
	scene.add( coreShell.mesh );

	const reticleMat = new THREE.MeshStandardMaterial( {
		color: 0x5ce1ff,
		emissive: 0x5ce1ff,
		emissiveIntensity: 3.0,
		roughness: 0.2,
		metalness: 0.1,
	} );
	const reticleMesh = new THREE.Mesh( new THREE.TorusGeometry( 0.12, 0.015, 10, 28 ), reticleMat );
	reticleMesh.name = 'DXRPickReticle';
	reticleMesh.visible = false;
	reticleMesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };
	scene.add( reticleMesh );

	const syncSize = () => {

		const w = Math.max( 1, canvas.clientWidth || window.innerWidth );
		const h = Math.max( 1, canvas.clientHeight || window.innerHeight );
		renderer.setPixelRatio( Math.min( window.devicePixelRatio || 1, 2 ) );
		renderer.setSize( w, h, false );
		camera.aspect = w / h;
		camera.updateProjectionMatrix();

	};

	syncSize();

	try {

		await renderer.ready( scene );

	} catch ( compileErr ) {

		lightningSystem.dispose();
		plasmaSystem.dispose();
		coreShell.dispose();
		physics.dispose();
		renderer.dispose();
		compileErr.fallbackToWebGL = true;
		throw compileErr;

	}

	await new Promise( ( resolve ) => requestAnimationFrame( resolve ) );

	// 6. Inspect Adapter Capabilities: Tier 2 (Casimir Base) vs Tier 3 (Casimir + NVIDIA Streamline)
	const adapterInfo = device.getAdapterInfo?.() || {};
	const features = adapterInfo.features || {};
	const dxrSupported = features.dxr === true || Number( adapterInfo.dxrTier ) > 0;
	const dlssSupported = DLSS.isSupported( device );
	const dlssRrSupported = DLSS.isRayReconstructionSupported( device );
	const fsr3Supported = FSR3.isSupported( device );
	const reflexSupported = Reflex.isSupported( device );
	const isNvidiaAdapter = Number( adapterInfo.vendorId ) === 0x10de ||
		/nvidia|geforce|rtx|quadro/i.test( String( adapterInfo.deviceName || '' ) );

	const tier = dlssSupported ? 3 : 2;

	// 7. Attach DXR 1.1 Hybrid Ray-Tracing Passes + Optional Takeover Progressive Path Tracer
	report( 0.82, dxrSupported
		? 'Configuring DXR 1.1 Shadows, Reflections, RTAO & ReSTIR GI...'
		: 'Configuring SM 6.6 Raster + Compute RenderGraph...' );

	let shadowPass = null;
	let aoPass = null;
	let reflectionPass = null;
	let giPass = null;
	let denoisePass = null;
	let pathTracingPass = null;

	if ( dxrSupported ) {

		shadowPass = new DXRShadowPass( {
			id: 'DXRAreaShadows',
			mode: 'rayquery',
			lightIndex: 0,
			samplesPerPixel: 4,
			lightRadius: 0.14,
			bias: 0.004,
		} );
		aoPass = new RTAOPass( {
			id: 'DXRAmbientOcclusion',
			samplesPerPixel: 4,
			radius: 1.5,
			intensity: 1.12,
			temporalBlend: 0.78,
			bias: 0.004,
		} );
		reflectionPass = new DXRReflectionPass( {
			id: 'DXRGlossyReflections',
			maxRoughness: 0.46,
			bias: 0.004,
		} );
		giPass = new ReSTIRGIPass( {
			id: 'ReSTIRDiffuseGI',
			maxDistance: 16,
			temporalBlend: 0.8,
			bias: 0.005,
		} );
		denoisePass = new ATrousDenoisePass( {
			id: 'HybridRTDenoise',
			iterations: 3,
			compose: true,
			shadowPass,
			aoPass,
			reflectionPass,
			restirGiPass: giPass,
			bias: 0.004,
		} );
		pathTracingPass = new PathTracingPass( {
			id: 'ProgressivePathTracer',
			samplesPerFrame: 2,
			maxBounces: 4,
			fireflyClamp: 10,
			takeover: true,
			bias: 0.004,
			enabled: false,
		} );

		renderer.renderGraph.insertPassBefore( 'CompositePass', shadowPass );
		renderer.renderGraph.insertPassBefore( 'CompositePass', aoPass );
		renderer.renderGraph.insertPassBefore( 'CompositePass', reflectionPass );
		renderer.renderGraph.insertPassBefore( 'CompositePass', giPass );
		renderer.renderGraph.insertPassBefore( 'CompositePass', denoisePass );
		renderer.renderGraph.insertPassBefore( 'CompositePass', pathTracingPass );

	}

	// 8. Persistent Vendor Upscalers + TAA + Reflex (keeps RenderGraph pass order fixed before HDR Post!)
	report( 0.89, tier === 3
		? 'Attaching NVIDIA Streamline DLSS Super Resolution & Reflex...'
		: 'Attaching AMD FSR 3.1 Temporal Upscaler & Custom SM 6.6 HDR Post Chain...' );

	const taaPass = new TAAPass( {
		id: 'TemporalAA',
		enabled: false,
		historyBlend: 0.12,
		velocityWeight: 2.4,
	} );
	taaPass.attach( renderer );

	const dlssPass = dlssSupported
		? new DLSS( { id: 'DLSSUpscaler', mode: 'quality', rayReconstruction: false, enabled: false } ).attach( renderer )
		: null;
	const fsrPass = fsr3Supported
		? new FSR3( { id: 'FSR3Upscaler', mode: 'quality', enabled: false } ).attach( renderer )
		: null;

	let activeUpscalerKind = 'native';
	let dlssRrEnabled = false;

	const setUpscaler = ( kind ) => {

		dlssPass?.setEnabled( false );
		fsrPass?.setEnabled( false );
		taaPass.setEnabled( false );
		renderer.setRenderScale( 1 );

		if ( kind === 'dlss-quality' && dlssPass ) {

			dlssPass.setMode( 'quality' );
			dlssPass.setRayReconstruction( dlssRrEnabled && dlssRrSupported );
			dlssPass.setEnabled( true );
			activeUpscalerKind = 'dlss-quality';

		} else if ( kind === 'dlss-performance' && dlssPass ) {

			dlssPass.setMode( 'performance' );
			dlssPass.setRayReconstruction( dlssRrEnabled && dlssRrSupported );
			dlssPass.setEnabled( true );
			activeUpscalerKind = 'dlss-performance';

		} else if ( kind === 'fsr3-quality' && fsrPass ) {

			fsrPass.setMode( 'quality' );
			fsrPass.setEnabled( true );
			activeUpscalerKind = 'fsr3-quality';

		} else if ( kind === 'taa' ) {

			taaPass.setEnabled( true );
			taaPass.reset();
			activeUpscalerKind = 'taa';

		} else {

			activeUpscalerKind = 'native';

		}

		return activeUpscalerKind;

	};

	const initialUpscaler = dlssSupported ? 'dlss-quality' : ( fsr3Supported ? 'fsr3-quality' : 'taa' );
	setUpscaler( initialUpscaler );

	const reflex = reflexSupported
		? new Reflex( { id: 'LatencyReflex', mode: 'boost' } ).attach( renderer )
		: null;

	// 9. HDR Exposure, Custom GetDimensions-Clamped Karis HDR Bloom, DoF, Motion Blur, AgX & Scalar Volumetric PostPass
	const autoExposure = new AutoExposurePass( {
		id: 'AutoExposurePass',
		adaptationSpeed: 2.4,
		minExposure: 0.45,
		maxExposure: 2.0,
	} );
	const bloomPass = createChronosHDRBloomPass( THREE, {
		id: 'BloomPass',
		threshold: 1.32,
		knee: 0.55,
		strength: 0.26,
		radius: 1.0,
	} );
	const dofPass = new DepthOfFieldPass( {
		id: 'OpticsDepthOfField',
		enabled: false,
		focusDistance: CAMERA_PRESETS.overview.dofFocus,
		focalLength: 65,
		fStop: 2.0,
		maxBlur: 14,
	} );
	const motionBlurPass = new MotionBlurPass( {
		id: 'OpticsMotionBlur',
		enabled: false,
		velocityScale: 1.5,
		maxVelocity: 0.12,
		sampleCount: 16,
	} );
	const toneMapPass = new ToneMappingPass( {
		id: 'ToneMappingPass',
		mode: 'agx',
		exposure: autoExposure,
	} );
	const volumetricPostPass = createOpticalVolumetricPostPass( HLSLPostPass );

	autoExposure.attach( renderer );
	bloomPass.attach( renderer );
	dofPass.attach( renderer );
	motionBlurPass.attach( renderer );
	toneMapPass.attach( renderer );
	volumetricPostPass.attach( renderer );

	report( 0.96, 'Finalizing Direct3D 12 RenderGraph & 294-mesh BLAS/TLAS structures...' );
	await renderer.ready( scene );
	sdkClient.bindRenderer( renderer );

	// 10. Hardware DXR GpuRaycaster
	let raycaster = null;
	if ( dxrSupported ) {

		renderer.updateRayTracingScene( scene );
		raycaster = new THREE.GpuRaycaster();

	}

	const pointerNdc = { x: 0, y: 0, active: false };
	let lastPickHit = null;
	let pickInFlight = false;

	const queueGpuPick = () => {

		if ( ! raycaster || ! pointerNdc.active || pickInFlight ) return;
		pickInFlight = true;
		raycaster.setFromCamera( pointerNdc, camera );
		raycaster.intersectSceneAsync( renderer, scene ).then( ( hit ) => {

			lastPickHit = hit || null;
			if ( hit?.point ) {

				reticleMesh.position.copy( hit.point );
				reticleMesh.lookAt( camera.position );
				reticleMesh.visible = true;

			} else {

				reticleMesh.visible = false;

			}

		} ).catch( () => {} ).finally( () => {

			pickInFlight = false;

		} );

	};

	let activeRegime = 'twilight';
	let renderMode = 'hybrid';
	let dxrEnabled = dxrSupported;
	let giEnabled = dxrSupported;
	let shaftDensity = 0.85;
	let targetCamPos = null;
	let targetCamLook = null;
	let targetFov = CAMERA_PRESETS.overview.fov;
	let targetDofFocus = CAMERA_PRESETS.overview.dofFocus;

	const applyLightingRegime = ( key ) => {

		const cfg = LIGHTING_REGIMES[ key ] || LIGHTING_REGIMES.twilight;
		activeRegime = key;
		sunLight.color.setHex( cfg.sunColor );
		sunLight.intensity = cfg.sunIntensity;
		sunLight.position.set( ...cfg.sunPosition );

		ambientLight.color.setHex( cfg.ambientColor );
		ambientLight.intensity = cfg.ambientIntensity;

		coreLight.color.setHex( cfg.coreColor );
		coreLight.intensity = cfg.coreIntensity;

		pitLight.color.setHex( cfg.pitColor );
		pitLight.intensity = cfg.pitIntensity;

		westForgeLight.color.setHex( cfg.westBounceColor );
		westForgeLight.intensity = cfg.westBounceIntensity;
		palette.westForgePanel.color.setHex( cfg.westBounceColor );
		palette.westForgePanel.emissive.setHex( cfg.westEmissive );
		palette.westForgePanel.emissiveIntensity = cfg.westEmissiveIntensity;

		eastCherenkovLight.color.setHex( cfg.eastBounceColor );
		eastCherenkovLight.intensity = cfg.eastBounceIntensity;
		palette.eastCherenkovPanel.color.setHex( cfg.eastBounceColor );
		palette.eastCherenkovPanel.emissive.setHex( cfg.eastEmissive );
		palette.eastCherenkovPanel.emissiveIntensity = cfg.eastEmissiveIntensity;

		scene.environmentIntensity = cfg.envIntensity;

		if ( key === 'forge' ) {

			volumetricPostPass.setUniform( 'tintR', 1.0 );
			volumetricPostPass.setUniform( 'tintG', 0.56 );
			volumetricPostPass.setUniform( 'tintB', 0.20 );

		} else if ( key === 'cherenkov' ) {

			volumetricPostPass.setUniform( 'tintR', 0.16 );
			volumetricPostPass.setUniform( 'tintG', 0.94 );
			volumetricPostPass.setUniform( 'tintB', 1.0 );

		} else {

			volumetricPostPass.setUniform( 'tintR', 0.36 );
			volumetricPostPass.setUniform( 'tintG', 0.90 );
			volumetricPostPass.setUniform( 'tintB', 1.0 );

		}

		if ( giPass ) {

			giPass.sampleCount = 0;
			giPass._historyValid = false;

		}

		if ( pathTracingPass && pathTracingPass.enabled ) {

			camera.position.x += 0.0005;

		}

	};

	const setRenderMode = ( mode ) => {

		if ( ! dxrSupported ) return 'hybrid';
		renderMode = mode === 'pathtrace' ? 'pathtrace' : 'hybrid';
		const isPT = renderMode === 'pathtrace';

		pathTracingPass.enabled = isPT;
		shadowPass.enabled = ! isPT && dxrEnabled;
		aoPass.enabled = ! isPT && dxrEnabled;
		reflectionPass.enabled = ! isPT && dxrEnabled;
		giPass.enabled = ! isPT && dxrEnabled && giEnabled;
		denoisePass.enabled = ! isPT && dxrEnabled;

		if ( dlssRrSupported && dlssPass && dlssPass.enabled ) {

			dlssRrEnabled = isPT;
			dlssPass.setRayReconstruction( dlssRrEnabled );

		}

		return renderMode;

	};

	let running = true;
	let frameId = 0;
	let frameCounter = 0;
	const startClock = performance.now();
	let prevClock = startClock;
	let fpsWindowStart = startClock;
	let fpsFrames = 0;
	let measuredFps = 0;
	let lastCpuMs = 0;
	let lastGpuMs = 0;
	const coreProjScratch = new THREE.Vector3();
	const skyProjScratch = new THREE.Vector3();

	const tick = () => {

		if ( ! running ) return;
		const now = performance.now();
		const dt = Math.min( Math.max( ( now - prevClock ) * 0.001, 1 / 240 ), 1 / 24 );
		const elapsed = ( now - startClock ) * 0.001;
		prevClock = now;

		const cpuStart = performance.now();

		if ( targetCamPos && targetCamLook ) {

			camera.position.lerp( targetCamPos, 0.085 );
			controls.target.lerp( targetCamLook, 0.085 );
			if ( Math.abs( camera.fov - targetFov ) > 0.05 ) {

				camera.fov += ( targetFov - camera.fov ) * 0.085;
				camera.updateProjectionMatrix();

			}

			if ( camera.position.distanceTo( targetCamPos ) < 0.03 ) {

				targetCamPos = null;
				targetCamLook = null;

			}

		}

		dofPass.focusDistance += ( targetDofFocus - dofPass.focusDistance ) * 0.08;
		controls.update( dt );

		pulseBoost = Math.max( 0, pulseBoost - dt * 0.75 );

		if ( renderMode !== 'pathtrace' ) {

			updateGyroscopeKinematics( nodes, elapsed, pulseBoost );

			physics.step( 1 / 60, 1 );
			for ( let i = 0; i < cellEntries.length; i ++ ) {

				cellInstancedMesh.setMatrixAt( i, cellEntries[ i ].object.matrixWorld );

			}

			cellInstancedMesh.instanceMatrix.needsUpdate = true;

		}

		camera.updateMatrixWorld();

		lightningSystem.update( {
			elapsed,
			camera,
			pulseBoost,
			regime: activeRegime,
		} );
		plasmaSystem.update( {
			elapsed,
			delta: renderMode === 'pathtrace' ? 0 : dt,
			camera,
			pulseStrength: pulseBoost,
			attractor: lastPickHit?.point || null,
			regime: activeRegime,
		} );
		coreShell.update( { elapsed, camera, pulseBoost } );

		// Project 3D Quantum Core & Overhead Skylight Oculus to scalar UV uniforms
		coreProjScratch.set( ...CORE_CENTER ).project( camera );
		const screenU = coreProjScratch.x * 0.5 + 0.5;
		const screenV = 0.5 - coreProjScratch.y * 0.5;
		const inFront = coreProjScratch.z < 1.0
			? Math.max( 0, 1.0 - Math.hypot( screenU - 0.5, screenV - 0.5 ) * 0.85 )
			: 0.0;
		volumetricPostPass.setUniform( 'coreU', screenU );
		volumetricPostPass.setUniform( 'coreV', screenV );
		volumetricPostPass.setUniform( 'coreVis', inFront );
		volumetricPostPass.setUniform( 'shaftDensity', shaftDensity );

		skyProjScratch.set( 0, 10.4, 4.35 ).project( camera );
		const skyU = skyProjScratch.x * 0.5 + 0.5;
		const skyV = 0.5 - skyProjScratch.y * 0.5;
		const skyFront = skyProjScratch.z < 1.0 ? 1.0 : 0.0;
		volumetricPostPass.setUniform( 'skyU', skyU );
		volumetricPostPass.setUniform( 'skyV', skyV );
		volumetricPostPass.setUniform( 'skyVis', skyFront );

		if ( frameCounter % 10 === 0 ) queueGpuPick();

		renderer.render( scene, camera, dt );

		lastCpuMs = performance.now() - cpuStart;
		frameCounter ++;
		fpsFrames ++;

		if ( now - fpsWindowStart >= 450 ) {

			measuredFps = ( fpsFrames * 1000 ) / ( now - fpsWindowStart );
			fpsFrames = 0;
			fpsWindowStart = now;

		}

		if ( frameCounter % 15 === 0 ) {

			const graph = renderer.inspectRenderGraph();
			const gpuSum = graph.passes.reduce(
				( sum, p ) => sum + ( Number.isFinite( p.gpuTimeMs ) ? p.gpuTimeMs : 0 ),
				0,
			);
			if ( gpuSum > 0 ) lastGpuMs = gpuSum;
			publishRuntimeHealth( { renderer } );

		}

		frameId = requestAnimationFrame( tick );

	};

	const onResize = () => syncSize();
	window.addEventListener( 'resize', onResize );

	report( 1.0, 'Casimir Native Direct3D 12 pipeline active.' );
	frameId = requestAnimationFrame( tick );

	const dlssVersions = DLSS.getSupportedVersions( device );
	const fsrVersions = FSR3.getSupportedVersions( device );

	let tierNotice = '';
	if ( tier === 2 && isNvidiaAdapter && dxrSupported ) {

		tierNotice = 'NVIDIA GPU running Base Casimir Package (without Streamline DLLs): native D3D12 + DXR 1.1 + ReSTIR GI + AMD FSR 3.1 active. Add the optional Streamline provider pack to unlock DLSS 3.10, Ray Reconstruction & Reflex.';

	} else if ( tier === 2 && ! dxrSupported ) {

		tierNotice = 'Direct3D 12 SM 6.6 GPU without hardware DXR detected: running SM 6.6 GPU Compute, C++ Jolt Physics, AMD FSR 3.1 & HDR AgX pipeline.';

	}

	const discreteSceneObjects = meshCount + lightningSystem.arcCount + CELL_COUNT + 4;

	return {
		tier,
		tierBadgeText: tier === 3
			? '[ TIER 3 · CASIMIR D3D12 + NVIDIA STREAMLINE DLSS ]'
			: ( dxrSupported
				? '[ TIER 2 · CASIMIR D3D12 + DXR 1.1 + AMD FSR 3.1 ]'
				: '[ TIER 2 · CASIMIR D3D12 SM 6.6 + AMD FSR 3.1 ]' ),
		backendLabel: 'DIRECT3D 12 · SM 6.6',
		tierNotice,
		capabilities: {
			isNative: true,
			dxr: dxrSupported,
			dlss: dlssSupported,
			dlssRr: dlssRrSupported,
			fsr3: fsr3Supported,
			reflex: reflexSupported,
			nativePhysics: physicsFactory.isNative === true,
			physicsThreads: Number( physicsCaps.maxThreads ?? 1 ),
			totalTriangles,
			meshCount,
			discreteSceneObjects,
			particleCount: plasmaSystem.ribbonCount,
		},
		getState() {

			return {
				regime: activeRegime,
				renderMode,
				dxrEnabled,
				giEnabled,
				dlssRrEnabled: dlssPass && dlssPass.enabled ? dlssPass.rayReconstruction : false,
				upscaler: activeUpscalerKind,
				reflexEnabled: reflex ? reflex.enabled && reflex.mode !== 'off' : false,
				volumetricEnabled: volumetricPostPass.enabled,
				bloomEnabled: bloomPass.enabled,
				dofEnabled: dofPass.enabled,
				motionBlurEnabled: motionBlurPass.enabled,
				autoOrbit: controls.autoRotate,
			};

		},
		getTelemetry() {

			const graph = renderer.inspectRenderGraph();
			const executed = graph.passes.filter( ( p ) => p.executed ).map( ( p ) => p.id );
			const info = device.getAdapterInfo?.() || adapterInfo;
			const rSize = graph.renderSize || [ renderer.renderWidth, renderer.renderHeight ];
			const dSize = graph.displaySize || [ renderer.viewport.width, renderer.viewport.height ];

			let upscalerText = 'Native 100%';
			if ( activeUpscalerKind.startsWith( 'dlss' ) ) {

				const rr = ( dlssPass && dlssPass.rayReconstruction ) ? ' + RR' : '';
				upscalerText = `DLSS ${dlssVersions.dlssVersion || '3.10'} (${activeUpscalerKind.split( '-' )[ 1 ]})${rr}`;

			} else if ( activeUpscalerKind === 'fsr3-quality' ) {

				upscalerText = `AMD FSR ${fsrVersions.upscaleVersion || '3.1'} (Quality)`;

			} else if ( activeUpscalerKind === 'taa' ) {

				upscalerText = 'SM 6.6 Temporal AA';

			}

			if ( reflex && reflex.enabled && reflex.mode !== 'off' ) {

				upscalerText += ' · Reflex Boost';

			}

			let giText = 'SM 6.6 PBR + Equirect IBL';
			if ( dxrSupported ) {

				if ( renderMode === 'pathtrace' ) {

					giText = `Path Tracer (${pathTracingPass.sampleCount} spp · ${pathTracingPass.maxBounces} bounces)`;

				} else if ( dxrEnabled ) {

					giText = giEnabled
						? `DXR Refl/Shadow/AO + ReSTIR GI (${giPass.sampleCount})`
						: 'DXR Refl + Area Shadow + RTAO';

				}

			}

			const totalObjs = discreteSceneObjects + projectiles.length;
			const pickText = lastPickHit?.object
				? `${lastPickHit.object.name || 'Surface'} (${lastPickHit.distance.toFixed( 2 )}m · tri #${lastPickHit.faceIndex})`
				: 'Hover to DXR-pick · Click to fire';

			return {
				fps: measuredFps,
				cpuMs: lastCpuMs,
				gpuMs: lastGpuMs,
				simText: `${totalObjs} Objs · ${physics.bodies.length} Jolt · 40 GPU Arcs`,
				sceneStatsText: `${totalObjs} Discrete Objects (${meshCount} glTF + 84 Jolt + 40 Arcs) · ${( totalTriangles / 1000 ).toFixed( 1 )}k Tris`,
				adapterName: info.deviceName || 'Direct3D 12 SM 6.6 Adapter',
				resolutionText: `${rSize[ 0 ]}×${rSize[ 1 ]} → ${dSize[ 0 ]}×${dSize[ 1 ]}`,
				upscalerText,
				giText,
				pickText,
				passChainText: `RenderGraph [${executed.length}]: ${executed.join( ' → ' )}`,
				contacts: contactCount,
			};

		},
		setPointerNdc( x, y ) {

			pointerNdc.x = x;
			pointerNdc.y = y;
			pointerNdc.active = true;

		},
		fireAtPointer() {

			firePlasmaSphere( lastPickHit?.point || null );

		},
		triggerMagneticPulse,
		resetKineticCells: spawnKineticCells,
		setCameraPreset( key ) {

			const preset = CAMERA_PRESETS[ key ];
			if ( ! preset ) return;
			targetCamPos = new THREE.Vector3( ...preset.position );
			targetCamLook = new THREE.Vector3( ...preset.target );
			targetFov = preset.fov || 50;
			targetDofFocus = preset.dofFocus;

		},
		setAutoOrbit( enabled ) {

			controls.autoRotate = Boolean( enabled );
			return controls.autoRotate;

		},
		setLightingRegime: applyLightingRegime,
		setRenderMode,
		toggleDxr( force ) {

			if ( ! dxrSupported ) return false;
			if ( renderMode === 'pathtrace' ) setRenderMode( 'hybrid' );
			dxrEnabled = typeof force === 'boolean' ? force : ! dxrEnabled;
			shadowPass.enabled = dxrEnabled;
			aoPass.enabled = dxrEnabled;
			reflectionPass.enabled = dxrEnabled;
			giPass.enabled = dxrEnabled && giEnabled;
			denoisePass.enabled = dxrEnabled;
			return dxrEnabled;

		},
		toggleGi( force ) {

			if ( ! dxrSupported || ! giPass ) return false;
			giEnabled = typeof force === 'boolean' ? force : ! giEnabled;
			if ( renderMode === 'hybrid' ) giPass.enabled = dxrEnabled && giEnabled;
			return giEnabled;

		},
		toggleDlssRr( force ) {

			if ( ! dlssRrSupported || ! dlssPass ) return false;
			if ( ! dlssPass.enabled ) setUpscaler( 'dlss-quality' );
			dlssRrEnabled = typeof force === 'boolean' ? force : ! dlssPass.rayReconstruction;
			dlssPass.setRayReconstruction( dlssRrEnabled );
			return dlssRrEnabled;

		},
		setUpscaler,
		toggleReflex( force ) {

			if ( ! reflex ) return false;
			const next = typeof force === 'boolean' ? force : ( reflex.mode === 'off' || ! reflex.enabled );
			reflex.setEnabled( next ).setMode( next ? 'boost' : 'off' );
			return next;

		},
		toggleVolumetric( force ) {

			const next = typeof force === 'boolean' ? force : ! volumetricPostPass.enabled;
			volumetricPostPass.setEnabled( next );
			return volumetricPostPass.enabled;

		},
		toggleBloom( force ) {

			const next = typeof force === 'boolean' ? force : ! bloomPass.enabled;
			bloomPass.setEnabled( next );
			return bloomPass.enabled;

		},
		toggleDof( force ) {

			const next = typeof force === 'boolean' ? force : ! dofPass.enabled;
			dofPass.setEnabled( next );
			return dofPass.enabled;

		},
		toggleMotionBlur( force ) {

			const next = typeof force === 'boolean' ? force : ! motionBlurPass.enabled;
			motionBlurPass.setEnabled( next );
			return motionBlurPass.enabled;

		},
		setFilmThickness( nm ) {

			coreShell.setFilmThickness( nm );

		},
		setShaftDensity( val ) {

			shaftDensity = Math.max( 0, Number( val ) || 0 );

		},
		setFloorRoughness( val ) {

			const r = Math.max( 0.03, Math.min( 0.8, Number( val ) || 0.17 ) );
			palette.basaltFloor.roughness = r;
			if ( reflectionPass ) reflectionPass.maxRoughness = Math.max( 0.32, r + 0.25 );

		},
		dispose() {

			running = false;
			cancelAnimationFrame( frameId );
			window.removeEventListener( 'resize', onResize );
			controls.dispose();
			raycaster?.dispose();
			dlssPass?.dispose();
			fsrPass?.dispose();
			reflex?.dispose();
			taaPass.dispose();
			shadowPass?.dispose();
			aoPass?.dispose();
			reflectionPass?.dispose();
			giPass?.dispose();
			denoisePass?.dispose();
			pathTracingPass?.dispose();
			autoExposure.dispose();
			bloomPass.dispose();
			dofPass.dispose();
			motionBlurPass.dispose();
			toneMapPass.dispose();
			volumetricPostPass.dispose();
			lightningSystem.dispose();
			plasmaSystem.dispose();
			coreShell.dispose();
			physics.dispose();
			renderer.dispose();

		},
	};

}
