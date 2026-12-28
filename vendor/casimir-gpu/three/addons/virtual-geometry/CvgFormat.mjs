/**
 * File magic identifying a Casimir Virtual Geometry v1 container ('CVG1').
 * @type {number}
 */
export const CVG_FILE_MAGIC = 0x31475643;
/**
 * Page magic identifying a decompressed Geometry Page ('CVGP').
 * @type {number}
 */
export const CVG_PAGE_MAGIC = 0x50475643;
/**
 * Supported container schema version.
 * @type {number}
 */
export const CVG_VERSION = 1;
/**
 * Disk alignment in bytes for DirectStorage NVMe DMA and HTTP Range reads.
 * @type {number}
 */
export const CVG_DISK_ALIGNMENT = 4096;
/**
 * Byte size of the fixed container header.
 * @type {number}
 */
export const CVG_HEADER_BYTES = 256;
/**
 * Byte stride of one GPU BVH node record.
 * @type {number}
 */
export const CVG_BVH_NODE_BYTES = 48;
/**
 * Byte stride of one resident DAG group descriptor.
 * @type {number}
 */
export const CVG_GROUP_DESC_BYTES = 48;
/**
 * Byte stride of one page directory entry.
 * @type {number}
 */
export const CVG_PAGE_DIR_BYTES = 32;
/**
 * Byte stride of one material slot descriptor.
 * @type {number}
 */
export const CVG_MATERIAL_SLOT_BYTES = 64;
/**
 * Byte stride of one interleaved proxy BLAS vertex.
 * @type {number}
 */
export const CVG_PROXY_VERTEX_BYTES = 48;
/**
 * Byte size of a self-contained Geometry Page header.
 * @type {number}
 */
export const CVG_PAGE_HEADER_BYTES = 64;
/**
 * Byte stride of one GPU cluster descriptor inside a Geometry Page.
 * @type {number}
 */
export const CVG_CLUSTER_DESC_BYTES = 64;

/**
 * Feature bitflags stored in CvgFileHeader.featureFlags.
 * @type {typeof import('./CvgFormat.d.ts').CvgFeatureFlag}
 */
export const CvgFeatureFlag = Object.freeze( {
	HAS_UV0: 1 << 0,
	HAS_UV1: 1 << 1,
	HAS_COLOR: 1 << 2,
	HAS_TANGENT: 1 << 3,
	HAS_SKINNING: 1 << 4,
	HAS_ALPHA_MASKED: 1 << 5,
	HAS_PROXY_MESH: 1 << 6,
	GDEFLATE_PAGES: 1 << 7,
} );

/**
 * Page compression codec identifiers stored in CvgPageDirEntry.compressionCodec.
 * @type {typeof import('./CvgFormat.d.ts').CvgCompressionCodec}
 */
export const CvgCompressionCodec = Object.freeze( {
	RAW: 0,
	GDEFLATE: 1,
} );

/**
 * Page bitflags stored in CvgPageDirEntry.pageFlags and CvgPageHeader.pageFlags.
 * @type {typeof import('./CvgFormat.d.ts').CvgPageFlag}
 */
export const CvgPageFlag = Object.freeze( {
	IS_ROOT: 1 << 0,
	HAS_SKINNING: 1 << 1,
	FLOAT_POS: 1 << 2,
	ALPHA_MASKED: 1 << 3,
} );

/**
 * DAG group bitflags stored in CvgGroupDesc.flags.
 * @type {typeof import('./CvgFormat.d.ts').CvgGroupFlag}
 */
export const CvgGroupFlag = Object.freeze( {
	IS_ROOT: 1 << 0,
	HAS_SKINNING: 1 << 1,
	ALPHA_MASKED: 1 << 2,
} );

/**
 * Cluster bitflags stored in CvgClusterDesc.flags.
 * @type {typeof import('./CvgFormat.d.ts').CvgClusterFlag}
 */
export const CvgClusterFlag = Object.freeze( {
	ALPHA_MASKED: 1 << 0,
	HAS_SKINNING: 1 << 1,
	DOUBLE_SIDED: 1 << 2,
} );

/**
 * Computes IEEE 802.3 CRC-32 matching cvg::ComputeCrc32 in the native CLI.
 * @param {Uint8Array} bytes - Input byte buffer.
 * @returns {number} Unsigned 32-bit CRC checksum.
 */
export function computeCrc32( bytes ) {

	let crc = 0xffffffff;
	for ( let i = 0; i < bytes.length; i ++ ) {

		crc ^= bytes[ i ];
		for ( let b = 0; b < 8; b ++ ) {

			crc = ( crc >>> 1 ) ^ ( ( crc & 1 ) ? 0xedb88320 : 0 );

		}

	}

	return ( ~ crc ) >>> 0;

}

function toView( input ) {

	if ( input instanceof DataView ) return input;
	if ( ArrayBuffer.isView( input ) ) return new DataView( input.buffer, input.byteOffset, input.byteLength );
	if ( input instanceof ArrayBuffer ) return new DataView( input );
	throw new TypeError( 'Expected an ArrayBuffer, TypedArray, or DataView' );

}

