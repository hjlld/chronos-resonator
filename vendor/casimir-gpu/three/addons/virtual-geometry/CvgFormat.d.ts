/** File magic identifying a Casimir Virtual Geometry v1 container ('CVG1'). */
export const CVG_FILE_MAGIC: number;
/** Page magic identifying a decompressed Geometry Page ('CVGP'). */
export const CVG_PAGE_MAGIC: number;
/** Supported container schema version. */
export const CVG_VERSION: number;
/** Disk alignment in bytes for DirectStorage NVMe DMA and HTTP Range reads. */
export const CVG_DISK_ALIGNMENT: number;
/** Byte size of the fixed container header. */
export const CVG_HEADER_BYTES: number;
/** Byte stride of one GPU BVH node record. */
export const CVG_BVH_NODE_BYTES: number;
/** Byte stride of one resident DAG group descriptor. */
export const CVG_GROUP_DESC_BYTES: number;
/** Byte stride of one page directory entry. */
export const CVG_PAGE_DIR_BYTES: number;
/** Byte stride of one material slot descriptor. */
export const CVG_MATERIAL_SLOT_BYTES: number;
/** Byte stride of one interleaved proxy BLAS vertex. */
export const CVG_PROXY_VERTEX_BYTES: number;
/** Byte size of a self-contained Geometry Page header. */
export const CVG_PAGE_HEADER_BYTES: number;
/** Byte stride of one GPU cluster descriptor inside a Geometry Page. */
export const CVG_CLUSTER_DESC_BYTES: number;

/** Feature bitflags stored in CvgFileHeader.featureFlags. */
export const CvgFeatureFlag: Readonly<{
  HAS_UV0: number;
  HAS_UV1: number;
  HAS_COLOR: number;
  HAS_TANGENT: number;
  HAS_SKINNING: number;
  HAS_ALPHA_MASKED: number;
  HAS_PROXY_MESH: number;
  GDEFLATE_PAGES: number;
}>;

/** Page compression codec identifiers stored in CvgPageDirEntry.compressionCodec. */
export const CvgCompressionCodec: Readonly<{
  RAW: number;
  GDEFLATE: number;
}>;

/** Page bitflags stored in CvgPageDirEntry.pageFlags and CvgPageHeader.pageFlags. */
export const CvgPageFlag: Readonly<{
  IS_ROOT: number;
  HAS_SKINNING: number;
  FLOAT_POS: number;
  ALPHA_MASKED: number;
}>;

/** DAG group bitflags stored in CvgGroupDesc.flags. */
export const CvgGroupFlag: Readonly<{
  IS_ROOT: number;
  HAS_SKINNING: number;
  ALPHA_MASKED: number;
}>;

/** Cluster bitflags stored in CvgClusterDesc.flags. */
export const CvgClusterFlag: Readonly<{
  ALPHA_MASKED: number;
  HAS_SKINNING: number;
  DOUBLE_SIDED: number;
}>;

/** Byte range of a 4KB-aligned container section. */
export interface CvgSectionSpan {
  /** Absolute byte offset from file start. */
  offset: number;
  /** Section payload byte length. */
  sizeBytes: number;
}

/** Parsed 256-byte .cvg v1 file header. */
export interface CvgFileHeader {
  /** File magic value ('CVG1'). */
  magic: number;
  /** Container schema version. */
  version: number;
  /** Bitmask of CvgFeatureFlag values. */
  featureFlags: number;
  /** Target uncompressed geometry page budget in bytes. */
  pageSizeBytes: number;
  /** Total source triangle count before DAG generation. */
  sourceTriangleCount: number;
  /** Total source vertex count before welding. */
  sourceVertexCount: number;
  /** Total cluster count across all DAG levels. */
  totalClusterCount: number;
  /** Total DAG group count across all levels. */
  totalGroupCount: number;
  /** Total BVH node count. */
  bvhNodeCount: number;
  /** Number of DAG levels in the hierarchy forest. */
  bvhLevelCount: number;
  /** Count of always-resident root pages. */
  rootPageCount: number;
  /** Count of on-demand streaming pages. */
  streamingPageCount: number;
  /** Number of material slot descriptors. */
  materialSlotCount: number;
  /** Largest uncompressed page byte length in this container. */
  maxPageUncompressed: number;
  /** Vertex count of the embedded DXR proxy mesh. */
  proxyVertexCount: number;
  /** Index count of the embedded DXR proxy mesh. */
  proxyIndexCount: number;
  /** Uniform global quantization grid precision in bits. */
  quantGridBits: number;
  /** Header CRC-32 checksum. */
  headerCrc32: number;
  /** Axis-aligned bounding box minimum corner. */
  boundsMin: [ number, number, number ];
  /** Uniform world-space grid quantization step. */
  quantStep: number;
  /** Axis-aligned bounding box maximum corner. */
  boundsMax: [ number, number, number ];
  /** Bounding sphere radius. */
  boundsRadius: number;
  /** Bounding sphere center. */
  boundsCenter: [ number, number, number ];
  /** Section directory offsets and byte lengths. */
  sections: {
    bvh: CvgSectionSpan;
    groupTable: CvgSectionSpan;
    pageDirectory: CvgSectionSpan;
    materialTable: CvgSectionSpan;
    proxyMesh: CvgSectionSpan;
    rootPages: CvgSectionSpan;
    streamingPages: CvgSectionSpan;
  };
}

