import type { Object3D } from '@casimir-gpu/three';
import type {
  GltfDocument, GltfParserOptions, GltfParserResult,
} from './gltf-types.js';

/** Builds Casimir scene objects, materials, skins, and clips from glTF data. */
export declare class GltfParser {
  /** Creates a parser for one document and its resolved buffer bytes. */
  constructor(json: GltfDocument, buffers: readonly Uint8Array[], options?: GltfParserOptions);
  /** Source glTF document. */
  readonly json: GltfDocument;
  /** Resolved bytes indexed by `GltfDocument.buffers` order. */
  readonly buffers: readonly Uint8Array[];
  /** Loader and scene-selection options. */
  readonly options: GltfParserOptions;
  /** Creates scene graphs, materials, skins, animations, and parser metadata. */
  parse(): Promise<GltfParserResult>;
}

/** Copies transform, name, metadata, and visibility from source into target. */
export declare function cloneTransform<T extends Object3D>(target: T, source: Object3D): T;
