import { BufferUsage } from '@casimir-gpu/gpu';
import {
	CVG_BVH_NODE_BYTES,
	CVG_GROUP_DESC_BYTES,
	CVG_PROXY_VERTEX_BYTES,
	CvgCompressionCodec,
	parseCvgHeader,
	parseCvgMaterialTable,
	parseCvgPageDirectory,
} from './CvgFormat.mjs';
import { INVALID_PAGE_SLOT } from './GpuPagePool.mjs';

let nextAssetId = 1;

function uploadChunkedBuffer( device, buffer, bytes ) {

	const maxSlice = 4 * 1024 * 1024;
	for ( let offset = 0; offset < bytes.byteLength; offset += maxSlice ) {

		const slice = bytes.subarray( offset, Math.min( bytes.byteLength, offset + maxSlice ) );
		if ( ! device.writeBuffer( buffer, offset, slice ) ) return false;

	}

	return true;

}

/**
 * Parsed .cvg virtual geometry asset owning GPU-resident DAG tables, page table,
 * pinned root pages, on-demand streaming pages, and embedded DXR proxy buffers.
 */
export class VirtualGeometryAsset {

	/**
	 * Creates a VirtualGeometryAsset from parsed binary sections.
	 * @param {import('./VirtualGeometryAsset.d.ts').VirtualGeometryAssetInit} init - Parsed header, tables, and page buffers.
	 */
	constructor( init ) {

		this.isVirtualGeometryAsset = true;
		this.id = nextAssetId ++;
		this.header = init.header;
		this.pageDirectory = init.pageDirectory;
		this.materials = init.materials;
		this.bvhBytes = init.bvhBytes;
		this.groupTableBytes = init.groupTableBytes;
		this.proxyVertexBytes = init.proxyVertexBytes || null;
		this.proxyIndexBytes = init.proxyIndexBytes || null;
		this.rawPages = init.rawPages || null;
		this.sourceUri = init.sourceUri || null;
		this.streamingMode = init.streamingMode === true;
		this.fetchRange = typeof init.fetchRange === 'function' ? init.fetchRange : null;
		this.decompressGDeflate = typeof init.decompressGDeflate === 'function' ? init.decompressGDeflate : null;
		this.version = 1;
		this.pageTable = new Uint32Array( init.pageDirectory.length );
		this.pageTable.fill( INVALID_PAGE_SLOT );
		this._singlePageScratch = new Uint32Array( 1 );
		this.gpu = {};
		this.srvIndices = {};
		this._device = null;
		this._pagePool = null;
		this._uploaded = false;

	}

	/**
	 * Parses a complete .cvg binary buffer into a resident-capable VirtualGeometryAsset.
	 * @param {ArrayBuffer | ArrayBufferView} buffer - Complete .cvg file bytes.
	 * @param {string | null} [sourceUri=null] - Optional source URI for streaming metadata.
	 * @param {import('./VirtualGeometryAsset.d.ts').VirtualGeometryFromBufferOptions} [options] - Optional streaming mode overrides.
	 * @returns {VirtualGeometryAsset} Parsed asset instance.
	 */
	static fromBuffer( buffer, sourceUri = null, options = {} ) {

		const bytes = buffer instanceof Uint8Array
			? buffer
			: ArrayBuffer.isView( buffer )
				? new Uint8Array( buffer.buffer, buffer.byteOffset, buffer.byteLength )
				: new Uint8Array( buffer );
		const header = parseCvgHeader( bytes );
		const s = header.sections;
		const pageCount = header.rootPageCount + header.streamingPageCount;
		const pageDirectory = parseCvgPageDirectory(
			bytes.subarray( s.pageDirectory.offset, s.pageDirectory.offset + s.pageDirectory.sizeBytes ),
			pageCount,
		);
		const materials = parseCvgMaterialTable(
			bytes.subarray( s.materialTable.offset, s.materialTable.offset + s.materialTable.sizeBytes ),
			header.materialSlotCount,
		);
		const bvhBytes = bytes.slice( s.bvh.offset, s.bvh.offset + s.bvh.sizeBytes );
		const groupTableBytes = bytes.slice( s.groupTable.offset, s.groupTable.offset + s.groupTable.sizeBytes );

		let proxyVertexBytes = null;
		let proxyIndexBytes = null;
		if ( header.proxyVertexCount > 0 && header.proxyIndexCount > 0 && s.proxyMesh.sizeBytes > 0 ) {

			const vBytes = header.proxyVertexCount * CVG_PROXY_VERTEX_BYTES;
			const iBytes = header.proxyIndexCount * 4;
			proxyVertexBytes = bytes.slice( s.proxyMesh.offset, s.proxyMesh.offset + vBytes );
			proxyIndexBytes = bytes.slice( s.proxyMesh.offset + vBytes, s.proxyMesh.offset + vBytes + iBytes );

		}

		const streamingMode = options.streamingMode === true;
		const rawPages = new Map();
		for ( const entry of pageDirectory ) {

			if ( streamingMode && entry.pageId >= header.rootPageCount ) continue;
			if ( entry.compressionCodec === CvgCompressionCodec.RAW ) {

				rawPages.set(
					entry.pageId,
					bytes.slice( entry.fileOffset, entry.fileOffset + entry.uncompressedSize ),
				);

			}

		}

		const fetchRange = typeof options.fetchRange === 'function'
			? options.fetchRange
			: streamingMode
				? async ( offset, length ) => bytes.slice( offset, offset + length )
				: null;

		return new VirtualGeometryAsset( {
			header,
			pageDirectory,
			materials,
			bvhBytes,
			groupTableBytes,
			proxyVertexBytes,
			proxyIndexBytes,
			rawPages,
			sourceUri,
			streamingMode,
			fetchRange,
			decompressGDeflate: options.decompressGDeflate || null,
		} );

	}

