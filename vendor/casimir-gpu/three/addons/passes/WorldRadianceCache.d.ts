import type { BinaryCommandEncoder, BufferResource, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { NativeRenderer, PassRecordContext, RenderGraphContext } from '@casimir-gpu/three';

/**
 * Configuration options accepted by WorldRadianceCache.
 */
export interface WorldRadianceCacheOptions {
  /** Stable pass identifier. */
  id?: string;
  /** Diagnostic pass name. */
  name?: string;
  /** Whether the world cache is active. */
  enabled?: boolean;
  /** Finest cascade voxel size in world meters. */
  baseCellSize?: number;
  /** Maximum effective temporal samples blended per cache cell. */
  maxHistorySamples?: number;
  /** Unused frame count before a stale hash cell is evicted. */
  maxStaleFrames?: number;
  /** Per-deposit HDR radiance clamp to suppress fireflies. */
  fireflyClamp?: number;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies?: string[];
}

/**
 * GPU-resident 4-cascade Spatially Hashed Radiance Cache providing multi-bounce
 * global illumination for ReSTIR GI and DXR Reflections.
 */
export declare class WorldRadianceCache {
  /** Pass type tag. */
  readonly type: 'WorldRadianceCache';
  /** Stable pass identifier. */
  readonly id: string;
  /** Diagnostic pass name. */
  readonly name: string;
  /** Whether the cache is active. */
  enabled: boolean;
  /** Marks this object as a RenderGraph pass. */
  readonly isRenderPass: true;
  /** Does not directly require G-Buffer allocation on its own. */
  readonly needsGBuffer: false;
  /** Finest cascade voxel size in meters. */
  baseCellSize: number;
  /** Maximum temporal samples blended per cache cell. */
  maxHistorySamples: number;
  /** Unused frame count before stale eviction. */
  maxStaleFrames: number;
  /** Per-deposit HDR radiance clamp. */
  fireflyClamp: number;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies: string[];
  /** Hash fingerprint key buffer. */
  keysBuffer: BufferResource | null;
  /** Per-frame atomic fixed-point radiance accumulator buffer. */
  accumBuffer: BufferResource | null;
  /** Temporally resolved multi-bounce radiance buffer. */
  resolvedBuffer: BufferResource | null;
  /** Sample count and staleness metadata buffer. */
  metaBuffer: BufferResource | null;
  /** Bindless UAV index for keysBuffer. */
  keysUavIndex: number;
  /** Bindless UAV index for accumBuffer. */
  accumUavIndex: number;
  /** Bindless SRV index for resolvedBuffer. */
  resolvedSrvIndex: number;

  /**
   * Creates a WorldRadianceCache RenderGraph pass.
   * @param {WorldRadianceCacheOptions} [options] - Voxel scale and temporal accumulation options.
   */
  constructor( options?: WorldRadianceCacheOptions );
  /**
   * Requests a full hash table flush on the next recorded frame.
   * @returns {this}
   */
  reset(): this;
  /**
   * Allocates spatial hash buffers and compiles ResolveWorldCacheCS.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {NativeRenderer | null} [renderer] - Active renderer.
   * @returns {Promise<this>}
   */
  compile( device: NativeGpuDevice, renderer?: NativeRenderer | null ): Promise<this>;
  /**
   * Publishes cache bindless indices onto the active renderer before RT passes record.
   * @param {RenderGraphContext} context - Pre-render context.
   */
  beforeRender( context: RenderGraphContext ): void;
  /**
   * Resolves newly deposited frame bounce samples into the persistent world cache.
   * @param {BinaryCommandEncoder} encoder - Command encoder.
   * @param {PassRecordContext} [context] - Frame render context.
   * @returns {this}
   */
  record( encoder: BinaryCommandEncoder, context?: PassRecordContext ): this;
  /**
   * Destroys all spatial hash GPU buffers and compiled pipelines.
   */
  dispose(): void;
}
