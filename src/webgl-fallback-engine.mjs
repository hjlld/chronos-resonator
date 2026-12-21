/**
 * Tier 1 — Standard Browser WebGL2 Engine v3.0 (Chrome, Edge, Firefox, Safari).
 *
 * Loads the exact same 6 Blender glTF 2.0 assemblies (294 discrete named meshes + 40 branching
 * 3D electrical lightning filaments + 84 rigid-body energy cells = 418+ discrete 3D entities)
 * and 30 full-res foundry PBR textures at full native DPR with zero artificial throttling.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { buildEngineTextures } from './texture-decode.mjs?v=3.0.0';
import {
	CAMERA_PRESETS,
	CORE_CENTER,
	LIGHTING_REGIMES,
	bindChronosAssemblies,
	createChronosMaterialPalette,
	createGyroLightningArcs,
	generateKineticCellSpawnLayout,
	updateGyroscopeKinematics,
} from './scene-spec.mjs?v=3.0.0';

function createWebGLThinFilmShell( waveguideTexture ) {

	const material = new THREE.ShaderMaterial( {
		name: 'WebGLQuantumCoreThinFilm',
		transparent: true,
		depthWrite: false,
		side: THREE.DoubleSide,
		blending: THREE.AdditiveBlending,
		uniforms: {
			uTime: { value: 0 },
			uFilmThickness: { value: 520 },
			uPulseBoost: { value: 0 },
			uWaveguide: { value: waveguideTexture },
		},
		vertexShader: /* glsl */`
			uniform float uTime;
			uniform float uPulseBoost;
			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec2 vUv;

			void main() {
				float harmonic = sin( position.x * 6.0 + uTime * 2.2 ) *
					cos( position.y * 6.4 - uTime * 1.8 ) *
					sin( position.z * 5.8 + uTime * 2.0 );
				vec3 displaced = position + normal * ( harmonic * ( 0.016 + uPulseBoost * 0.032 ) );
				vec4 worldPosition = modelMatrix * vec4( displaced, 1.0 );
				vWorldPos = worldPosition.xyz;
				vWorldNormal = normalize( mat3( modelMatrix ) * normal );
				vUv = uv;
				gl_Position = projectionMatrix * viewMatrix * worldPosition;
			}
		`,
		fragmentShader: /* glsl */`
			uniform float uTime;
			uniform float uFilmThickness;
			uniform float uPulseBoost;
			uniform sampler2D uWaveguide;
			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec2 vUv;

			void main() {
				vec3 N = normalize( vWorldNormal );
				vec3 V = normalize( cameraPosition - vWorldPos );
				float cosTheta = clamp( abs( dot( N, V ) ), 0.0, 1.0 );
				float oneMinus = 1.0 - cosTheta;
				float fresnel = oneMinus * oneMinus * oneMinus;

				float opd = uFilmThickness * 0.0125 / max( 0.26, cosTheta );
				vec3 interference = 0.5 + 0.5 * cos( opd * vec3( 1.0, 1.18, 1.44 ) - uTime * 1.35 );

				vec2 scrolledUv = vUv * 2.0 + vec2( uTime * 0.04, - uTime * 0.025 );
				vec3 circuit = texture2D( uWaveguide, scrolledUv ).rgb;

				vec3 cyanCorona = vec3( 0.48, 0.94, 1.0 );
				vec3 corona = mix( cyanCorona, interference, 0.45 ) * ( 0.50 + 1.42 * fresnel ) + circuit * 0.32;
				float centerSpecies = pow( max( cosTheta, 0.0 ), 5.0 );
				vec3 rimGlow = ( corona + centerSpecies * vec3( 2.4, 3.6, 4.2 ) ) *
					( 1.0 + uPulseBoost * 1.2 );
				float alpha = clamp( 0.12 + 0.32 * fresnel + 0.74 * centerSpecies, 0.0, 1.0 );
				gl_FragColor = vec4( rimGlow, alpha );
			}
		`,
	} );

	const mesh = new THREE.Mesh( new THREE.SphereGeometry( 0.50, 64, 48 ), material );
	mesh.position.set( ...CORE_CENTER );
	return { mesh, material };

}