/** Parsed 32-byte entry describing one root or streaming page on disk. */
export interface CvgPageDirEntry {
  /** Zero-based page identifier. */
  pageId: number;
  /** 4KB-aligned absolute byte offset in the .cvg file. */
  fileOffset: number;
  /** Stored byte length on disk. */
  compressedSize: number;
  /** Uncompressed page byte length in GPU page pool. */
  uncompressedSize: number;
  /** Compression codec identifier (CvgCompressionCodec). */
  compressionCodec: number;
  /** Page attribute bitmask (CvgPageFlag). */
  pageFlags: number;
  /** First DAG group index packed in this page. */
  groupStart: number;
  /** Number of DAG groups packed in this page. */
  groupCount: number;
  /** Total clusters packed in this page. */
  clusterCount: number;
}

/** Parsed 64-byte material slot metadata entry. */
export interface CvgMaterialSlot {
  /** Material slot display name. */
  name: string;
  /** FNV-1a 32-bit hash of the material slot name. */
  nameHash: number;
  /** Alpha handling mode (0=opaque, 1=mask, 2=blend). */
  alphaMode: number;
  /** Alpha cutoff threshold for masked materials. */
  alphaCutoff: number;
  /** Material flags bitmask (bit0=doubleSided). */
  flags: number;
}

/** Parsed 64-byte header at offset 0 of a decompressed Geometry Page. */
export interface CvgPageHeader {
  /** Page magic value ('CVGP'). */
  magic: number;
  /** Zero-based page identifier. */
  pageId: number;
  /** Number of clusters stored in this page. */
  clusterCount: number;
  /** Number of groups stored in this page. */
  groupCount: number;
  /** Page attribute bitmask (CvgPageFlag). */
  pageFlags: number;
  /** Byte offset to CvgClusterDesc array within the page. */
  clustersOffset: number;
  /** Byte offset to vertex positions stream within the page. */
  positionsOffset: number;
  /** Byte offset to packed attributes stream within the page. */
  attributesOffset: number;
  /** Byte offset to packed triangle index stream within the page. */
  trianglesOffset: number;
  /** Byte offset to optional skinning stream (0 when static). */
  skinningOffset: number;
  /** Total unique cluster vertices in this page. */
  totalVertexCount: number;
  /** Total triangles in this page. */
  totalTriangleCount: number;
  /** Exact global integer grid base for uint16 delta positions. */
  pageGridBase: [ number, number, number ];
}

/** Parsed 64-byte cluster descriptor inside a Geometry Page. */
export interface CvgClusterDesc {
  /** Bounding sphere center for culling. */
  boundsCenter: [ number, number, number ];
  /** Bounding sphere radius for culling. */
  boundsRadius: number;
  /** Backface culling normal cone axis. */
  coneAxis: [ number, number, number ];
  /** Backface culling normal cone cutoff cosine. */
  coneCutoff: number;
  /** Finer child DAG group index, or -1 for original leaf geometry. */
  refinedGroup: number;
  /** Owning DAG group index. */
  groupIndex: number;
  /** Material slot index for this cluster. */
  materialSlot: number;
  /** Unique vertex count in this cluster (<= 64). */
  vertexCount: number;
  /** Triangle count in this cluster (<= 124). */
  triangleCount: number;
  /** First vertex index inside this page's streams. */
  vertexStart: number;
  /** First triangle index inside this page's triangle stream. */
  triangleStart: number;
  /** Cluster attribute bitmask (CvgClusterFlag). */
  flags: number;
}

/**
 * Computes IEEE 802.3 CRC-32 matching cvg::ComputeCrc32 in the native CLI.
 * @param {Uint8Array} bytes - Input byte buffer.
 * @returns {number} Unsigned 32-bit CRC checksum.
 */
export function computeCrc32( bytes: Uint8Array ): number;

/**
 * Parses and CRC-verifies a 256-byte .cvg v1 file header.
 * @param {ArrayBuffer | ArrayBufferView} buffer - Bytes starting at offset 0 of a .cvg file.
 * @returns {CvgFileHeader} Parsed container header.
 */
export function parseCvgHeader( buffer: ArrayBuffer | ArrayBufferView ): CvgFileHeader;

/**
 * Parses the page directory array from a slice spanning pageDirectorySection.
 * @param {ArrayBuffer | ArrayBufferView} buffer - Bytes of the pageDirectory section.
 * @param {number} pageCount - Total root + streaming page count.
 * @returns {CvgPageDirEntry[]} Parsed page directory entries.
 */
export function parseCvgPageDirectory( buffer: ArrayBuffer | ArrayBufferView, pageCount: number ): CvgPageDirEntry[];

/**
 * Parses the material slot table from a slice spanning materialTableSection.
 * @param {ArrayBuffer | ArrayBufferView} buffer - Bytes of the materialTable section.
 * @param {number} slotCount - Number of material slots.
 * @returns {CvgMaterialSlot[]} Parsed material slots.
 */
export function parseCvgMaterialTable( buffer: ArrayBuffer | ArrayBufferView, slotCount: number ): CvgMaterialSlot[];

/**
 * Parses a 64-byte decompressed Geometry Page header.
 * @param {ArrayBuffer | ArrayBufferView} buffer - Decompressed page bytes.
 * @returns {CvgPageHeader} Parsed page header.
 */
export function parseCvgPageHeader( buffer: ArrayBuffer | ArrayBufferView ): CvgPageHeader;

/**
 * Parses cluster descriptors from a decompressed Geometry Page.
 * @param {ArrayBuffer | ArrayBufferView} pageBuffer - Full decompressed page bytes.
 * @param {CvgPageHeader} [header] - Optional pre-parsed page header.
 * @returns {CvgClusterDesc[]} Cluster descriptors in this page.
 */
export function parseCvgClusterDescriptors( pageBuffer: ArrayBuffer | ArrayBufferView, header?: CvgPageHeader ): CvgClusterDesc[];
