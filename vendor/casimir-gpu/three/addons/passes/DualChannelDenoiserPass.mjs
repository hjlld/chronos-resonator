import {
	BarrierKind,
	BarrierResourceKind,
	GpuTextureFormat,
	ResourceState,
	TextureUsage,
} from '@casimir-gpu/gpu';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import {
	DUAL_CHANNEL_SPATIAL_HLSL,
	DUAL_CHANNEL_TEMPORAL_HLSL,
} from './DualChannelDenoiserShader.mjs';

function srvIndex( device, resource ) {

	return resource?.handle ? device.getDescriptorIndex( resource, 'srv' ) : 0;

}

function uavIndex( device, resource ) {

	return resource?.handle ? device.getDescriptorIndex( resource, 'uav' ) : 0;

}

/**
 * NRD ReBLUR-inspired dual-channel spatiotemporal denoiser filtering demodulated
 * Diffuse GI, Specular Reflections (with Virtual Hit-Point Reprojection), and
 * Contact-Hardening Shadows simultaneously without single-channel short-circuiting.
 * Automatically skips spatial blur kernels when DLSS Ray Reconstruction is active.
 */
export class DualChannelDenoiserPass {

	/**
	 * Creates a DualChannelDenoiserPass.
	 * @param {import('@casimir-gpu/three/addons/passes/DualChannelDenoiserPass').DualChannelDenoiserPassOptions} [options] - Input passes, iteration count, and temporal clamp options.
	 */
	constructor( options = {} ) {

		this.type = 'DualChannelDenoiserPass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.isRenderPass = true;
		this.isTemporalDenoiser = true;
		this.needsGBuffer = true;
		this.iterations = Math.max( 0, Math.min( 5, Math.trunc( Number( options.iterations ?? 4 ) ) ) );
		this.diffuseMaxFrames = Math.max( 4, Number( options.diffuseMaxFrames ?? 24 ) );
		this.specularMaxFrames = Math.max( 4, Number( options.specularMaxFrames ?? 16 ) );
		this.colorBoxSigma = Math.max( 0.75, Number( options.colorBoxSigma ?? 1.75 ) );
		this.phiColorScale = Math.max( 0.5, Number( options.phiColorScale ?? 3.2 ) );
		this.phiDepthScale = Math.max( 2.0, Number( options.phiDepthScale ?? 16.0 ) );
		this.normalPower = Math.max( 4.0, Number( options.normalPower ?? 32.0 ) );
		this.bypassSpatialWhenDlssRr = options.bypassSpatialWhenDlssRr !== false;

		this.diffusePass = options.diffusePass || options.restirGiPass || null;
		this.specularPass = options.specularPass || options.reflectionPass || null;
		this.shadowPass = options.shadowPass || null;
		this.bentNormalPass = options.bentNormalPass || null;

		const deps = new Set( Array.isArray( options.dependencies )
			? options.dependencies : [ 'OpaqueForwardPass' ] );
		for ( const p of [ this.diffusePass, this.specularPass, this.shadowPass, this.bentNormalPass ] ) {

			if ( p && ( p.id || p.name || p.type ) ) deps.add( p.id || p.name || p.type );

		}

		this.dependencies = [ ...deps ];

		this.diffuseOutput = null;
		this.specularOutput = null;
		this.shadowOutput = null;
		this.outputResource = null;

		this._device = null;
		this._renderer = null;
		this._temporalShader = null;
		this._spatialShader = null;
		this._temporalPso = null;
		this._spatialPso = null;
		this._width = 0;
		this._height = 0;
		this._historyValid = false;
		this._diffHistory = null;
		this._specHistory = null;
		this._shadHistory = null;
		this._moments = [ null, null ];
		this._momentSlot = 0;
		this._diffPing = [ null, null ];
		this._specPing = [ null, null ];
		this._shadPing = [ null, null ];
		this._temporalConsts = new Uint32Array( 64 );
		this._temporalFloats = new Float32Array( this._temporalConsts.buffer );
		this._spatialConsts = new Uint32Array( 36 );
		this._spatialFloats = new Float32Array( this._spatialConsts.buffer );

	}

	/**
	 * Resets accumulated temporal history on scene cuts or lighting regime changes.
	 * @returns {this} This pass instance.
	 */
	resetHistory() {

		this._historyValid = false;
		return this;

	}

