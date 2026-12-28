import type { GpuResource, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { VirtualGeometryBatchMaterialSpan } from './VirtualGeometryMaterialTable.d.ts';
import type { VirtualGeometryMesh } from './VirtualGeometryMesh.d.ts';

/** Byte stride of one VgDrawBatch structure (208 bytes). */
export const VG_BATCH_STRIDE_BYTES: number;

/** 32-bit word stride of one VgDrawBatch structure (52 words). */
export const VG_BATCH_STRIDE_WORDS: number;

/** Compiled SM 6.6 pipeline map owned by VirtualGeometryPass. */
export interface VirtualGeometryPipelineMap {
	/** Counter-to-indirect-argument sync pipeline. */
	syncArgs: GpuResource<'pipeline'>;
	/** Per-frame page seen and streaming request ring clear pipeline. */
	clearPageSeen: GpuResource<'pipeline'>;
	/** GPU instance frustum and HZB culling pipeline. */
	cullInstances: GpuResource<'pipeline'>;
	/** GPU DAG group cut and cluster culling pipeline. */
	cullGroups: GpuResource<'pipeline'>;
	/** Post-pass disoccluded cluster culling pipeline. */
	postCullClusters: GpuResource<'pipeline'>;
	/** 64-bit VisBuffer clear pipeline when 64-bit atomics are enabled. */
	clearVisBuf?: GpuResource<'pipeline'>;
	/** Software compute rasterizer pipeline for micro-triangle clusters. */
	swRaster?: GpuResource<'pipeline'>;
	/** Hardware opaque mesh shader pipeline writing 64-bit atomic VisBuffer. */
	hwInt64Mesh?: GpuResource<'pipeline'>;
	/** Hardware alpha-test masked mesh shader pipeline writing 64-bit atomic VisBuffer. */
	hwMaskedInt64Mesh?: GpuResource<'pipeline'>;
	/** Hardware opaque fallback mesh shader pipeline writing R32_UINT and D32_FLOAT. */
	hwFallbackMesh?: GpuResource<'pipeline'>;
	/** Hardware alpha-test masked fallback mesh shader pipeline writing R32_UINT and D32_FLOAT. */
	hwMaskedFallbackMesh?: GpuResource<'pipeline'>;
	/** Bin 0 Bindless Uber-PBR deferred resolve compute pipeline. */
	pbrResolve: GpuResource<'pipeline'>;
	/** Fullscreen Standard-Z depth export graphics pipeline. */
	depthExport?: GpuResource<'pipeline'>;
	/** Diagnostic visualization compute pipeline. */
	debugVisualize: GpuResource<'pipeline'>;
}

/** Compiled pipelines and shader modules returned by compileVirtualGeometryPipelines. */
export interface VirtualGeometryPipelineBundle {
	/** Compiled compute, mesh, and graphics pipelines. */
	pipelines: VirtualGeometryPipelineMap;
	/** Underlying shader modules retained for clean disposal. */
	shaders: GpuResource<'shader'>[];
}

/** Core GPU buffers allocated for culling, indirect dispatch, and cluster queues. */
export interface VirtualGeometryCoreBuffers {
	/** UAV atomic counters and telemetry snapshot buffer. */
	counters: GpuResource<'buffer'>;
	/** Dedicated INDIRECT_ARGUMENT buffer for ExecuteIndirect dispatches. */
	dispatchArgs: GpuResource<'buffer'>;
	/** Active GPU-culled instances buffer (with current and previous world transforms). */
	activeInstances: GpuResource<'buffer'>;
	/** Main-pass occluded instances queue for Post Pass re-testing. */
	occludedInstances: GpuResource<'buffer'>;
	/** Visible clusters table referenced by VisBuffer payloads. */
	visibleClusters: GpuResource<'buffer'>;
	/** Main-pass occluded clusters queue for Post Pass re-testing. */
	postClusters: GpuResource<'buffer'>;
	/** Software compute rasterizer cluster index queue. */
	swQueue: GpuResource<'buffer'>;
	/** Hardware opaque mesh shader cluster index queue. */
	hwQueue: GpuResource<'buffer'>;
	/** Hardware alpha-test masked mesh shader cluster index queue. */
	hwMaskedQueue: GpuResource<'buffer'>;
}

/** Viewport-sized VisBuffer resources for 64-bit atomic or fallback rasterization. */
export interface VirtualGeometryVisTargets {
	/** 8x8-tiled 64-bit Visibility Buffer when 64-bit atomics are active. */
	visBuf: GpuResource<'buffer'> | null;
	/** Fallback R32_UINT VisID render target texture. */
	fallbackVisId: GpuResource<'texture'> | null;
	/** Fallback D32_FLOAT Reversed-Z depth texture. */
	fallbackDepth: GpuResource<'texture'> | null;
}

/** Compiles SM 6.6 compute, mesh, and graphics pipelines for VirtualGeometryPass. */
export function compileVirtualGeometryPipelines(
	device: NativeGpuDevice,
	useInt64Atomics: boolean,
): Promise<VirtualGeometryPipelineBundle>;

/** Allocates separated UAV counters, INDIRECT_ARGUMENT dispatchArgs, instance, and cluster buffers. */
export function allocateVirtualGeometryBuffers(
	device: NativeGpuDevice,
	maxActiveInstances: number,
	maxVisibleClusters: number,
): VirtualGeometryCoreBuffers;

/** Allocates viewport-sized VisBuffer storage for primary 64-bit or fallback HW paths. */
export function createVirtualGeometryVisTargets(
	device: NativeGpuDevice,
	useInt64Atomics: boolean,
	width: number,
	height: number,
): VirtualGeometryVisTargets;

/** Packs active VirtualGeometryMesh and InstancedVirtualGeometryMesh objects into the GPU batch buffer. */
export function packAndUploadDrawBatches(
	device: NativeGpuDevice,
	meshes: VirtualGeometryMesh[],
	materialSpans: VirtualGeometryBatchMaterialSpan[],
	batchF32: Float32Array,
	batchU32: Uint32Array,
	batchBuffer: GpuResource<'buffer'>,
): number;
