import {
	BarrierKind,
	BarrierResourceKind,
	BufferUsage,
	ResourceState,
} from '@casimir-gpu/gpu';
import { Vector3 } from '../../src/math.mjs';
import { waitNextFrame } from '../../src/renderer/UniformPacker.mjs';
import { CvgFeatureFlag } from './CvgFormat.mjs';
import { GpuPagePool } from './GpuPagePool.mjs';
import { HzbPyramid } from './HzbPyramid.mjs';
import { PageStreamingManager } from './PageStreamingManager.mjs';
import { VirtualGeometryLifecycle } from './VirtualGeometryLifecycle.mjs';
import { VirtualGeometryMaterialBins } from './VirtualGeometryMaterialBins.mjs';
import { VirtualGeometryMaterialTable } from './VirtualGeometryMaterialTable.mjs';
import {
	VG_BATCH_STRIDE_BYTES,
	VG_BATCH_STRIDE_WORDS,
	allocateVirtualGeometryBuffers,
	compileVirtualGeometryPipelines,
	createVirtualGeometryVisTargets,
	packAndUploadDrawBatches,
} from './VirtualGeometryPassPipeline.mjs';
import {
	recordVirtualGeometryOutputStage,
	recordVirtualGeometryRasterStage,
	recordVirtualGeometrySyncArgs,
} from './VirtualGeometryResolveStage.mjs';

const DEBUG_VIEW_MODES = Object.freeze( { cluster: 0, triangle: 1, rasterMode: 2, lod: 3 } );
const SYNC_RESET = 0;
const SYNC_MAIN_GROUPS = 1;
const SYNC_POST_PREPARE = 3;
const SYNC_POST_GROUPS = 4;
const SYNC_FINALIZE_STATS = 5;

/**
 * Computes a column-major Reversed-Z D3D12 view-projection matrix (Near=1, Far=0)
 * from a standard Three.js OpenGL-convention camera without mutating the camera.
 * Optional sub-pixel screen jitter shifts NDC by (+2*jx/W, -2*jy/H) for DLSS/FSR3.
 * @param {import('../../index.d.ts').Camera} camera - Three.js perspective or orthographic camera.
 * @param {readonly number[] | null} [jitter=null] - Sub-pixel screen jitter [jx, jy] in pixels.
 * @param {number} [width=0] - Render viewport width in pixels.
 * @param {number} [height=0] - Render viewport height in pixels.
 * @returns {Float32Array} 16-float column-major Reversed-Z view-projection matrix.
 */
export function buildReversedZViewProj( camera, jitter = null, width = 0, height = 0 ) {

	camera.updateMatrixWorld?.();
	const projection = camera.projectionMatrix.clone();
	const clip = projection.elements;
	for ( let col = 0; col < 4; col ++ ) {

		const z = col * 4 + 2;
		const w = col * 4 + 3;
		clip[ z ] = 0.5 * ( clip[ w ] - clip[ z ] );

	}

	const jx = Number( jitter?.[ 0 ] ) || 0;
	const jy = Number( jitter?.[ 1 ] ) || 0;
	if ( ( jx !== 0 || jy !== 0 ) && width > 0 && height > 0 ) {

		const dxNdc = ( jx * 2 ) / width;
		const dyNdc = - ( jy * 2 ) / height;
		for ( let col = 0; col < 4; col ++ ) {

			const w = clip[ col * 4 + 3 ];
			clip[ col * 4 + 0 ] += dxNdc * w;
			clip[ col * 4 + 1 ] += dyNdc * w;

		}

	}

	return new Float32Array( projection.multiply( camera.matrixWorldInverse ).elements );

}

function parseClearRgb( clearColor ) {

	if ( typeof clearColor === 'number' ) {

		return [ ( ( clearColor >> 16 ) & 255 ) / 255, ( ( clearColor >> 8 ) & 255 ) / 255, ( clearColor & 255 ) / 255 ];

	}

	return [ Number( clearColor?.r ) || 0.06, Number( clearColor?.g ) || 0.09, Number( clearColor?.b ) || 0.13 ];

}

/**
 * Opt-in RenderGraph pass executing GPU Instance Culling, Two-Pass HZB occlusion,
 * Out-of-Core page streaming, hybrid SW/HW opaque + alpha-masked VisBuffer rasterization,
 * Standard-Z Depth Export, and Bin 0 Bindless Uber-PBR deferred material resolve.
 */
