import {
	BarrierKind,
	BarrierResourceKind,
	ResourceState,
	TextureUsage,
} from '@casimir-gpu/gpu';
import { ComputePass } from '../../src/renderer/ComputePass.mjs';
import { waitNextFrame } from '../../src/renderer/UniformPacker.mjs';
import { Matrix4 } from '../../src/math.mjs';
import { Texture } from '../../src/upstream/textures/Texture.mjs';
import { SKY_ATMOSPHERE_HLSL } from './SkyAtmosphereShader.mjs';

const _invViewProj = new Matrix4();
const _clipProj = new Matrix4();

const BOTTOM_RADIUS_KM = 6360.0;
const TOP_RADIUS_KM = 6460.0;

/**
 * Evaluates physical Earth atmospheric transmittance along the sun direction at a camera altitude.
 * @param {readonly [number, number, number]} sunDir - Normalized sun direction vector.
 * @param {number} turbidity - Aerosol turbidity factor in [1, 10].
 * @param {number} ozoneScale - Stratospheric ozone absorption multiplier.
 * @param {number} altitudeKm - Camera altitude above sea level in kilometers.
 * @returns {[number, number, number]} RGB atmospheric transmittance in [0, 1].
 */
export function evaluateAtmosphericSunTransmittance( sunDir, turbidity = 2.0, ozoneScale = 1.0, altitudeKm = 0.05 ) {

	const r = BOTTOM_RADIUS_KM + Math.max( 0.002, Number( altitudeKm ) || 0.05 );
	const mu = Math.max( - 1, Math.min( 1, Number( sunDir[ 1 ] ) || 0 ) );
	const roY = r;
	const rdX = Math.sqrt( Math.max( 0, 1 - mu * mu ) );
	const rdY = mu;

	// Check planet occlusion.
	const bG = roY * rdY;
	const cG = roY * roY - BOTTOM_RADIUS_KM * BOTTOM_RADIUS_KM;
	const detG = bG * bG - cG;
	if ( detG >= 0 ) {

		const sG = Math.sqrt( detG );
		if ( - bG - sG >= 0 || - bG + sG >= 0 ) return [ 0, 0, 0 ];

	}

	const bT = roY * rdY;
	const cT = roY * roY - TOP_RADIUS_KM * TOP_RADIUS_KM;
	const detT = bT * bT - cT;
	if ( detT < 0 ) return [ 1, 1, 1 ];
	const tMax = Math.max( 0, - bT + Math.sqrt( detT ) );
	if ( tMax <= 0 ) return [ 1, 1, 1 ];

	const steps = 32;
	const dt = tMax / steps;
	const aerosol = Math.max( 0.1, Number( turbidity ) || 2.0 ) * 0.5;
	const ozoneMul = Math.max( 0, Number( ozoneScale ) || 1.0 );
	let tauR = 0, tauG = 0, tauB = 0;

	for ( let i = 0; i < steps; i ++ ) {

		const t = ( i + 0.5 ) * dt;
		const px = rdX * t;
		const py = roY + rdY * t;
		const h = Math.max( 0, Math.hypot( px, py ) - BOTTOM_RADIUS_KM );
		const rhoR = Math.exp( - h / 8.0 );
		const rhoM = Math.exp( - h / 1.2 );
		const rhoO = Math.max( 0, 1 - Math.abs( h - 25.0 ) / 15.0 );
		const mieExt = ( 0.003996 + 0.004400 ) * aerosol * rhoM;

		tauR += ( 0.005802 * rhoR + mieExt + 0.000650 * ozoneMul * rhoO ) * dt;
		tauG += ( 0.013558 * rhoR + mieExt + 0.001881 * ozoneMul * rhoO ) * dt;
		tauB += ( 0.033100 * rhoR + mieExt + 0.000085 * ozoneMul * rhoO ) * dt;

	}

	return [ Math.exp( - tauR ), Math.exp( - tauG ), Math.exp( - tauB ) ];

}

