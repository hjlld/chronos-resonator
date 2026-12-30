import type {
  GltfAccessorData, GltfContainer, GltfDocument, GltfReadAttribute,
} from './gltf-types.js';

/** Returns a byte view without copying an ArrayBuffer or view. */
export declare function bytesOf(input: ArrayBuffer | ArrayBufferView): Uint8Array;

/** Decodes a base64 or percent-encoded data URI into bytes. */
export declare function decodeDataUri(uri: string): Uint8Array;

/** Parses and validates a binary glTF 2.0 container. */
export declare function parseGlb(input: ArrayBuffer | ArrayBufferView): GltfContainer;

/** Detects GLB or UTF-8 glTF JSON and returns the document plus optional binary chunk. */
export declare function parseGltf(input: ArrayBuffer | ArrayBufferView): GltfContainer;

/** Resolves one buffer from a GLB chunk, data URI, or relative URL. */
export declare function resolveBuffer(
  json: GltfDocument,
  index: number,
  baseUrl: string | null,
  binary: Uint8Array | null,
): Promise<Uint8Array>;

/** Loads bytes from a data URI or relative URL. */
export declare function resolveResourceUri(uri: string, baseUrl: string | null): Promise<Uint8Array>;

/** Decodes an accessor into typed values, including sparse overrides and normalization metadata. */
export declare function readAccessor(
  json: GltfDocument,
  buffers: readonly Uint8Array[],
  index: number,
): GltfAccessorData;

/** Converts an accessor into a typed buffer attribute. */
export declare function readAttribute(
  json: GltfDocument,
  buffers: readonly Uint8Array[],
  index: number,
): GltfReadAttribute;

/** Converts an optional index accessor into a typed attribute, or null when absent. */
export declare function readIndices(
  json: GltfDocument,
  buffers: readonly Uint8Array[],
  index?: number | null,
): GltfReadAttribute | null;

/** Decompresses `EXT_meshopt_compression` bufferViews in place using the supplied decoder. */
export declare function decompressMeshoptBufferViews(
  json: GltfDocument,
  buffers: Uint8Array[],
  decoder: { ready?: Promise<void>; decodeGltfBuffer(dst: Uint8Array, count: number, size: number, src: Uint8Array, mode: string, filter?: string): void } | null | undefined,
): Promise<void>;