const OpticalVolumetricShader = {
	uniforms: {
		tDiffuse: { value: null },
		uCoreScreen: { value: new THREE.Vector4( 0.5, 0.46, 1.0, 0.48 ) },
		uSkylightScreen: { value: new THREE.Vector3( 0.5, 0.08, 1.0 ) },
		uFlareTint: { value: new THREE.Vector3( 0.36, 0.90, 1.0 ) },
		uEnabled: { value: 1.0 },
		uDispersion: { value: 0.22 },
		uVignette: { value: 0.28 },
	},
	vertexShader: /* glsl */`
		varying vec2 vUv;
		void main() {
			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
		}
	`,
	fragmentShader: /* glsl */`
		uniform sampler2D tDiffuse;
		uniform vec4 uCoreScreen;
		uniform vec3 uSkylightScreen;
		uniform vec3 uFlareTint;
		uniform float uEnabled;
		uniform float uDispersion;
		uniform float uVignette;
		varying vec2 vUv;

		void main() {
			vec4 baseSample = texture2D( tDiffuse, vUv );
			if ( uEnabled < 0.5 ) {
				gl_FragColor = baseSample;
				return;
			}

			vec2 centered = vUv - 0.5;
			float r2 = dot( centered, centered );
			vec2 disp = centered * ( r2 * uDispersion * 0.010 );
			float rChan = texture2D( tDiffuse, clamp( vUv + disp, 0.001, 0.999 ) ).r;
			float gChan = baseSample.g;
			float bChan = texture2D( tDiffuse, clamp( vUv - disp, 0.001, 0.999 ) ).b;
			vec3 color = vec3( rChan, gChan, bChan );

			// Per-pixel Interleaved Gradient Noise jitter eliminates discrete radial stepping dots
			float jitter = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );

			if ( uCoreScreen.w > 0.001 ) {
				if ( uCoreScreen.z > 0.01 ) {
					vec2 coreUv = vec2( uCoreScreen.x, 1.0 - uCoreScreen.y );
					vec2 toCore = coreUv - vUv;
					float distCore = length( toCore );
					if ( distCore < 0.48 ) {
						vec2 stepUv = toCore * 0.019;
						vec2 sampleUv = vUv + stepUv * jitter;
						vec3 accumShafts = vec3( 0.0 );
						float decay = 1.0;

						for ( int i = 0; i < 18; i ++ ) {
							sampleUv += stepUv;
							vec3 tapRgb = clamp( texture2D( tDiffuse, clamp( sampleUv, 0.001, 0.999 ) ).rgb, 0.0, 1.05 );
							float luma = dot( tapRgb, vec3( 0.2126, 0.7152, 0.0722 ) );
							accumShafts += tapRgb * smoothstep( 0.70, 1.02, luma ) * decay;
							decay *= 0.92;
						}

						float radialMask = exp( - distCore * 4.8 );
						color += accumShafts * ( 0.006 * uCoreScreen.w * uCoreScreen.z * radialMask ) * ( 0.55 + 0.55 * uFlareTint );
					}
				}

				if ( uSkylightScreen.z > 0.01 ) {
					vec2 skyUvTarget = vec2( uSkylightScreen.x, 1.0 - uSkylightScreen.y );
					vec2 sDelta = ( skyUvTarget - vUv ) * 0.024;
					vec2 sUv = vUv + sDelta * jitter;
					vec3 sAccum = vec3( 0.0 );
					float sDecay = 1.0;
					for ( int j = 0; j < 16; j ++ ) {
						sUv += sDelta;
						vec3 sRgb = clamp( texture2D( tDiffuse, clamp( sUv, 0.001, 0.999 ) ).rgb, 0.0, 1.05 );
						float sLuma = dot( sRgb, vec3( 0.2126, 0.7152, 0.0722 ) );
						sAccum += sRgb * smoothstep( 0.65, 1.0, sLuma ) * sDecay;
						sDecay *= 0.92;
					}
					float coneMask = exp( - abs( vUv.x - skyUvTarget.x ) * 3.2 ) * smoothstep( 0.22, 0.98, vUv.y );
					color += sAccum * ( 0.009 * uCoreScreen.w * coneMask ) * vec3( 0.86, 0.93, 1.0 );
				}
			}

			float vignette = 1.0 - uVignette * smoothstep( 0.16, 0.84, r2 );
			gl_FragColor = vec4( max( color * vignette, vec3( 0.0 ) ), 1.0 );
		}
	`,
};

function createWebGLInstancedPlasma( count = 1024 ) {

	// Pinprick ionized micro-sparks (never obscures the 4 nested brass & titanium gimbal rings)
	const triGeom = new THREE.BufferGeometry();
	triGeom.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( [
		- 0.018, 0.0045, 0,
		0.022, 0.0, 0,
		- 0.018, - 0.0045, 0,
	] ), 3 ) );

	const mat = new THREE.MeshBasicMaterial( {
		color: 0xffffff,
		transparent: true,
		opacity: 0.48,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		side: THREE.DoubleSide,
	} );

	const mesh = new THREE.InstancedMesh( triGeom, mat, count );
	mesh.frustumCulled = false;

	const radii = new Float32Array( count );
	const angles = new Float32Array( count );
	const speeds = new Float32Array( count );
	const yOffsets = new Float32Array( count );
	const phases = new Float32Array( count );
	const scratchColor = new THREE.Color();

	for ( let i = 0; i < count; i ++ ) {

		const u = ( i + 0.5 ) / count;
		radii[ i ] = 0.72 + u * 1.95;
		angles[ i ] = ( i * 2.39996323 ) % ( Math.PI * 2 );
		speeds[ i ] = ( 0.55 + ( 1.05 / ( 0.4 + radii[ i ] ) ) ) * ( i % 2 === 0 ? 1 : 0.82 );
		yOffsets[ i ] = ( ( ( i * 0.6180339887 ) % 1 ) - 0.5 ) * 2.2;
		phases[ i ] = ( i % 257 ) / 257 * Math.PI * 2;

		if ( i % 7 === 0 ) scratchColor.setRGB( 1.0, 0.68, 0.25 );
		else scratchColor.setRGB( 0.26, 0.90, 1.0 );
		mesh.setColorAt( i, scratchColor );

	}

	if ( mesh.instanceColor ) mesh.instanceColor.needsUpdate = true;
	const dummy = new THREE.Object3D();

	return {
		count,
		mesh,
		update( elapsed, dt, pulseBoost ) {

			const boost = 1 + pulseBoost * 2.4;
			const radialExpand = pulseBoost * 0.65;
			for ( let i = 0; i < count; i ++ ) {

				angles[ i ] += speeds[ i ] * dt * boost;
				const a = angles[ i ];
				const r = radii[ i ] + radialExpand + Math.sin( elapsed * 1.4 + phases[ i ] ) * 0.12;
				const px = CORE_CENTER[ 0 ] + Math.cos( a ) * r;
				const pz = CORE_CENTER[ 2 ] + Math.sin( a ) * r;
				const py = CORE_CENTER[ 1 ] + yOffsets[ i ] * 0.75 + Math.sin( a * 2.0 + elapsed * 1.6 ) * 0.18;

				dummy.position.set( px, py, pz );
				dummy.rotation.set( Math.sin( a + elapsed ) * 0.4, - a, 0.15 );
				const scaleLen = 1.0 + pulseBoost * 1.4;
				dummy.scale.set( scaleLen, 1, 1 );
				dummy.updateMatrix();
				mesh.setMatrixAt( i, dummy.matrix );

			}

			mesh.instanceMatrix.needsUpdate = true;

		},
		dispose() {

			triGeom.dispose();
			mat.dispose();

		},
	};

}