export class VirtualGeometryPass {

	/**
	 * Creates a VirtualGeometryPass.
	 * @param {import('./VirtualGeometryPass.d.ts').VirtualGeometryPassOptions} [options] - Pool, occlusion, streaming, shading, and debug options.
	 */
	constructor( options = {} ) {

		this.id = options.id || 'VirtualGeometryPass';
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.pagePoolBudgetMB = Math.max( 16, Number( options.pagePoolBudgetMB ) || 256 );
		this.pageSlotSizeBytes = Math.max( 16384, Number( options.pageSlotSizeBytes ) || 131072 );
		this.maxVisibleClusters = Math.max( 1024, Math.trunc( Number( options.maxVisibleClusters ) || 262144 ) );
		this.maxActiveInstances = Math.max( 1024, Math.trunc( Number( options.maxActiveInstances ) || 131072 ) );
		this.errorThresholdPx = Math.max( 0.1, Number( options.errorThresholdPx ) || 1.0 );
		this.swClusterThresholdPx = options.swClusterThresholdPx !== undefined
			? Math.max( 0.0, Number( options.swClusterThresholdPx ) || 0.0 )
			: 128.0;
		this.twoPassOcclusion = options.twoPassOcclusion !== false;
		this.enableStreaming = options.enableStreaming !== false;
		this.streamingOptions = options.streamingOptions || {};
		this.renderMode = options.renderMode || ( options.debugView !== undefined ? 'debug' : 'pbr' );
		this.debugView = options.debugView || 'cluster';
		this.exportDepth = options.exportDepth !== false;
		this.forceHardwareFallback = options.forceHardwareFallback === true;

		this.device = null;
		this.pagePool = null;
		this.hzb = null;
		this.streaming = null;
		this.materialTable = null;
		this.materialBins = null;
		this.useInt64Atomics = false;
		this.compiled = false;
		this._pipelines = {};
		this._shaders = [];
		this._buffers = {};
		this._visWidth = 0;
		this._visHeight = 0;
		this._visBuf = null;
		this._fallbackVisId = null;
		this._fallbackDepth = null;
		this._batchCapacity = 0;
		this._batchBuffer = null;
		this._batchF32 = null;
		this._batchU32 = null;
		this._prevViewProjRevZ = null;
		this._prevTime = 0;
		this._monotonicFrame = 0;
		this._prevJitter = [ 0, 0 ];
		this._frameConstants = new Uint32Array( 64 );
		this._frameConstantsF32 = new Float32Array( this._frameConstants.buffer );
		this._resolveConstants = new Uint32Array( 64 );
		this._resolveConstantsF32 = new Float32Array( this._resolveConstants.buffer );
		this._cameraPos = new Vector3();
		this._lifecycle = new VirtualGeometryLifecycle( options );

	}

	/**
	 * Current immutable lifecycle state snapshot (phase, frame, progress, streaming counts).
	 * @type {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleEvent}
	 */
	get lifecycleState() {

		return this._lifecycle.getState();

	}

	/**
	 * Consecutive zero-request GPU readbacks required before detailReady fires.
	 * @type {number}
	 */
	get detailStableReadbacks() {

		return this._lifecycle.detailStableReadbacks;

	}

	/**
	 * Sets the required consecutive zero-request GPU readbacks before detailReady fires.
	 * @param {number} value - Positive integer readback count.
	 */
	set detailStableReadbacks( value ) {

		this._lifecycle.detailStableReadbacks = Math.max( 1, Math.trunc( Number( value ) || 3 ) );

	}

	/**
	 * Option callback invoked once after the first Virtual Geometry frame (root LOD) is recorded.
	 * @type {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleCallback | null}
	 */
	get onFirstPaint() {

		return this._lifecycle.onFirstPaint;

	}

	/**
	 * Sets the option callback invoked once on firstPaint.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleCallback | null} fn - Callback function or null.
	 */
	set onFirstPaint( fn ) {

		this._lifecycle.onFirstPaint = typeof fn === 'function' ? fn : null;

	}

	/**
	 * Option callback invoked whenever streaming residency or convergence progress updates.
	 * @type {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleCallback | null}
	 */
	get onStreamingProgress() {

		return this._lifecycle.onStreamingProgress;

	}

