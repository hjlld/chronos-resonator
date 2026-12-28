import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource } from '@casimir-gpu/gpu';
import type { Camera, Material, NativeRenderer, Scene } from '../../index.d.ts';
import type { GpuPagePool } from './GpuPagePool.d.ts';
import type { HzbPyramid } from './HzbPyramid.d.ts';
import type { PageStreamingManager, PageStreamingManagerOptions } from './PageStreamingManager.d.ts';
import type {
	VirtualGeometryDetailWaitOptions,
	VirtualGeometryLifecycleCallback,
	VirtualGeometryLifecycleEvent,
	VirtualGeometryLifecycleEventType,
	VirtualGeometryLifecycleOptions,
	VirtualGeometryWaitOptions,
} from './VirtualGeometryLifecycle.d.ts';
import type { VirtualGeometryMaterialBins } from './VirtualGeometryMaterialBins.d.ts';
import type { VirtualGeometryMaterialTable } from './VirtualGeometryMaterialTable.d.ts';
import type { VirtualGeometryGBufferTargets } from './VirtualGeometryResolveStage.d.ts';

/** Pre-frame render context consumed by VirtualGeometryPass.beforeRender. */
export interface VirtualGeometryBeforeRenderContext {
	/** Active Three.js scene graph. */
	scene?: Scene;
}

/** RenderGraph frame execution context consumed by VirtualGeometryPass.record. */
export interface VirtualGeometryRecordContext {
	/** Active Three.js scene graph. */
	scene: Scene;
	/** Active camera used to render the view. */
	camera: Camera;
	/** Optional monotonic frame index supplied by RenderGraph execution. */
	frame?: number;
	/** Color target receiving the lit HDR or diagnostic output. */
	frameTarget?: TextureResource | null;
	/** Optional Standard-Z depth target override (defaults to gBuffer.depth or renderer._depthTarget). */
	depthTarget?: TextureResource | null;
	/** Optional Casimir G-Buffer targets populated alongside HDR color. */
	gBuffer?: VirtualGeometryGBufferTargets | null;
	/** Optional scene light descriptor buffer and count. */
	lights?: { srvIndex?: number; count?: number; ambient?: number[] } | null;
	/** Render viewport width and height in pixels. */
	viewport?: { width: number; height: number } | null;
	/** Owning NativeRenderer facade. */
	renderer?: {
		clearColor?: number | { r: number; g: number; b: number };
		_depthTarget?: TextureResource | null;
		_textureIndex?: ( texture: unknown ) => number;
		_currentFrame?: {
			lights?: { srvIndex?: number; count?: number; ambient?: number[] };
			ambient?: number[];
			textureIndexer?: ( texture: unknown ) => number;
		};
		info?: { render?: { frame?: number } };
	} | null;
	/** Mutable per-frame render state shared across RenderGraph passes. */
	renderState?: {
		targetsPrepopulated?: boolean;
		gBuffer?: VirtualGeometryGBufferTargets | null;
		jitter?: number[] | null;
	} | null;
}

/** Output shading mode for VirtualGeometryPass. */
export type VirtualGeometryRenderMode = 'pbr' | 'debug';

/** Diagnostic visualization modes supported when renderMode is 'debug'. */
export type VirtualGeometryDebugView = 'cluster' | 'triangle' | 'rasterMode' | 'lod';