/**
 * Physical Earth sky and atmosphere pass based on Sebastien Hillaire (EGSR 2020).
 * Caches Transmittance (256x64), Multi-Scattering (32x32), Sky-View (192x108), and
 * a 6-mip prefiltered 128x128 TextureCube assigned to `scene.environment`, recomputing
 * LUTs only when sun angles or atmospheric parameters change (0.00ms LUT cost on static frames).
 */
export class SkyAtmospherePass {

	/**
	 * Creates a physical sky atmosphere pass.
	 * @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/SkyAtmospherePass').SkyAtmospherePass>[0]} [options] - Sun angles, turbidity, solar illuminance, and target light configuration.
	 */
	constructor( options = {} ) {

		this.type = 'SkyAtmospherePass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.isRenderPass = true;
		this.needsGBuffer = true;
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'OpaqueForwardPass' ];

		this.sunElevation = Number( options.sunElevation ?? 28 );
		this.sunAzimuth = Number( options.sunAzimuth ?? 35 );
		this.turbidity = Math.max( 1.0, Math.min( 10.0, Number( options.turbidity ?? 2.2 ) ) );
		this.ozoneScale = Math.max( 0.0, Number( options.ozoneScale ?? 1.0 ) );
		this.cameraAltitudeKm = Math.max( 0.002, Number( options.cameraAltitudeKm ?? 0.05 ) );
		this.sunIlluminance = Math.max( 0.0, Number( options.sunIlluminance ?? 18.0 ) );
		this.sunLightIntensity = Math.max( 0.0, Number( options.sunLightIntensity ?? 5.2 ) );
		this.sunAngularRadius = Math.max( 0.002, Number( options.sunAngularRadius ?? 0.0093 ) );
		this.solarDiscScale = Math.max( 0.0, Number( options.solarDiscScale ?? 28.0 ) );
		this.sunDistance = Math.max( 1.0, Number( options.sunDistance ?? 40.0 ) );
		this.groundAlbedo = Array.isArray( options.groundAlbedo ) && options.groundAlbedo.length >= 3
			? [ Number( options.groundAlbedo[ 0 ] ), Number( options.groundAlbedo[ 1 ] ), Number( options.groundAlbedo[ 2 ] ) ]
			: [ 0.28, 0.27, 0.25 ];
		this.sunLight = options.sunLight || null;
		this.bindEnvironment = options.bindEnvironment !== false;

		this.environmentTexture = new Texture();
		this.environmentTexture.name = 'SkyAtmosphereEnvironment';
		this.environmentTexture.mapping = 303;
		this.lutUpdateCount = 0;

		this._device = null;
		this._renderer = null;
		this._transPass = null;
		this._msPass = null;
		this._skyViewPass = null;
		this._cubePass = null;
		this._compositePass = null;
		this._transTex = null;
		this._msTex = null;
		this._skyViewTex = null;
		this._envCubeTex = null;
		this._outputTex = null;
		this._width = 0;
		this._height = 0;
		this._lastLutSignature = '';
		this._registered = false;

