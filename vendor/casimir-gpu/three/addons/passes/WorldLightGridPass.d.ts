import type { BinaryCommandEncoder, BufferResource, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { NativeRenderer, PassRecordContext, RenderGraphContext, VectorLike } from '@casimir-gpu/three';

/**
 * Configuration options accepted by WorldLightGridPass.
 */
export interface WorldLightGridPassOptions {
  /** Stable pass identifier. */
  id?: string;
  /** Diagnostic pass name. */
  name?: string;
  /** Whether the light-grid pass is active. */
  enabled?: boolean;
  /** Number of grid cells along X (1..128). */
  dimX?: number;
  /** Number of grid cells along Y (1..128). */
  dimY?: number;
  /** Number of grid cells along Z (1..128). */
  dimZ?: number;
  /** Optional [dimX, dimY, dimZ] tuple shorthand. */
  dimensions?: readonly [number, number, number];
  /** Camera-centered world cube extent in meters when explicit bounds are not supplied. */
  extent?: number;
  /** Optional fixed world-space minimum corner [x, y, z]. */
  boundsMin?: VectorLike | null;
  /** Optional fixed world-space maximum corner [x, y, z]. */
  boundsMax?: VectorLike | null;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies?: string[];
}

/**
 * Optional atomic RenderGraph compute pass that bins scene lights into a self-describing
 * world-space 3D bitmask grid for multi-bounce path tracing, ReSTIR DI/GI, and custom HLSL shaders.
 */
export declare class WorldLightGridPass {
  /** Pass type tag. */
  readonly type: 'WorldLightGridPass';
  /** Stable pass identifier. */
  readonly id: string;
  /** Diagnostic pass name. */
  readonly name: string;
  /** Whether the pass is active. */
  enabled: boolean;
  /** Marks this object as a RenderGraph pass. */
  readonly isRenderPass: true;
  /** Marks this object as a compute pass. */
  readonly isComputePass: true;
  /** Does not require G-Buffer allocation on its own. */
  readonly needsGBuffer: false;
  /** Grid X resolution. */
  dimX: number;
  /** Grid Y resolution. */
  dimY: number;
  /** Grid Z resolution. */
  dimZ: number;
  /** World extent used for camera-centered bounds. */
  extent: number;
  /** Optional fixed world minimum corner. */
  boundsMin: number[] | null;
  /** Optional fixed world maximum corner. */
  boundsMax: number[] | null;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies: string[];
  /** Self-describing GPU bitmask buffer (3 header uint4s + per-cell uint4 masks). */
  gridBuffer: BufferResource | null;
  /** Bindless SRV index of gridBuffer. */
  gridSrvIndex: number;
  /** Bindless UAV index of gridBuffer. */
  gridUavIndex: number;
  /** Total number of 3D grid cells. */
  totalCells: number;

  /**
   * Creates a WorldLightGridPass RenderGraph pass.
   * @param {WorldLightGridPassOptions} [options] - Grid resolution, world bounds, and dependency options.
   */
  constructor(options?: WorldLightGridPassOptions);
  /**
   * Allocates the 3D bitmask buffer and compiles BuildWorldLightGridCS.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {NativeRenderer | null} [renderer] - Active renderer.
   * @returns {Promise<this>}
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer | null): Promise<this>;
  /**
   * Publishes the light-grid handle on the renderer before downstream ray-tracing passes record.
   * @param {RenderGraphContext} context - Pre-render context.
   */
  beforeRender(context: RenderGraphContext): void;
  /**
   * Computes world bounds and records the BuildWorldLightGridCS compute dispatch.
   * @param {BinaryCommandEncoder} encoder - Command encoder.
   * @param {PassRecordContext} [context] - Frame render context.
   * @returns {this}
   */
  record(encoder: BinaryCommandEncoder, context?: PassRecordContext): this;
  /**
   * Destroys the light-grid GPU buffer and compute pipeline.
   */
  dispose(): void;
}