	/**
	 * Returns whether a page ID belongs to the always-resident pinned root pages.
	 * @param {number} pageId - Page index.
	 * @returns {boolean} True for pinned root pages.
	 */
	isRootPage( pageId ) {

		return pageId >= 0 && pageId < this.header.rootPageCount;

	}

	/**
	 * Uploads resident DAG tables, proxy mesh buffers, and initial pages (root-only in streaming mode).
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('./GpuPagePool.mjs').GpuPagePool} pagePool - Shared GPU page pool.
	 * @returns {this} This uploaded asset.
	 */
	uploadResident( device, pagePool ) {

		if ( this._uploaded ) return this;
		this._device = device;
		this._pagePool = pagePool;
		pagePool.ensureInitialized();

		const makeStorage = ( name, data, stride, usage = BufferUsage.STORAGE | BufferUsage.COPY_DST ) => {

			const buf = device.createBuffer( {
				sizeBytes: Math.max( 16, data.byteLength ),
				usage,
				structureStride: stride,
				bindless: true,
				label: `VG Asset#${this.id} ${name}`,
			} );
			if ( ! buf?.handle || ! uploadChunkedBuffer( device, buf, data ) ) {

				if ( buf ) device.destroy( buf );
				throw new Error( `VirtualGeometryAsset failed to upload ${name}` );

			}

			this.gpu[ name ] = buf;
			this.srvIndices[ name ] = device.getDescriptorIndex( buf, 'srv' );
			return buf;

		};

		makeStorage( 'bvh', this.bvhBytes, CVG_BVH_NODE_BYTES );
		makeStorage( 'groupTable', this.groupTableBytes, CVG_GROUP_DESC_BYTES );

		if ( this.proxyVertexBytes && this.proxyIndexBytes ) {

			makeStorage( 'proxyVertices', this.proxyVertexBytes, CVG_PROXY_VERTEX_BYTES );
			makeStorage( 'proxyIndices', this.proxyIndexBytes, 4,
				BufferUsage.INDEX | BufferUsage.STORAGE | BufferUsage.COPY_DST );

		}

		if ( this.rawPages ) {

			for ( const entry of this.pageDirectory ) {

				if ( this.streamingMode && ! this.isRootPage( entry.pageId ) ) continue;
				const pageBytes = this.rawPages.get( entry.pageId );
				if ( ! pageBytes ) continue;
				const key = `${this.id}:${entry.pageId}`;
				const slot = pagePool.allocateSlot( key );
				if ( slot === INVALID_PAGE_SLOT ) {

					throw new Error( `GpuPagePool exhausted while uploading initial page ${entry.pageId}` );

				}

				if ( ! pagePool.uploadPageBytes( slot, pageBytes ) ) {

					throw new Error( `GpuPagePool failed writing page ${entry.pageId}` );

				}

				this.pageTable[ entry.pageId ] = slot;

			}

		}

		const ptBytes = new Uint8Array( this.pageTable.buffer, this.pageTable.byteOffset, this.pageTable.byteLength );
		makeStorage( 'pageTable', ptBytes, 4 );
		this._uploaded = true;
		this.version ++;
		return this;

	}

	/**
	 * Publishes a newly streamed page's pool slot into both CPU and GPU page tables.
	 * @param {number} pageId - Page index.
	 * @param {number} packedSlot - Packed pool slot returned by GpuPagePool.allocateSlot.
	 * @returns {boolean} True when updated.
	 */
	setPageResident( pageId, packedSlot ) {

		if ( pageId < 0 || pageId >= this.pageTable.length ) return false;
		this.pageTable[ pageId ] = packedSlot;
		if ( this._device && this.gpu.pageTable ) {

			this._singlePageScratch[ 0 ] = packedSlot;
			return Boolean( this._device.writeBuffer(
				this.gpu.pageTable, pageId * 4, new Uint8Array( this._singlePageScratch.buffer ),
			) );

		}

		return true;

	}

	/**
	 * Unmaps a streaming page on the GPU page table before scheduling 2-frame slot retirement.
	 * Never evicts pinned root pages.
	 * @param {number} pageId - Streaming page index.
	 * @param {number} currentFrame - Monotonic renderer frame counter.
	 * @returns {boolean} True when evicted.
	 */
	evictPage( pageId, currentFrame ) {

		if ( this.isRootPage( pageId ) ) return false;
		if ( pageId < 0 || pageId >= this.pageTable.length ) return false;
		if ( this.pageTable[ pageId ] === INVALID_PAGE_SLOT ) return false;
		this.setPageResident( pageId, INVALID_PAGE_SLOT );
		if ( this._pagePool ) {

			this._pagePool.retireSlot( `${this.id}:${pageId}`, currentFrame );

		}

		return true;

	}

	/**
	 * Releases GPU buffers and retires resident page pool slots owned by this asset.
	 * @param {number} [currentFrame=0] - Monotonic frame counter for safe slot retirement.
	 * @returns {void}
	 */
	dispose( currentFrame = 0 ) {

		if ( this._pagePool ) {

			for ( let i = 0; i < this.pageTable.length; i ++ ) {

				if ( this.pageTable[ i ] !== INVALID_PAGE_SLOT ) {

					this._pagePool.retireSlot( `${this.id}:${i}`, currentFrame );
					this.pageTable[ i ] = INVALID_PAGE_SLOT;

				}

			}

		}

		if ( this._device ) {

			for ( const buf of Object.values( this.gpu ) ) {

				if ( buf ) this._device.destroy( buf );

			}

		}

		this.gpu = {};
		this.srvIndices = {};
		this._uploaded = false;
		this._device = null;
		this._pagePool = null;

	}

}