function readU64( view, offset ) {

	return Number( view.getBigUint64( offset, true ) );

}

function readSpan( view, offset ) {

	return {
		offset: readU64( view, offset ),
		sizeBytes: readU64( view, offset + 8 ),
	};

}

/**
 * Parses and CRC-verifies a 256-byte .cvg v1 file header.
 * @param {ArrayBuffer | ArrayBufferView} buffer - Bytes starting at offset 0 of a .cvg file.
 * @returns {import('./CvgFormat.d.ts').CvgFileHeader} Parsed container header.
 */
export function parseCvgHeader( buffer ) {

	const view = toView( buffer );
	if ( view.byteLength < CVG_HEADER_BYTES ) {

		throw new RangeError( `CVG header requires at least ${CVG_HEADER_BYTES} bytes` );

	}

	const magic = view.getUint32( 0x00, true );
	if ( magic !== CVG_FILE_MAGIC ) throw new Error( `Invalid CVG magic: 0x${magic.toString( 16 )}` );
	const version = view.getUint32( 0x04, true );
	if ( version !== CVG_VERSION ) throw new Error( `Unsupported CVG version: ${version}` );

	const headerCrc32 = view.getUint32( 0x4c, true );
	const copy = new Uint8Array( CVG_HEADER_BYTES );
	copy.set( new Uint8Array( view.buffer, view.byteOffset, CVG_HEADER_BYTES ) );
	copy[ 0x4c ] = copy[ 0x4d ] = copy[ 0x4e ] = copy[ 0x4f ] = 0;
	const calculated = computeCrc32( copy );
	if ( calculated !== headerCrc32 ) {

		throw new Error( `CVG header CRC32 mismatch (expected 0x${headerCrc32.toString( 16 )}, got 0x${calculated.toString( 16 )})` );

	}

	return {
		magic,
		version,
		featureFlags: view.getUint32( 0x08, true ),
		pageSizeBytes: view.getUint32( 0x0c, true ),
		sourceTriangleCount: readU64( view, 0x10 ),
		sourceVertexCount: readU64( view, 0x18 ),
		totalClusterCount: view.getUint32( 0x20, true ),
		totalGroupCount: view.getUint32( 0x24, true ),
		bvhNodeCount: view.getUint32( 0x28, true ),
		bvhLevelCount: view.getUint32( 0x2c, true ),
		rootPageCount: view.getUint32( 0x30, true ),
		streamingPageCount: view.getUint32( 0x34, true ),
		materialSlotCount: view.getUint32( 0x38, true ),
		maxPageUncompressed: view.getUint32( 0x3c, true ),
		proxyVertexCount: view.getUint32( 0x40, true ),
		proxyIndexCount: view.getUint32( 0x44, true ),
		quantGridBits: view.getUint32( 0x48, true ),
		headerCrc32,
		boundsMin: [ view.getFloat32( 0x50, true ), view.getFloat32( 0x54, true ), view.getFloat32( 0x58, true ) ],
		quantStep: view.getFloat32( 0x5c, true ),
		boundsMax: [ view.getFloat32( 0x60, true ), view.getFloat32( 0x64, true ), view.getFloat32( 0x68, true ) ],
		boundsRadius: view.getFloat32( 0x6c, true ),
		boundsCenter: [ view.getFloat32( 0x70, true ), view.getFloat32( 0x74, true ), view.getFloat32( 0x78, true ) ],
		sections: {
			bvh: readSpan( view, 0x80 ),
			groupTable: readSpan( view, 0x90 ),
			pageDirectory: readSpan( view, 0xa0 ),
			materialTable: readSpan( view, 0xb0 ),
			proxyMesh: readSpan( view, 0xc0 ),
			rootPages: readSpan( view, 0xd0 ),
			streamingPages: readSpan( view, 0xe0 ),
		},
	};

}

/**
 * Parses the page directory array from a slice spanning pageDirectorySection.
 * @param {ArrayBuffer | ArrayBufferView} buffer - Bytes of the pageDirectory section.
 * @param {number} pageCount - Total root + streaming page count.
 * @returns {import('./CvgFormat.d.ts').CvgPageDirEntry[]} Parsed page directory entries.
 */
export function parseCvgPageDirectory( buffer, pageCount ) {

	const view = toView( buffer );
	if ( view.byteLength < pageCount * CVG_PAGE_DIR_BYTES ) {

		throw new RangeError( 'Buffer too small for CVG page directory' );

	}

	const entries = new Array( pageCount );
	for ( let i = 0; i < pageCount; i ++ ) {

		const o = i * CVG_PAGE_DIR_BYTES;
		entries[ i ] = {
			pageId: i,
			fileOffset: readU64( view, o ),
			compressedSize: view.getUint32( o + 0x08, true ),
			uncompressedSize: view.getUint32( o + 0x0c, true ),
			compressionCodec: view.getUint16( o + 0x10, true ),
			pageFlags: view.getUint16( o + 0x12, true ),
			groupStart: view.getUint32( o + 0x14, true ),
			groupCount: view.getUint32( o + 0x18, true ),
			clusterCount: view.getUint32( o + 0x1c, true ),
		};

	}

	return entries;

}

