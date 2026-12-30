import type { BinaryCommandEncoder, BufferResource, NativeGpuDevice, TextureResource } from '@casimir-gpu/gpu';
import type { DirectionalLight, NativeRenderer, PassRecordContext } from '@casimir-gpu/three';

/** Configuration options for ShadowMapPass. */
export interface ShadowMapPassOptions {
	/** Optional RenderGraph pass identifier. */
	id?: string;
	/** Optional display name. */
	name?: string;
	/** Whether the pass starts enabled. */
	enabled?: boolean;
	/** Explicit RenderGraph dependencies. */
	dependencies?: string[];
	/** Directional light to cast cascades from (defaults to first visible shadow-casting DirectionalLight). */
	light?: DirectionalLight | null;
	/** Number of shadow cascades (1..4, default 4). */
	cascades?: number;
	/** Square shadow map resolution per cascade (default 2048). */
	resolution?: number;
	/** Practical split scheme logarithmic/linear blend factor (0..1, default 0.75). */
	lambda?: number;
	/** Maximum shadow draw distance in world units (default 250). */
	maxDistance?: number;
	/** Constant depth bias (default 0.0005). */
	bias?: number;
	/** Normal-offset bias (default 0.02). */
	normalBias?: number;
}

/** Atomic, opt-in Cascaded Shadow Map (CSM) raster pass for DirectionalLight shadows. */
export class ShadowMapPass {
	/** Read-only pass marker. */
	readonly isRenderPass: boolean;
	/** Pass type string. */
	readonly type: string;
	/** Stable RenderGraph pass identifier. */
	id: string;
	/** Display name used in diagnostics. */
	name: string;
	/** Whether this shadow pass executes each frame. */
	enabled: boolean;
	/** Explicit RenderGraph pass dependencies. */
	dependencies: string[];
	/** Directional light bound to this shadow pass. */
	light: DirectionalLight | null;
	/** Active cascade count (1..4). */
	cascades: number;
	/** Square depth map resolution per cascade. */
	resolution: number;
	/** PSSM logarithmic/linear split blend factor. */
	lambda: number;
	/** Maximum shadow distance from the camera. */
	maxDistance: number;
	/** Constant depth bias. */
	bias: number;
	/** Normal-offset depth bias. */
	normalBias: number;
	/** Packed column-major cascade view-projection matrices (`cascades * 16` floats). */
	readonly cascadeMatrices: Float32Array;
	/** Cascade far-plane split distances in camera view space. */
	readonly cascadeSplits: Float32Array;
	/** Native D3D12 `D32_FLOAT` `Texture2DArray` holding all cascades. */
	shadowTexture: TextureResource | null;
	/** Structured GPU buffer holding cascade matrices, splits, and biases. */
	paramsBuffer: BufferResource | null;
	/** Bindless SRV descriptor index of `shadowTexture`. */
	srvIndex: number;
	/** Bindless SRV descriptor index of `paramsBuffer`. */
	paramsSrvIndex: number;

	/**
	 * Creates a ShadowMapPass.
	 * @param {ShadowMapPassOptions} [options] - Light, cascade count, resolution, and bias configuration.
	 */
	constructor( options?: ShadowMapPassOptions );
	/**
	 * Attaches this pass ahead of OpaqueForwardPass in the renderer's RenderGraph.
	 * @param {NativeRenderer} renderer - Active NativeRenderer.
	 * @param {{ before?: string }} [options] - Optional RenderGraph insertion target.
	 * @returns {this} This pass instance.
	 */
	attach( renderer: NativeRenderer, options?: { before?: string } ): this;
	/**
	 * Compiles depth-only shadow shaders and allocates the CSM Texture2DArray and params buffer.
	 * @param {NativeGpuDevice} device - Native GPU device.
	 * @param {NativeRenderer | null} [renderer] - Active renderer.
	 * @returns {Promise<this>} Compiled pass instance.
	 */
	compile( device: NativeGpuDevice, renderer?: NativeRenderer | null ): Promise<this>;
	/**
	 * Records all cascade depth passes and publishes shadow map descriptors to context.renderState.shadowMap.
	 * @param {BinaryCommandEncoder} encoder - Active command encoder.
	 * @param {PassRecordContext} [context] - Frame context.
	 * @returns {this} This pass instance.
	 */
	record( encoder: BinaryCommandEncoder, context?: PassRecordContext ): this;
	/**
	 * Releases all GPU resources owned by this shadow pass.
	 * @returns {void}
	 */
	dispose(): void;
}

/** Atomic SM 6.6 HLSL helper sampling the CSM `Texture2DArray` and params buffer published on `renderState.shadowMap`. */
export const SHADOW_MAP_CSM_HLSL: string;