	/**
	 * Sets the option callback invoked on streaming progress updates.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleCallback | null} fn - Callback function or null.
	 */
	set onStreamingProgress( fn ) {

		this._lifecycle.onStreamingProgress = typeof fn === 'function' ? fn : null;

	}

	/**
	 * Option callback invoked whenever LOD streaming converges for the current view.
	 * @type {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleCallback | null}
	 */
	get onDetailReady() {

		return this._lifecycle.onDetailReady;

	}

	/**
	 * Sets the option callback invoked on detailReady convergence.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleCallback | null} fn - Callback function or null.
	 */
	set onDetailReady( fn ) {

		this._lifecycle.onDetailReady = typeof fn === 'function' ? fn : null;

	}

	/**
	 * Subscribes a listener to 'firstPaint', 'streamingProgress', or 'detailReady'.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleEventType} eventType - Lifecycle event name.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleCallback} listener - Callback invoked with lifecycle telemetry.
	 * @returns {() => void} Unsubscribe function.
	 */
	on( eventType, listener ) {

		return this._lifecycle.on( eventType, listener );

	}

	/**
	 * Resolves when the first Virtual Geometry frame (root LOD) has been recorded.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryWaitOptions} [options] - Optional timeout and AbortSignal.
	 * @returns {Promise<import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleEvent>} First-paint lifecycle event.
	 */
	whenFirstPaint( options = {} ) {

		return this._lifecycle.whenFirstPaint( options );

	}

	/**
	 * Resolves when LOD streaming has converged for the active camera view.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryDetailWaitOptions} [options] - Convergence threshold, timeout, and abort options.
	 * @returns {Promise<import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleEvent>} Detail-ready lifecycle event.
	 */
	whenDetailReady( options = {} ) {

		return this._lifecycle.whenDetailReady( options );

	}

	/**
	 * Resets convergence counters so subsequent frames re-verify LOD settlement.
	 * @returns {void}
	 */
	resetDetailState() {

		this._lifecycle.resetDetailState();

	}

	/**
	 * Compiles SM 6.6 culling, HZB, rasterization, depth export, and Uber-PBR resolve pipelines.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @returns {Promise<this>} Compiled pass instance.
	 */
	async compile( device ) {

		if ( this.compiled ) return this;
		this.device = device;
		const info = device.getAdapterInfo?.();
		if ( ! info || info.valid === false ) throw new Error( 'VirtualGeometryPass could not read valid native GPU adapter info (device unavailable or resetting)' );
		const meshSupported = info.features?.meshShader === true || info.apiSupport?.meshShader === true;
		if ( ! meshSupported ) throw new Error( 'VirtualGeometryPass requires hardware mesh shader support (ms_6_6)' );

		this.useInt64Atomics = info?.features?.int64DescriptorHeapAtomics === true && ! this.forceHardwareFallback;
		this.pagePool = new GpuPagePool( device, {
			budgetMB: this.pagePoolBudgetMB, slotSizeBytes: this.pageSlotSizeBytes,
		} ).ensureInitialized();
		this.hzb = await new HzbPyramid( device, this.useInt64Atomics ).compile();
		this.streaming = this.enableStreaming
			? new PageStreamingManager( device, this.pagePool, {
				...this.streamingOptions,
				onActivity: ( activity ) => this._lifecycle.onStreamingActivity( activity ),
			} ).ensureInitialized()
			: null;
		this.materialTable = new VirtualGeometryMaterialTable( device );
		this.materialBins = await new VirtualGeometryMaterialBins( device, this.useInt64Atomics ).compile();

		const bundle = await compileVirtualGeometryPipelines( device, this.useInt64Atomics );
		this._pipelines = bundle.pipelines;
		this._shaders = bundle.shaders;
		this._buffers = allocateVirtualGeometryBuffers( device, this.maxActiveInstances, this.maxVisibleClusters );
		await waitNextFrame( device );
		this.compiled = true;
		return this;

	}

	/**
	 * Pre-compiles and registers a custom TSL NodeMaterial or HLSLMaterial into a dedicated
	 * 8x8 tile shading bin (Bins 1..31) with optional shared WPO mesh shader.
	 * @param {import('../../index.d.ts').Material} material - Custom TSL NodeMaterial or HLSLMaterial.
	 * @param {Record<string, unknown>} [renderer={}] - Optional NativeRenderer facade.
	 * @returns {Promise<number>} Assigned material bin ID (0 for standard PBR, 1..31 for custom bins).
	 */
	async registerMaterial( material, renderer = {} ) {

		if ( ! this.materialBins ) throw new Error( 'VirtualGeometryPass must be compiled before registerMaterial()' );
		return this.materialBins.registerMaterial( material, renderer );

	}