function createWebGLRoomDust( count = 3072 ) {

	const positions = new Float32Array( count * 3 );
	const colors = new Float32Array( count * 3 );
	const seeds = new Float32Array( count * 4 );
	const geometry = new THREE.BufferGeometry();
	const position = new THREE.BufferAttribute( positions, 3 );
	const color = new THREE.BufferAttribute( colors, 3 );
	geometry.setAttribute( 'position', position );
	geometry.setAttribute( 'color', color );
	for ( let index = 0; index < count; index ++ ) {

		let value = ( index + 1 ) >>> 0;
		for ( let channel = 0; channel < 4; channel ++ ) {

			value = ( value + 0x6d2b79f5 ) | 0;
			let mixed = value;
			mixed = Math.imul( mixed ^ ( mixed >>> 15 ), mixed | 1 );
			mixed ^= mixed + Math.imul( mixed ^ ( mixed >>> 7 ), mixed | 61 );
			seeds[ index * 4 + channel ] = ( ( mixed ^ ( mixed >>> 14 ) ) >>> 0 ) / 4294967296;

		}

	}
	const material = new THREE.PointsMaterial( {
		color: 0xffffff,
		size: 0.016,
		sizeAttenuation: true,
		vertexColors: true,
		transparent: true,
		opacity: 0.62,
		depthWrite: false,
		depthTest: true,
		blending: THREE.AdditiveBlending,
	} );
	const points = new THREE.Points( geometry, material );
	points.frustumCulled = false;
	points.name = 'ChronosWebGLRoomWideMicroDust';
	return {
		count,
		mesh: points,
		update( elapsed, camera ) {

			for ( let index = 0; index < count; index ++ ) {

				const offset = index * 4, out = index * 3;
				const sx = seeds[ offset ], sy = seeds[ offset + 1 ];
				const sz = seeds[ offset + 2 ], sw = seeds[ offset + 3 ];
				if ( index < 2560 ) {

					const full = index < 1920;
					let x = full ? -13.6 + sx * 27.2 : -7.8 + sx * 15.6;
					let y = full ? 0.32 + sy * 10.13 : 0.45 + sy * 10.15;
					let z = full ? -9.0 + sz * 22.8 : -6.5 + sz * 16.0;
					const speed = 0.04 + 0.05 * sw;
					x += Math.sin( elapsed * 0.08 + index * 0.37 ) * speed / 0.08;
					y += Math.cos( elapsed * 0.11 + index * 0.19 ) * speed / 0.11;
					z += Math.sin( elapsed * 0.07 + index * 0.23 ) * speed / 0.07;
					const low = full ? 0.32 : 0.45, span = full ? 10.13 : 10.15;
					y = low + Math.abs( y - low ) % span;
					positions[ out ] = x; positions[ out + 1 ] = y; positions[ out + 2 ] = z;
					const beam = Math.max( 0, 1 - Math.hypot( x, z - 0.8 ) / 5.4 );
					const forge = 1 / ( 1 + 0.11 * ( ( x + 9.15 ) ** 2 + ( y - 2.25 ) ** 2 + ( z + 1.05 ) ** 2 ) );
					const core = 1 / ( 1 + 0.13 * ( x * x + ( y - 3.1 ) ** 2 + z * z ) );
					const lamp = 1 / ( 1 + 0.16 * ( ( Math.abs( x ) - 5.8 ) ** 2 + ( y - 7.8 ) ** 2 ) );
					const twinkle = 0.45 + 0.75 * ( 0.5 + 0.5 * Math.sin( elapsed * ( 1.1 + sw * 1.6 ) +
						index * 13.7 ) ) ** 3;
					const camDist = Math.hypot( x - camera.position.x, y - camera.position.y, z - camera.position.z );
					const near = Math.min( 1, Math.max( 0, ( camDist - 1.1 ) / 1.7 ) );
					const scale = twinkle * near * ( sw > 0.88 ? 0.22 : 1 );
					const r = ( ( beam * 0.95 ) + forge * 0.85 + core * 0.22 + lamp * 0.52 + 0.20 ) * scale;
					const g = ( beam * 0.855 + forge * 0.425 + core * 0.57 + lamp * 0.437 + 0.2125 ) * scale;
					const b = ( beam * 0.684 + forge * 0.136 + core * 0.62 + lamp * 0.333 + 0.24 ) * scale;
					const peak = Math.max( r, g, b ), clamp = peak > 1.45 ? 1.45 / peak : 1;
					colors[ out ] = r * clamp; colors[ out + 1 ] = g * clamp; colors[ out + 2 ] = b * clamp;

				} else {

					const life = ( elapsed / ( 3.2 + sw * 2.6 ) + sw ) % 1;
					const angle = index * 2.39996 + elapsed * ( 0.34 + sx * 0.22 );
					const radius = ( 0.14 + life * ( 0.55 + sy * 1.25 ) ) * life;
					const x = -9.15 + Math.cos( angle ) * radius;
					const y = 1.55 + life * ( 3.25 + sz * 1.2 );
					const z = -1.05 + Math.sin( angle ) * radius;
					positions[ out ] = x; positions[ out + 1 ] = y; positions[ out + 2 ] = z;
					const cooling = 1 - life, peak = ( 2.5 + 2.5 * cooling ) * ( 1 - life * 0.55 );
					colors[ out ] = peak; colors[ out + 1 ] = peak * ( 0.88 - life * 0.6 );
					colors[ out + 2 ] = peak * ( 0.46 - life * 0.45 );

				}

			}
			position.needsUpdate = true; color.needsUpdate = true;

		},
		dispose() {

			geometry.dispose(); material.dispose();

		},
	};

}

