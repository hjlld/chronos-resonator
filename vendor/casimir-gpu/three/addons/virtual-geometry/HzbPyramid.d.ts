import type { BinaryCommandEncoder, BufferResource, NativeGpuDevice } from '@casimir-gpu/gpu';

/** Dimensions and flat buffer offset for one HZB pyramid mip level. */
export interface HzbMipInfo {
  /** Element offset into the flat float HZB buffer. */
  offset: number;
  /** Mip width in texels. */
  width: number;
  /** Mip height in texels. */
  height: number;
}

/**
 * Double-buffered conservative Reversed-Z Min-Z HZB pyramid (previous + current frame)
 * stored in flat mip-packed GPU buffers for zero-view-churn two-pass occlusion culling.
 */
export class HzbPyramid {
  /** Owning native GPU device. */
  readonly device: NativeGpuDevice;
  /** True when Mip 0 reads 64-bit VisBuffer rather than D32_FLOAT texture. */
  readonly useInt64VisBuf: boolean;
  /** Base Mip 0 width in texels. */
  width: number;
  /** Base Mip 0 height in texels. */
  height: number;
  /** Per-mip layout descriptors. */
  mips: HzbMipInfo[];
  /** Bindless SRV index of the GPU mip descriptor buffer. */
  mipInfoSrv: number;
  /** Double-buffered HZB GPU storage buffers. */
  buffers: [ BufferResource | null, BufferResource | null ];
  /** Active current-frame buffer index (0 or 1). */
  currSlot: number;
  /** True once at least one frame has built a valid HZB for temporal occlusion culling. */
  hasPreviousFrame: boolean;
  /** Bindless SRV index of the most recently recorded HZB pyramid in the current frame. */
  latestBuiltSrv: number;

  /**
   * Creates an HZB pyramid manager.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {boolean} [useInt64VisBuf] - Whether Mip 0 reads 64-bit VisBuffer or fallback D32 texture.
   */
  constructor( device: NativeGpuDevice, useInt64VisBuf?: boolean );
  /** Compiles HZB Mip 0 extraction and downsample compute pipelines. */
  compile(): Promise<this>;
  /** Ensures double-buffered HZB storage matches the active viewport size. */
  ensureSize( viewportWidth: number, viewportHeight: number ): this;
  /** Returns SRV descriptor index of the previous frame's completed HZB, or 0 on frame 0 / resize. */
  getPreviousSrv(): number;
  /** Returns SRV descriptor index of the current frame's HZB pyramid. */
  getCurrentSrv(): number;
  /** Records HZB Mip 0 extraction and full Min-Z mip-chain reduction into the current HZB buffer. */
  recordBuild( encoder: BinaryCommandEncoder, srcSrv: number, viewportWidth: number, viewportHeight: number, invertStandardZ?: boolean ): void;
  /** Marks the current HZB valid and swaps double-buffer slots for the next frame. */
  commitFrame(): void;
  /** Releases all GPU pipelines, shaders, and buffers owned by this HZB pyramid. */
  dispose(): void;
}
