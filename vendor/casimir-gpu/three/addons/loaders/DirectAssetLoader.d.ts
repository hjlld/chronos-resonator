import type {
  BufferResource, NativeGpuDevice, TextureDescriptor, TextureResource,
} from '@casimir-gpu/gpu';

/**
 * Configuration values accepted by direct transfer.
 */

export interface DirectTransferOptions {
  /**
   * Selected state of `compression`.
   */

  compression?: 'none' | 'gdeflate';
  /**
   * Offset within the owning range in the units defined by its type.
   */

  offset?: number;
  /**
   * Byte offset within the source file.
   */

  fileOffset?: number;
  /**
   * The byte Size value in bytes for DirectTransferOptions.
   */

  byteSize?: number;
  /**
   * Size in the unit specified by the owning declaration.
   */

  size?: number;
  /**
   * Numeric setting or measurement for `uncompressedSize`.
   */

  uncompressedSize?: number;
  /**
   * Numeric setting or measurement for `bufferOffset`.
   */

  bufferOffset?: number;
  /**
   * Allocation size in bytes.
   */

  sizeBytes?: number;
  /**
   * Bit mask of usage flags accepted by this resource.
   */

  usage?: number;
  /**
   * Distance in bytes between adjacent structured elements.
   */

  structureStride?: number;
  /**
   * Whether the resource or operation uses descriptor-heap indexing.
   */

  bindless?: boolean;
  /**
   * Human-readable label retained for diagnostics.
   */

  label?: string;
}
/**
 * Configuration values accepted by direct texture.
 */

export interface DirectTextureOptions extends DirectTransferOptions {
  /**
   * Zero-based mip level targeted by the write.
   */

  mipLevel?: number;
  /**
   * Zero-based texture-array layer targeted by the write.
   */

  arrayLayer?: number;
  /**
   * Horizontal byte or texel origin of the write region.
   */

  originX?: number;
  /**
   * Vertical byte or texel origin of the write region.
   */

  originY?: number;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width?: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height?: number;
  /**
   * The bytes Per Row value in bytes for DirectTextureOptions.
   */

  bytesPerRow?: number;
}
/**
 * Authorized asset loader using the device's native direct-transfer path, including optional GDeflate.
 */

export class DirectAssetLoader {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {DirectTransferOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(device: NativeGpuDevice, options?: DirectTransferOptions);
  /**
   * Read-only type-guard flag for the `isDirectAssetLoader` capability check.
   */

  readonly isDirectAssetLoader: true;
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  readonly device: NativeGpuDevice;
  /**
   * Load asset to buffers data into DirectAssetLoader.
   * @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// asset URI.
   * @param {BufferResource} destination - Native destination GPU resource used by this operation.
   * @param {DirectTransferOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {BufferResource}
   */
  loadAssetToBuffer(uri: string, destination: BufferResource, options?: DirectTransferOptions): BufferResource;
  /**
   * Load asset to textures data into DirectAssetLoader.
   * @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// texture URI.
   * @param {TextureResource} destination - Native destination GPU resource used by this operation.
   * @param {DirectTextureOptions} [options] - Native tuning and limit overrides applied to the call.
   * @param {TextureDescriptor} [descriptor] - Descriptor for the object or operation.
   * @returns {TextureResource}
   */
  loadAssetToTexture(uri: string, destination: TextureResource,
    options?: DirectTextureOptions, descriptor?: TextureDescriptor): TextureResource;
  /**
   * Load to storage buffers data into DirectAssetLoader.
   * @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// storage URI.
   * @param {DirectTransferOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {BufferResource}
   */
  loadToStorageBuffer(uri: string, options?: DirectTransferOptions): BufferResource;
  /**
   * Load to textures data into DirectAssetLoader.
   * @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// texture URI.
   * @param {TextureDescriptor} descriptor - Descriptor for the object or operation.
   * @param {DirectTextureOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {TextureResource}
   */
  loadToTexture(uri: string, descriptor: TextureDescriptor,
    options?: DirectTextureOptions): TextureResource;
}
export default DirectAssetLoader;
