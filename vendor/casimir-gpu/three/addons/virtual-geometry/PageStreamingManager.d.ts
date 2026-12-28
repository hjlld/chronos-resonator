import type { BufferResource, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { GpuPagePool } from './GpuPagePool.d.ts';
import type { VirtualGeometryAsset, VirtualGeometryGDeflateDecoder } from './VirtualGeometryAsset.d.ts';

/** Maximum deduplicated page requests emitted per frame into PageRequestRing. */
export const VG_MAX_PAGE_REQUESTS: number;

/** Byte offset of the 32,768-bit resident-page touch bitset inside PageRequestRing. */
export const VG_TOUCHED_BITSET_OFFSET: number;

/** Total byte size of PageRequestRing (header + 1024 requests + 4KB touched bitset). */
export const VG_PAGE_REQUEST_RING_BYTES: number;

/** Byte size of GPU-only PageSeenBitset (131,072 bits = 16 KB). */
export const VG_PAGE_SEEN_BITSET_BYTES: number;

/** Configuration options for PageStreamingManager. */
export interface PageStreamingManagerOptions {
	/** Maximum streaming pages dispatched per frame (default 8). */
	maxPagesPerFrame?: number;
	/** Maximum concurrent async HTTP/VFS range fetches (default 6). */
	maxConcurrentFetches?: number;
	/** Maximum in-flight async GPU readback ring slots (default 3). */
	maxInFlightReadbacks?: number;
	/** Prefer native DirectStorage 1.2 DMA for local/casimir-asset URIs (default true). */
	preferDirectStorage?: boolean;
	/** Optional fallback GDeflate decompressor for HTTP Range streaming. */
	decompressGDeflate?: VirtualGeometryGDeflateDecoder | null;
	/** Optional internal activity callback notified on readback ingestion and page commits. */
	onActivity?: ( ( activity: {
		kind: 'readback' | 'commit';
		frameIndex: number;
		rawRequestCount: number;
		stats: PageStreamingStats;
	} ) => void ) | null;
}

/** Runtime telemetry reported by PageStreamingManager. */
export interface PageStreamingStats {
	/** Cumulative pages committed to VRAM. */
	streamedPages: number;
	/** Cumulative non-root pages evicted via 2-frame delayed LRU. */
	evictedPages: number;
	/** Cumulative pages loaded via native DirectStorage 1.2 DMA. */
	directStorageTransfers: number;
	/** Cumulative pages loaded via HTTP Range or custom VFS range fetcher. */
	httpRangeTransfers: number;
	/** Cumulative failed page transfers. */
	failedTransfers: number;
	/** Cumulative completed async GPU feedback readbacks. */
	readbacksCompleted: number;
	/** Currently resident evictable streaming pages. */
	residentStreamingPages: number;
	/** Unique pending page requests awaiting transfer slots. */
	pendingRequests: number;
	/** Currently active async range fetches. */
	inFlightFetches: number;
	/** Currently in-flight async GPU readbacks. */
	activeReadbacks: number;
	/** Raw missing page count reported by the most recent completed GPU readback. */
	lastReadbackRequestCount: number;
}

/** Out-of-Core virtual geometry page streaming manager with 3-frame async readback and 2-frame safe LRU. */
export class PageStreamingManager {
	/** Native GPU device. */
	readonly device: NativeGpuDevice;
	/** Shared chunked GPU page pool. */
	readonly pagePool: GpuPagePool;
	/** Maximum streaming pages initiated per frame. */
	maxPagesPerFrame: number;
	/** Maximum concurrent async range fetches. */
	maxConcurrentFetches: number;
	/** Maximum in-flight async readbacks (1..3). */
	maxInFlightReadbacks: number;
	/** Whether DirectStorage 1.2 DMA is preferred for local assets. */
	preferDirectStorage: boolean;
	/** Optional GDeflate decoder hook for HTTP streaming. */
	decompressGDeflate: VirtualGeometryGDeflateDecoder | null;
	/** GPU PageSeenBitset buffer. */
	pageSeenBuffer: BufferResource | null;
	/** GPU PageRequestRing + resident touch bitset buffer. */
	pageRequestBuffer: BufferResource | null;
	/** Bindless UAV index of PageSeenBitset. */
	pageSeenUav: number;
	/** Bindless UAV index of PageRequestRing. */
	pageRequestUav: number;

	/** Creates a PageStreamingManager. */
	constructor(
		device: NativeGpuDevice,
		pagePool: GpuPagePool,
		options?: PageStreamingManagerOptions,
	);
	/** Allocates GPU PageSeenBitset and PageRequestRing buffers. */
	ensureInitialized(): this;
	/** Registers a VirtualGeometryAsset and returns its 16-bit streaming ID. */
	registerAsset( asset: VirtualGeometryAsset ): number;
	/** Launches a non-blocking async readback of the GPU PageRequestRing when ring capacity allows. */
	scheduleReadback( frameIndex: number ): boolean;
	/** Parses a completed PageRequestRing buffer and enqueues missing pages. */
	ingestReadbackBytes( bytes: Uint8Array, frameIndex: number ): number;
	/** Dispatches highest-priority pending page transfers up to per-frame budgets. */
	processPending( currentFrame: number ): number;
	/** Returns current streaming telemetry counters. */
	getStats(): PageStreamingStats;
	/** Releases GPU feedback buffers and clears streaming queues. */
	dispose(): void;
}
