import type {
	VirtualGeometryAsset,
	VirtualGeometryGDeflateDecoder,
	VirtualGeometryRangeFetcher,
} from './VirtualGeometryAsset.d.ts';

/** Configuration options for VirtualGeometryLoader. */
export interface VirtualGeometryLoaderOptions {
	/** Default loading mode: 'streaming' (root pages only) or 'resident' (all pages). */
	mode?: 'streaming' | 'resident';
	/** Optional custom async byte-range reader overriding HTTP Range fetch. */
	fetchRange?: VirtualGeometryRangeFetcher | null;
	/** Optional GDeflate decoder for non-DirectStorage streaming. */
	decompressGDeflate?: VirtualGeometryGDeflateDecoder | null;
}

/** Per-call options for VirtualGeometryLoader.load. */
export interface VirtualGeometryLoadOptions {
	/** Loading mode override for this asset. */
	mode?: 'streaming' | 'resident';
	/** Custom byte-range reader override. */
	fetchRange?: VirtualGeometryRangeFetcher | null;
	/** GDeflate decoder override. */
	decompressGDeflate?: VirtualGeometryGDeflateDecoder | null;
}

/**
 * Loader for .cvg Virtual Geometry assets supporting compact Range-based Out-of-Core
 * streaming initialization as well as full-buffer resident loading.
 */
export class VirtualGeometryLoader {
	/** Default loading mode. */
	mode: 'streaming' | 'resident';
	/** Optional default custom range reader. */
	fetchRange: VirtualGeometryRangeFetcher | null;
	/** Optional default GDeflate decoder. */
	decompressGDeflate: VirtualGeometryGDeflateDecoder | null;

	/** Creates a VirtualGeometryLoader. */
	constructor( options?: VirtualGeometryLoaderOptions );
	/** Loads a .cvg asset in streaming or resident mode. */
	load( url: string, options?: VirtualGeometryLoadOptions ): Promise<VirtualGeometryAsset>;
}
