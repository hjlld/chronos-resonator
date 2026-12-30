import {
	BufferUsage,
	GpuTextureFormat,
	TextureUsage,
} from '@casimir-gpu/gpu';
import { waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import {
	VG_CLEAR_PAGE_SEEN_HLSL,
	VG_CLEAR_VISBUF_HLSL,
	VG_CULL_CLUSTERS_HLSL,
	VG_CULL_INSTANCES_HLSL,
	VG_POST_CULL_CLUSTERS_HLSL,
	VG_SYNC_ARGS_HLSL,
} from './VirtualGeometryCullShaders.mjs';
import {
	VG_DEBUG_VISUALIZE_HLSL,
	VG_HW_MASKED_MESH_HLSL,
	VG_HW_MASKED_PS_FALLBACK_HLSL,
	VG_HW_MASKED_PS_INT64_HLSL,
	VG_HW_MESH_HLSL,
	VG_HW_PS_FALLBACK_HLSL,
	VG_HW_PS_INT64_HLSL,
	VG_SW_RASTER_HLSL,
} from './VirtualGeometryRasterShaders.mjs';
import {
	VG_DEPTH_EXPORT_MS_HLSL,
	VG_DEPTH_EXPORT_PS_HLSL,
	VG_PBR_RESOLVE_HLSL,
} from './VirtualGeometryResolveShaders.mjs';

/**
 * Byte stride of one VgDrawBatch struct (224 bytes).
 * @type {number}
 */
export const VG_BATCH_STRIDE_BYTES = 224;

/**
 * Word stride of one VgDrawBatch struct (56 words).
 * @type {number}
 */
export const VG_BATCH_STRIDE_WORDS = VG_BATCH_STRIDE_BYTES / 4;

const ACTIVE_INSTANCE_STRIDE_BYTES = 192;
const VISIBLE_CLUSTER_STRIDE_BYTES = 32;

/**
 * Compiles SM 6.6 culling, hybrid opaque/masked rasterization, depth export,
 * Bin 0 Uber-PBR deferred resolve, and debug visualization pipelines.
 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
 * @param {boolean} useInt64Atomics - Whether 64-bit descriptor-heap atomics are enabled.
 * @returns {Promise<import('./VirtualGeometryPassPipeline.d.ts').VirtualGeometryPipelineBundle>} Compiled pipelines and shader handles.
 */
export async function compileVirtualGeometryPipelines( device, useInt64Atomics ) {

	const shaders = [];
	const pipelines = {};

	const makeShader = async ( label, source, stage, entryPoint, target ) => {

		const shader = device.createShaderModule( {
			source, stage, entryPoint, target, hlslVersion: 2021, optimizationLevel: 3,
		} );
		await waitShaderDiagnostic( device, shader, label );
		shaders.push( shader );
		return shader;

	};

	const makeCompute = async ( label, source, entryPoint ) => {

		const shader = await makeShader( label, source, 'compute', entryPoint, 'cs_6_6' );
		const pso = device.createComputePipeline( { shader, bindless: true } );
		if ( ! pso?.handle ) throw new Error( `Failed creating compute pipeline: ${label}` );
		return pso;

	};

	pipelines.syncArgs = await makeCompute( 'VG SyncArgsCS', VG_SYNC_ARGS_HLSL, 'SyncArgsCS' );
	pipelines.clearPageSeen = await makeCompute( 'VG ClearPageSeenCS', VG_CLEAR_PAGE_SEEN_HLSL, 'ClearPageSeenCS' );
	pipelines.cullInstances = await makeCompute( 'VG CullInstancesCS', VG_CULL_INSTANCES_HLSL, 'CullInstancesCS' );
	pipelines.cullGroups = await makeCompute( 'VG CullGroupsCS', VG_CULL_CLUSTERS_HLSL, 'CullGroupsCS' );
	pipelines.postCullClusters = await makeCompute( 'VG PostCullClustersCS', VG_POST_CULL_CLUSTERS_HLSL, 'PostCullClustersCS' );

	const hwMs = await makeShader( 'VG HwRasterMS', VG_HW_MESH_HLSL, 'mesh', 'HwRasterMS', 'ms_6_6' );
	const hwMaskedMs = await makeShader( 'VG HwRasterMaskedMS', VG_HW_MASKED_MESH_HLSL, 'mesh', 'HwRasterMaskedMS', 'ms_6_6' );
	if ( useInt64Atomics ) {

		pipelines.clearVisBuf = await makeCompute( 'VG ClearVisBufCS', VG_CLEAR_VISBUF_HLSL, 'ClearVisBufCS' );
		pipelines.swRaster = await makeCompute( 'VG SwRasterCS', VG_SW_RASTER_HLSL, 'SwRasterCS' );
		const hwPs = await makeShader( 'VG HwRasterInt64PS', VG_HW_PS_INT64_HLSL, 'fragment', 'HwRasterInt64PS', 'ps_6_6' );
		const hwMaskedPs = await makeShader(
			'VG HwRasterMaskedInt64PS', VG_HW_MASKED_PS_INT64_HLSL, 'fragment', 'HwRasterMaskedInt64PS', 'ps_6_6',
		);
		pipelines.hwInt64Mesh = device.createMeshPipeline( {
			meshShader: hwMs, pixelShader: hwPs, colorFormats: [], depthFormat: GpuTextureFormat.INVALID,
			depthWrite: false, blendMode: 'replace', cullMode: 'back',
		} );
		pipelines.hwMaskedInt64Mesh = device.createMeshPipeline( {
			meshShader: hwMaskedMs, pixelShader: hwMaskedPs, colorFormats: [], depthFormat: GpuTextureFormat.INVALID,
			depthWrite: false, blendMode: 'replace', cullMode: 'none',
		} );

	} else {

		const fbPs = await makeShader( 'VG HwRasterFallbackPS', VG_HW_PS_FALLBACK_HLSL, 'fragment', 'HwRasterFallbackPS', 'ps_6_6' );
		const fbMaskedPs = await makeShader(
			'VG HwRasterMaskedFallbackPS', VG_HW_MASKED_PS_FALLBACK_HLSL, 'fragment', 'HwRasterMaskedFallbackPS', 'ps_6_6',
		);
		pipelines.hwFallbackMesh = device.createMeshPipeline( {
			meshShader: hwMs, pixelShader: fbPs, colorFormats: [ GpuTextureFormat.R32_UINT ],
			depthFormat: GpuTextureFormat.D32_FLOAT, depthWrite: true,
			depthCompare: 'greater-equal', blendMode: 'replace', cullMode: 'back',
		} );
		pipelines.hwMaskedFallbackMesh = device.createMeshPipeline( {
			meshShader: hwMaskedMs, pixelShader: fbMaskedPs, colorFormats: [ GpuTextureFormat.R32_UINT ],
			depthFormat: GpuTextureFormat.D32_FLOAT, depthWrite: true,
			depthCompare: 'greater-equal', blendMode: 'replace', cullMode: 'none',
		} );

	}

	const int64Def = useInt64Atomics ? '#define VG_USE_INT64_VISBUF 1\n' : '';
	pipelines.pbrResolve = await makeCompute( 'VG PbrResolveCS', int64Def + VG_PBR_RESOLVE_HLSL, 'PbrResolveCS' );
	pipelines.debugVisualize = await makeCompute( 'VG DebugVisualizeCS', int64Def + VG_DEBUG_VISUALIZE_HLSL, 'DebugVisualizeCS' );

	const depthMs = await makeShader( 'VG DepthExportMS', VG_DEPTH_EXPORT_MS_HLSL, 'mesh', 'DepthExportMS', 'ms_6_6' );
	const depthPs = await makeShader( 'VG DepthExportPS', int64Def + VG_DEPTH_EXPORT_PS_HLSL, 'fragment', 'DepthExportPS', 'ps_6_6' );
	pipelines.depthExport = device.createMeshPipeline( {
		meshShader: depthMs, pixelShader: depthPs,
		colorFormats: [], depthFormat: GpuTextureFormat.D32_FLOAT,
		depthWrite: true, depthCompare: 'always',
		blendMode: 'replace', cullMode: 'none',
	} );

	return { pipelines, shaders };

}

/**
 * Allocates the separated UAV counters, INDIRECT_ARGUMENT dispatchArgs, instance, and cluster buffers.
 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
 * @param {number} maxActiveInstances - Maximum active instances per frame.
 * @param {number} maxVisibleClusters - Maximum visible clusters per frame.
 * @returns {import('./VirtualGeometryPassPipeline.d.ts').VirtualGeometryCoreBuffers} Allocated GPU buffers.
 */
export function allocateVirtualGeometryBuffers( device, maxActiveInstances, maxVisibleClusters ) {

	const makeBuf = ( label, sizeBytes, stride, usage ) => {

		const buf = device.createBuffer( { sizeBytes, usage, structureStride: stride, bindless: true, label } );
		if ( ! buf?.handle ) throw new Error( `VirtualGeometryPass failed allocating ${label}` );
		return buf;

	};

	const queueBytes = maxVisibleClusters * 4;
	return {
		counters: makeBuf(
			'VG Counters', 64, 0,
			BufferUsage.STORAGE | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
		),
		dispatchArgs: makeBuf(
			'VG DispatchArgs', 112, 0,
			BufferUsage.STORAGE | BufferUsage.INDIRECT_ARGUMENT | BufferUsage.COPY_DST,
		),
		activeInstances: makeBuf(
			'VG ActiveInstances', maxActiveInstances * ACTIVE_INSTANCE_STRIDE_BYTES,
			ACTIVE_INSTANCE_STRIDE_BYTES, BufferUsage.STORAGE,
		),
		occludedInstances: makeBuf(
			'VG OccludedInstances', maxActiveInstances * 8, 8, BufferUsage.STORAGE,
		),
		visibleClusters: makeBuf(
			'VG VisibleClusters', maxVisibleClusters * VISIBLE_CLUSTER_STRIDE_BYTES,
			VISIBLE_CLUSTER_STRIDE_BYTES, BufferUsage.STORAGE,
		),
		postClusters: makeBuf(
			'VG PostClusters', maxVisibleClusters * VISIBLE_CLUSTER_STRIDE_BYTES,
			VISIBLE_CLUSTER_STRIDE_BYTES, BufferUsage.STORAGE,
		),
		swQueue: makeBuf( 'VG SwClusterQueue', queueBytes, 4, BufferUsage.STORAGE ),
		hwQueue: makeBuf( 'VG HwClusterQueue', queueBytes, 4, BufferUsage.STORAGE ),
		hwMaskedQueue: makeBuf( 'VG HwMaskedClusterQueue', queueBytes, 4, BufferUsage.STORAGE ),
	};

}

/**
 * Allocates VisBuffer storage (8x8-tiled 64-bit buffer or fallback D32 + R32 textures).
 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
 * @param {boolean} useInt64Atomics - Whether 64-bit VisBuffer is used.
 * @param {number} width - Render viewport width.
 * @param {number} height - Render viewport height.
 * @returns {import('./VirtualGeometryPassPipeline.d.ts').VirtualGeometryVisTargets} Allocated VisBuffer resources.
 */
export function createVirtualGeometryVisTargets( device, useInt64Atomics, width, height ) {

	if ( useInt64Atomics ) {

		const totalPixels = ( ( width + 7 ) >> 3 ) * ( ( height + 7 ) >> 3 ) * 64;
		const visBuf = device.createBuffer( {
			sizeBytes: totalPixels * 8,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
			structureStride: 8, bindless: true, label: `VG 64-bit VisBuffer ${width}x${height}`,
		} );
		return { visBuf, fallbackVisId: null, fallbackDepth: null };

	}

	const fallbackVisId = device.createTexture( {
		width, height, format: GpuTextureFormat.R32_UINT,
		usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED,
		bindless: true, label: `VG Fallback VisID ${width}x${height}`,
	} );
	const fallbackDepth = device.createTexture( {
		width, height, format: GpuTextureFormat.D32_FLOAT,
		usage: TextureUsage.DEPTH_STENCIL | TextureUsage.SAMPLED,
		bindless: true, label: `VG Fallback RevZ Depth ${width}x${height}`,
	} );
	return { visBuf: null, fallbackVisId, fallbackDepth };

}

/**
 * Packs active VirtualGeometryMesh and InstancedVirtualGeometryMesh objects into the GPU batch buffer.
 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
 * @param {import('./VirtualGeometryMesh.mjs').VirtualGeometryMesh[]} meshes - Visible virtual geometry meshes.
 * @param {import('./VirtualGeometryMaterialTable.d.ts').VirtualGeometryBatchMaterialSpan[]} materialSpans - Material table spans.
 * @param {Float32Array} batchF32 - Scratch float view of batch buffer.
 * @param {Uint32Array} batchU32 - Scratch uint32 view of batch buffer.
 * @param {import('@casimir-gpu/gpu').GpuResource<'buffer'>} batchBuffer - Target GPU batch buffer.
 * @returns {number} Total linear instance count across all batches.
 */
export function packAndUploadDrawBatches( device, meshes, materialSpans, batchF32, batchU32, batchBuffer ) {

	let instCursor = 0;
	for ( let i = 0; i < meshes.length; i ++ ) {

		const mesh = meshes[ i ];
		const h = mesh.asset.header;
		const span = materialSpans?.[ i ] || { materialBase: 0, materialCount: 1 };
		const base = i * VG_BATCH_STRIDE_WORDS;
		const instSync = mesh.isInstancedVirtualGeometryMesh ? mesh.syncInstanceBuffers( device ) : null;
		const skinSync = mesh.isSkinnedVirtualGeometryMesh ? mesh.syncBoneMatrices( device ) : null;
		const instCount = instSync ? instSync.count : 1;
		const prevMat = typeof mesh.getPreviousWorldMatrix === 'function'
			? mesh.getPreviousWorldMatrix().elements
			: mesh.matrixWorld.elements;

		batchF32.set( mesh.matrixWorld.elements, base );
		batchF32.set( prevMat, base + 16 );
		batchF32[ base + 32 ] = h.boundsMin[ 0 ];
		batchF32[ base + 33 ] = h.boundsMin[ 1 ];
		batchF32[ base + 34 ] = h.boundsMin[ 2 ];
		batchF32[ base + 35 ] = h.quantStep;
		batchU32[ base + 36 ] = mesh.asset.srvIndices.groupTable;
		batchU32[ base + 37 ] = mesh.asset.srvIndices.pageTable;
		batchU32[ base + 38 ] = h.totalGroupCount;
		batchU32[ base + 39 ] = ( ( mesh.asset.id & 0xffff ) << 16 ) |
			( mesh.frustumCulled ? 1 : 0 ) | ( mesh.coneCulling ? 2 : 0 ) | ( skinSync ? 4 : 0 );
		batchU32[ base + 40 ] = skinSync ? skinSync.currBonesSrv : ( instSync ? instSync.currSrv : 0 );
		batchU32[ base + 41 ] = skinSync ? skinSync.prevBonesSrv : ( instSync ? instSync.prevSrv : 0 );
		batchU32[ base + 42 ] = instCursor;
		batchU32[ base + 43 ] = instCount;
		batchF32[ base + 44 ] = h.boundsCenter[ 0 ];
		batchF32[ base + 45 ] = h.boundsCenter[ 1 ];
		batchF32[ base + 46 ] = h.boundsCenter[ 2 ];
		batchF32[ base + 47 ] = h.boundsRadius;
		batchF32[ base + 48 ] = mesh.errorScale;
		batchU32[ base + 49 ] = span.materialBase;
		batchU32[ base + 50 ] = span.materialCount;
		batchF32[ base + 51 ] = Number( span.maxWpoDisplacement ) || 0;
		batchU32[ base + 52 ] = instSync ? ( instSync.colorSrv || 0 ) : 0;
		batchU32[ base + 53 ] = 0;
		batchU32[ base + 54 ] = 0;
		batchU32[ base + 55 ] = 0;
		instCursor += instCount;

	}

	device.writeBuffer(
		batchBuffer, 0,
		new Uint8Array( batchF32.buffer, 0, meshes.length * VG_BATCH_STRIDE_BYTES ),
	);
	return instCursor;

}
