import type {
	BinaryCommandEncoder,
	GpuResource,
	NativeGpuDevice,
	TextureResource,
} from '@casimir-gpu/gpu';
import type { Scene, Vector3 } from '../../index.d.ts';
import type { VirtualGeometryPass } from './VirtualGeometryPass.d.ts';

/** Synchronizes UAV atomic counters into the dedicated INDIRECT_ARGUMENT dispatchArgs buffer. */
export function recordVirtualGeometrySyncArgs(
	encoder: BinaryCommandEncoder,
	pass: VirtualGeometryPass,
	u32: Uint32Array,
	baseFlags: number,
	mode: number,
	transitionArgsToIndirect?: boolean,
): void;

/** Records hybrid SW Compute + HW Mesh Shader (opaque and optional alpha-masked/WPO) rasterization. */
export function recordVirtualGeometryRasterStage(
	encoder: BinaryCommandEncoder,
	pass: VirtualGeometryPass,
	u32: Uint32Array,
	baseFlags: number,
	width: number,
	height: number,
	clearTargets: boolean,
	hasMasked: boolean,
	wpoPso?: GpuResource<'pipeline'> | null,
	elapsedTimeBits?: number,
): void;

/** Parameters for recordVirtualGeometryDepthExport. */
export interface VirtualGeometryDepthExportParams {
	/** Active native GPU device. */
	device: NativeGpuDevice;
	/** Compiled fullscreen Depth Export graphics pipeline. */
	pipeline: GpuResource<'pipeline'> | null;
	/** Target D32_FLOAT Standard-Z depth texture (e.g. NativeRenderer._depthTarget). */
	depthTarget: TextureResource | null;
	/** Bindless SRV index of 64-bit VisBuffer or fallback D32 texture. */
	srcSrv: number;
	/** Render viewport width in pixels. */
	width: number;
	/** Render viewport height in pixels. */
	height: number;
	/** True when reading depth from the 64-bit Visibility Buffer. */
	useInt64Atomics: boolean;
}

/** Optional Casimir G-Buffer targets populated by Bin 0 Uber-PBR Resolve. */
export interface VirtualGeometryGBufferTargets {
	/** Standard-Z depth target texture. */
	depth?: TextureResource | null;
	/** World normal + roughness target texture. */
	normalRoughness?: TextureResource | null;
	/** Albedo + metallic target texture. */
	albedoMetallic?: TextureResource | null;
	/** Screen-space motion vector target texture. */
	motionVectors?: TextureResource | null;
}

/** Parameters for recordVirtualGeometryPbrResolve. */
export interface VirtualGeometryPbrResolveParams {
	/** Active native GPU device. */
	device: NativeGpuDevice;
	/** Compiled Bin 0 Uber-PBR compute pipeline. */
	pipeline: GpuResource<'pipeline'> | null;
	/** Output HDR color target texture. */
	frameTarget: TextureResource | null;
	/** Optional G-Buffer targets to populate simultaneously. */
	gBuffer?: VirtualGeometryGBufferTargets | null;
	/** Viewport width in pixels. */
	width: number;
	/** Viewport height in pixels. */
	height: number;
	/** Current-frame Reversed-Z view-projection matrix. */
	viewProjRevZ: Float32Array;
	/** Previous-frame view-projection matrix for motion vectors. */
	prevViewProj?: Float32Array | null;
	/** World-space camera position. */
	cameraPos: Vector3;
	/** Clear color RGB triple. */
	clearRgb: number[];
	/** Bindless SRV of 64-bit VisBuffer or fallback R32_UINT VisID texture. */
	visSrv: number;
	/** Bindless SRV of fallback D32_FLOAT depth texture (0 in 64-bit mode). */
	fallbackDepthSrv: number;
	/** Bindless SRV of visible clusters buffer. */
	visibleClustersSrv: number;
	/** Bindless SRV of active instances buffer. */
	activeInstancesSrv: number;
	/** Bindless SRV of chunked GpuPagePool SRV table. */
	poolSrvTableIndex: number;
	/** Bindless SRV of VirtualGeometryMaterialTable buffer. */
	materialsSrv: number;
	/** Fixed page slot size in bytes. */
	slotSizeBytes: number;
	/** Active Three.js scene (for environment map metadata). */
	scene?: Scene | null;
	/** Owning NativeRenderer facade. */
	renderer?: {
		_textureIndex?: ( texture: unknown ) => number;
		_currentFrame?: {
			lights?: { srvIndex?: number; count?: number; ambient?: number[] };
			ambient?: number[];
		};
	} | null;
	/** Optional scene lights descriptor from RenderGraph context. */
	contextLights?: { srvIndex?: number; count?: number; ambient?: number[] } | null;
	/** Current-frame sub-pixel TAA/DLSS jitter in pixels. */
	jitter?: number[] | null;
	/** Previous-frame sub-pixel TAA/DLSS jitter in pixels. */
	prevJitter?: number[] | null;
	/** Reusable 64-word Uint32 scratch buffer. */
	scratchU32: Uint32Array;
	/** Float32 view sharing scratchU32's backing ArrayBuffer. */
	scratchF32: Float32Array;
}

/** Records the fullscreen Standard-Z Depth Export pass into NativeRenderer._depthTarget. */
export function recordVirtualGeometryDepthExport(
	encoder: BinaryCommandEncoder,
	params: VirtualGeometryDepthExportParams,
): boolean;

/** Records the Bin 0 Bindless Uber-PBR Deferred Resolve Compute Pass. */
export function recordVirtualGeometryPbrResolve(
	encoder: BinaryCommandEncoder,
	params: VirtualGeometryPbrResolveParams,
): boolean;

/** Parameters for recordVirtualGeometryOutputStage. */
export interface VirtualGeometryOutputStageParams {
	/** Active RenderGraph execution context. */
	context: import('./VirtualGeometryPass.d.ts').VirtualGeometryRecordContext;
	/** Mutable 64-word frame constants array. */
	u32: Uint32Array;
	/** Viewport width in pixels. */
	width: number;
	/** Viewport height in pixels. */
	height: number;
	/** Current-frame Reversed-Z view-projection matrix. */
	viewProjRevZ: Float32Array;
	/** Bindless SRV of 64-bit VisBuffer or fallback depth texture. */
	hzbSrcSrv: number;
	/** Clear RGB triple. */
	clearRgb: number[];
	/** Bindless texture SRV resolver. */
	texIndexer: ( texture: unknown ) => number;
	/** True when any visible mesh uses a custom TSL/HLSL material bin. */
	hasCustomBins: boolean;
	/** Current elapsed scene time in seconds. */
	elapsedTime: number;
	/** Frame delta time in seconds. */
	deltaTime: number;
}

/** Records Stage 4 output shading (Depth Export + Tiled Bins / Bin 0 PBR / Debug). */
export function recordVirtualGeometryOutputStage(
	encoder: BinaryCommandEncoder,
	pass: VirtualGeometryPass,
	opts: VirtualGeometryOutputStageParams,
): void;