/** Configuration options for VirtualGeometryPass. */
export interface VirtualGeometryPassOptions extends VirtualGeometryLifecycleOptions {
	/** RenderGraph pass identifier (default 'VirtualGeometryPass'). */
	id?: string;
	/** RenderGraph display name. */
	name?: string;
	/** Whether the pass starts enabled (default true). */
	enabled?: boolean;
	/** Chunked GPU page pool VRAM budget in megabytes (default 256). */
	pagePoolBudgetMB?: number;
	/** Fixed page slot size in bytes (default 131072). */
	pageSlotSizeBytes?: number;
	/** Maximum surviving visible clusters per frame (default 262144). */
	maxVisibleClusters?: number;
	/** Maximum surviving GPU-culled active instances per frame (default 131072). */
	maxActiveInstances?: number;
	/** Screen-space geometric error threshold in pixels (default 1.0). */
	errorThresholdPx?: number;
	/** Projected cluster diameter threshold in pixels for SW Compute routing (default 48.0). */
	swClusterThresholdPx?: number;
	/** Enable Two-Pass HZB occlusion culling (default true). */
	twoPassOcclusion?: boolean;
	/** Enable GPU-driven Out-of-Core page streaming (default true). */
	enableStreaming?: boolean;
	/** Configuration options forwarded to PageStreamingManager. */
	streamingOptions?: PageStreamingManagerOptions;
	/** Output shading mode: 'pbr' (Bin 0 Bindless Uber-PBR) or 'debug' (default 'pbr'). */
	renderMode?: VirtualGeometryRenderMode;
	/** Active diagnostic visualization mode when renderMode is 'debug'. */
	debugView?: VirtualGeometryDebugView;
	/** Export Standard-Z depth (1.0 - z_rev) into NativeRenderer._depthTarget (default true). */
	exportDepth?: boolean;
	/** Force HW-only D32+R32 fallback path even when Options11 64-bit atomics are available. */
	forceHardwareFallback?: boolean;
}

/** GPU cluster routing and two-pass occlusion telemetry returned by readStatsAsync(). */
export interface VirtualGeometryStats {
	/** Main Pass clusters routed to the SW Compute rasterizer. */
	swClusters: number;
	/** Main Pass clusters routed to the HW Mesh Shader rasterizer (opaque + masked). */
	hwClusters: number;
	/** Post Pass newly disoccluded clusters routed to the SW Compute rasterizer. */
	postSwClusters: number;
	/** Post Pass newly disoccluded clusters routed to the HW Mesh Shader rasterizer. */
	postHwClusters: number;
	/** Total visible clusters emitted across Main and Post passes. */
	totalVisibleClusters: number;
	/** Instances occluded in Main Pass by previous-frame HZB. */
	occludedInstances: number;
	/** Clusters occluded in Main Pass by previous-frame HZB. */
	occludedClusters: number;
	/** Surviving Main Pass active instances. */
	activeInstances: number;
}

/** Computes a column-major Reversed-Z D3D12 view-projection matrix (Near=1, Far=0) with optional sub-pixel jitter. */
export function buildReversedZViewProj(
	camera: Camera,
	jitter?: readonly number[] | null,
	width?: number,
	height?: number,
): Float32Array;

/**
 * Opt-in RenderGraph pass executing GPU Instance Culling, Two-Pass HZB occlusion,
 * Out-of-Core page streaming, hybrid SW/HW VisBuffer rasterization, Depth Export, and Uber-PBR resolve.
 */
