import type {
  AnimationClip, BufferAttribute, JsonObject, Object3D, Scene,
} from '@casimir-gpu/three';
import type { NativeGpuDevice } from '@casimir-gpu/gpu';
import type { KTX2Loader } from './KTX2Loader.js';
import type { GltfParser } from './gltf-parser.js';

/** Asset version metadata from a glTF document. */
export interface GltfAssetInfo {
  /** glTF version string. */
  readonly version?: string;
  /** Minimum supported reader version. */
  readonly minVersion?: string;
  /** Tool that generated the asset. */
  readonly generator?: string;
  /** Extension names used by the document. */
  readonly extensionsUsed?: readonly string[];
  /** Extension names required for correct rendering. */
  readonly extensionsRequired?: readonly string[];
  /** Application metadata. */
  readonly extras?: JsonObject;
}

/** Binary buffer declared by a glTF document. */
export interface GltfBuffer {
  /** Buffer length in bytes. */
  readonly byteLength: number;
  /** Data URI or relative resource URI; omitted for GLB binary chunks. */
  readonly uri?: string;
}

/** View into one glTF buffer. */
export interface GltfBufferView {
  /** Source buffer index. */
  readonly buffer: number;
  /** Offset in bytes. */
  readonly byteOffset?: number;
  /** View length in bytes. */
  readonly byteLength: number;
  /** Stride in bytes between structured elements. */
  readonly byteStride?: number;
  /** Binding target, when declared. */
  readonly target?: number;
}

/** Sparse accessor overrides. */
export interface GltfAccessorSparse {
  /** Number of overridden elements. */
  readonly count: number;
  /** Indices and values used by the override. */
  readonly indices: Readonly<{ bufferView: number; byteOffset?: number; componentType: number }>;
  /** Replacement values. */
  readonly values: Readonly<{ bufferView: number; byteOffset?: number }>;
}

/** Typed scalar, vector, or matrix accessor declaration. */
export interface GltfAccessor {
  /** Optional source buffer view. */
  readonly bufferView?: number;
  /** Byte offset into the buffer view. */
  readonly byteOffset?: number;
  /** WebGL/glTF component type identifier. */
  readonly componentType: number;
  /** Whether integer components normalize to the range 0 through 1. */
  readonly normalized?: boolean;
  /** Number of represented elements. */
  readonly count: number;
  /** Element shape. */
  readonly type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT2' | 'MAT3' | 'MAT4';
  /** Minimum component values. */
  readonly min?: readonly number[];
  /** Maximum component values. */
  readonly max?: readonly number[];
  /** Sparse replacement data. */
  readonly sparse?: GltfAccessorSparse;
}

/** Vertex attribute indices and primitive topology. */
export interface GltfPrimitive {
  /** Semantic names mapped to accessor indices. */
  readonly attributes: Readonly<Record<string, number>>;
  /** Optional index accessor. */
  readonly indices?: number;
  /** Material index. */
  readonly material?: number;
  /** Primitive mode, defaulting to triangles. */
  readonly mode?: number;
  /** Morph target attribute maps. */
  readonly targets?: readonly Readonly<Record<string, number>>[];
}

/** Named mesh assembled from primitives. */
export interface GltfMesh {
  /** Mesh name. */
  readonly name?: string;
  /** Renderable primitives. */
  readonly primitives: readonly GltfPrimitive[];
}

/** Translation, rotation, scale, or matrix values for a node. */
export interface GltfNode {
  /** Node name. */
  readonly name?: string;
  /** Child node indices. */
  readonly children?: readonly number[];
  /** Mesh index. */
  readonly mesh?: number;
  /** Skin index. */
  readonly skin?: number;
  /** Optional camera index. */
  readonly camera?: number;
  /** Column-major transform matrix. */
  readonly matrix?: readonly number[];
  /** Translation in scene units. */
  readonly translation?: readonly number[];
  /** Quaternion rotation in x, y, z, w order. */
  readonly rotation?: readonly number[];
  /** Per-axis scale. */
  readonly scale?: readonly number[];
  /** Application metadata. */
  readonly extras?: JsonObject;
}

/** Scene root and selected node indices. */
export interface GltfScene {
  /** Scene name. */
  readonly name?: string;
  /** Root node indices. */
  readonly nodes?: readonly number[];
}

/** Skeleton skin definition. */
export interface GltfSkin {
  /** Joint node indices. */
  readonly joints: readonly number[];
  /** Optional inverse-bind-matrix accessor. */
  readonly inverseBindMatrices?: number;
  /** Skeleton root node. */
  readonly skeleton?: number;
}

/** PBR metallic-roughness material factors. */
export interface GltfMaterial {
  /** Material name. */
  readonly name?: string;
  /** Metallic-roughness factors and texture indices. */
  readonly pbrMetallicRoughness?: Readonly<{
    baseColorFactor?: readonly [number, number, number, number];
    baseColorTexture?: Readonly<{ index: number; texCoord?: number }>;
    metallicFactor?: number;
    roughnessFactor?: number;
    metallicRoughnessTexture?: Readonly<{ index: number; texCoord?: number }>;
  }>;
  /** Normal texture binding. */
  readonly normalTexture?: Readonly<{ index: number; texCoord?: number; scale?: number }>;
  /** Occlusion texture binding. */
  readonly occlusionTexture?: Readonly<{ index: number; texCoord?: number; strength?: number }>;
  /** Emissive texture binding. */
  readonly emissiveTexture?: Readonly<{ index: number; texCoord?: number }>;
  /** Linear emissive color. */
  readonly emissiveFactor?: readonly [number, number, number];
  /** Alpha interpretation. */
  readonly alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND';
  /** Alpha cutoff used by mask mode. */
  readonly alphaCutoff?: number;
  /** Whether back faces render. */
  readonly doubleSided?: boolean;
}

