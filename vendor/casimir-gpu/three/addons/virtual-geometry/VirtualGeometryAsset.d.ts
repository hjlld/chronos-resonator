import type { BufferResource, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { CvgFileHeader, CvgMaterialSlot, CvgPageDirEntry } from './CvgFormat.d.ts';
import type { GpuPagePool } from './GpuPagePool.d.ts';

/** Async byte-range reader for HTTP Range or custom VFS page streaming. */
export type VirtualGeometryRangeFetcher = ( offset: number, byteLength: number ) => Promise<Uint8Array>;

/** Optional CPU/WASM GDeflate decompression hook for non-DirectStorage HTTP streaming. */
export type VirtualGeometryGDeflateDecoder = (
	compressed: Uint8Array,
	uncompressedSize: number,
) => Uint8Array | Promise<Uint8Array>;

/** Options for VirtualGeometryAsset.fromBuffer. */
export interface VirtualGeometryFromBufferOptions {
	/** When true, only root pages are uploaded initially and streaming pages load on demand. */
	streamingMode?: boolean;
	/** Optional custom byte-range fetcher override. */
	fetchRange?: VirtualGeometryRangeFetcher | null;
	/** Optional GDeflate decompressor for HTTP Range streaming fallback. */
	decompressGDeflate?: VirtualGeometryGDeflateDecoder | null;
}

/** Initialization payload for VirtualGeometryAsset. */
export interface VirtualGeometryAssetInit {
	/** Parsed .cvg file header. */
	header: CvgFileHeader;
	/** Parsed page directory table. */
	pageDirectory: CvgPageDirEntry[];
	/** Parsed material slot table. */
	materials: CvgMaterialSlot[];
	/** Raw GPU BVH buffer bytes. */
	bvhBytes: Uint8Array;
	/** Raw GPU group table buffer bytes. */
	groupTableBytes: Uint8Array;
	/** Optional raw interleaved proxy vertex buffer bytes. */
	proxyVertexBytes?: Uint8Array | null;
	/** Optional raw uint32 proxy index buffer bytes. */
	proxyIndexBytes?: Uint8Array | null;
	/** Optional map of uncompressed raw pages keyed by pageId. */
	rawPages?: Map<number, Uint8Array> | null;
	/** Optional asset source URI for streaming. */
	sourceUri?: string | null;
	/** Whether streaming pages are loaded on demand rather than pre-uploaded. */
	streamingMode?: boolean;
	/** Optional byte-range fetcher for HTTP Range or memory-backed streaming. */
	fetchRange?: VirtualGeometryRangeFetcher | null;
	/** Optional GDeflate decoder for non-DirectStorage streaming. */
	decompressGDeflate?: VirtualGeometryGDeflateDecoder | null;
}

/**
 * Parsed .cvg virtual geometry asset owning GPU-resident DAG tables, page table,
 * pinned root pages, on-demand streaming pages, and embedded DXR proxy geometry buffers.
 */
export class VirtualGeometryAsset {
	/** Runtime type guard flag. */
	readonly isVirtualGeometryAsset: true;
	/** Unique numeric asset identifier. */
	readonly id: number;
	/** Parsed .cvg file header. */
	readonly header: CvgFileHeader;
	/** Parsed page directory entries. */
	readonly pageDirectory: CvgPageDirEntry[];
	/** Parsed material slot metadata. */
	readonly materials: CvgMaterialSlot[];
	/** Raw BVH node bytes. */
	readonly bvhBytes: Uint8Array;
	/** Raw group descriptor bytes. */
	readonly groupTableBytes: Uint8Array;
	/** Optional embedded proxy vertex bytes. */
	readonly proxyVertexBytes: Uint8Array | null;
	/** Optional embedded proxy index bytes. */
	readonly proxyIndexBytes: Uint8Array | null;
	/** Optional uncompressed pages keyed by pageId. */
	readonly rawPages: Map<number, Uint8Array> | null;
	/** Optional asset source URI. */
	readonly sourceUri: string | null;
	/** Whether streaming pages are loaded on demand. */
	readonly streamingMode: boolean;
	/** Optional async byte-range fetcher for HTTP/VFS streaming. */
	readonly fetchRange: VirtualGeometryRangeFetcher | null;
	/** Optional GDeflate decoder hook. */
	readonly decompressGDeflate: VirtualGeometryGDeflateDecoder | null;
	/** Monotonic upload version counter. */
	version: number;
	/** CPU mirror of pageId -> packed GPU page pool slot. */
	readonly pageTable: Uint32Array;
	/** Uploaded native GPU buffer map. */
	gpu: Record<string, BufferResource>;
	/** Bindless SRV descriptor indices for uploaded GPU buffers. */
	srvIndices: Record<string, number>;

	/**
	 * Creates a VirtualGeometryAsset from parsed binary sections.
	 * @param {VirtualGeometryAssetInit} init - Parsed header, tables, and page buffers.
	 */
	constructor( init: VirtualGeometryAssetInit );
	/** Parses a complete .cvg binary buffer into a resident or streaming VirtualGeometryAsset. */
	static fromBuffer(
		buffer: ArrayBuffer | ArrayBufferView,
		sourceUri?: string | null,
		options?: VirtualGeometryFromBufferOptions,
	): VirtualGeometryAsset;
	/** Returns true when pageId belongs to the always-resident pinned root pages. */
	isRootPage( pageId: number ): boolean;
	/** Uploads resident DAG tables, proxy mesh buffers, and initial pages into the GPU page pool. */
	uploadResident( device: NativeGpuDevice, pagePool: GpuPagePool ): this;
	/** Publishes a streamed page's packed pool slot to CPU and GPU page tables. */
	setPageResident( pageId: number, packedSlot: number ): boolean;
	/** Unmaps a non-root streaming page and schedules 2-frame delayed slot retirement. */
	evictPage( pageId: number, currentFrame: number ): boolean;
	/** Releases GPU buffers and retires resident page pool slots owned by this asset. */
	dispose( currentFrame?: number ): void;
}