export class VirtualGeometryPass {
	/** RenderGraph pass identifier. */
	readonly id: string;
	/** RenderGraph pass display name. */
	readonly name: string;
	/** Whether the pass runs during frame recording. */
	enabled: boolean;
	/** Chunked GPU page pool VRAM budget in megabytes. */
	readonly pagePoolBudgetMB: number;
	/** Fixed page slot size in bytes. */
	readonly pageSlotSizeBytes: number;
	/** Maximum visible clusters per frame. */
	readonly maxVisibleClusters: number;
	/** Maximum active GPU-culled instances per frame. */
	readonly maxActiveInstances: number;
	/** Screen-space LOD error threshold in pixels. */
	errorThresholdPx: number;
	/** Projected cluster diameter threshold in pixels for SW Compute routing. */
	swClusterThresholdPx: number;
	/** Whether Two-Pass HZB occlusion culling is enabled. */
	twoPassOcclusion: boolean;
	/** Whether Out-of-Core page streaming is enabled. */
	enableStreaming: boolean;
	/** Options forwarded to PageStreamingManager on compile. */
	streamingOptions: PageStreamingManagerOptions;
	/** Active shading mode ('pbr' or 'debug'). */
	renderMode: VirtualGeometryRenderMode;
	/** Active diagnostic visualization mode when renderMode is 'debug'. */
	debugView: VirtualGeometryDebugView;
	/** Whether Standard-Z depth export to NativeRenderer._depthTarget is enabled. */
	exportDepth: boolean;
	/** Whether HW-only fallback mode is forced. */
	readonly forceHardwareFallback: boolean;
	/** Active native GPU device once compiled. */
	device: NativeGpuDevice | null;
	/** Owned chunked GPU page pool once compiled. */
	pagePool: GpuPagePool | null;
	/** Double-buffered Min-Z HZB pyramid manager once compiled. */
	hzb: HzbPyramid | null;
	/** Out-of-Core page streaming manager once compiled. */
	streaming: PageStreamingManager | null;
	/** Bindless GPU material record table once compiled. */
	materialTable: VirtualGeometryMaterialTable | null;
	/** 8x8 tile material binning manager for custom TSL/HLSL materials and WPO once compiled. */
	materialBins: VirtualGeometryMaterialBins | null;
	/** True when using the 64-bit descriptor-heap atomic hybrid SW+HW VisBuffer path. */
	useInt64Atomics: boolean;
	/** True once pipelines and buffers are compiled. */
	compiled: boolean;
	/** Current immutable lifecycle state snapshot. */
	readonly lifecycleState: VirtualGeometryLifecycleEvent;
	/** Consecutive zero-request GPU readbacks required before detailReady fires. */
	detailStableReadbacks: number;
	/** Option callback invoked once after the first Virtual Geometry frame (root LOD) is recorded. */
	onFirstPaint: VirtualGeometryLifecycleCallback | null;
	/** Option callback invoked whenever streaming residency or convergence progress updates. */
	onStreamingProgress: VirtualGeometryLifecycleCallback | null;
	/** Option callback invoked whenever LOD streaming converges for the current view. */
	onDetailReady: VirtualGeometryLifecycleCallback | null;

	/** Creates a VirtualGeometryPass. */
	constructor( options?: VirtualGeometryPassOptions );
	/** Subscribes a listener to 'firstPaint', 'streamingProgress', or 'detailReady'. */
	on( eventType: VirtualGeometryLifecycleEventType, listener: VirtualGeometryLifecycleCallback ): () => void;
	/** Resolves when the first Virtual Geometry frame (root LOD) has been recorded. */
	whenFirstPaint( options?: VirtualGeometryWaitOptions ): Promise<VirtualGeometryLifecycleEvent>;
	/** Resolves when LOD streaming has converged for the active camera view. */
	whenDetailReady( options?: VirtualGeometryDetailWaitOptions ): Promise<VirtualGeometryLifecycleEvent>;
	/** Resets convergence counters so subsequent frames re-verify LOD settlement. */
	resetDetailState(): void;
	/** Compiles SM 6.6 culling, HZB, rasterization, depth export, and Uber-PBR resolve pipelines. */
	compile( device: NativeGpuDevice ): Promise<this>;
	/** Pre-compiles and registers a custom TSL NodeMaterial or HLSLMaterial into a dedicated bin (1..31). */
	registerMaterial( material: Material, renderer?: NativeRenderer | Record<string, unknown> ): Promise<number>;
	/** Uploads visible VirtualGeometryMesh resident tables and Proxy BLAS buffers prior to DXR TLAS sync. */
	beforeRender( context?: VirtualGeometryBeforeRenderContext ): void;
	/** Records the full Virtual Geometry frame into the active command encoder. */
	record( encoder: BinaryCommandEncoder, context: VirtualGeometryRecordContext ): boolean;
	/** Reads back the most recent frame's GPU SW/HW routing and two-pass occlusion telemetry asynchronously. */
	readStatsAsync(): Promise<VirtualGeometryStats>;
	/** Releases all GPU pipelines, shaders, buffers, material table, streaming manager, HZB, and page pool. */
	dispose(): void;
}
