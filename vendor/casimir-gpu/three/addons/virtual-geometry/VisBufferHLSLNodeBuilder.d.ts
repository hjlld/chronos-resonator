import type { Camera, Material, NativeRenderer } from '@casimir-gpu/three';
import { HLSLNodeBuilder } from '@casimir-gpu/three/tsl';

/** Descriptor for one live uniform binding extracted from a TSL NodeMaterial. */
export interface VisBufferUniformBinding {
	/** Generated HLSL uniform identifier. */
	name: string;
	/** Upstream TSL uniform type name. */
	type: string;
	/** Source TSL uniform node holding live `.value`. */
	node: { value?: unknown };
	/** Byte offset inside the per-bin bindless user uniform buffer. */
	byteOffset: number;
	/** Byte size of the uniform slot. */
	bytes: number;
	/** True when the binding stores a bindless texture/buffer SRV index. */
	isResource: boolean;
}

/** Options for VisBufferHLSLNodeBuilder. */
export interface VisBufferNodeBuilderOptions {
	/** Optional camera passed to upstream NodeBuilder. */
	camera?: Camera;
	/** Whether 64-bit Visibility Buffer mode is active (default true). */
	useInt64VisBuf?: boolean;
}

/** Custom HLSL material descriptor accepted by VisBufferHLSLNodeBuilder.buildFromHlslMaterial. */
export interface CustomHlslBinMaterial {
	/** Optional HLSL surface function defining `float4 VgEvalCustomSurface(VgSurfaceInput surf)`. */
	vgSurfaceHlsl?: string;
	/** Optional fallback fragment HLSL source. */
	fragmentSource?: string;
	/** Optional shared WPO HLSL function defining `float3 VgEvalWpoOffset(...)`. */
	vgWpoHlsl?: string;
	/** Conservative maximum WPO displacement in local meters for cluster bounds padding. */
	maxWpoDisplacement?: number;
	/** Optional bindless GPU buffer exposed to custom HLSL via `VgGetUserDataSrv()`. */
	vgUserBuffer?: { handle?: number } | null;
}

/** Compiled resolve and optional WPO mesh shader bundle for one custom material bin. */
export interface CompiledVisBufferBinShaders {
	/** Tiled SM 6.6 cs_6_6 VisBuffer resolve shader source. */
	resolveShader: string;
	/** Optional bit-exact WPO ms_6_6 mesh shader source (null when no WPO). */
	wpoMeshShader: string | null;
	/** Extracted user uniform bindings. */
	uniformBindings: VisBufferUniformBinding[];
	/** Required byte size for the per-bin user uniform buffer. */
	uniformBufferBytes: number;
	/** Conservative maximum WPO displacement in local meters. */
	maxWpoDisplacement: number;
}

/** Builds a WPO Hardware Mesh Shader (ms_6_6) sharing VgEvalWpoOffset with Resolve. */
export function buildWpoHwMeshHlsl( wpoFnHlsl: string ): string;

/**
 * Lowers Three.js TSL NodeMaterial and custom HLSLMaterial shaders into SM 6.6 cs_6_6
 * 8x8-Tile VisBuffer Resolve shaders with analytic SampleGrad derivatives and shared WPO.
 */
export class VisBufferHLSLNodeBuilder extends HLSLNodeBuilder {
	/** Whether 64-bit VisBuffer mode is targeted. */
	readonly useInt64VisBuf: boolean;
	/** Optional shared WPO HLSL function source. */
	wpoHlsl: string | null;
	/** Conservative maximum WPO displacement in local meters. */
	maxWpoDisplacement: number;
	/** Extracted live user uniform bindings. */
	uniformBindings: VisBufferUniformBinding[];
	/** Byte size of the bindless per-bin user uniform buffer. */
	uniformBufferBytes: number;
	/** Generated tiled cs_6_6 VisBuffer Resolve shader source. */
	resolveShader: string;
	/** Optional generated WPO ms_6_6 mesh shader source. */
	wpoMeshShader: string | null;

	/** Creates a VisBufferHLSLNodeBuilder for one TSL NodeMaterial. */
	constructor(
		material: Material,
		renderer?: NativeRenderer | Record<string, unknown>,
		options?: VisBufferNodeBuilderOptions,
	);
	/** Emits the tiled cs_6_6 VisBuffer Resolve shader and optional WPO mesh shader. */
	buildCode(): void;
	/** Compiles a custom HLSLMaterial descriptor directly into tiled VisBuffer Resolve + optional WPO shaders. */
	static buildFromHlslMaterial(
		material: CustomHlslBinMaterial,
		useInt64VisBuf?: boolean,
	): CompiledVisBufferBinShaders;
}