/** Texture reference to an image or sampler. */
export interface GltfTextureInfo {
  /** Image index. */
  readonly source?: number;
  /** Sampler index. */
  readonly sampler?: number;
  /** Texture name. */
  readonly name?: string;
}

/** Texture sampler settings. */
export interface GltfSampler {
  /** Magnification filter. */
  readonly magFilter?: number;
  /** Minification filter. */
  readonly minFilter?: number;
  /** Horizontal wrap mode. */
  readonly wrapS?: number;
  /** Vertical wrap mode. */
  readonly wrapT?: number;
}

/** Image source declaration. */
export interface GltfImage {
  /** Image URI. */
  readonly uri?: string;
  /** MIME type. */
  readonly mimeType?: string;
  /** Binary buffer view containing image data. */
  readonly bufferView?: number;
  /** Image name. */
  readonly name?: string;
}

/** Animation sampler key times and output values. */
export interface GltfAnimationSampler {
  /** Input time accessor. */
  readonly input: number;
  /** Output value accessor. */
  readonly output: number;
  /** Interpolation mode. */
  readonly interpolation?: 'LINEAR' | 'STEP' | 'CUBICSPLINE';
}

/** Animation channel target. */
export interface GltfAnimationChannel {
  /** Sampler index. */
  readonly sampler: number;
  /** Target node and animated property. */
  readonly target: Readonly<{ node?: number; path: 'translation' | 'rotation' | 'scale' | 'weights' }>;
}

/** Named animation composed of sampler channels. */
export interface GltfAnimation {
  /** Animation name. */
  readonly name?: string;
  /** Samplers consumed by channels. */
  readonly samplers: readonly GltfAnimationSampler[];
  /** Channels binding samplers to node properties. */
  readonly channels: readonly GltfAnimationChannel[];
}

/** Parsed glTF 2.0 document. */
export interface GltfDocument {
  /** Version and generator declaration. */
  readonly asset?: GltfAssetInfo;
  /** Default scene index. */
  readonly scene?: number;
  /** Root scenes. */
  readonly scenes?: readonly GltfScene[];
  /** Transform and mesh nodes. */
  readonly nodes?: readonly GltfNode[];
  /** Mesh definitions. */
  readonly meshes?: readonly GltfMesh[];
  /** Material definitions. */
  readonly materials?: readonly GltfMaterial[];
  /** Texture references. */
  readonly textures?: readonly GltfTextureInfo[];
  /** Texture samplers. */
  readonly samplers?: readonly GltfSampler[];
  /** Image declarations. */
  readonly images?: readonly GltfImage[];
  /** Buffer declarations. */
  readonly buffers?: readonly GltfBuffer[];
  /** Accessor-to-buffer views. */
  readonly bufferViews?: readonly GltfBufferView[];
  /** Typed data accessors. */
  readonly accessors?: readonly GltfAccessor[];
  /** Skeleton definitions. */
  readonly skins?: readonly GltfSkin[];
  /** Animation definitions. */
  readonly animations?: readonly GltfAnimation[];
}

/** Parsed GLB or JSON container. */
export interface GltfContainer {
  /** Parsed glTF document. */
  readonly json: GltfDocument;
  /** Binary payload from a GLB BIN chunk, or null for JSON input. */
  readonly binary: Uint8Array | null;
}

/** Values needed to instantiate a parsed glTF document. */
export interface GltfParserOptions {
  /** Optional native device used to create a KTX2 loader. */
  device?: NativeGpuDevice;
  /** Explicit compressed-texture loader. */
  ktx2Loader?: KTX2Loader | null;
  /** Scene index selected by the result. */
  scene?: number;
}

/** Scene objects and source metadata produced by the parser. */
export interface GltfParserResult {
  /** Selected scene. */
  readonly scene: Scene;
  /** All parsed scenes. */
  readonly scenes: Scene[];
  /** Parsed animation clips. */
  readonly animations: AnimationClip[];
  /** Asset version metadata. */
  readonly asset: Readonly<GltfAssetInfo>;
  /** Parser that created the result. */
  readonly parser: GltfParser;
  /** Source document. */
  readonly json: GltfDocument;
  /** Created node objects in document order. */
  readonly nodes: Object3D[];
}

/** Typed array used by one decoded accessor. */
export type GltfComponentArray =
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Uint32Array
  | Float32Array;

/** Decoded accessor data and normalization metadata. */
export interface GltfAccessorData {
  /** Decoded component values. */
  readonly array: GltfComponentArray;
  /** Components per element. */
  readonly itemSize: number;
  /** Number of elements. */
  readonly count: number;
  /** Source component type identifier. */
  readonly componentType: number;
  /** Whether integer data was marked normalized. */
  readonly normalized: boolean;
  /** Converts one raw component to its shader-facing value. */
  normalize(value: number): number;
  /** Minimum bounds declared by the accessor. */
  readonly min?: readonly number[];
  /** Maximum bounds declared by the accessor. */
  readonly max?: readonly number[];
}

/** Attribute returned by a typed accessor read. */
export type GltfReadAttribute = BufferAttribute;