	/**
	 * Compiles temporal accumulation and multi-channel spatial ATrous compute pipelines.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('@casimir-gpu/three').NativeRenderer} renderer - Active renderer.
	 * @returns {Promise<this>} Compiled denoiser pass.
	 */
	async compile( device, renderer ) {

		if ( this._temporalPso && this._device === device ) return this;
		this._device = device;
		this._renderer = renderer;

		this._temporalShader = device.createShaderModule( {
			source: DUAL_CHANNEL_TEMPORAL_HLSL, stage: 'compute', entryPoint: 'TemporalDualCS', target: 'cs_6_6',
		} );
		await waitShaderDiagnostic( device, this._temporalShader, `${this.name} TemporalDualCS` );
		this._temporalPso = device.createComputePipeline( { shader: this._temporalShader, bindless: true } );

		this._spatialShader = device.createShaderModule( {
			source: DUAL_CHANNEL_SPATIAL_HLSL, stage: 'compute', entryPoint: 'SpatialATrousDualCS', target: 'cs_6_6',
		} );
		await waitShaderDiagnostic( device, this._spatialShader, `${this.name} SpatialATrousDualCS` );
		this._spatialPso = device.createComputePipeline( { shader: this._spatialShader, bindless: true } );

		if ( ! this._temporalPso?.handle || ! this._spatialPso?.handle ) {

			throw new Error( `${this.name} pipeline creation failed` );

		}

		await waitNextFrame( device );
		return this;

	}