	_ensureVisTargets( width, height, renderer = null ) {

		if ( this._visWidth === width && this._visHeight === height ) return;
		const retire = ( res ) => {

			if ( ! res?.handle ) return;
			if ( Array.isArray( renderer?._retiredTargets ) ) renderer._retiredTargets.push( { resource: res, afterFrame: ( renderer.info?.render?.frame ?? 0 ) + 2 } );
			else this.device.destroy( res );

		};

		retire( this._visBuf ); retire( this._fallbackVisId ); retire( this._fallbackDepth );
		this._visWidth = width; this._visHeight = height;
		const targets = createVirtualGeometryVisTargets( this.device, this.useInt64Atomics, width, height );
		this._visBuf = targets.visBuf; this._fallbackVisId = targets.fallbackVisId; this._fallbackDepth = targets.fallbackDepth;
		this._prevViewProjRevZ = null; this._prevJitter = [ 0, 0 ];
		this.hzb.ensureSize( width, height, retire );

	}

	_ensureBatchBuffer( count ) {

		if ( this._batchCapacity >= count && this._batchBuffer ) return;
		const nextCap = Math.max( 16, 1 << Math.ceil( Math.log2( Math.max( 1, count ) ) ) );
		if ( this._batchBuffer ) this.device.destroy( this._batchBuffer );
		this._batchBuffer = this.device.createBuffer( {
			sizeBytes: nextCap * VG_BATCH_STRIDE_BYTES,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			structureStride: VG_BATCH_STRIDE_BYTES, bindless: true, label: 'VG DrawBatch Table',
		} );
		this._batchCapacity = nextCap;
		this._batchF32 = new Float32Array( nextCap * VG_BATCH_STRIDE_WORDS );
		this._batchU32 = new Uint32Array( this._batchF32.buffer );

	}

	/**
	 * Ensures visible VirtualGeometryMesh assets upload their resident DAG tables and
	 * embedded Proxy BLAS buffers before NativeRenderer synchronizes DXR acceleration structures.
	 * @param {import('./VirtualGeometryPass.d.ts').VirtualGeometryBeforeRenderContext} [context={}] - Pre-frame render context.
	 * @returns {void}
	 */
	beforeRender( context = {} ) {

		if ( ! this.enabled || ! this.compiled || ! this.device || ! this.pagePool ) return;
		context.scene?.traverseVisible?.( ( obj ) => {

			if ( obj?.isVirtualGeometryMesh === true && obj.asset?.isVirtualGeometryAsset === true ) {

				obj.asset.uploadResident( this.device, this.pagePool );

			}

		} );

	}

	/**
	 * Records Main Pass, HZB build, Post Pass, Depth Export, and Uber-PBR Deferred Resolve / Debug view.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active frame command encoder.
	 * @param {import('./VirtualGeometryPass.d.ts').VirtualGeometryRecordContext} context - RenderGraph frame execution context.
	 * @returns {boolean} True when virtual geometry objects were recorded.
	 */
	record( encoder, context ) {

		if ( ! this.enabled || ! this.compiled ) return false;
		const { scene, camera, frameTarget, viewport, renderer } = context;
		const vgMeshes = [];
		scene?.traverseVisible?.( ( obj ) => {

			if ( obj?.isVirtualGeometryMesh === true && obj.asset?.isVirtualGeometryAsset === true ) vgMeshes.push( obj );

		} );
		if ( vgMeshes.length === 0 ) return false;

		const rawFrame = context.frame ?? renderer?.info?.render?.frame;
		const frameIndex = Number.isFinite( rawFrame )
			? Math.max( this._monotonicFrame ++, Math.trunc( rawFrame ) )
			: this._monotonicFrame ++;
		this.pagePool.reclaimRetired( frameIndex );
		let maxGroupsPerBatch = 1;
		let anyBakedMasked = false;
		let rootPages = 0;
		let totalStreamingPages = 0;
		let hasStreamingAssets = false;
		for ( const mesh of vgMeshes ) {

			mesh.asset.uploadResident( this.device, this.pagePool );
			if ( this.streaming ) this.streaming.registerAsset( mesh.asset );
			const h = mesh.asset.header;
			maxGroupsPerBatch = Math.max( maxGroupsPerBatch, h.totalGroupCount );
			rootPages += h.rootPageCount;
			totalStreamingPages += h.streamingPageCount;
			if ( this.streaming && mesh.asset.streamingMode && h.streamingPageCount > 0 ) {

				hasStreamingAssets = true;

			}

			if ( ( h.featureFlags & CvgFeatureFlag.HAS_ALPHA_MASKED ) !== 0 ) anyBakedMasked = true;

		}