/**
 * Parses the material slot table from a slice spanning materialTableSection.
 * @param {ArrayBuffer | ArrayBufferView} buffer - Bytes of the materialTable section.
 * @param {number} slotCount - Number of material slots.
 * @returns {import('./CvgFormat.d.ts').CvgMaterialSlot[]} Parsed material slots.
 */
export function parseCvgMaterialTable( buffer, slotCount ) {

	const view = toView( buffer );
	if ( view.byteLength < slotCount * CVG_MATERIAL_SLOT_BYTES ) {

		throw new RangeError( 'Buffer too small for CVG material table' );

	}

	const decoder = new TextDecoder();
	const raw = new Uint8Array( view.buffer, view.byteOffset, view.byteLength );
	const slots = new Array( slotCount );
	for ( let i = 0; i < slotCount; i ++ ) {

		const o = i * CVG_MATERIAL_SLOT_BYTES;
		let nameEnd = o;
		while ( nameEnd < o + 48 && raw[ nameEnd ] !== 0 ) nameEnd ++;
		slots[ i ] = {
			name: decoder.decode( raw.subarray( o, nameEnd ) ),
			nameHash: view.getUint32( o + 0x30, true ),
			alphaMode: view.getUint32( o + 0x34, true ),
			alphaCutoff: view.getFloat32( o + 0x38, true ),
			flags: view.getUint32( o + 0x3c, true ),
		};

	}

	return slots;

}

/**
 * Parses a 64-byte decompressed Geometry Page header.
 * @param {ArrayBuffer | ArrayBufferView} buffer - Decompressed page bytes.
 * @returns {import('./CvgFormat.d.ts').CvgPageHeader} Parsed page header.
 */
export function parseCvgPageHeader( buffer ) {

	const view = toView( buffer );
	if ( view.byteLength < CVG_PAGE_HEADER_BYTES ) {

		throw new RangeError( 'Buffer too small for CVG page header' );

	}

	const magic = view.getUint32( 0x00, true );
	if ( magic !== CVG_PAGE_MAGIC ) throw new Error( `Invalid CVG page magic: 0x${magic.toString( 16 )}` );
	return {
		magic,
		pageId: view.getUint32( 0x04, true ),
		clusterCount: view.getUint32( 0x08, true ),
		groupCount: view.getUint32( 0x0c, true ),
		pageFlags: view.getUint32( 0x10, true ),
		clustersOffset: view.getUint32( 0x14, true ),
		positionsOffset: view.getUint32( 0x18, true ),
		attributesOffset: view.getUint32( 0x1c, true ),
		trianglesOffset: view.getUint32( 0x20, true ),
		skinningOffset: view.getUint32( 0x24, true ),
		totalVertexCount: view.getUint32( 0x28, true ),
		totalTriangleCount: view.getUint32( 0x2c, true ),
		pageGridBase: [ view.getInt32( 0x30, true ), view.getInt32( 0x34, true ), view.getInt32( 0x38, true ) ],
	};

}

/**
 * Parses cluster descriptors from a decompressed Geometry Page.
 * @param {ArrayBuffer | ArrayBufferView} pageBuffer - Full decompressed page bytes.
 * @param {import('./CvgFormat.d.ts').CvgPageHeader} [header] - Optional pre-parsed page header.
 * @returns {import('./CvgFormat.d.ts').CvgClusterDesc[]} Cluster descriptors in this page.
 */
export function parseCvgClusterDescriptors( pageBuffer, header = parseCvgPageHeader( pageBuffer ) ) {

	const view = toView( pageBuffer );
	const out = new Array( header.clusterCount );
	for ( let i = 0; i < header.clusterCount; i ++ ) {

		const o = header.clustersOffset + i * CVG_CLUSTER_DESC_BYTES;
		out[ i ] = {
			boundsCenter: [ view.getFloat32( o, true ), view.getFloat32( o + 4, true ), view.getFloat32( o + 8, true ) ],
			boundsRadius: view.getFloat32( o + 12, true ),
			coneAxis: [ view.getFloat32( o + 16, true ), view.getFloat32( o + 20, true ), view.getFloat32( o + 24, true ) ],
			coneCutoff: view.getFloat32( o + 28, true ),
			refinedGroup: view.getInt32( o + 32, true ),
			groupIndex: view.getUint32( o + 36, true ),
			materialSlot: view.getUint32( o + 40, true ),
			vertexCount: view.getUint32( o + 44, true ),
			triangleCount: view.getUint32( o + 48, true ),
			vertexStart: view.getUint32( o + 52, true ),
			triangleStart: view.getUint32( o + 56, true ),
			flags: view.getUint32( o + 60, true ),
		};

	}

	return out;

}
