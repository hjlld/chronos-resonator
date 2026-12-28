import type {
	BinaryCommandEncoder,
	BufferResource,
	GpuResource,
	NativeGpuDevice,
	TextureResource,
} from '@casimir-gpu/gpu';
import type { Material, NativeRenderer, Vector3 } from '../../index.d.ts';
import type { VirtualGeometryGBufferTargets } from './VirtualGeometryResolveStage.d.ts';
import type { VisBufferUniformBinding } from './VisBufferHLSLNodeBuilder.d.ts';

/** Compiled custom material bin record owned by VirtualGeometryMaterialBins. */
export interface VirtualGeometryBinEntry {
	/** Assigned bin ID (1..31). */
	binId: number;
	/** Source Three.js NodeMaterial or HLSLMaterial. */
	material: Material;
	/** Compiled tiled cs_6_6 VisBuffer Resolve compute pipeline. */
	resolvePso: GpuResource<'pipeline'>;
	/** Optional compiled bit-exact WPO ms_6_6 mesh pipeline. */
	wpoPso: GpuResource<'pipeline'> | null;
	/** Generated tiled resolve HLSL source. */
	resolveShader: string;
	/** Optional generated WPO mesh shader HLSL source. */
	wpoMeshShader: string | null;
	/** Extracted user uniform bindings. */
	uniformBindings: VisBufferUniformBinding[];
	/** Byte size of the user uniform buffer. */
	uniformBufferBytes: number;
	/** GPU buffer holding live user uniform values. */
	uniformBuffer: BufferResource | null;
	/** Bindless SRV index of uniformBuffer (0 if no uniforms). */
	uniformSrv: number;
	/** Conservative maximum WPO displacement in local meters. */
	maxWpoDisplacement: number;
}

/** Parameters for VirtualGeometryMaterialBins.recordTiledResolve. */
export interface VirtualGeometryTiledResolveParams {
	/** Viewport width in pixels. */
	width: number;
	/** Viewport height in pixels. */
	height: number;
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
	/** Output HDR color target texture. */
	frameTarget: TextureResource | null;
	/** Optional Casimir G-Buffer targets. */
	gBuffer?: VirtualGeometryGBufferTargets | null;
	/** Clear RGB triple. */
	clearRgb: number[];
	/** Current-frame Reversed-Z view-projection matrix. */
	viewProjRevZ: Float32Array;
	/** Previous-frame view-projection matrix for motion vectors. */
	prevViewProj?: Float32Array | null;
	/** World-space camera position. */
	cameraPos: Vector3;
	/** Scene ambient RGB triple. */
	ambient: number[];
	/** Bindless SRV of scene lights buffer. */
	lightsSrv: number;
	/** Active light count. */
	lightCount: number;
	/** Environment map SRV (0xffff if procedural sky). */
	envSrv: number;
	/** 1 if cube environment map, 0 if equirectangular. */
	envIsCube: number;
	/** Environment intensity scalar. */
	envIntensity: number;
	/** Current elapsed scene time in seconds (for WPO / TSL time). */
	elapsedTime: number;
	/** Previous frame elapsed scene time in seconds (for WPO motion vectors). */
	prevTime: number;
	/** Frame delta time in seconds. */
	deltaTime: number;
	/** Optional current-frame subpixel jitter in pixels. */
	jitter?: number[] | null;
	/** Optional previous-frame subpixel jitter in pixels. */
	prevJitter?: number[] | null;
	/** Reusable 64-word Uint32 scratch buffer. */
	scratchU32: Uint32Array;
	/** Float32 view sharing scratchU32's backing ArrayBuffer. */
	scratchF32: Float32Array;
}

/** Manages 8x8 Tile Material Binning, custom TSL/HLSL bins, live uniforms, and shared WPO pipelines. */
export class VirtualGeometryMaterialBins {
	/** Owning native GPU device. */
	readonly device: NativeGpuDevice;
	/** Whether 64-bit VisBuffer mode is active. */
	readonly useInt64Atomics: boolean;
	/** True once classifier and Bin 0 tiled pipelines are compiled. */
	compiled: boolean;

	/** Creates a VirtualGeometryMaterialBins manager. */
	constructor( device: NativeGpuDevice, useInt64Atomics: boolean );
	/** Compiles Tile Classifier, Bin Sync, and Bin 0 Tiled Uber-PBR pipelines. */
	compile(): Promise<this>;
	/** Registers and compiles a custom TSL NodeMaterial or HLSLMaterial into a dedicated bin (1..31). */
	registerMaterial( material: Material, renderer?: NativeRenderer | Record<string, unknown> ): Promise<number>;
	/** Returns the assigned bin ID (0 for Uber-PBR, 1..31 for registered custom materials). */
	getBinId( material: Material ): number;
	/** Returns all registered custom material bins. */
	getCustomBins(): VirtualGeometryBinEntry[];
	/** Returns the active WPO mesh pipeline when any registered bin uses WPO, or null. */
	getActiveWpoPipeline(): GpuResource<'pipeline'> | null;
	/** Ensures tile list buffer capacity matches the active viewport. */
	ensureTileBuffer( width: number, height: number ): number;
	/** Uploads live uniform values for all registered custom material bins. */
	syncUniforms( textureIndexer?: ( ( texture: unknown ) => number ) | null ): void;
	/** Records 8x8 Tile Classification and per-bin ExecuteIndirect shading. */
	recordTiledResolve( encoder: BinaryCommandEncoder, params: VirtualGeometryTiledResolveParams ): boolean;
	/** Releases all binning pipelines, shaders, uniform buffers, and tile buffers. */
	dispose(): void;
}