		if ( this.streaming ) this.streaming.processPending( frameIndex );
		const texIndexer = renderer?._currentFrame?.textureIndexer || ( ( t ) => renderer?._textureIndex?.( t ) ?? 0 );
		const binResolver = this.materialBins ? ( m ) => this.materialBins.getBinId( m ) : null;
		const materialSpans = this.materialTable.sync( vgMeshes, texIndexer, binResolver );
		const hasMasked = anyBakedMasked || materialSpans.some( ( s ) => s.hasMasked );
		const hasCustomBins = materialSpans.some( ( s ) => s.hasCustomBin );
		const hasWpo = materialSpans.some( ( s ) => s.maxWpoDisplacement > 0 );
		const wpoPso = hasWpo ? this.materialBins?.getActiveWpoPipeline() : null;
		const elapsedTime = Number( renderer?._currentFrame?.time ?? renderer?._elapsedSeconds ?? 0 ) || 0;
		const deltaTime = Number( renderer?._currentFrame?.deltaSeconds ?? 0 ) || 0;
		const timeBitsArr = new Float32Array( [ elapsedTime ] );
		const elapsedTimeBits = new Uint32Array( timeBitsArr.buffer )[ 0 ];

		this._ensureBatchBuffer( vgMeshes.length );
		const totalInstances = packAndUploadDrawBatches(
			this.device, vgMeshes, materialSpans, this._batchF32, this._batchU32, this._batchBuffer,
		);
		if ( totalInstances === 0 ) return false;

		const width = Math.max( 1, Math.trunc( viewport?.width || frameTarget?.width || 1 ) );
		const height = Math.max( 1, Math.trunc( viewport?.height || frameTarget?.height || 1 ) );
		this._ensureVisTargets( width, height, renderer );

		const currJitter = context.renderState?.jitter || renderer?.gBufferPipeline?._jitter || [ 0, 0 ];
		const viewProjRevZ = buildReversedZViewProj( camera, currJitter, width, height );
		const prevHzbSrv = this.twoPassOcclusion ? this.hzb.getPreviousSrv() : 0;
		const runTwoPass = this.twoPassOcclusion && prevHzbSrv !== 0 && this._prevViewProjRevZ !== null;
		const maxGroupTilesY = Math.max( 1, Math.ceil( maxGroupsPerBatch / 64 ) );
		camera.getWorldPosition( this._cameraPos );
		const clearRgb = parseClearRgb( renderer?.clearColor ?? 0x101822 );
		const dev = this.device;
		const f32 = this._frameConstantsF32;
		const u32 = this._frameConstants;

