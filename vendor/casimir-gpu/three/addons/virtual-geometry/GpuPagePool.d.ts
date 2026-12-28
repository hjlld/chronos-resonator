import type { BufferResource, NativeGpuDevice } from '@casimir-gpu/gpu';

/** Sentinel value indicating a geometry page is not currently resident in GPU VRAM. */
export const INVALID_PAGE_SLOT: number;

/** Configuration options for a chunked GPU geometry page pool. */
export interface GpuPagePoolOptions {
  /** Total VRAM budget in megabytes across all chunks (default 256). */
  budgetMB?: number;
  /** Individual chunk buffer size in bytes (default 64 MiB). */
  chunkBytes?: number;
  /** Fixed byte stride per page slot (default 65536). */
  slotSizeBytes?: number;
}

/** Resolved physical chunk buffer and byte offset for one page slot. */
export interface GpuPageSlotLocation {
  /** Backing GPU ByteAddressBuffer chunk. */
  buffer: BufferResource;
  /** Byte offset within the chunk buffer. */
  byteOffset: number;
  /** Zero-based chunk index. */
  chunkIndex: number;
  /** Zero-based slot index within the chunk. */
  slotInChunk: number;
}

/**
 * Chunked GPU page pool storing fixed-size geometry pages across multiple
 * raw ByteAddressBuffer chunks to stay below per-buffer and IPC size ceilings.
 */
export class GpuPagePool {
  /** Owning native GPU device. */
  readonly device: NativeGpuDevice;
  /** Aligned byte stride of each resident page slot. */
  readonly slotSizeBytes: number;
  /** Byte size of each backing chunk buffer. */
  readonly chunkBytes: number;
  /** Number of page slots per chunk. */
  readonly slotsPerChunk: number;
  /** Maximum number of chunks within budget. */
  readonly maxChunks: number;
  /** Allocated backing chunks. */
  readonly chunks: Array<{ chunkIndex: number; buffer: BufferResource; srvIndex: number }>;
  /** Bindless SRV index of the pool chunk SRV lookup buffer. */
  poolSrvTableIndex: number;

  /**
   * Creates a chunked GPU geometry page pool.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {GpuPagePoolOptions} [options] - Budget, chunk size, and slot sizing options.
   */
  constructor( device: NativeGpuDevice, options?: GpuPagePoolOptions );
  /** Ensures the chunk SRV descriptor table and initial pool chunk are allocated on GPU. */
  ensureInitialized(): this;
  /** Reclaims slots whose GPU retirement frame has safely passed. */
  reclaimRetired( currentFrame: number ): number;
  /** Allocates a resident slot for a unique global page key. */
  allocateSlot( pageKey: string ): number;
  /** Schedules a resident page slot for safe 2-frame delayed retirement. */
  retireSlot( pageKey: string, currentFrame: number ): boolean;
  /** Uploads raw uncompressed page bytes into an allocated pool slot. */
  uploadPageBytes( packedSlot: number, pageBytes: Uint8Array ): boolean;
  /** Resolves chunk buffer and byte offset for a packed slot (for DirectStorage DMA). */
  resolveSlotLocation( packedSlot: number ): GpuPageSlotLocation | null;
  /** Releases all GPU buffers owned by this page pool. */
  dispose(): void;
}
