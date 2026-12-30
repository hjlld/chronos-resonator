import type {
  AnimationClip, BufferGeometry, Group, LoadingManager, Material, Mesh, MeshletMesh, Object3D, Scene,
} from '@casimir-gpu/three';
import type { NativeGpuDevice } from '@casimir-gpu/gpu';
import type { KTX2Loader } from './KTX2Loader.js';
import type { GltfAssetInfo, GltfDocument } from './gltf-types.js';

/**
 * Configuration values accepted by gltfloader.
 */

export interface GLTFLoaderOptions {
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  device?: NativeGpuDevice;
  /**
   * Ktx2 loader stored by this object.
   */

  ktx2Loader?: KTX2Loader;
  /**
   * Use meshlets stored by this object.
   */

  useMeshlets?: boolean;
  /**
   * Numeric setting or measurement for `meshletThreshold`.
   */

  meshletThreshold?: number;
  /**
   * Numeric setting or measurement for `scene`.
   */

  scene?: number;
  /**
   * Optional MeshoptDecoder instance (`EXT_meshopt_compression`).
   */

  meshoptDecoder?: { ready?: Promise<void>; decodeGltfBuffer(dst: Uint8Array, count: number, size: number, src: Uint8Array, mode: string, filter?: string): void } | null;
  /**
   * Text identifier or label for `baseUrl`.
   */

  baseUrl?: string;
}
/**
 * Value returned by this operation.
 */

export interface GLTFResult {
  /**
   * Root scene graph rendered by this renderer.
   */

  scene: Scene;
  /**
   * Ordered entries exposed through `scenes`.
   */

  scenes: Scene[];
  /**
   * Ordered entries exposed through `animations`.
   */

  animations: AnimationClip[];
  /**
   * Loaded asset and its native resource state.
   */

  asset: Readonly<GltfAssetInfo>;
  /**
   * Ordered entries exposed through `nodes`.
   */

  nodes: Object3D[];
  /**
   * Ordered entries exposed through `meshlets`.
   */

  meshlets?: MeshletMesh[];
  /**
   * Json stored by this object.
   */

  json: GltfDocument;
}
/**
 * Asynchronous loader for binary glTF, JSON glTF, external buffers, and optional meshlet conversion.
 */

export class GLTFLoader {
  /**
   * Creates a glTF loader configured with native options or a Three.js LoadingManager.
   * @param {GLTFLoaderOptions | LoadingManager} [optionsOrManager] - Loader options or a Three.js LoadingManager.
   * @param {GLTFLoaderOptions} [maybeOptions] - Optional loader options when a LoadingManager is passed first.
   */
  constructor(optionsOrManager?: GLTFLoaderOptions | LoadingManager, maybeOptions?: GLTFLoaderOptions);
  /**
   * Optional Three.js LoadingManager supplied to the constructor.
   */
  manager: LoadingManager | null;
  /**
   * Read-only type-guard flag for the `isGLTFLoader` capability check.
   */

  readonly isGLTFLoader: true;
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  device: NativeGpuDevice | null;
  /**
   * Selected state of `ktx2Loader`.
   */

  ktx2Loader: KTX2Loader | null;
  /**
   * Sets the device represented by this GLTFLoader.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {this} Returns this GLTFLoader for method chaining.
   */
  setDevice(device: NativeGpuDevice): this;
  /**
   * Sets the ktx2 loader represented by this GLTFLoader.
   * @param {KTX2Loader} loader - Loader used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  setKTX2Loader(loader: KTX2Loader): this;
  /**
   * Sets the meshlet options represented by this GLTFLoader.
   * @param {{ useMeshlets?: boolean; meshletThreshold?: number }} options - Native tuning and limit overrides applied to the call.
   * @returns {this} Returns this instance for method chaining.
   */
  setMeshletOptions(options: { useMeshlets?: boolean; meshletThreshold?: number }): this;
  /**
   * Registers an optional MeshoptDecoder instance for `EXT_meshopt_compression`.
   * @param {{ ready?: Promise<void>; decodeGltfBuffer(dst: Uint8Array, count: number, size: number, src: Uint8Array, mode: string, filter?: string): void } | null} decoder - MeshoptDecoder implementation.
   * @returns {this} Returns this instance for method chaining.
   */
  setMeshoptDecoder(decoder: { ready?: Promise<void>; decodeGltfBuffer(dst: Uint8Array, count: number, size: number, src: Uint8Array, mode: string, filter?: string): void } | null): this;
  /**
   * Registers a glTF loader extension plugin factory.
   * @param {(loader: GLTFLoader) => unknown} plugin - Extension factory callback.
   * @returns {this} Returns this instance for method chaining.
   */
  register(plugin: (loader: GLTFLoader) => unknown): this;
  /**
   * Loads and resolves the requested resource for GLTFLoader.
   * @param {string} url - Address supplying the url resource.
   * @returns {Promise<GLTFResult>}
   */
  loadAsync(url: string): Promise<GLTFResult>;
  /**
   * Parses the supplied document and resolves the GLTFLoader result.
   * @param {ArrayBuffer | ArrayBufferView | GltfDocument} input - Input used by this call.
   * @param {string} [path] - Path used by this call.
   * @returns {Promise<GLTFResult>}
   */
  parseAsync(input: ArrayBuffer | ArrayBufferView | GltfDocument, path?: string): Promise<GLTFResult>;
}
export default GLTFLoader;