		f32.set( viewProjRevZ, 0 );
		f32[ 16 ] = this._cameraPos.x; f32[ 17 ] = this._cameraPos.y;
		f32[ 18 ] = this._cameraPos.z; f32[ 19 ] = Number( camera.near ) || 0.1;
		f32[ 20 ] = width; f32[ 21 ] = height;
		f32[ 22 ] = Math.abs( camera.projectionMatrix.elements[ 5 ] ) || 1.0;
		f32[ 23 ] = this.errorThresholdPx;
		f32[ 24 ] = this.swClusterThresholdPx;
		f32[ 25 ] = clearRgb[ 0 ]; f32[ 26 ] = clearRgb[ 1 ]; f32[ 27 ] = clearRgb[ 2 ];
		u32[ 28 ] = dev.getDescriptorIndex( this._batchBuffer, 'srv' );
		u32[ 29 ] = this.pagePool.poolSrvTableIndex;
		u32[ 30 ] = dev.getDescriptorIndex( this._buffers.visibleClusters, 'uav' );
		u32[ 31 ] = dev.getDescriptorIndex( this._buffers.counters, 'uav' );
		u32[ 32 ] = dev.getDescriptorIndex( this._buffers.swQueue, 'uav' );
		u32[ 33 ] = dev.getDescriptorIndex( this._buffers.hwQueue, 'uav' );
		u32[ 34 ] = this._visBuf ? dev.getDescriptorIndex( this._visBuf, 'uav' ) : 0;
		u32[ 35 ] = 0;
		u32[ 36 ] = vgMeshes.length;
		u32[ 37 ] = this.maxActiveInstances;
		u32[ 38 ] = this.pagePool.slotSizeBytes;
		const baseFlags = ( this.useInt64Atomics ? 1 : 0 ) | ( ( ( DEBUG_VIEW_MODES[ this.debugView ] ?? 0 ) & 3 ) << 1 ) |
			( runTwoPass ? 8 : 0 );
		u32[ 39 ] = baseFlags;
		u32[ 40 ] = dev.getDescriptorIndex( this._buffers.hwMaskedQueue, 'uav' );
		u32[ 41 ] = this.materialTable.srvIndex;
		u32[ 42 ] = prevHzbSrv;
		u32[ 43 ] = this.hzb.mipInfoSrv;
		u32[ 44 ] = ( this.hzb.mips.length & 0xffff ) | ( ( maxGroupTilesY & 0xffff ) << 16 );
		u32[ 45 ] = dev.getDescriptorIndex( this._buffers.activeInstances, 'uav' );
		u32[ 46 ] = dev.getDescriptorIndex( this._buffers.postClusters, 'uav' );
		u32[ 47 ] = dev.getDescriptorIndex( this._buffers.occludedInstances, 'uav' );
		f32.set( runTwoPass ? this._prevViewProjRevZ : viewProjRevZ, 48 );

		// === STAGE 1: Reset + Clear VisBuffer + Main Instance & Group Culling ===
		encoder.barrier( [
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.counters, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.activeInstances, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.occludedInstances, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.visibleClusters, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.postClusters, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.swQueue, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.hwQueue, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.hwMaskedQueue, state: ResourceState.UNORDERED_ACCESS },
		] );
		recordVirtualGeometrySyncArgs( encoder, this, u32, baseFlags, SYNC_RESET, false );
		if ( this.streaming ) {

			encoder.barrier( [
				{ kind: BarrierKind.TRANSITION, buffer: this.streaming.pageSeenBuffer, state: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, buffer: this.streaming.pageRequestBuffer, state: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this.streaming.pageSeenBuffer },
				{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this.streaming.pageRequestBuffer },
			] );
			u32[ 34 ] = this.streaming.pageSeenUav;
			u32[ 35 ] = this.streaming.pageRequestUav;
			encoder.dispatchCompute( {
				pipeline: this._pipelines.clearPageSeen, workgroups: [ 64, 1, 1 ],
				constants: Array.from( u32 ), explicitSync: true,
			} );
			encoder.barrier( [
				{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this.streaming.pageSeenBuffer },
				{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this.streaming.pageRequestBuffer },
			] );
			u32[ 34 ] = this._visBuf ? dev.getDescriptorIndex( this._visBuf, 'uav' ) : 0;
			u32[ 35 ] = 0;

		}

		if ( this.useInt64Atomics ) {

			encoder.barrier( [ { kind: BarrierKind.TRANSITION, buffer: this._visBuf, state: ResourceState.UNORDERED_ACCESS } ] );
			encoder.dispatchCompute( {
				pipeline: this._pipelines.clearVisBuf, workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
				constants: Array.from( u32 ), explicitSync: true,
			} );

		}

		encoder.barrier( [ { kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this._buffers.counters } ] );
		encoder.dispatchCompute( {
			pipeline: this._pipelines.cullInstances, workgroups: [ Math.ceil( totalInstances / 64 ), 1, 1 ],
			constants: Array.from( u32 ), explicitSync: true,
		} );
		recordVirtualGeometrySyncArgs( encoder, this, u32, baseFlags, SYNC_MAIN_GROUPS, true );
		encoder.barrier( [
			{ kind: BarrierKind.TRANSITION, buffer: this._buffers.activeInstances, state: ResourceState.SHADER_READ_ALL },
		] );
		u32[ 34 ] = this.streaming ? this.streaming.pageSeenUav : 0;
		u32[ 35 ] = this.streaming ? this.streaming.pageRequestUav : 0;
		u32[ 37 ] = this.maxVisibleClusters;
		u32[ 45 ] = dev.getDescriptorIndex( this._buffers.activeInstances, 'srv' );
		encoder.executeIndirect( {
			kind: 'compute', pipeline: this._pipelines.cullGroups,
			argsBuffer: this._buffers.dispatchArgs, argsOffsetBytes: 32,
			maxCommandCount: 1, constants: Array.from( u32 ), explicitSync: true,
		} );