	_retire( resource ) {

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

	_ensureTargets( width, height ) {

		if ( this._width === width && this._height === height && this._diffPing[ 0 ]?.handle ) return;
		const tex = ( label ) => this._device.createTexture( {
			width, height, format: GpuTextureFormat.RGBA16_FLOAT, bindless: true,
			usage: TextureUsage.STORAGE | TextureUsage.SAMPLED | TextureUsage.COPY_DST,
			label: `${this.name} ${label}`,
		} );

		for ( const old of [
			this._diffHistory, this._specHistory, this._shadHistory,
			...this._moments, ...this._diffPing, ...this._specPing, ...this._shadPing,
		] ) this._retire( old );

		this._diffHistory = tex( 'DiffHistory' );
		this._specHistory = tex( 'SpecHistory' );
		this._shadHistory = tex( 'ShadHistory' );
		this._moments = [ tex( 'Moments0' ), tex( 'Moments1' ) ];
		this._diffPing = [ tex( 'DiffPing0' ), tex( 'DiffPing1' ) ];
		this._specPing = [ tex( 'SpecPing0' ), tex( 'SpecPing1' ) ];
		this._shadPing = [ tex( 'ShadPing0' ), tex( 'ShadPing1' ) ];
		this._width = width;
		this._height = height;
		this._historyValid = false;
		this._momentSlot = 0;

	}

	_discoverPasses( graph ) {

		const declarations = graph?.passes || [];
		const find = ( typeName ) => declarations.find( ( e ) =>
			e.enabled !== false && e.pass?.enabled !== false && e.pass?.type === typeName )?.pass || null;
		const live = ( p, fallbackType ) => ( p && p.enabled !== false ? p : find( fallbackType ) );
		return {
			diffuse: live( this.diffusePass, 'ReSTIRGIPass' ),
			specular: live( this.specularPass, 'DXRReflectionPass' ),
			shadow: live( this.shadowPass, 'DXRShadowPass' ),
			bentNormal: live( this.bentNormalPass, 'ScreenSpaceBentNormalPass' ),
			dlssRr: declarations.some( ( e ) =>
				e.enabled !== false && e.pass?.enabled !== false &&
				e.pass?.type === 'DLSS' && e.pass?.rayReconstruction === true ),
		};

	}

	/**
	 * Records dual-channel temporal accumulation and multi-round spatial ATrous filtering.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - Frame render context.
	 * @returns {this} This pass instance.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled ) return this;
		if ( ! this._temporalPso ) throw new Error( `${this.name} must be compiled before recording` );
		const renderer = context.renderer || this._renderer;
		const gBuffer = context.gBuffer || renderer?.gBuffer;
		if ( ! gBuffer?.depth?.handle || ! gBuffer?.normalRoughness?.handle ) return this;

		const active = this._discoverPasses( context.graph || renderer.renderGraph );
		const rawDiff = active.diffuse?.outputResource || null;
		const rawSpec = active.specular?.outputResource || null;
		const rawShad = active.shadow?.outputResource || null;
		const contactTex = context.renderState?.microLighting?.contactGiShadow ||
			active.bentNormal?.contactResource || null;

		const channelMask = ( rawDiff?.handle ? 1 : 0 ) |
			( rawSpec?.handle ? 2 : 0 ) |
			( ( rawShad?.handle || contactTex?.handle ) ? 4 : 0 );
		if ( channelMask === 0 ) return this;

		const gW = gBuffer.depth.width || renderer.renderWidth || renderer.viewport.width;
		const gH = gBuffer.depth.height || renderer.renderHeight || renderer.viewport.height;
		const width = renderer.renderWidth || gW;
		const height = renderer.renderHeight || gH;
		this._ensureTargets( width, height );

		const momPrev = this._moments[ this._momentSlot ];
		const momCurr = this._moments[ 1 - this._momentSlot ];
		const preBarriers = [
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.depth, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.normalRoughness, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._diffPing[ 0 ], stateAfter: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._specPing[ 0 ], stateAfter: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._shadPing[ 0 ], stateAfter: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: momCurr, stateAfter: ResourceState.UNORDERED_ACCESS },
		];
		for ( const inTex of [ gBuffer.motionVectors, rawDiff, rawSpec, rawShad, contactTex ] ) {

			if ( inTex?.handle ) {

				preBarriers.push( {
					kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
					resource: inTex, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
				} );

			}

		}

		if ( this._historyValid ) {

			for ( const hTex of [ this._diffHistory, this._specHistory, this._shadHistory, momPrev ] ) {

				preBarriers.push( {
					kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
					resource: hTex, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
				} );

			}

		}

		encoder.barrier?.( preBarriers );

		const tc = this._temporalConsts;
		const tf = this._temporalFloats;
		tc.fill( 0 );
		tc[ 0 ] = srvIndex( this._device, gBuffer.depth );
		tc[ 1 ] = srvIndex( this._device, gBuffer.normalRoughness );
		tc[ 2 ] = srvIndex( this._device, gBuffer.motionVectors );
		tc[ 3 ] = srvIndex( this._device, rawDiff );
		tc[ 4 ] = srvIndex( this._device, rawSpec );
		tc[ 5 ] = srvIndex( this._device, rawShad );
		tc[ 6 ] = srvIndex( this._device, contactTex );
		tc[ 7 ] = this._historyValid ? srvIndex( this._device, this._diffHistory ) : 0;
		tc[ 8 ] = this._historyValid ? srvIndex( this._device, this._specHistory ) : 0;
		tc[ 9 ] = this._historyValid ? srvIndex( this._device, this._shadHistory ) : 0;
		tc[ 10 ] = this._historyValid ? srvIndex( this._device, momPrev ) : 0;
		const reversedZ = renderer?.reversedDepthBuffer !== false;
		tc[ 11 ] = ( this._historyValid ? 1 : 0 ) | ( reversedZ ? 2 : 0 );
		tc[ 12 ] = uavIndex( this._device, this._diffPing[ 0 ] );
		tc[ 13 ] = uavIndex( this._device, this._specPing[ 0 ] );
		tc[ 14 ] = uavIndex( this._device, this._shadPing[ 0 ] );
		tc[ 15 ] = uavIndex( this._device, momCurr );
		tc[ 16 ] = width;
		tc[ 17 ] = height;
		tc[ 18 ] = gW;
		tc[ 19 ] = gH;
		tf[ 20 ] = this.diffuseMaxFrames;
		tf[ 21 ] = this.specularMaxFrames;
		tf[ 22 ] = this.colorBoxSigma;
		tf[ 23 ] = Number( active.shadow?.lightRadius ?? 0.03 );

		const camPos = renderer.gBufferPipeline?._cameraPosition || [ 0, 0, 0, 1 ];
		tf[ 24 ] = camPos[ 0 ];
		tf[ 25 ] = camPos[ 1 ];
		tf[ 26 ] = camPos[ 2 ];
		const invVp = renderer.gBufferPipeline?._viewProjectionInverse;
		const prevVp = context.previousViewProj || renderer.gBufferPipeline?._previousViewProj ||
			renderer.gBufferPipeline?._lastViewProj;
		if ( invVp ) tf.set( invVp, 28 );
		if ( prevVp ) tf.set( prevVp, 44 );

		const wg = [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ];
		encoder.dispatchCompute( {
			pipeline: this._temporalPso, workgroups: wg, constants: tc, explicitSync: true,
		} );

		// Swap temporal outputs into persistent history before spatial filtering so history stays sharp and un-blurred!
		const postTemporalDiff = this._diffPing[ 0 ];
		const postTemporalSpec = this._specPing[ 0 ];
		const postTemporalShad = this._shadPing[ 0 ];
		this._diffPing[ 0 ] = this._diffHistory;
		this._specPing[ 0 ] = this._specHistory;
		this._shadPing[ 0 ] = this._shadHistory;
		this._diffHistory = postTemporalDiff;
		this._specHistory = postTemporalSpec;
		this._shadHistory = postTemporalShad;

		encoder.barrier?.( [
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._diffHistory, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._specHistory, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._shadHistory, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: momCurr, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
		] );

		let finalDiff = this._diffHistory;
		let finalSpec = this._specHistory;
		let finalShad = this._shadHistory;

		const skipSpatial = this.bypassSpatialWhenDlssRr && active.dlssRr;
		const rounds = skipSpatial ? 0 : this.iterations;
		let srcDiff = this._diffHistory, srcSpec = this._specHistory, srcShad = this._shadHistory;

		for ( let r = 0; r < rounds; r ++ ) {

			const dstSlot = r & 1;
			const dstDiff = this._diffPing[ dstSlot ];
			const dstSpec = this._specPing[ dstSlot ];
			const dstShad = this._shadPing[ dstSlot ];

			encoder.barrier?.( [
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: dstDiff, stateAfter: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: dstSpec, stateAfter: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: dstShad, stateAfter: ResourceState.UNORDERED_ACCESS },
			] );

			const sc = this._spatialConsts;
			const sf = this._spatialFloats;
			sc.fill( 0 );
			sc[ 0 ] = srvIndex( this._device, gBuffer.depth );
			sc[ 1 ] = srvIndex( this._device, gBuffer.normalRoughness );
			sc[ 2 ] = srvIndex( this._device, srcDiff );
			sc[ 3 ] = srvIndex( this._device, srcSpec );
			sc[ 4 ] = srvIndex( this._device, srcShad );
			sc[ 5 ] = srvIndex( this._device, momCurr );
			sc[ 6 ] = 1 << r;
			sc[ 7 ] = channelMask | ( reversedZ ? 8 : 0 );
			sc[ 8 ] = uavIndex( this._device, dstDiff );
			sc[ 9 ] = uavIndex( this._device, dstSpec );
			sc[ 10 ] = uavIndex( this._device, dstShad );
			sc[ 11 ] = ( ( gW & 0xffff ) | ( ( gH & 0xffff ) << 16 ) ) >>> 0;
			sc[ 12 ] = width;
			sc[ 13 ] = height;
			sf[ 16 ] = this.phiColorScale;
			sf[ 17 ] = this.phiDepthScale;
			sf[ 18 ] = Number( active.shadow?.lightRadius ?? 0.03 );
			sf[ 19 ] = this.normalPower;
			if ( invVp ) sf.set( invVp, 20 );

			encoder.dispatchCompute( {
				pipeline: this._spatialPso, workgroups: wg, constants: sc, explicitSync: true,
			} );

			encoder.barrier?.( [
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: dstDiff, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: dstSpec, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: dstShad, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			] );

			srcDiff = dstDiff;
			srcSpec = dstSpec;
			srcShad = dstShad;
			finalDiff = dstDiff;
			finalSpec = dstSpec;
			finalShad = dstShad;

		}

		this._momentSlot = 1 - this._momentSlot;
		this._historyValid = true;
		this.diffuseOutput = ( channelMask & 1 ) ? finalDiff : null;
		this.specularOutput = ( channelMask & 2 ) ? finalSpec : null;
		this.shadowOutput = ( channelMask & 4 ) ? finalShad : null;
		this.outputResource = this.diffuseOutput || this.specularOutput || this.shadowOutput;

		if ( context.renderState ) {

			context.renderState.denoisedRadiance = {
				diffuse: this.diffuseOutput,
				specular: this.specularOutput,
				shadow: this.shadowOutput,
			};

		}

		return this;

	}

	/**
	 * Destroys denoiser history, ping-pong targets, and compiled compute pipelines.
	 * @returns {void}
	 */
	dispose() {

		for ( const tex of [
			this._diffHistory, this._specHistory, this._shadHistory,
			...this._moments, ...this._diffPing, ...this._specPing, ...this._shadPing,
		] ) {

			if ( tex?.handle ) this._device?.destroy( tex );

		}

		this._diffHistory = this._specHistory = this._shadHistory = null;
		this._moments = [ null, null ];
		this._diffPing = [ null, null ];
		this._specPing = [ null, null ];
		this._shadPing = [ null, null ];
		if ( this._temporalPso?.handle ) this._device?.destroy( this._temporalPso );
		if ( this._spatialPso?.handle ) this._device?.destroy( this._spatialPso );
		if ( this._temporalShader?.handle ) this._device?.destroy( this._temporalShader );
		if ( this._spatialShader?.handle ) this._device?.destroy( this._spatialShader );
		this._temporalPso = this._spatialPso = null;
		this._temporalShader = this._spatialShader = null;
		this.diffuseOutput = this.specularOutput = this.shadowOutput = this.outputResource = null;

	}

}
