import {
	CVG_HEADER_BYTES,
	CVG_PROXY_VERTEX_BYTES,
	CvgCompressionCodec,
	parseCvgHeader,
	parseCvgMaterialTable,
	parseCvgPageDirectory,
} from './CvgFormat.mjs';
import { VirtualGeometryAsset } from './VirtualGeometryAsset.mjs';

async function defaultFetchRange( url, offset, byteLength ) {

	const end = offset + byteLength - 1;
	const res = await fetch( url, { headers: { Range: `bytes=${offset}-${end}` } } );
	if ( ! res.ok && res.status !== 206 ) {

		throw new Error( `VirtualGeometryLoader HTTP Range failed (${res.status}) for ${url} [${offset}..${end}]` );

	}

	const buf = new Uint8Array( await res.arrayBuffer() );
	if ( res.status === 200 && buf.byteLength >= offset + byteLength ) {

		return buf.slice( offset, offset + byteLength );

	}

	return buf;

}

/**
 * Loader for .cvg Virtual Geometry assets supporting both Out-of-Core streaming
 * (fetches only header, DAG metadata, proxy mesh, and root pages via Range requests)
 * and full-buffer resident loading.
 */
export class VirtualGeometryLoader {

	/**
	 * Creates a VirtualGeometryLoader.
	 * @param {import('./VirtualGeometryLoader.d.ts').VirtualGeometryLoaderOptions} [options] - Default mode and range/codec hooks.
	 */
	constructor( options = {} ) {

		this.mode = options.mode === 'resident' ? 'resident' : 'streaming';
		this.fetchRange = typeof options.fetchRange === 'function' ? options.fetchRange : null;
		this.decompressGDeflate = typeof options.decompressGDeflate === 'function' ? options.decompressGDeflate : null;

	}

	/**
	 * Loads a .cvg asset from a URL or custom range provider.
	 * In streaming mode, only the header, DAG tables, proxy mesh, and pinned root pages are transferred.
	 * @param {string} url - Asset URL or casimir-asset:// URI.
	 * @param {import('./VirtualGeometryLoader.d.ts').VirtualGeometryLoadOptions} [options] - Per-call mode and transport overrides.
	 * @returns {Promise<VirtualGeometryAsset>} Loaded VirtualGeometryAsset.
	 */
	async load( url, options = {} ) {

		const mode = options.mode || this.mode;
		const rangeFn = options.fetchRange || this.fetchRange;
		const decompressGDeflate = options.decompressGDeflate || this.decompressGDeflate;

		if ( mode === 'resident' && ! rangeFn ) {

			const res = await fetch( url );
			if ( ! res.ok ) throw new Error( `VirtualGeometryLoader failed fetching ${url} (${res.status})` );
			const buf = new Uint8Array( await res.arrayBuffer() );
			return VirtualGeometryAsset.fromBuffer( buf, url, { streamingMode: false, decompressGDeflate } );

		}

		const readRange = rangeFn || ( ( offset, length ) => defaultFetchRange( url, offset, length ) );

		// Step 1: Read only the 256-byte CVG header.
		const headerBytes = await readRange( 0, CVG_HEADER_BYTES );
		const header = parseCvgHeader( headerBytes );
		const s = header.sections;

		// Step 2: Compute exact compact metadata range (PageDir + Materials + BVH + Groups + Proxy).
		const sectionEnds = [
			s.pageDirectory.offset + s.pageDirectory.sizeBytes,
			s.materialTable.offset + s.materialTable.sizeBytes,
			s.bvh.offset + s.bvh.sizeBytes,
			s.groupTable.offset + s.groupTable.sizeBytes,
			s.proxyMesh.offset + s.proxyMesh.sizeBytes,
		];
		const metaStart = CVG_HEADER_BYTES;
		const metaEnd = Math.max( metaStart, ...sectionEnds );
		const metaBytes = metaEnd > metaStart
			? await readRange( metaStart, metaEnd - metaStart )
			: new Uint8Array( 0 );

		const sliceMeta = ( section ) => {

			if ( ! section.sizeBytes ) return new Uint8Array( 0 );
			const rel = section.offset - metaStart;
			return metaBytes.slice( rel, rel + section.sizeBytes );

		};

		const pageCount = header.rootPageCount + header.streamingPageCount;
		const pageDirectory = parseCvgPageDirectory( sliceMeta( s.pageDirectory ), pageCount );
		const materials = parseCvgMaterialTable( sliceMeta( s.materialTable ), header.materialSlotCount );
		const bvhBytes = sliceMeta( s.bvh );
		const groupTableBytes = sliceMeta( s.groupTable );

		let proxyVertexBytes = null;
		let proxyIndexBytes = null;
		if ( header.proxyVertexCount > 0 && header.proxyIndexCount > 0 && s.proxyMesh.sizeBytes > 0 ) {

			const proxyBuf = sliceMeta( s.proxyMesh );
			const vBytes = header.proxyVertexCount * CVG_PROXY_VERTEX_BYTES;
			const iBytes = header.proxyIndexCount * 4;
			proxyVertexBytes = proxyBuf.slice( 0, vBytes );
			proxyIndexBytes = proxyBuf.slice( vBytes, vBytes + iBytes );

		}

		// Step 3: Fetch pinned Root Pages (or all pages in resident mode).
		const rawPages = new Map();
		const preloadCount = mode === 'resident' ? pageDirectory.length : header.rootPageCount;
		for ( let i = 0; i < preloadCount; i ++ ) {

			const entry = pageDirectory[ i ];
			if ( ! entry ) continue;
			const fetched = await readRange( entry.fileOffset, entry.compressedSize );
			if ( entry.compressionCodec === CvgCompressionCodec.RAW ) {

				rawPages.set( entry.pageId, fetched );

			} else if ( entry.compressionCodec === CvgCompressionCodec.GDEFLATE && decompressGDeflate ) {

				rawPages.set( entry.pageId, await decompressGDeflate( fetched, entry.uncompressedSize ) );

			}

		}

		return new VirtualGeometryAsset( {
			header,
			pageDirectory,
			materials,
			bvhBytes,
			groupTableBytes,
			proxyVertexBytes,
			proxyIndexBytes,
			rawPages,
			sourceUri: url,
			streamingMode: mode === 'streaming',
			fetchRange: rangeFn || null,
			decompressGDeflate: decompressGDeflate || null,
		} );

	}

}