		this.syncSunLight();

	}

	/**
	 * Computes the normalized world-space direction toward the solar disc.
	 * @returns {[number, number, number]} Normalized `[x, y, z]` sun direction.
	 */
	getSunDirection() {

		const elevRad = ( Number( this.sunElevation ) || 0 ) * ( Math.PI / 180 );
		const azimRad = ( Number( this.sunAzimuth ) || 0 ) * ( Math.PI / 180 );
		const cosElev = Math.cos( elevRad );
		const x = Math.cos( azimRad ) * cosElev;
		const y = Math.sin( elevRad );
		const z = Math.sin( azimRad ) * cosElev;
		const len = Math.hypot( x, y, z ) || 1;
		return [ x / len, y / len, z / len ];

	}

	/**
	 * Updates sun elevation and azimuth in degrees and refreshes the linked DirectionalLight.
	 * @param {number} elevationDeg - Solar elevation angle above the horizon in degrees.
	 * @param {number} [azimuthDeg=this.sunAzimuth] - Solar azimuth angle in degrees.
	 * @returns {this} This pass.
	 */
	setSunAngles( elevationDeg, azimuthDeg = this.sunAzimuth ) {

		this.sunElevation = Number( elevationDeg );
		this.sunAzimuth = Number( azimuthDeg );
		this.syncSunLight();
		return this;

	}

	/**
	 * Synchronizes the optional DirectionalLight position, atmospheric color temperature, and intensity.
	 * @returns {[number, number, number]} Evaluated RGB sun transmittance.
	 */
	syncSunLight() {

		const dir = this.getSunDirection();
		const trans = evaluateAtmosphericSunTransmittance(
			dir, this.turbidity, this.ozoneScale, this.cameraAltitudeKm );
		if ( this.sunLight ) {

			this.sunLight.position?.set?.(
				dir[ 0 ] * this.sunDistance,
				dir[ 1 ] * this.sunDistance,
				dir[ 2 ] * this.sunDistance,
			);
			const peak = Math.max( trans[ 0 ], trans[ 1 ], trans[ 2 ], 1e-4 );
			const horizonFade = Math.max( 0, Math.min( 1, ( this.sunElevation + 1.5 ) / 3.0 ) );
			if ( this.sunLight.color?.setRGB ) {

				this.sunLight.color.setRGB( trans[ 0 ] / peak, trans[ 1 ] / peak, trans[ 2 ] / peak );

			}

			this.sunLight.intensity = this.sunLightIntensity * peak * horizonFade;

		}

		return trans;

	}

	/**
	 * Attaches SkyAtmospherePass to a NativeRenderer RenderGraph before radiance or transparent passes.
	 * @param {import('@casimir-gpu/three').NativeRenderer} renderer - Target NativeRenderer.
	 * @param {import('@casimir-gpu/three/addons/passes/SkyAtmospherePass').SkyAtmosphereAttachOptions} [options] - Optional insertion anchor pass identifier.
	 * @returns {this} This pass.
	 */
	attach( renderer, options = {} ) {

		if ( ! renderer?.renderGraph ) throw new TypeError( 'SkyAtmospherePass.attach requires a NativeRenderer' );
		this._renderer = renderer;
		this._device = renderer.device;
		if ( ! this._registered ) {

			const hasRadiance = renderer.renderGraph.passes.some( ( p ) => p.id === 'CasimirRadiancePass' );
			const target = options.before || ( hasRadiance ? 'CasimirRadiancePass' : 'TransparentForwardPass' );
			const decl = { id: this.id, name: this.name, pass: this, dependencies: this.dependencies };
			try {

				renderer.renderGraph.insertPassBefore( target, decl );

			} catch {

				renderer.renderGraph.insertPassBefore( 'CompositePass', decl );

			}

			this._registered = true;

		}

		return this;

	}

	/**
	 * Compiles all five atmosphere compute kernels and allocates persistent LUT and TextureCube resources.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('@casimir-gpu/three').NativeRenderer} [renderer=null] - Active renderer.
	 * @returns {Promise<this>} Compiled atmosphere pass.
	 */
	async compile( device, renderer = null ) {

		if ( this._compositePass?._compiled && this._device === device ) return this;
		this._device = device;
		this._renderer = renderer || this._renderer;

		this._transPass = new ComputePass( {
			name: `${this.id}_Transmittance`, hlslSource: SKY_ATMOSPHERE_HLSL,
			entryPoint: 'TransmittanceCS', bindless: true,
		} );
		this._msPass = new ComputePass( {
			name: `${this.id}_MultiScatter`, hlslSource: SKY_ATMOSPHERE_HLSL,
			entryPoint: 'MultiScatterCS', bindless: true,
		} );
		this._skyViewPass = new ComputePass( {
			name: `${this.id}_SkyView`, hlslSource: SKY_ATMOSPHERE_HLSL,
			entryPoint: 'SkyViewCS', bindless: true,
		} );
		this._cubePass = new ComputePass( {
			name: `${this.id}_PrefilterCube`, hlslSource: SKY_ATMOSPHERE_HLSL,
			entryPoint: 'SkyPrefilterCubeCS', bindless: true,
		} );
		this._compositePass = new ComputePass( {
			name: `${this.id}_Composite`, hlslSource: SKY_ATMOSPHERE_HLSL,
			entryPoint: 'SkyCompositeCS', bindless: true,
		} );

		await this._transPass.compile( device );
		await this._msPass.compile( device );
		await this._skyViewPass.compile( device );
		await this._cubePass.compile( device );
		await this._compositePass.compile( device );
		await waitNextFrame( device );

		this._ensurePersistentTextures();
		if ( typeof device.createCommandEncoder === 'function' ) {

			const initEncoder = device.createCommandEncoder();
			if ( initEncoder?.dispatchCompute && initEncoder?.submit ) {

				this._recordLutRefresh( initEncoder );
				initEncoder.submit( false );
				this._lastLutSignature = this._computeSignature();

			}

		}

		return this;

	}

	_ensurePersistentTextures() {

		if ( this._transTex ) return;
		const usage = TextureUsage.SAMPLED | TextureUsage.STORAGE;
		this._transTex = this._device.createTexture( {
			width: 256, height: 64, format: 'rgba16float', usage, bindless: true,
			label: `${this.id}_TransmittanceLUT`,
		} );
		this._msTex = this._device.createTexture( {
			width: 32, height: 32, format: 'rgba16float', usage, bindless: true,
			label: `${this.id}_MultiScatterLUT`,
		} );
		this._skyViewTex = this._device.createTexture( {
			width: 192, height: 108, format: 'rgba16float', usage, bindless: true,
			label: `${this.id}_SkyViewLUT`,
		} );
		this._envCubeTex = this._device.createTexture( {
			width: 128, height: 128, format: 'rgba16float', mipLevelCount: 6,
			arrayLayers: 6, isCube: true, usage, bindless: true,
			label: `${this.id}_EnvironmentCube`,
		} );
		this.environmentTexture.gpuResource = this._skyViewTex;
		this.environmentTexture.gpuEnvironmentResource = this._envCubeTex;

	}

	_ensureOutput( width, height ) {

		if ( this._outputTex && this._width === width && this._height === height ) return this._outputTex;
		if ( this._outputTex?.handle ) this._device?.destroy( this._outputTex );
		this._outputTex = this._device.createTexture( {
			width, height, format: 'rgba16float',
			usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED | TextureUsage.STORAGE,
			bindless: true, label: `${this.id}_SkyColor`,
		} );
		this._width = width;
		this._height = height;
		return this._outputTex;

	}

	_computeSignature() {

		return [
			this.sunElevation.toFixed( 3 ),
			this.sunAzimuth.toFixed( 3 ),
			this.turbidity.toFixed( 3 ),
			this.ozoneScale.toFixed( 3 ),
			this.cameraAltitudeKm.toFixed( 3 ),
			this.sunIlluminance.toFixed( 3 ),
			this.groundAlbedo.map( ( v ) => Number( v ).toFixed( 3 ) ).join( ',' ),
		].join( ':' );

	}

	_packCommonConstants( words, floats ) {

		const dir = this.getSunDirection();
		floats[ 8 ] = dir[ 0 ];
		floats[ 9 ] = dir[ 1 ];
		floats[ 10 ] = dir[ 2 ];
		floats[ 11 ] = this.sunIlluminance;
		floats[ 12 ] = this.turbidity;
		floats[ 13 ] = this.ozoneScale;
		floats[ 14 ] = this.cameraAltitudeKm;
		floats[ 15 ] = this.sunAngularRadius;
		floats[ 16 ] = this.groundAlbedo[ 0 ];
		floats[ 17 ] = this.groundAlbedo[ 1 ];
		floats[ 18 ] = this.groundAlbedo[ 2 ];
		floats[ 19 ] = this.solarDiscScale;
		void words;

	}

	_recordLutRefresh( encoder ) {

		const d = this._device;
		const words = new Uint32Array( 40 );
		const floats = new Float32Array( words.buffer );
		this._packCommonConstants( words, floats );

		// 1. Transmittance LUT (256x64)
		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this._transTex,
			stateBefore: ResourceState.SHADER_READ_NON_PIXEL, stateAfter: ResourceState.UNORDERED_ACCESS,
		} ] );
		words[ 0 ] = d.getDescriptorIndex( this._transTex, 'uav' );
		this._transPass.record( encoder, { workgroups: [ 32, 8, 1 ], constants: words, explicitSync: true } );
		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this._transTex,
			stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
		}, {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this._msTex,
			stateBefore: ResourceState.SHADER_READ_NON_PIXEL, stateAfter: ResourceState.UNORDERED_ACCESS,
		} ] );

		// 2. Multi-Scattering LUT (32x32)
		words[ 0 ] = d.getDescriptorIndex( this._transTex, 'srv' );
		words[ 1 ] = d.getDescriptorIndex( this._msTex, 'uav' );
		this._msPass.record( encoder, { workgroups: [ 4, 4, 1 ], constants: words, explicitSync: true } );
		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this._msTex,
			stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
		}, {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this._skyViewTex,
			stateBefore: ResourceState.SHADER_READ_NON_PIXEL, stateAfter: ResourceState.UNORDERED_ACCESS,
		} ] );

		// 3. Sky-View LUT (192x108)
		words[ 1 ] = d.getDescriptorIndex( this._msTex, 'srv' );
		words[ 2 ] = d.getDescriptorIndex( this._skyViewTex, 'uav' );
		this._skyViewPass.record( encoder, { workgroups: [ 24, 14, 1 ], constants: words, explicitSync: true } );
		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this._skyViewTex,
			stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
		}, {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this._envCubeTex,
			stateBefore: ResourceState.SHADER_READ_NON_PIXEL, stateAfter: ResourceState.UNORDERED_ACCESS,
		} ] );

		// 4. Prefilter 6-mip 128x128x6 Environment TextureCube
		words[ 2 ] = d.getDescriptorIndex( this._skyViewTex, 'srv' );
		for ( let level = 0, faceSize = 128; level < 6; level ++, faceSize = Math.max( 1, faceSize >> 1 ) ) {

			const cubeWords = words.slice();
			cubeWords[ 3 ] = d.getDescriptorIndex( this._envCubeTex, 'uav', level );
			cubeWords[ 6 ] = faceSize;
			cubeWords[ 7 ] = level;
			this._cubePass.record( encoder, {
				workgroups: [ Math.ceil( faceSize / 8 ), Math.ceil( faceSize / 8 ), 6 ],
				constants: cubeWords, explicitSync: true,
			} );

		}

		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this._envCubeTex,
			stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_ALL,
		} ] );
		this.environmentTexture.version = ( this.environmentTexture.version ?? 0 ) + 1;
		this.lutUpdateCount ++;

	}

	/**
	 * Synchronizes sun light transmittance and binds the prefiltered sky environment prior to uniform packing.
	 * @param {import('@casimir-gpu/three').RenderGraphContext} context - Pre-render frame context.
	 * @returns {void}
	 */
	beforeRender( context ) {

		if ( ! this.enabled ) return;
		this.syncSunLight();
		if ( this.bindEnvironment && context?.scene && this._envCubeTex?.handle ) {

			context.scene.environment = this.environmentTexture;

		}

	}

	/**
	 * Conditionally updates atmosphere LUTs on parameter changes and composites the physical sky background.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - Frame render context.
	 * @returns {this} This pass.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled || ! this._compositePass?._compiled ) return this;
		const state = context.renderState;
		const gBuffer = context.gBuffer || state?.gBuffer;
		const input = state?.colorTarget;
		if ( ! input?.handle || ! gBuffer?.depth?.handle ) return this;

		const sig = this._computeSignature();
		if ( sig !== this._lastLutSignature ) {

			this.syncSunLight();
			this._recordLutRefresh( encoder );
			this._lastLutSignature = sig;

		}

		const width = input.width || context.viewport?.width || 1;
		const height = input.height || context.viewport?.height || 1;
		const outTex = this._ensureOutput( width, height );

		const camera = context.camera;
		const reversedZ = ( context.renderer || this._renderer )?.reversedDepthBuffer !== false;
		if ( camera?.projectionMatrix && camera?.matrixWorldInverse ) {

			_clipProj.copy( camera.projectionMatrix );
			const c = _clipProj.elements;
			for ( let col = 0; col < 4; col ++ ) {

				const z = col * 4 + 2, w = col * 4 + 3;
				c[ z ] = reversedZ ? 0.5 * ( c[ w ] - c[ z ] ) : 0.5 * ( c[ z ] + c[ w ] );

			}

			_invViewProj.multiplyMatrices( _clipProj, camera.matrixWorldInverse ).invert();

		} else {

			_invViewProj.identity();

		}

		const words = new Uint32Array( 40 );
		const floats = new Float32Array( words.buffer );
		this._packCommonConstants( words, floats );
		words[ 0 ] = this._device.getDescriptorIndex( this._transTex, 'srv' );
		words[ 1 ] = this._device.getDescriptorIndex( this._msTex, 'srv' );
		words[ 2 ] = this._device.getDescriptorIndex( this._skyViewTex, 'srv' );
		words[ 3 ] = this._device.getDescriptorIndex( gBuffer.depth, 'srv' );
		words[ 4 ] = this._device.getDescriptorIndex( input, 'srv' );
		words[ 5 ] = this._device.getDescriptorIndex( outTex, 'uav' );
		words[ 6 ] = width;
		words[ 7 ] = height;

		const camPos = camera?.position;
		floats[ 20 ] = Number( camPos?.x || 0 );
		floats[ 21 ] = Number( camPos?.y || 0 );
		floats[ 22 ] = Number( camPos?.z || 0 );
		floats[ 23 ] = reversedZ ? 1.0 : 0.0;
		floats.set( _invViewProj.elements, 24 );

		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: outTex,
			stateBefore: ResourceState.SHADER_READ_NON_PIXEL, stateAfter: ResourceState.UNORDERED_ACCESS,
		} ] );
		this._compositePass.record( encoder, {
			workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
			constants: words, explicitSync: true,
		} );
		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: outTex,
			stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
		} ] );

		state.colorTarget = outTex;
		return this;

	}

	/**
	 * Destroys persistent LUTs, prefiltered cubemap, output target, and compute pipelines.
	 * @returns {void}
	 */
	dispose() {

		for ( const tex of [ this._transTex, this._msTex, this._skyViewTex, this._envCubeTex, this._outputTex ] ) {

			if ( tex?.handle ) this._device?.destroy( tex );

		}

		this._transTex = this._msTex = this._skyViewTex = this._envCubeTex = this._outputTex = null;
		this.environmentTexture.gpuResource = null;
		this.environmentTexture.gpuEnvironmentResource = null;
		this._transPass?.dispose();
		this._msPass?.dispose();
		this._skyViewPass?.dispose();
		this._cubePass?.dispose();
		this._compositePass?.dispose();
		this._transPass = this._msPass = this._skyViewPass = this._cubePass = this._compositePass = null;
		if ( this._registered && this._renderer?.renderGraph ) {

			try {

				this._renderer.renderGraph.removePass( this.id );

			} catch {}

		}

		this._registered = false;

	}

}