		// === STAGE 2: Main Pass Hybrid SW+HW (Opaque + Alpha-Masked / WPO) Rasterization ===
		recordVirtualGeometryRasterStage(
			encoder, this, u32, baseFlags, width, height, true, hasMasked, wpoPso, elapsedTimeBits,
		);

		// === STAGE 3: Build Current HZB + Optional Post Pass Disocclusion ===
		const hzbSrcSrv = this.useInt64Atomics
			? dev.getDescriptorIndex( this._visBuf, 'srv' )
			: dev.getDescriptorIndex( this._fallbackDepth, 'srv' );
		if ( this.twoPassOcclusion ) this.hzb.recordBuild( encoder, hzbSrcSrv, width, height );

		let finalFlags = baseFlags;
		if ( runTwoPass ) {

			finalFlags = baseFlags | 16;
			encoder.barrier( [
				{ kind: BarrierKind.TRANSITION, buffer: this._buffers.activeInstances, state: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, buffer: this._buffers.occludedInstances, state: ResourceState.SHADER_READ_ALL },
				{ kind: BarrierKind.TRANSITION, buffer: this._buffers.postClusters, state: ResourceState.SHADER_READ_ALL },
				{ kind: BarrierKind.TRANSITION, buffer: this._buffers.visibleClusters, state: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, buffer: this._buffers.swQueue, state: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, buffer: this._buffers.hwQueue, state: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, buffer: this._buffers.hwMaskedQueue, state: ResourceState.UNORDERED_ACCESS },
			] );
			u32[ 30 ] = dev.getDescriptorIndex( this._buffers.visibleClusters, 'uav' );
			u32[ 32 ] = dev.getDescriptorIndex( this._buffers.swQueue, 'uav' );
			u32[ 33 ] = dev.getDescriptorIndex( this._buffers.hwQueue, 'uav' );
			u32[ 37 ] = this.maxActiveInstances;
			u32[ 40 ] = dev.getDescriptorIndex( this._buffers.hwMaskedQueue, 'uav' );
			u32[ 41 ] = this.materialTable.srvIndex;
			u32[ 42 ] = this.hzb.getCurrentSrv();
			u32[ 45 ] = dev.getDescriptorIndex( this._buffers.activeInstances, 'uav' );
			u32[ 46 ] = dev.getDescriptorIndex( this._buffers.postClusters, 'srv' );
			u32[ 47 ] = dev.getDescriptorIndex( this._buffers.occludedInstances, 'srv' );
			f32.set( viewProjRevZ, 48 );

			recordVirtualGeometrySyncArgs( encoder, this, u32, finalFlags, SYNC_POST_PREPARE, true );
			encoder.executeIndirect( {
				kind: 'compute', pipeline: this._pipelines.cullInstances,
				argsBuffer: this._buffers.dispatchArgs, argsOffsetBytes: 48,
				maxCommandCount: 1, constants: Array.from( u32 ), explicitSync: true,
			} );
			recordVirtualGeometrySyncArgs( encoder, this, u32, finalFlags, SYNC_POST_GROUPS, true );
			encoder.barrier( [
				{ kind: BarrierKind.TRANSITION, buffer: this._buffers.activeInstances, state: ResourceState.SHADER_READ_ALL },
			] );
			u32[ 34 ] = this.streaming ? this.streaming.pageSeenUav : 0;
			u32[ 35 ] = this.streaming ? this.streaming.pageRequestUav : 0;
			u32[ 37 ] = this.maxVisibleClusters;
			u32[ 45 ] = dev.getDescriptorIndex( this._buffers.activeInstances, 'srv' );
			encoder.executeIndirect( {
				kind: 'compute', pipeline: this._pipelines.cullGroups,
				argsBuffer: this._buffers.dispatchArgs, argsOffsetBytes: 64,
				maxCommandCount: 1, constants: Array.from( u32 ), explicitSync: true,
			} );
			encoder.executeIndirect( {
				kind: 'compute', pipeline: this._pipelines.postCullClusters,
				argsBuffer: this._buffers.dispatchArgs, argsOffsetBytes: 80,
				maxCommandCount: 1, constants: Array.from( u32 ), explicitSync: true,
			} );
			recordVirtualGeometryRasterStage(
				encoder, this, u32, finalFlags, width, height, false, hasMasked, wpoPso, elapsedTimeBits,
			);
			this.hzb.recordBuild( encoder, hzbSrcSrv, width, height );

		}