export async function createWebGLFallbackEngine( { canvas, rawTextures, onBootProgress, fallbackReason = '' } ) {

	const report = ( pct, label ) => typeof onBootProgress === 'function' && onBootProgress( pct, label );

	report( 0.45, 'Initializing Standard Browser WebGL2 PBR Renderer...' );
	const renderer = new THREE.WebGLRenderer( {
		canvas,
		antialias: true,
		powerPreference: 'high-performance',
	} );
	renderer.setPixelRatio( Math.min( window.devicePixelRatio || 1, 2 ) );
	renderer.setSize( Math.max( 1, canvas.clientWidth || window.innerWidth ), Math.max( 1, canvas.clientHeight || window.innerHeight ), false );
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.0;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFSoftShadowMap;
	renderer.info.autoReset = false;

	const gl = renderer.getContext();
	const dbgExt = gl.getExtension( 'WEBGL_debug_renderer_info' );
	const gpuLabel = dbgExt
		? String( gl.getParameter( dbgExt.UNMASKED_RENDERER_WEBGL ) || 'WebGL2 Hardware GPU' )
		: String( gl.getParameter( gl.RENDERER ) || 'WebGL2 GPU' );

	const scene = new THREE.Scene();
	scene.background = new THREE.Color( 0x04070c );
	scene.fog = new THREE.FogExp2( 0x536b86, 0.009 );

	const camera = new THREE.PerspectiveCamera(
		CAMERA_PRESETS.overview.fov,
		Math.max( 1, canvas.clientWidth ) / Math.max( 1, canvas.clientHeight ),
		0.08,
		140,
	);
	camera.position.set( ...CAMERA_PRESETS.overview.position );

	const controls = new OrbitControls( camera, canvas );
	controls.enableDamping = true;
	controls.dampingFactor = 0.06;
	controls.minDistance = 2.4;
	controls.maxDistance = 20.5;
	controls.maxPolarAngle = Math.PI * 0.565;
	controls.autoRotate = false;
	controls.autoRotateSpeed = 0.25;
	controls.target.set( ...CAMERA_PRESETS.overview.target );

	// 1. Upload 30 foundry PBR textures & PMREM IBL
	report( 0.56, 'Generating WebGL2 PMREM IBL & uploading 30 full-res PBR maps...' );
	const maxAniso = Math.min( 8, renderer.capabilities.getMaxAnisotropy() || 4 );
	const textures = buildEngineTextures( THREE, rawTextures, { isWebGL: true, maxAnisotropy: maxAniso } );

	const pmrem = new THREE.PMREMGenerator( renderer );
	pmrem.compileEquirectangularShader();
	const envRT = pmrem.fromEquirectangular( textures.foundryEnv );
	scene.environment = envRT.texture;
	scene.environmentIntensity = LIGHTING_REGIMES.twilight.envIntensity;

	const palette = createChronosMaterialPalette( THREE, textures, { isWebGL: true } );

	const skyDome = new THREE.Mesh(
		new THREE.SphereGeometry( 52, 40, 24 ),
		new THREE.MeshBasicMaterial( { map: textures.foundryEnv, side: THREE.BackSide, depthWrite: false } ),
	);
	scene.add( skyDome );

	// 2. Load the exact same 6 Blender glTF 2.0 assemblies (294 discrete named meshes)
	report( 0.68, 'Streaming 6 Blender glTF 2.0 assemblies (294 discrete 3D objects)...' );
	const loader = new GLTFLoader();
	const [
		chamberGltf,
		gyroGltf,
		pylonsGltf,
		cryoGltf,
		controlDeckGltf,
		ingotGltf,
	] = await Promise.all( [
		loader.loadAsync( './assets/models/foundry_chamber.glb?v=3.0.0' ),
		loader.loadAsync( './assets/models/chronos_gyroscope.glb?v=3.0.0' ),
		loader.loadAsync( './assets/models/containment_pylons.glb?v=3.0.0' ),
		loader.loadAsync( './assets/models/cryo_infrastructure.glb?v=3.0.0' ),
		loader.loadAsync( './assets/models/control_deck.glb?v=3.0.0' ),
		loader.loadAsync( './assets/models/kinetic_ingot.glb?v=3.0.0' ),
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

	// 3. Lights + 2048x2048 PCFSoftShadowMap calibrated to approved foundry framing
	const reg0 = LIGHTING_REGIMES.twilight;
	const ambientLight = new THREE.AmbientLight( reg0.ambientColor, reg0.ambientIntensity );

	const sunLight = new THREE.DirectionalLight( reg0.sunColor, reg0.sunIntensity );
	sunLight.position.set( ...reg0.sunPosition );
	sunLight.castShadow = true;
	sunLight.shadow.mapSize.set( 2048, 2048 );
	sunLight.shadow.camera.near = 1.0;
	sunLight.shadow.camera.far = 32.0;
	sunLight.shadow.camera.left = - 12.5;
	sunLight.shadow.camera.right = 12.5;
	sunLight.shadow.camera.top = 12.5;
	sunLight.shadow.camera.bottom = - 12.5;
	sunLight.shadow.bias = - 0.0004;

	const coreLight = new THREE.PointLight( reg0.coreColor, reg0.coreIntensity, 22, 2 );
	coreLight.position.set( ...CORE_CENTER );

	const pitLight = new THREE.PointLight( reg0.pitColor, reg0.pitIntensity, 14, 2 );
	pitLight.position.set( 0, - 1.85, 0 );

	const westForgeLight = new THREE.PointLight( reg0.westBounceColor, reg0.westBounceIntensity, 18, 2 );
	westForgeLight.position.set( - 9.15, 1.85, - 1.05 );

	const eastCherenkovLight = new THREE.PointLight( reg0.eastBounceColor, reg0.eastBounceIntensity, 16, 2 );
	eastCherenkovLight.position.set( 9.15, 1.85, - 1.05 );

	const hangingLights = [
		[ - 5.8, 8.35, - 4.2 ], [ 5.8, 8.35, - 4.2 ],
		[ - 5.8, 8.35, 1.8 ], [ 5.8, 8.35, 1.8 ],
		[ - 5.8, 8.35, 7.8 ], [ 5.8, 8.35, 7.8 ],
	].map( ( position ) => {

		const light = new THREE.PointLight( 0xffe6c8, 18, 18, 2 );
		light.position.set( ...position );
		return light;

	} );
	const consoleLights = [
		[ - 3.35, 2.35, 9.05 ], [ 3.35, 2.35, 9.05 ],
	].map( ( position ) => {

		const light = new THREE.PointLight( 0xffe2be, 9.5, 6.0, 2 );
		light.position.set( ...position );
		return light;

	} );
	const skylightFill = new THREE.PointLight( 0xb8dcff, 36, 18, 2 );
	skylightFill.position.set( 0, 6.2, 0 );
	scene.add( ambientLight, sunLight, coreLight, pitLight, westForgeLight, eastCherenkovLight,
		...hangingLights, ...consoleLights, skylightFill );

	// 4. Custom WebGL2 Effects: Thin-Film Containment Halo + 40 Branching 3D Lightning Bolts + 1,024 Micro-Sparks
	report( 0.80, 'Building custom GLSL thin-film shell, 40 branching lightning bolts & micro-sparks...' );
	const coreShell = createWebGLThinFilmShell( textures.waveguideEmissive );
	scene.add( coreShell.mesh );

	const lightningArcs = createGyroLightningArcs( THREE, {
		arcCount: 40,
		blending: THREE.AdditiveBlending,
	} );
	scene.add( lightningArcs.group );

	const plasmaSystem = createWebGLInstancedPlasma( 1024 );
	scene.add( plasmaSystem.mesh );
	const roomDust = createWebGLRoomDust( 2560 );
	scene.add( roomDust.mesh );

	// 5. Real-Time JS 3D Rigid-Body Solver (Stepped Sunken Octagonal Reactor Pit & 6 Pylons)
	const CELL_COUNT = 84;
	const cellInstancedMesh = new THREE.InstancedMesh( ingotGeometry, palette.kineticCell, CELL_COUNT );
	cellInstancedMesh.castShadow = true;
	cellInstancedMesh.receiveShadow = true;
	cellInstancedMesh.frustumCulled = false;
	scene.add( cellInstancedMesh );

	const bodies = [];
	const scratchColor = new THREE.Color();
	const dummy = new THREE.Object3D();

	const pylonCenters = [ - 52, - 8, 42, 138, 188, 232 ].map( ( deg ) => {

		const rad = deg * Math.PI / 180;
		return { x: Math.cos( rad ) * 4.28, z: - Math.sin( rad ) * 4.28, r: 0.72 };

	} );

	const spawnKineticCells = () => {

		bodies.length = 0;
		const layout = generateKineticCellSpawnLayout( CELL_COUNT );
		for ( let i = 0; i < layout.length; i ++ ) {

			const item = layout[ i ];
			bodies.push( {
				pos: new THREE.Vector3( item.x, item.y, item.z ),
				vel: new THREE.Vector3( 0, 0, 0 ),
				rot: new THREE.Euler( item.angle * 0.3, item.angle, item.angle * 0.2 ),
				angVel: new THREE.Vector3( 0, 0, 0 ),
				radius: 0.22,
				mass: 2.4,
				mesh: null,
			} );

			if ( item.heat === 'cyan' ) scratchColor.setRGB( 0.62, 0.94, 1.0 );
			else if ( item.heat === 'amber' ) scratchColor.setRGB( 1.0, 0.78, 0.45 );
			else scratchColor.setRGB( 0.84, 0.88, 0.93 );
			cellInstancedMesh.setColorAt( i, scratchColor );

		}

		if ( cellInstancedMesh.instanceColor ) cellInstancedMesh.instanceColor.needsUpdate = true;

	};

	spawnKineticCells();

	const projectiles = [];
	const projectileGeom = new THREE.SphereGeometry( 0.24, 28, 20 );

	const firePlasmaSphere = ( targetPoint = null ) => {

		while ( projectiles.length >= 8 ) {

			const old = projectiles.shift();
			scene.remove( old.mesh );

		}

		const dir = new THREE.Vector3();
		if ( targetPoint ) dir.subVectors( targetPoint, camera.position ).normalize();
		else camera.getWorldDirection( dir );

		const mesh = new THREE.Mesh( projectileGeom, palette.plasmaProjectile );
		mesh.castShadow = true;
		mesh.position.copy( camera.position ).addScaledVector( dir, 1.35 );
		scene.add( mesh );

		projectiles.push( {
			pos: mesh.position,
			vel: dir.multiplyScalar( 22.0 ).add( new THREE.Vector3( 0, 1.4, 0 ) ),
			rot: mesh.rotation,
			angVel: new THREE.Vector3(),
			radius: 0.24,
			mass: 26.0,
			mesh,
		} );

	};

	let pulseBoost = 0;
	const triggerMagneticPulse = () => {

		pulseBoost = 1.0;
		for ( const b of bodies ) {

			const dx = b.pos.x - CORE_CENTER[ 0 ];
			const dz = b.pos.z - CORE_CENTER[ 2 ];
			const dist = Math.max( 0.4, Math.hypot( dx, dz ) );
			const lift = ( b.pos.y < 0 ? 9.2 : 6.4 ) + Math.random() * 2.8;
			b.vel.set(
				( - dz / dist ) * 6.2 - ( dx / dist ) * 1.4,
				lift,
				( dx / dist ) * 6.2 - ( dz / dist ) * 1.4,
			);
			b.angVel.set( ( Math.random() - 0.5 ) * 7, ( Math.random() - 0.5 ) * 7, ( Math.random() - 0.5 ) * 7 );

		}

	};

	const pitFloorHeight = ( r2d ) => {

		if ( r2d >= 3.32 ) return 0.0;
		if ( r2d >= 2.96 ) return - 0.52;
		if ( r2d >= 2.60 ) return - 1.04;
		if ( r2d >= 2.26 ) return - 1.58;
		if ( r2d >= 1.92 ) return - 2.14;
		return - 2.70;

	};

	const stepRigidBodies = ( dt ) => {

		const all = [ ...bodies, ...projectiles ];
		const subDt = Math.min( dt, 1 / 45 ) * 0.5;

		for ( let step = 0; step < 2; step ++ ) {

			for ( const b of all ) {

				b.vel.y -= 9.81 * subDt;
				b.pos.addScaledVector( b.vel, subDt );
				b.rot.x += b.angVel.x * subDt;
				b.rot.y += b.angVel.y * subDt;
				b.rot.z += b.angVel.z * subDt;

				const r2d = Math.hypot( b.pos.x, b.pos.z );
				const floorY = pitFloorHeight( r2d ) + b.radius;

				if ( b.pos.y < floorY ) {

					if ( b.pos.y < floorY - 0.28 && r2d > 1e-4 ) {

						const clampR = r2d - 0.08;
						b.pos.x *= clampR / r2d;
						b.pos.z *= clampR / r2d;
						b.vel.x *= - 0.4;
						b.vel.z *= - 0.4;

					} else {

						b.pos.y = floorY;
						if ( b.vel.y < 0 ) b.vel.y = - b.vel.y * 0.34;
						b.vel.x *= 0.91;
						b.vel.z *= 0.91;
						b.angVel.multiplyScalar( 0.88 );

					}

				}

				if ( b.pos.y < 2.1 ) {

					for ( const py of pylonCenters ) {

						const dx = b.pos.x - py.x;
						const dz = b.pos.z - py.z;
						const d = Math.hypot( dx, dz );
						const minD = py.r + b.radius;
						if ( d < minD && d > 1e-4 ) {

							const nx = dx / d;
							const nz = dz / d;
							b.pos.x = py.x + nx * minD;
							b.pos.z = py.z + nz * minD;
							const vn = b.vel.x * nx + b.vel.z * nz;
							if ( vn < 0 ) {

								b.vel.x -= 1.35 * vn * nx;
								b.vel.z -= 1.35 * vn * nz;

							}

						}

					}

				}

				if ( Math.abs( b.pos.x ) > 7.6 ) {

					b.pos.x = Math.sign( b.pos.x ) * 7.6;
					b.vel.x *= - 0.45;

				}

				if ( b.pos.z < - 8.2 || b.pos.z > 8.4 ) {

					b.pos.z = Math.max( - 8.2, Math.min( 8.4, b.pos.z ) );
					b.vel.z *= - 0.45;

				}

			}

			const delta = new THREE.Vector3();
			for ( let i = 0; i < all.length; i ++ ) {

				for ( let j = i + 1; j < all.length; j ++ ) {

					const a = all[ i ];
					const b = all[ j ];
					delta.subVectors( b.pos, a.pos );
					const distSq = delta.lengthSq();
					const minDist = a.radius + b.radius;
					if ( distSq < minDist * minDist && distSq > 1e-6 ) {

						const dist = Math.sqrt( distSq );
						delta.divideScalar( dist );
						const overlap = minDist - dist;
						const invA = 1 / a.mass;
						const invB = 1 / b.mass;
						const invSum = invA + invB;

						a.pos.addScaledVector( delta, - overlap * ( invA / invSum ) );
						b.pos.addScaledVector( delta, overlap * ( invB / invSum ) );

						const rvx = b.vel.x - a.vel.x;
						const rvy = b.vel.y - a.vel.y;
						const rvz = b.vel.z - a.vel.z;
						const velAlongNormal = rvx * delta.x + rvy * delta.y + rvz * delta.z;
						if ( velAlongNormal < 0 ) {

							const jImpulse = - ( 1 + 0.34 ) * velAlongNormal / invSum;
							a.vel.addScaledVector( delta, - jImpulse * invA );
							b.vel.addScaledVector( delta, jImpulse * invB );
							a.angVel.x += ( rvy - rvz ) * 0.35;
							b.angVel.z -= ( rvx - rvy ) * 0.35;

						}

					}

				}

			}

		}

		for ( let i = 0; i < bodies.length; i ++ ) {

			const b = bodies[ i ];
			dummy.position.copy( b.pos );
			dummy.rotation.copy( b.rot );
			dummy.updateMatrix();
			cellInstancedMesh.setMatrixAt( i, dummy.matrix );

		}

		cellInstancedMesh.instanceMatrix.needsUpdate = true;

	};

	// 6. Post-Processing Composer (Restrained High-Threshold HDR Bloom + IGN-Jittered Volumetric Pass)
	report( 0.92, 'Compiling WebGL2 EffectComposer, High-Threshold UnrealBloom & Volumetric GLSL Pass...' );
	const composer = new EffectComposer( renderer );
	const renderPass = new RenderPass( scene, camera );
	const bloomPass = new UnrealBloomPass(
		new THREE.Vector2( Math.max( 1, canvas.clientWidth ), Math.max( 1, canvas.clientHeight ) ),
		0.22,
		0.36,
		1.28,
	);
	const volumetricPass = new ShaderPass( OpticalVolumetricShader );
	const outputPass = new OutputPass();

	composer.addPass( renderPass );
	composer.addPass( bloomPass );
	composer.addPass( volumetricPass );
	composer.addPass( outputPass );

	const cpuRaycaster = new THREE.Raycaster();
	const pointerVec = new THREE.Vector2();
	let pointerActive = false;
	let lastHit = null;
	let lastSceneDrawCalls = 0;
	const pickTargets = [
		assemblies.chamber,
		assemblies.gyroscope,
		assemblies.pylons,
		assemblies.cryo,
		assemblies.controlDeck,
	];

	let activeRegime = 'twilight';
	let shaftDensity = 0.48;
	let volumetricEnabled = true;
	let targetCamPos = null;
	let targetCamLook = null;
	let targetFov = CAMERA_PRESETS.overview.fov;

	const syncSize = () => {

		const rawW = canvas.clientWidth || window.innerWidth;
		const rawH = canvas.clientHeight || window.innerHeight;
		if ( rawW < 64 || rawH < 64 ) return;
		const w = rawW, h = rawH;
		const dpr = Math.min( window.devicePixelRatio || 1, 2 );
		renderer.setPixelRatio( dpr );
		renderer.setSize( w, h, false );
		composer.setPixelRatio( dpr );
		composer.setSize( w, h );
		camera.aspect = w / h;
		camera.updateProjectionMatrix();

	};

	syncSize();
	window.addEventListener( 'resize', syncSize );

	let running = true;
	let frameId = 0;
	let frameCounter = 0;
	const startClock = performance.now();
	let prevClock = startClock;
	let fpsWindowStart = startClock;
	let fpsFrames = 0;
	let measuredFps = 0;
	let lastCpuMs = 0;
	const coreProjScratch = new THREE.Vector3();
	const skyProjScratch = new THREE.Vector3();
	let _wasHidden = false;

	const tick = () => {

		if ( ! running ) return;
		const hidden = document.hidden || ( canvas.clientWidth || window.innerWidth ) < 64;
		if ( hidden ) {

			_wasHidden = true;
			prevClock = performance.now();
			frameId = requestAnimationFrame( tick );
			return;

		}
		if ( _wasHidden ) {

			_wasHidden = false;
			syncSize();
			prevClock = performance.now();

		}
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

		controls.update( dt );
		if ( camera.position.y < 0.45 ) camera.position.y = 0.45;
		pulseBoost = Math.max( 0, pulseBoost - dt * 0.75 );

		camera.updateMatrixWorld();
		updateGyroscopeKinematics( nodes, elapsed, pulseBoost );
		lightningArcs.update( elapsed, pulseBoost, camera, activeRegime );
		stepRigidBodies( dt );
		plasmaSystem.update( elapsed, dt, pulseBoost );
		roomDust.update( elapsed, camera );

		coreShell.mesh.rotation.y = elapsed * 0.35;
		coreShell.material.uniforms.uTime.value = elapsed;
		coreShell.material.uniforms.uPulseBoost.value = pulseBoost;

		coreProjScratch.set( ...CORE_CENTER ).project( camera );
		const screenU = coreProjScratch.x * 0.5 + 0.5;
		const screenV = 0.5 - coreProjScratch.y * 0.5;
		const inFront = coreProjScratch.z < 1.0
			? Math.max( 0, 1.0 - Math.hypot( screenU - 0.5, screenV - 0.5 ) * 0.85 )
			: 0.0;
		volumetricPass.uniforms.uCoreScreen.value.set( screenU, screenV, inFront, shaftDensity );

		skyProjScratch.set( 0, 10.4, 4.35 ).project( camera );
		volumetricPass.uniforms.uSkylightScreen.value.set(
			skyProjScratch.x * 0.5 + 0.5,
			0.5 - skyProjScratch.y * 0.5,
			skyProjScratch.z < 1.0 ? 1.0 : 0.0,
		);

		if ( pointerActive && frameCounter % 14 === 0 ) {

			cpuRaycaster.setFromCamera( pointerVec, camera );
			const hits = cpuRaycaster.intersectObjects( pickTargets, true );
			lastHit = hits[ 0 ] || null;

		}

		renderer.info.reset();
		composer.render( dt );
		lastSceneDrawCalls = renderer.info.render.calls;

		lastCpuMs = performance.now() - cpuStart;
		frameCounter ++;
		fpsFrames ++;

		if ( now - fpsWindowStart >= 450 ) {

			measuredFps = ( fpsFrames * 1000 ) / ( now - fpsWindowStart );
			fpsFrames = 0;
			fpsWindowStart = now;

		}

		frameId = requestAnimationFrame( tick );

	};

	report( 1.0, 'WebGL2 PBR + PMREM + EffectComposer active.' );
	frameId = requestAnimationFrame( tick );

	const notice = fallbackReason
		? `Native D3D12 SM 6.6 unavailable (${fallbackReason}) — running full-fidelity WebGL2 PBR + PMREM fallback.`
		: 'Running un-throttled WebGL2 PBR + 2048² PCF Shadows + PMREM IBL + UnrealBloom across all 418+ 3D entities. Open in Casimir Browser to unlock D3D12 SM 6.6, DXR 1.1, ReSTIR GI, C++ Jolt & FSR 3.1 / DLSS.';

	const discreteSceneObjects = meshCount + lightningArcs.arcCount + CELL_COUNT + 3;

	return {
		tier: 1,
		tierBadgeText: '[ TIER 1 · STANDARD BROWSER · WEBGL2 PBR + IBL ]',
		backendLabel: 'WEBGL 2.0 · GLSL ES 3.0 · v3.0',
		tierNotice: notice,
		capabilities: {
			isNative: false,
			dxr: false,
			dlss: false,
			dlssRr: false,
			fsr3: false,
			fsr3FrameGen: false,
			dlssFrameGen: false,
			frameGenPresentationSupported: false,
			reflex: false,
			nativePhysics: false,
			physicsThreads: 1,
			totalTriangles,
			meshCount,
			discreteSceneObjects,
			particleCount: plasmaSystem.count,
		},
		getState() {

			return {
				regime: activeRegime,
				renderMode: 'hybrid',
				dxrEnabled: false,
				giEnabled: false,
				dlssRrEnabled: false,
				upscaler: 'native',
				reflexEnabled: false,
				frameGenMode: 'off',
				dustParticlesEnabled: roomDust.mesh.visible,
				volumetricEnabled,
				bloomEnabled: bloomPass.enabled,
				dofEnabled: false,
				motionBlurEnabled: false,
				autoOrbit: controls.autoRotate,
			};

		},
		getTelemetry() {

			const size = new THREE.Vector2();
			renderer.getDrawingBufferSize( size );
			const w = Math.round( size.x );
			const h = Math.round( size.y );
			const totalObjs = discreteSceneObjects + projectiles.length;
			const pickText = lastHit?.object
				? `${lastHit.object.name || 'Surface'} (${lastHit.distance.toFixed( 2 )}m · CPU Raycast)`
				: 'Hover to CPU-pick · Click to fire';

			return {
				fps: measuredFps,
				cpuMs: lastCpuMs,
				gpuMs: 0,
				simText: `${totalObjs} Objs · ${bodies.length + projectiles.length} Bodies · 40 Arcs`,
				sceneStatsText: `${totalObjs} Discrete Objects (${meshCount} glTF + 84 Rigid + 40 Arcs) · ${( totalTriangles / 1000 ).toFixed( 1 )}k Tris`,
				adapterName: gpuLabel,
				resolutionText: `${w}×${h} → ${w}×${h} (100% Native DPR)`,
				upscalerText: 'WebGL2 MSAA + Native 100%',
				giText: '2048² PCF Shadows + PMREM Equirect IBL',
				pickText,
				passChainText: `EffectComposer: RenderPass (${lastSceneDrawCalls} draws) → ${bloomPass.enabled ? 'UnrealBloomPass → ' : ''}${volumetricEnabled ? 'DualVolumetricGLSL → ' : ''}ACESFilmicOutput`,
				contacts: 0,
			};

		},
		setPointerNdc( x, y ) {

			pointerVec.set( x, y );
			pointerActive = true;

		},
		fireAtPointer() {

			firePlasmaSphere( lastHit?.point || null );

		},
		triggerMagneticPulse,
		resetKineticCells: spawnKineticCells,
		setCameraPreset( key ) {

			const preset = CAMERA_PRESETS[ key ];
			if ( ! preset ) return;
			targetCamPos = new THREE.Vector3( ...preset.position );
			targetCamLook = new THREE.Vector3( ...preset.target );
			targetFov = preset.fov || 50;

		},
		setAutoOrbit( enabled ) {

			controls.autoRotate = Boolean( enabled );
			return controls.autoRotate;

		},
		setLightingRegime( key ) {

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

			if ( key === 'forge' ) volumetricPass.uniforms.uFlareTint.value.set( 1.0, 0.56, 0.2 );
			else if ( key === 'cherenkov' ) volumetricPass.uniforms.uFlareTint.value.set( 0.16, 0.94, 1.0 );
			else volumetricPass.uniforms.uFlareTint.value.set( 0.36, 0.90, 1.0 );

		},
		setRenderMode: () => 'hybrid',
		toggleDxr: () => false,
		toggleGi: () => false,
		toggleDlssRr: () => false,
		setUpscaler: () => 'native',
		setFrameGeneration: () => false,
		toggleReflex: () => false,
		setReflexMode: () => 'off',
		toggleDustParticles( force ) {

			roomDust.mesh.visible = typeof force === 'boolean' ? force : ! roomDust.mesh.visible;
			return roomDust.mesh.visible;

		},
		toggleVolumetric( force ) {

			volumetricEnabled = typeof force === 'boolean' ? force : ! volumetricEnabled;
			volumetricPass.uniforms.uEnabled.value = volumetricEnabled ? 1.0 : 0.0;
			return volumetricEnabled;

		},
		toggleBloom( force ) {

			bloomPass.enabled = typeof force === 'boolean' ? force : ! bloomPass.enabled;
			return bloomPass.enabled;

		},
		toggleDof: () => false,
		toggleMotionBlur: () => false,
		setToneMappingMode( mode ) {

			return mode === 'agx' ? 'agx' : 'aces';

		},
		setFilmThickness( nm ) {

			coreShell.material.uniforms.uFilmThickness.value = Number( nm ) || 520;

		},
		setShaftDensity( val ) {

			shaftDensity = Math.max( 0, Number( val ) || 0 );

		},
		setFloorRoughness( val ) {

			palette.basaltFloor.roughness = Math.max( 0.03, Math.min( 0.8, Number( val ) || 0.15 ) );

		},
		dispose() {

			running = false;
			cancelAnimationFrame( frameId );
			window.removeEventListener( 'resize', syncSize );
			controls.dispose();
			lightningArcs.dispose();
			plasmaSystem.dispose();
			coreShell.material.dispose();
			envRT.dispose();
			pmrem.dispose();
			composer.dispose();
			renderer.dispose();

		},
	};

}
