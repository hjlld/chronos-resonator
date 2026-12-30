import {
	BarrierKind, BarrierResourceKind, BufferUsage, GpuTextureFormat, ResourceState, TextureUsage,
} from '@casimir-gpu/gpu';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import { environmentInfo } from '../../src/internal/renderer/NativeRendererDraw.mjs';
import { buildRTShader } from './RTShaderLibrary.mjs';

function bindless( device, resource, view ) {

	return resource?.handle ? device.getDescriptorIndex( resource, view ) : 0;

}

/** Shared base for DXR 1.1 ray-generation passes with history, reservoirs, and configurable filters. */
export class RTPassBase {

	/**
		* Creates a ray-tracing pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/RTPassBase').RTPassBase>[0]} [options] - Dimensions, output, bias, radii, sampling, history, and tone-mapping settings.
		* @param {string} [mode='shadow'] - Pass behavior such as shadow, reflection, AO, ReSTIR, GI, or denoise.
		*/
	constructor( options = {}, mode = 'shadow' ) {

		this.id = options.id || options.name || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.mode = mode;
		this._passKind = mode;
		this.needsGBuffer = options.needsGBuffer !== false;
		this.isRenderPass = true;
		this.isRayTracingPass = true;
		this.width = options.width ?
			Math.max( 1, Math.trunc( Number( options.width ) ) ) : 0;
		this.height = options.height ?
			Math.max( 1, Math.trunc( Number( options.height ) ) ) : 0;
		this.resolutionScale = Math.max( 0.25, Math.min( 1, Number( options.resolutionScale ?? 1 ) ) );
		this.asyncCompute = options.asyncCompute === true;
		this._autoSize = ! this.width || ! this.height;
		this.output = options.output || null;
		this.bias = Number( options.bias ?? 0.002 );
		this.lightRadius = Number( options.lightRadius ?? 0.02 );
		this.maxRoughness = Number( options.maxRoughness ?? 0.65 );
		this.radius = Number( options.radius ?? 1.5 );
		this.intensity = Number( options.intensity ?? 1 );
		this.temporalBlend = Number( options.temporalBlend ?? 0.72 );
		this.maxDistance = Number( options.maxDistance ?? 20 );
		this.maxBounces = Math.max( 1, Math.trunc( Number( options.maxBounces ) || 3 ) );
		this.fireflyClamp = Number( options.fireflyClamp ?? 8 );
		this.toneMap = options.toneMap !== false;
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'TransparentForwardPass' ];
		this._device = null;
		this._renderer = null;
		this._compiled = null;
		this._output = null;
		this._history = null;
		this._historyValid = false;
		this._signature = '';
		this._frame = 0;
		this.sampleCount = 0;
		this._sampleIndex = 0;
		this.outputResource = null;
		this._reservoirs = null;
		this._reservoirIndex = 0;

	}

	/**
		* Compiles the ray-tracing compute shader and allocates output textures.
		* @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native graphics device.
		* @param {import('@casimir-gpu/three').NativeRenderer} renderer - Active renderer.
		* @returns {Promise<this>} Compiled pass.
		* @throws {Error} When pipeline creation fails.
		*/
	async compile( device, renderer ) {

		if ( this._compiled?.device === device ) return this;
		this._device = device;
		this._renderer = renderer;
		this.width = this.width || Math.max( 1, Math.round( ( renderer.renderWidth || renderer.viewport.width ) * this.resolutionScale ) );
		this.height = this.height || Math.max( 1, Math.round( ( renderer.renderHeight || renderer.viewport.height ) * this.resolutionScale ) );
		const shader = device.createShaderModule( {
			source: this._shaderSource?.() || buildRTShader( this._passKind ),
			stage: 'compute',
			entryPoint: 'Main', target: 'cs_6_6',
		} );
		await waitShaderDiagnostic( device, shader, this.name );
		const pipeline = device.createComputePipeline( { shader, bindless: true } );
		await waitNextFrame( device );
		if ( ! pipeline?.handle ) throw new Error( `${this.name} pipeline creation failed` );
		this._compiled = { device, shader, pipeline };
		this._ensureOutputs();
		return this;

	}

	_createTexture() {

		return this._device.createTexture( {
			width: this.width, height: this.height,
			format: GpuTextureFormat.RGBA16_FLOAT, bindless: true,
			usage: TextureUsage.STORAGE | TextureUsage.SAMPLED | TextureUsage.COPY_DST,
			label: `${this.name} output`,
		} );

	}

	_ensureOutputs() {

		if ( this.output?.handle ) this._output = this.output;
		else if ( ! this._output ) this._output = this._createTexture();
		if ( ! this._output?.handle ) throw new Error( `${this.name} output allocation failed` );
		this.outputResource = this._output;
		if ( this._passKind !== 'denoise' && ! this._history )
			this._history = this._createTexture();

	}

	_ensureReservoirs( stride ) {

		this._reservoirStride = stride;
		const bytes = this.width * this.height * stride;
		if ( this._reservoirs?.[ 0 ]?.sizeBytes === bytes ) return;
		this._disposeReservoirs();
		this._reservoirs = [ 0, 1 ].map( () => this._device.createBuffer( {
			sizeBytes: bytes,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			structureStride: stride,
			bindless: true,
			label: `${this.name} reservoir`,
		} ) );
		if ( this._reservoirs.some( ( buffer ) => ! buffer?.handle ) ) {

			throw new Error( `${this.name} reservoir allocation failed` );

		}

		this._reservoirIndex = 0;

	}

	_retireResource( resource ) {

		if ( ! resource?.handle ) return;
		if ( Array.isArray( this._renderer?._retiredTargets ) ) {

			this._renderer._retiredTargets.push( {
				resource,
				afterFrame: ( this._renderer.info?.render?.frame ?? 0 ) + 2,
			} );

		} else {

			this._device?.destroy( resource );

		}

	}

	_disposeReservoirs( defer = false ) {

		for ( const buffer of this._reservoirs || [] ) {

			if ( buffer?.handle ) {

				if ( defer ) this._retireResource( buffer );
				else this._device.destroy( buffer );

			}

		}

		this._reservoirs = null;

	}

	_configuration() {

		if ( this._passKind === 'shadow' )
			return [ this.lightRadius, this.bias, 0, 0 ];
		if ( this._passKind === 'reflection' )
			return [ this.maxRoughness, this.bias, 0, 0 ];
		if ( this._passKind === 'ao' )
			return [ this.radius, this.bias, this.intensity,
				this.temporalBlend ];
		if ( this._passKind === 'di' ) return [ 1, this.bias, this.maxDistance,
			this.temporalBlend ];
		if ( this._passKind === 'gi' ) return [ 1, this.bias, this.maxDistance,
			this.temporalBlend ];
		if ( this._passKind === 'denoise' ) return [ this.filterStep ?? 1, this.bias,
			this.depthWeight ?? 12, this.normalPower ?? 8 ];
		return [ this.maxBounces, this.bias, this.fireflyClamp,
			Math.max( 1, this.sampleCount ) ];

	}

	_sceneSignature( context, acceleration, table ) {

		// AO and ReSTIR GI reproject their history through motion vectors, so a
		// camera orbit must not discard the accumulated signal. Accumulation-based
		// path tracing still resets whenever the camera changes.
		const reprojected = this._passKind === 'ao' || this._passKind === 'gi';
		const camera = reprojected ? [] : context.camera?.matrixWorld?.elements || [];
		return `${acceleration?.tlas?.handle || 0}|${table.signature}|` +
		`${Array.from( camera ).join( ',' )}|${context.lights?.count || 0}|` +
		`${context.lights?.srvIndex || 0}`;

	}

	_inputIndices( context ) {

		const upstream = this._filterInput?.outputResource ||
		context.denoiseInput?.outputResource ||
		this._activeInputPass?.outputResource ||
		this.inputPass?.outputResource || null;
		const side = context.denoiseGuide?.outputResource ||
		this.guidePass?.outputResource || null;
		return [ bindless( this._device, upstream, 'srv' ),
			bindless( this._device, side || upstream, 'srv' ) ];

	}

	/**
		* Records a ray-tracing or denoising dispatch.
		* @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
		* @param {import('@casimir-gpu/three').PassRecordContext | undefined} [context] - Frame scene, lights, camera, and guide resources.
		* @returns {this|undefined} This pass when enabled.
		* @throws {Error} When compilation or the G-buffer is unavailable.
		*/
	record( encoder, context = {} ) {

		if ( this.enabled === false ) return this;
		if ( ! this._compiled ) throw new Error( `${this.name} must be compiled first` );
		const renderer = this._renderer;
		const fullWidth = renderer.renderWidth || renderer.viewport.width;
		const fullHeight = renderer.renderHeight || renderer.viewport.height;
		const width = Math.max( 1, Math.round( fullWidth * this.resolutionScale ) );
		const height = Math.max( 1, Math.round( fullHeight * this.resolutionScale ) );
		if ( this._autoSize && renderer?.viewport &&
			( this.width !== width || this.height !== height ) ) {

			this.width = width;
			this.height = height;
			if ( ! this.output?.handle ) {

				this._retireResource( this._output );
				this._output = null;

			}

			this._retireResource( this._history );
			this._history = null;
			this._historyValid = false;
			this._disposeReservoirs( true );
			this.outputResource = null;
			if ( this._reservoirStride ) this._ensureReservoirs( this._reservoirStride );

		}

		const gBuffer = renderer.gBuffer;
		if ( ! gBuffer ) throw new Error( `${this.name} requires the on-demand G-Buffer` );
		const acceleration = renderer.accelerationStructures.get( context.scene );
		const table = renderer.gBufferPipeline.table;
		if ( ! acceleration?.tlas || ! table?.buffer ) {

			throw new Error( `${this.name} has no ray tracing scene table` );

		}

		this._ensureOutputs();
		const signature = this._sceneSignature( context, acceleration, table );
		const changed = signature !== this._signature;
		if ( changed ) {

			this.sampleCount = 0;
			this._historyValid = false;
			this._signature = signature;

		}

		this._frame ++;
		const jitter = renderer.gBufferPipeline?._jitter || [ 0, 0 ];
		const jitterActive = Math.abs( jitter[ 0 ] ) > 1.0e-6 || Math.abs( jitter[ 1 ] ) > 1.0e-6;
		const temporalJitterActive = jitterActive && renderer.renderGraph?.passes?.some( ( entry ) =>
			entry.enabled && entry.pass?.enabled !== false &&
			( entry.pass?.isTemporalUpscaler === true || entry.pass?.isTemporalDenoiser === true ) );
		if ( this._passKind === 'path' && this.accumulation === 'none' ) this.sampleCount = 1;
		else if ( this._passKind === 'path' ) this.sampleCount = changed ? 1 : this.sampleCount + 1;
		else this.sampleCount = changed ? 1 : this.sampleCount + 1;
		const constants = new Uint32Array( 64 );
		const floats = new Float32Array( constants.buffer );
		const previous = this._historyValid ? this._history : null;
		const input = this._inputIndices( context );
		constants[ 0 ] = acceleration.srvIndex;
		constants[ 1 ] = table.srvIndex;
		constants[ 2 ] = bindless( this._device, gBuffer.depth, 'srv' );
		constants[ 3 ] = bindless( this._device, gBuffer.normalRoughness, 'srv' );
		constants[ 4 ] = bindless( this._device, gBuffer.albedoMetallic, 'srv' );
		constants[ 5 ] = bindless( this._device, gBuffer.motionVectors, 'srv' );
		constants[ 6 ] = bindless( this._device, this._output, 'uav' );
		constants[ 7 ] = context.lights?.srvIndex || 0;
		const reservoirs = this._reservoirs;
		const reservoirPrevious = reservoirs
			? reservoirs[ this._reservoirIndex ] : null;
		const reservoirCurrent = reservoirs
			? reservoirs[ 1 - this._reservoirIndex ] : null;
		constants[ 8 ] = reservoirs
			? bindless( this._device, reservoirPrevious, 'srv' )
			: bindless( this._device, previous, 'srv' );
		const takeoverTarget = this._passKind === 'path' && this.takeover !== false
			? ( this.outputTarget || context.renderState?.colorTarget || context.frameTarget )
			: null;
		if ( this._passKind === 'denoise' ) {

			constants[ 4 ] = input[ 0 ] || constants[ 4 ];
			constants[ 5 ] = input[ 1 ] || constants[ 5 ];

		} else if ( reservoirs ) {

			constants[ 9 ] = bindless( this._device, reservoirCurrent, 'uav' );

		} else {

			if ( takeoverTarget ) {

				constants[ 9 ] = bindless( this._device, takeoverTarget, 'uav' );

			}

			// g1.y stays bound to the RG16_FLOAT motion-vector guide so AO and
			// ReSTIR GI can reproject history. Previous radiance/reservoir data
			// lives in g2.x (constants[8]).

		}

		constants[ 10 ] = this.width;
		constants[ 11 ] = this.height;
		constants[ 12 ] = context.lights?.count || 0;
		constants[ 13 ] = this._passKind === 'shadow'
			? Math.max( 1, Math.min( 8, this.samplesPerPixel || 1 ) )
			: ( this._passKind === 'path' && temporalJitterActive ? 1 : this.sampleCount );
		const pathExtraFlags = this._passKind === 'path'
			? ( ( this.primaryVisibility === 'gbuffer' ? 0x10 : 0 ) |
				( this.accumulation === 'none' ? 0x20 : 0 ) |
				( this.useWorldRadianceCache === true ? 0x40 : 0 ) |
				( ( Math.max( 1, Math.min( 32, Math.trunc( Number( this.lightCandidates ) || 8 ) ) ) & 0x3f ) << 8 ) |
				( ( ( Number( this._activeEmissiveSrv ) || 0 ) & 0xffff ) << 16 ) ) >>> 0
			: 0;
		constants[ 14 ] = reservoirs
			? ( this._historyValid ? 1 : 0 )
			: ( this._passKind === 'path'
				? ( ( Math.max( 1, Math.min( 8, this.samplesPerFrame || 1 ) ) |
			( this.toneMap !== false ? 8 : 0 ) ) | pathExtraFlags ) >>> 0
				: ( Number.isInteger( this.lightIndex ) && this.lightIndex >= 0
					? this.lightIndex : 0xffffffff ) );
		constants[ 15 ] = this._frame;
		floats.set( this._configuration(), 16 );
		const environment = context.scene?.environment;
		const environmentAvailable = ( this._passKind === 'reflection' ||
			this._passKind === 'gi' || this._passKind === 'path' ) && environment?.isTexture === true;
		const env = environmentAvailable ? environmentInfo( renderer, environment ) : { index: 0xffffffff, isCube: false };
		constants[ 21 ] = environmentAvailable ? env.index : 0xffffffff;
		floats[ 20 ] = environmentAvailable
			? Math.max( 0, Number( context.scene?.environmentIntensity ?? 1 ) || 0 )
			: 0;
		const allOpaque = ! acceleration.instances?.some( ( instance ) =>
			( ( instance.flags & 1 ) !== 0 ) || instance.blasRecord?.descriptor?.opaque === false );
		const splitActive = renderer._needsSplitLighting?.() === true;
		const reversedZ = renderer?.reversedDepthBuffer !== false;
		const spp = Math.max( 1, Math.min( 8, Math.trunc( this.samplesPerPixel || 1 ) ) );
		const worldLightGrid = this.worldLightGrid || context.renderState?.worldLightGrid || renderer._worldLightGrid;
		const lightGridSrv = worldLightGrid?.enabled && worldLightGrid.gridSrvIndex > 0
			? ( worldLightGrid.gridSrvIndex & 0xffff ) : 0;
		constants[ 22 ] = ( ( allOpaque ? 1 : 0 ) | ( env.isCube ? 2 : 0 ) | ( splitActive ? 4 : 0 ) |
			( reversedZ ? 8 : 0 ) | ( spp << 8 ) | ( lightGridSrv << 16 ) ) >>> 0;
		const gW = gBuffer.depth?.width || fullWidth;
		const gH = gBuffer.depth?.height || fullHeight;
		constants[ 23 ] = ( gW & 0xffff ) | ( ( gH & 0xffff ) << 16 );
		if ( this._passKind === 'denoise' ) {

			// The compact filter shader reads its source from g1.x (albedo slot)
			// and its noisy/guide channel from g1.y (motion slot).
			constants[ 3 ] = bindless( this._device, gBuffer.normalRoughness, 'srv' );
			constants[ 2 ] = bindless( this._device, gBuffer.depth, 'srv' );

		}

		if ( context.camera && renderer.gBufferPipeline ) {

			floats.set( renderer.gBufferPipeline._viewProjectionInverse ||
			renderer.gBufferPipeline._lastInverse || new Float32Array( 16 ), 24 );
			floats.set( context.previousViewProj || renderer.gBufferPipeline._previousViewProj ||
			new Float32Array( 16 ), 40 );
			if ( renderer.gBufferPipeline._cameraPosition ) {

				floats.set( renderer.gBufferPipeline._cameraPosition, 56 );

			}

			floats[ 60 ] = jitter[ 0 ];
			floats[ 61 ] = jitter[ 1 ];

		}

		const sharc = context.renderState?.worldRadianceCache || renderer._worldRadianceCache;
		const excludedLight = Number.isInteger( this.excludeLightIndex ) && this.excludeLightIndex >= 0
			? ( this.excludeLightIndex + 1 ) & 0xffff : 0;
		if ( sharc?.enabled && sharc.keysUavIndex > 0 && sharc.accumUavIndex > 0 && sharc.resolvedSrvIndex > 0 ) {

			constants[ 59 ] = ( ( sharc.keysUavIndex & 0xffff ) | ( ( sharc.accumUavIndex & 0xffff ) << 16 ) ) >>> 0;
			constants[ 62 ] = ( ( sharc.resolvedSrvIndex & 0xffff ) | ( excludedLight << 16 ) ) >>> 0;
			floats[ 63 ] = sharc.baseCellSize;

		} else {

			constants[ 59 ] = 0;
			constants[ 62 ] = ( excludedLight << 16 ) >>> 0;
			floats[ 63 ] = 0;

		}

		const barriers = [
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.depth,
				stateBefore: ResourceState.DEPTH_WRITE, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.normalRoughness,
				stateBefore: ResourceState.RENDER_TARGET, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._output,
				stateBefore: ResourceState.SHADER_READ_NON_PIXEL, stateAfter: ResourceState.UNORDERED_ACCESS,
			},
		];
		if ( gBuffer.albedoMetallic?.handle ) {

			barriers.push( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.albedoMetallic,
				stateBefore: ResourceState.RENDER_TARGET, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			} );

		}

		if ( gBuffer.motionVectors?.handle ) {

			barriers.push( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.motionVectors,
				stateBefore: ResourceState.RENDER_TARGET, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			} );

		}

		if ( previous?.handle ) {

			barriers.push( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: previous,
				stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			} );

		}

		if ( takeoverTarget?.handle ) {

			barriers.push( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: takeoverTarget,
				stateBefore: ResourceState.RENDER_TARGET, stateAfter: ResourceState.UNORDERED_ACCESS,
			} );

		}

		if ( this._passKind === 'denoise' ) {

			const upstream = this._filterInput?.outputResource ||
				context.denoiseInput?.outputResource ||
				this._activeInputPass?.outputResource ||
				this.inputPass?.outputResource || null;
			if ( upstream?.handle ) {

				barriers.push( {
					kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: upstream,
					stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
				} );

			}

		}

		const useAsync = this.asyncCompute && this._passKind !== 'denoise' &&
			typeof encoder.dispatchAsyncCompute === 'function';
		encoder.barrier?.( barriers, useAsync ? { queue: 'compute' } : undefined );
		const dispatchDesc = {
			pipeline: this._compiled.pipeline,
			workgroups: [ Math.ceil( this.width / 8 ), Math.ceil( this.height / 8 ), 1 ],
			constants,
			explicitSync: true,
		};
		if ( useAsync ) encoder.dispatchAsyncCompute( dispatchDesc );
		else encoder.dispatchCompute( dispatchDesc );
		this.lastConstants = constants;
		if ( reservoirs ) this._reservoirIndex = 1 - this._reservoirIndex;
		if ( this._passKind === 'denoise' ) return this;
		const written = this._output;
		if ( this._history ) {

			const swap = written;
			this._output = this._history;
			this._history = swap;
			this.outputResource = written;

		}

		this._historyValid = true;
		this._sampleIndex ++;
		this.lastRecord = { sampleCount: this.sampleCount, reset: changed };
		return this;

	}

	/** Releases compiled shaders, pipelines, textures, history, and reservoirs. */
	dispose() {

		if ( ! this._device ) return;
		if ( this._compiled ) {

			if ( this._compiled.pipeline ) this._device.destroy( this._compiled.pipeline );
			if ( this._compiled.shader ) this._device.destroy( this._compiled.shader );
			for ( const shader of Object.values( this._compiled.shaders || {} ) ) {

				this._device.destroy( shader );

			}

		}

		if ( ! this.output?.handle ) this._output?.handle && this._device.destroy( this._output );
		this._history?.handle && this._device.destroy( this._history );
		this._disposeReservoirs();
		this._compiled = null; this._output = null; this._history = null;
		this.outputResource = null;

	}

}