		recordVirtualGeometrySyncArgs( encoder, this, u32, finalFlags, SYNC_FINALIZE_STATS, false );
		if ( this.streaming ) this.streaming.scheduleReadback( frameIndex );
		if ( context.renderState && this.hzb?.latestBuiltSrv > 0 ) {

			context.renderState.hzb = {
				pyramid: this.hzb,
				srv: this.hzb.latestBuiltSrv,
				mipInfoSrv: this.hzb.mipInfoSrv,
				mipCount: this.hzb.mips.length,
				viewportWidth: width,
				viewportHeight: height,
			};

		}

		if ( this.twoPassOcclusion ) this.hzb.commitFrame();

		// === STAGE 4: Depth Export + Tiled Material Bins / Bin 0 Uber-PBR / Debug View ===
		recordVirtualGeometryOutputStage( encoder, this, {
			context, u32, width, height, viewProjRevZ, hzbSrcSrv,
			clearRgb, texIndexer, hasCustomBins, elapsedTime, deltaTime,
		} );

		for ( const mesh of vgMeshes ) mesh.commitWorldMatrix?.();
		this._prevViewProjRevZ = viewProjRevZ;
		this._prevTime = elapsedTime;
		this._lifecycle.onFrameRecorded( {
			frame: frameIndex,
			meshCount: vgMeshes.length,
			rootPages,
			totalStreamingPages,
			hasStreamingAssets,
			streamingStats: this.streaming ? this.streaming.getStats() : null,
		} );
		return true;

	}

	/**
	 * Reads back the most recent frame's GPU SW/HW routing and two-pass occlusion telemetry asynchronously.
	 * @returns {Promise<import('./VirtualGeometryPass.d.ts').VirtualGeometryStats>} Frame cluster and occlusion counts.
	 */
	async readStatsAsync() {

		if ( ! this._buffers.counters || ! this.device?.readbackBufferAsync ) {

			return {
				swClusters: 0, hwClusters: 0, postSwClusters: 0, postHwClusters: 0,
				totalVisibleClusters: 0, occludedInstances: 0, occludedClusters: 0, activeInstances: 0,
			};

		}

		const bytes = await this.device.readbackBufferAsync( this._buffers.counters, 32, 32 );
		const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
		return {
			swClusters: view.getUint32( 0, true ),
			hwClusters: view.getUint32( 4, true ),
			postSwClusters: view.getUint32( 8, true ),
			postHwClusters: view.getUint32( 12, true ),
			totalVisibleClusters: view.getUint32( 16, true ),
			occludedInstances: view.getUint32( 20, true ),
			occludedClusters: view.getUint32( 24, true ),
			activeInstances: view.getUint32( 28, true ),
		};

	}

	/**
	 * Releases all GPU pipelines, shaders, material table, streaming manager, HZB, VisBuffer, and page pool.
	 * @returns {void}
	 */
	dispose() {

		this._lifecycle.dispose();
		if ( ! this.device ) return;
		for ( const pso of Object.values( this._pipelines ) ) this.device.destroy( pso );
		for ( const shader of this._shaders ) this.device.destroy( shader );
		for ( const buf of Object.values( this._buffers ) ) this.device.destroy( buf );
		if ( this._visBuf ) this.device.destroy( this._visBuf );
		if ( this._fallbackVisId ) this.device.destroy( this._fallbackVisId );
		if ( this._fallbackDepth ) this.device.destroy( this._fallbackDepth );
		if ( this._batchBuffer ) this.device.destroy( this._batchBuffer );
		this.materialBins?.dispose();
		this.materialTable?.dispose();
		this.streaming?.dispose();
		this.hzb?.dispose();
		this.pagePool?.dispose();
		this.materialBins = this.materialTable = this.streaming = null;
		this._pipelines = {};
		this._shaders = [];
		this._buffers = {};
		this._visBuf = this._fallbackVisId = this._fallbackDepth = this._batchBuffer = null;
		this._monotonicFrame = 0;
		this.compiled = false;

	}

}
