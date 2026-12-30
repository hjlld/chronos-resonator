/**
 * Type used for handle values in the Casimir SDK.
 */

export type Handle = number;
/**
 * Type used for numeric array values in the Casimir SDK.
 */

export type NumericArray = number[] | Float32Array | Int32Array | Uint32Array;
/**
 * Type used for backend values in the Casimir SDK.
 */

export type Backend = 'd3d12' | 'vulkan' | 'metal' | 'unsupported';
/**
 * Width in device pixels.
 */

export interface CanvasTarget {
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height: number;
  /**
   * Text identifier or label for `style`.
   */

  style?: { cssText?: string };
  /**
   * Returns the context represented by this CanvasTarget.
   * @param {CanvasContextId} contextId - Context kind to create on the canvas.
   * @param {CanvasContextOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | ImageBitmapRenderingContext | GPUCanvasContext | null} Returns the requested canvas context, or null when unavailable.
   */
  getContext(contextId: CanvasContextId, options?: CanvasContextOptions):
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | ImageBitmapRenderingContext
    | WebGpuCanvasContextLike
    | null;
  /**
   * Removes the identified item from this CanvasTarget.
   * @returns {void} Completes without returning a value.
   */
  remove?(): void;
}
/**
 * Type used for texture format values in the Casimir SDK.
 */

export type TextureFormat =
  | 'rgba8unorm' | 'rgba8unorm-srgb' | 'bgra8unorm'
  | 'rgba16float' | 'rgba32float' | 'r32float' | 'rg16float' | 'rg32float'
  | 'r32uint' | 'rg32uint' | 'r8uint'
  | 'd32float' | 'd32float-s8uint' | 'depth32float' | 'depth32float-stencil8'
  | 'bc1-unorm' | 'bc1-unorm-srgb' | 'bc2-unorm' | 'bc2-unorm-srgb'
  | 'bc3-unorm' | 'bc3-unorm-srgb' | 'bc4-unorm' | 'bc5-unorm'
  | 'bc6h-uf16' | 'bc6h-sf16' | 'bc7-unorm' | 'bc7-unorm-srgb';
/**
 * Type used for composite mode name values in the Casimir SDK.
 */

export type CompositeModeName = 'replace' | 'alpha' | 'additive' | 'multiply';
/**
 * Type used for denoiser backend name values in the Casimir SDK.
 */

export type DenoiserBackendName = 'temporal' | 'fsr3' | 'dlss_rr' | 'dlss_sr';
/**
 * Type used for resource kind values in the Casimir SDK.
 */

export type ResourceKind =
  | 'buffer' | 'texture' | 'shader' | 'blas' | 'tlas'
  | 'pipeline' | 'fence' | 'recorder' | 'video-texture';

/**
 * Native resource handle used to identify the GPU object.
 */

export interface GpuResource<K extends ResourceKind = ResourceKind> {
  /**
   * Opaque native handle used to identify the GPU resource.
   */

  readonly handle: Handle;
  /**
   * Category selected for this item.
   */

  readonly kind: K;
  /**
   * Releases native resources held by this GpuResource.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  destroy(): boolean;
}
/**
 * Type used for buffer resource values in the Casimir SDK.
 */

export type BufferResource = GpuResource<'buffer'>;
/**
 * Type used for texture resource values in the Casimir SDK.
 */

export type TextureResource = GpuResource<'texture'> & {
  readonly width: number;
  readonly height: number;
  readonly depthOrArrayLayers: number;
  readonly mipLevelCount: number;
  readonly format: TextureFormat | string;
};
/**
 * Type used for shader resource values in the Casimir SDK.
 */

export type ShaderResource = GpuResource<'shader'>;
/**
 * Type used for pipeline resource values in the Casimir SDK.
 */

export type PipelineResource = GpuResource<'pipeline'>;
/**
 * Type used for BLAS resource values in the Casimir SDK.
 */

export type BlasResource = GpuResource<'blas'>;
/**
 * Type used for TLAS resource values in the Casimir SDK.
 */

export type TlasResource = GpuResource<'tlas'>;
/**
 * Type used for fence resource values in the Casimir SDK.
 */

export type FenceResource = GpuResource<'fence'>;
/**
 * Type used for resource values in the Casimir SDK.
 */

export type Resource = GpuResource | BufferResource | TextureResource | ShaderResource
  | PipelineResource | BlasResource | TlasResource | FenceResource | RecorderResource;
/**
 * Type used for resource ref values in the Casimir SDK.
 */

export type ResourceRef<T extends GpuResource = GpuResource> = T | Handle;

/**
 * Named numeric values exposed as BufferUsage.
 */

export const BufferUsage: Readonly<{
  STORAGE: number; INDEX: number; VERTEX: number; RT_BUILD: number;
  COPY_DST: number; COPY_SRC: number; INDIRECT_ARGUMENT: number;
}>;
/**
 * Named numeric values exposed as TextureUsage.
 */

export const TextureUsage: Readonly<{
  SAMPLED: number; STORAGE: number; RENDER_ATTACHMENT: number;
  DEPTH_STENCIL: number; SHADING_RATE: number; COPY_DST: number;
}>;
/**
 * Named numeric values exposed as RasterFlags.
 */

export const RasterFlags: Readonly<{ CONSERVATIVE: number; ROV: number; WIREFRAME: number }>;
/**
 * Named numeric values exposed as BlasFlags.
 */

export const BlasFlags: Readonly<{ PREFER_FAST_BUILD: number; ALLOW_UPDATE: number }>;
/**
 * Named numeric values exposed as FrameOpcode.
 */

/** Numeric D3D12 resource states accepted by explicit resource barriers. */
export const ResourceState: Readonly<{
  COMMON: number; SHADER_READ_ALL: number; SHADER_READ_NON_PIXEL: number;
  SHADER_READ_PIXEL: number; UNORDERED_ACCESS: number; RENDER_TARGET: number;
  DEPTH_WRITE: number; DEPTH_READ: number; INDIRECT_ARGUMENT: number;
  COPY_SRC: number; COPY_DST: number; VERTEX_AND_CBV: number; INDEX_BUFFER: number;
}>;
/** Explicit barrier kinds accepted by BinaryCommandEncoder.barrier. */
export const BarrierKind: Readonly<{ TRANSITION: number; UAV: number; ALIASING: number }>;
/** Resource kinds accepted by BinaryCommandEncoder.barrier. */
export const BarrierResourceKind: Readonly<{ TEXTURE: number; BUFFER: number; TLAS: number }>;
/** Static sampler register indices bound by the native bindless root signature. */
export const StaticSampler: Readonly<{
  LINEAR_WRAP: number; LINEAR_CLAMP: number; POINT_CLAMP: number;
  ANISO16_WRAP: number; SHADOW_CMP: number;
}>;

/** Descriptor for one entry in a batched explicit resource barrier. */
export interface ResourceBarrierEntry {
  /** Barrier kind: transition, per-resource UAV, or aliasing. */
  kind?: 'transition' | 'uav' | 'aliasing' | number;
  /** Target GPU resource handle or wrapper. */
  resource?: ResourceRef;
  /** Target texture shorthand. */
  texture?: ResourceRef<TextureResource>;
  /** Target buffer shorthand. */
  buffer?: ResourceRef<BufferResource>;
  /** Target TLAS shorthand. */
  tlas?: ResourceRef<TlasResource>;
  /** Resource kind override for numeric handles. */
  resourceKind?: 'texture' | 'buffer' | 'tlas' | number;
  /** Optional prior resource state hint. */
  stateBefore?: string | number;
  /** Target D3D12 resource state after the transition. */
  stateAfter?: string | number;
  /** Alias for stateAfter. */
  state?: string | number;
  /** Optional subresource index (defaults to all subresources). */
  subresource?: number;
}

/** Descriptor for a GPU-driven bindless DrawIndexed ExecuteIndirect command. */
export interface ExecuteIndirectDrawIndexedDescriptor {
  /** Bindless graphics pipeline compiled with bindless: true. */
  pipeline: ResourceRef<PipelineResource>;
  /** Index buffer bound for indirect draws. */
  indexBuffer?: ResourceRef<BufferResource>;
  /** Alias for indexBuffer. */
  indexBufferHandle?: ResourceRef<BufferResource>;
  /** Index element width ('uint16' or 'uint32'). */
  indexFormat?: 'uint16' | 'uint32' | 0 | 1;
  /** Byte offset into the index buffer. */
  indexOffsetBytes?: number;
  /** GPU argument buffer containing 24-byte (drawId + DrawIndexedArgs) or 20-byte standard DrawIndexedArgs entries. */
  argsBuffer: ResourceRef<BufferResource>;
  /** Byte stride per indirect command (`24` default Casimir ABI with drawId, or `20` standard D3D12/WebGPU DrawIndexedArgs). */
  argsStride?: 20 | 24;
  /** When `false`, selects the standard 20-byte DrawIndexedArgs command signature without overwriting constant slot 63. */
  drawId?: boolean;
  /** Byte offset into the argument buffer. */
  argsOffsetBytes?: number;
  /** Upper bound on executed indirect commands. */
  maxCommandCount?: number;
  /** Optional GPU buffer holding the live command count at countOffsetBytes. */
  countBuffer?: ResourceRef<BufferResource>;
  /** Byte offset into the count buffer. */
  countOffsetBytes?: number;
  /** Up to 64 uint32 root constants (slot 63 is overwritten per draw with drawId). */
  constants?: Uint32Array | ArrayLike<number>;
  /** Skips implicit executor barrier scans when caller emitted explicit barriers. */
  explicitSync?: boolean;
  /** Synchronization mode ('implicit' or 'explicit'). */
  sync?: 'implicit' | 'explicit';
}

/** Numeric command opcodes embedded in the native binary stream. */
export const FrameOpcode: Readonly<{
  CREATE_BLAS: 7;
  BEGIN_RENDER_PASS: 20;
  END_RENDER_PASS: 21;
  DISPATCH_MESH: 22;
  EXECUTE_INDIRECT: 23;
  QUEUE_SIGNAL: 25;
  QUEUE_WAIT: 26;
  DISPATCH_ASYNC_COMPUTE: 27;
  DISPATCH_RAYS: 30;
  ACQUIRE_TRANSIENT_TEXTURE: 37;
  RELEASE_TRANSIENT_TEXTURE: 38;
  DISPATCH_COMPUTE: 11;
  RUN_DENOISER: 12;
  COMPOSITE_CANVAS: 13;
  UPDATE_TLAS: 9;
  TIMESTAMP_MARKER: 39;
  UPDATE_BLAS: 40;
  READBACK_BUFFER: 41;
  SET_VIEWPORT_SCISSOR: 43;
  CREATE_GRAPHICS_PIPELINE: 44;
  DRAW_INDEXED: 45;
  RUN_RESTIR_DI: 15;
  RUN_RESTIR_GI: 16;
  SET_REFLEX_MODE: 46;
  STEP_VIDEO_TEXTURE: 47;
  SET_FRAME_GENERATION_INPUTS: 50;
  RESOURCE_BARRIER: 51;
  CLEAR_UAV_UINT: 52;
  EXECUTE_INDIRECT_DRAW_INDEXED: 53;
}>;
/**
 * Named numeric values exposed as CompositeMode.
 */

export const CompositeMode: Readonly<{
  REPLACE: number; ALPHA: number; ADDITIVE: number; MULTIPLY: number;
  PRESERVE_SOURCE_ALPHA: number; LINEAR_TO_SRGB: number; TONEMAP_ACES: number;
}>;
/**
 * Named numeric values exposed as DenoiserBackend.
 */

export const DenoiserBackend: Readonly<{
  TEMPORAL: number; FSR3: number; DLSS_RR: number; DLSS_SR: number;
}>;
/**
 * Named numeric values exposed as ShadingRate.
 */

export const ShadingRate: Readonly<{
  RATE_1X1: number; RATE_1X2: number; RATE_2X1: number; RATE_2X2: number;
  RATE_2X4: number; RATE_4X2: number; RATE_4X4: number;
}>;
/**
 * Named numeric values exposed as ShadingRateCombiner.
 */

export const ShadingRateCombiner: Readonly<{
  PASSTHROUGH: number; OVERRIDE: number; MIN: number; MAX: number; SUM: number;
}>;
/**
 * Named numeric values exposed as VertexFormat.
 */

export const VertexFormat: Readonly<{
  FLOAT: number; FLOAT2: number; FLOAT3: number; FLOAT4: number;
  UINT: number; UINT2: number; UINT3: number; UINT4: number; UCHAR4_NORMALIZED: number;
  SINT: number; SINT2: number; SINT3: number; SINT4: number;
  SHORT2_SNORM: number; SHORT4_SNORM: number; USHORT2_UNORM: number; USHORT4_UNORM: number;
  SHORT2: number; SHORT4: number; USHORT2: number; USHORT4: number;
  HALF2: number; HALF4: number; BYTE4_SNORM: number; UCHAR4: number; BYTE4: number;
}>;
/**
 * Named numeric values exposed as DepthFunc.
 */

export const DepthFunc: Readonly<{
  NEVER: number; LESS: number; EQUAL: number; LESS_EQUAL: number;
  GREATER: number; NOT_EQUAL: number; GREATER_EQUAL: number; ALWAYS: number;
}>;
/**
 * Named numeric values exposed as CullMode.
 */

export const CullMode: Readonly<{ NONE: number; FRONT: number; BACK: number }>;
/**
 * Named numeric values exposed as BlendMode.
 */

export const BlendMode: Readonly<{ OPAQUE: number; ALPHA: number; ADDITIVE: number }>;
/**
 * Named numeric values exposed as GpuTextureFormat.
 */

export const GpuTextureFormat: Readonly<{
  RGBA8_UNORM: number; RGBA16_FLOAT: number; R32_FLOAT: number; RG16_FLOAT: number;
  BGRA8_UNORM: number; R32_UINT: number; RG32_UINT: number; R8_UINT: number; D32_FLOAT: number;
  BC6H_UF16: number; BC7_UNORM: number; BC1_UNORM: number; BC1_UNORM_SRGB: number;
  BC3_UNORM: number; BC3_UNORM_SRGB: number; BC4_UNORM: number; BC5_UNORM: number;
  BC7_UNORM_SRGB: number; BC2_UNORM: number; BC2_UNORM_SRGB: number; BC6H_SF16: number;
  RGBA8_UNORM_SRGB: number; D32_FLOAT_S8X24_UINT: number; RGBA32_FLOAT: number;
  RG32_FLOAT: number; INVALID: number;
}>;

/**
 * Describes the buffer values consumed by the native API.
 */

export interface BufferDescriptor {
  /**
   * Allocation size in bytes.
   */

  sizeBytes: number;
  /**
   * Bit mask of usage flags accepted by this resource.
   */

  usage?: number;
  /**
   * Initial contents stored in the resource or object.
   */

  data?: ArrayBufferView | ArrayBuffer;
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
 * Describes the texture values consumed by the native API.
 */

export interface TextureDescriptor {
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width?: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height?: number;
  /**
   * Storage or pixel format of the resource.
   */

  format: TextureFormat;
  /**
   * Bit mask of usage flags accepted by this resource.
   */

  usage?: number;
  /**
   * Numeric setting or measurement for `mipLevels`.
   */

  mipLevels?: number;
  /**
   * Numeric setting or measurement for `arrayLayers`.
   */

  arrayLayers?: number;
  /**
   * Read-only type-guard flag for the `isCube` capability check.
   */

  isCube?: boolean;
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
 * Describes the transient texture values consumed by the native API.
 */

export interface TransientTextureDescriptor extends TextureDescriptor {
  /**
   * Numeric setting or measurement for `aliasGroup`.
   */

  aliasGroup?: number;
  /**
   * Numeric setting or measurement for `lifetimeStartPass`.
   */

  lifetimeStartPass?: number;
  /**
   * Numeric setting or measurement for `lifetimeEndPass`.
   */

  lifetimeEndPass?: number;
}
/**
 * Describes the texture write values consumed by the native API.
 */

export interface TextureWriteDescriptor {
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

  width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height: number;
  /**
   * The bytes Per Row value in bytes for TextureWriteDescriptor.
   */

  bytesPerRow: number;
}
/**
 * Describes the shader module values consumed by the native API.
 */

export interface ShaderModuleDescriptor {
  /**
   * Source value consumed by this operation.
   */

  source?: string | ArrayBuffer | ArrayBufferView;
  /**
   * Text identifier or label for `code`.
   */

  code?: string | ArrayBuffer | ArrayBufferView;
  /**
   * Selected state of `dxil`.
   */

  dxil?: ArrayBuffer | ArrayBufferView;
  /**
   * Read-only type-guard flag for the `isDxil` capability check.
   */

  isDxil?: boolean;
  /**
   * Shader entry-point name compiled for this stage.
   */

  entryPoint: string;
  /**
   * Destination or target selected for this operation.
   */

  target: string;
  /**
   * Numeric setting or measurement for `stage`.
   */

  stage?: 'vertex' | 'fragment' | 'compute' | 'amplification' | 'mesh' | 'anyhit' | number;
  /**
   * Numeric setting or measurement for `compileFlags`.
   */

  compileFlags?: number;
  /**
   * Selected state of `hlslVersion`.
   */

  hlslVersion?: 2018 | 2021;
  /**
   * Selected state of `optimizationLevel`.
   */

  optimizationLevel?: 0 | 1 | 2 | 3;
  /**
   * Numeric setting or measurement for `sourceLanguage`.
   */

  sourceLanguage?: number;
  /**
   * Numeric setting or measurement for `targetLanguage`.
   */

  targetLanguage?: number;
  /**
   * Numeric setting or measurement for `securityFlags`.
   */

  securityFlags?: number;
  /**
   * The max Source Bytes value in bytes for ShaderModuleDescriptor.
   */

  maxSourceBytes?: number;
  /**
   * max loop depth bound used by ShaderModuleDescriptor.
   */

  maxLoopDepth?: number;
}
/**
 * Describes the ray tracing pipeline values consumed by the native API.
 */

export interface RayTracingPipelineDescriptor {
  /**
   * Native ray gen shader GPU resource used by RayTracingPipelineDescriptor.
   */

  rayGenShader: ResourceRef<ShaderResource>;
  /**
   * Native miss shader GPU resource used by RayTracingPipelineDescriptor.
   */

  missShader: ResourceRef<ShaderResource>;
  /**
   * Native closest hit shader GPU resource used by RayTracingPipelineDescriptor.
   */

  closestHitShader: ResourceRef<ShaderResource>;
  /**
   * Native any hit shader GPU resource used by RayTracingPipelineDescriptor.
   */

  anyHitShader?: ResourceRef<ShaderResource>;
  /**
   * Text identifier or label for `rayGenExport`.
   */

  rayGenExport?: string;
  /**
   * Text identifier or label for `missExport`.
   */

  missExport?: string;
  /**
   * Text identifier or label for `closestHitExport`.
   */

  closestHitExport?: string;
  /**
   * Text identifier or label for `anyHitExport`.
   */

  anyHitExport?: string;
  /**
   * Shader-binding-table hit-group identifier.
   */

  hitGroupName?: string;
  /**
   * The max Payload Bytes value in bytes for RayTracingPipelineDescriptor.
   */

  maxPayloadBytes?: number;
  /**
   * The max Attribute Bytes value in bytes for RayTracingPipelineDescriptor.
   */

  maxAttributeBytes?: number;
  /**
   * max trace recursion depth bound used by RayTracingPipelineDescriptor.
   */

  maxTraceRecursionDepth?: number;
}
/**
 * Describes the BLAS values consumed by the native API.
 */

export interface BlasDescriptor {
  /**
   * Native vertex buffer GPU resource used by BlasDescriptor.
   */

  vertexBuffer: ResourceRef<BufferResource>;
  /**
   * Number of vertex values represented by BlasDescriptor.
   */

  vertexCount: number;
  /**
   * Distance in bytes between adjacent vertices.
   */

  vertexStride?: number;
  /** Optional native vertex position format (defaults to FLOAT3). */
  vertexFormat?: number;
  /**
   * The vertex Byte Offset value in bytes for BlasDescriptor.
   */

  vertexByteOffset?: number;
  /**
   * Native index buffer GPU resource used by BlasDescriptor.
   */

  indexBuffer?: ResourceRef<BufferResource>;
  /**
   * The index Byte Offset value in bytes for BlasDescriptor.
   */

  indexByteOffset?: number;
  /**
   * Number of index values represented by BlasDescriptor.
   */

  indexCount?: number;
  /**
   * Bit mask of operation flags.
   */

  flags?: number;
  /**
   * Whether the acceleration structure permits refit updates.
   */

  allowUpdate?: boolean;
  /**
   * Optional command queue for refit updates ('direct' default, or 'compute' for Async Compute Queue).
   */

  queue?: 'direct' | 'compute';
  /**
   * Whether the geometry is treated as fully opaque for acceleration structures.
   */

  opaque?: boolean;
  /**
   * Numeric setting or measurement for `geometryFlags`.
   */

  geometryFlags?: number;
}
/**
 * Monotonic sequence number identifying this diagnostic record.
 */

export interface ShaderDiagnostic {
  /**
   * Monotonic sequence number identifying this diagnostic record.
   */

  seq: number;
  /**
   * Native shader resource handle associated with the operation.
   */

  shaderHandle: number;
  /**
   * Ok stored by this object.
   */

  ok: boolean;
  /**
   * Number of warning values represented by ShaderDiagnostic.
   */

  warningCount: number;
  /**
   * Human-readable diagnostic describing the operation result or failure.
   */

  message: string;
  /**
   * Shader resource handle expected by this operation.
   */

  expectedShaderHandle?: number;
  /**
   * Stale diagnostic stored by this object.
   */

  staleDiagnostic?: boolean;
}
/**
 * Stable display name used in diagnostics.
 */

export interface ShaderReflectionVariable {
  /**
   * Name used to identify this object in diagnostics.
   */

  name: string;
  /**
   * Numeric setting or measurement for `startOffset`.
   */

  startOffset: number;
  /**
   * Allocation size in bytes.
   */

  sizeBytes: number;
  /**
   * Selected state of `varType`.
   */

  varType: 'float' | 'int' | 'uint' | 'bool' | 'struct';
  /**
   * Numeric setting or measurement for `rows`.
   */

  rows: number;
  /**
   * Numeric setting or measurement for `columns`.
   */

  columns: number;
  /**
   * Column-major numeric matrix elements.
   */

  elements: number;
}
/**
 * Stable display name used in diagnostics.
 */

export interface ShaderCBufferReflection {
  /**
   * Name used to identify this object in diagnostics.
   */

  name: string;
  /**
   * Descriptor bind point assigned to the constant buffer.
   */

  bindPoint: number;
  /**
   * Coordinate space in which this value is expressed.
   */

  space: number;
  /**
   * Allocation size in bytes.
   */

  sizeBytes: number;
  /**
   * Ordered entries exposed through `vars`.
   */

  vars: ShaderReflectionVariable[];
}
/**
 * Stable display name used in diagnostics.
 */

export interface ShaderResourceReflection {
  /**
   * Name used to identify this object in diagnostics.
   */

  name: string;
  /**
   * Kind or type selected for this value.
   */

  type: number;
  /**
   * Descriptor bind point assigned to the constant buffer.
   */

  bindPoint: number;
  /**
   * Coordinate space in which this value is expressed.
   */

  space: number;
  /**
   * Number of bind values represented by ShaderResourceReflection.
   */

  bindCount: number;
}
/**
 * Structured native record returned or accepted by this facade.
 */

export interface ShaderReflection {
  /**
   * Ok stored by this object.
   */

  ok: true;
  /**
   * Native shader resource handle associated with the operation.
   */

  shaderHandle: number;
  /**
   * Resources consumed by this operation.
   */

  inputs: Array<{
    semanticName: string; semanticIndex: number; mask: number;
    componentType: number; dxgiFormat: number;
  }>;
  /**
   * Ordered entries exposed through `cbuffers`.
   */

  cbuffers: ShaderCBufferReflection[];
  /**
   * Ordered entries exposed through `resources`.
   */

  resources: ShaderResourceReflection[];
}
/**
 * Configuration values accepted by cbuffer packer.
 */

export interface CBufferPackerOptions {
  /**
   * Shader binding layout recovered through DXC reflection.
   */

  reflection?: ShaderReflection;
  /**
   * Text identifier or label for `cbuffer`.
   */

  cbuffer?: string;
  /**
   * Name used to identify this object in diagnostics.
   */

  name?: string;
  /**
   * Descriptor bind point assigned to the constant buffer.
   */

  bindPoint?: number;
  /**
   * Byte alignment applied when packing or uploading the value.
   */

  alignment?: number;
}
/**
 * Packs named values according to HLSL constant-buffer reflection and alignment rules.
 */

export class CBufferPacker {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {ShaderReflection | CBufferPackerOptions} reflection - Reflection used by this call.
   * @param {CBufferPackerOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(reflection: ShaderReflection | CBufferPackerOptions, options?: CBufferPackerOptions);
  /**
   * Name used to identify this object in diagnostics.
   */

  readonly name: string;
  /**
   * Descriptor bind point assigned to the constant buffer.
   */

  readonly bindPoint: number;
  /**
   * The logical Size Bytes value in bytes for CBufferPacker.
   */

  readonly logicalSizeBytes: number;
  /**
   * Byte alignment applied when packing or uploading the value.
   */

  readonly alignment: number;
  /**
   * The byte Length value in bytes for CBufferPacker.
   */

  readonly byteLength: number;
  /**
   * Ordered entries exposed through `variables`.
   */

  readonly variables: readonly Readonly<ShaderReflectionVariable>[];
  /**
   * Sets the value represented by CBufferPacker.
   * @param {string} name - Name used to identify this object in diagnostics.
   * @param {number | boolean | ArrayLike<number | boolean> | Float32Array | Int32Array | Uint32Array | DataView} value - Operand consumed by this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  set(name: string, value: number | boolean | ArrayLike<number | boolean> |
    Float32Array | Int32Array | Uint32Array | DataView): this;
  /**
   * Serializes the current payload into an owned byte array.
   * @returns {Uint8Array}
   */
  toUint8Array(): Uint8Array;
  /**
   * Sets the to buffer for CBufferPacker.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {ResourceRef<BufferResource>} buffer - Native buffer GPU resource used by this operation.
   * @param {number} [dstOffset] - Byte offset for dst offset.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  writeToBuffer(device: NativeGpuDevice, buffer: ResourceRef<BufferResource>, dstOffset?: number): boolean;
}

/**
 * Structured native record returned or accepted by this facade.
 */

/** Limits reported by the active D3D12 adapter. Capacity values use the unit named by each field. */
export interface DeviceLimits {
  /** Largest single buffer allocation in megabytes. */
  maxBufferBytesMB: number;
  /** Maximum number of constant-buffer dwords visible to shader code. */
  maxConstantDwords: number;
  /** D3D12 resource-binding tier reported as an integer tier value. */
  resourceBindingTier: number;
  /** Edge length of one variable-rate shading tile in texels. */
  shadingRateImageTileSize: number;
  /** Number of shader-resource descriptors available to the adapter. */
  maxSrvDescriptors: number;
  /** Number of unordered-access descriptors available to the adapter. */
  maxUavDescriptors: number;
  /** Number of simultaneous bindless resources supported by the SDK. */
  maxBindlessResources: number;
}

/** Memory accounting for transient aliases, committed textures, and video-memory usage. All sizes are bytes. */
export interface MemoryStats {
  /** Bytes reserved for the transient texture heap. */
  transientHeapBytes: number;
  /** Bytes avoided by aliasing transient allocations. */
  transientSavedBytes: number;
  /** Bytes committed to persistent texture storage. */
  textureCommittedBytes: number;
  /** Driver-reported video-memory budget in bytes. */
  videoMemoryBudgetBytes: number;
  /** Driver-reported video-memory usage in bytes. */
  videoMemoryUsageBytes: number;
}

/** One timestamp range recorded for a named pass on the GPU. */
export interface PassTimingEntry {
  /** Numeric identifier assigned by the command stream. */
  passId: number;
  /** Native operation kind encoded in the timing ring. */
  opType: number;
  /** Pass name copied into the timing ring. */
  name: string;
  /** Inclusive GPU duration in milliseconds. */
  gpuMs: number;
}

/** A coherent snapshot of the native timestamp ring. */
export interface PassTimings {
  /** Whether both sides of the timing snapshot were read coherently. */
  valid: boolean;
  /** Completed frame sequence represented by this snapshot. */
  frameSeq: number;
  /** Total measured GPU duration in milliseconds. */
  totalGpuMs: number;
  /** CPU submission time in milliseconds. */
  cpuSubmitMs: number;
  /** Effective frame rate reported by the native frame pump. */
  nativeFps: number;
  /** Descriptors copied during the last frame. */
  lastFrameDescriptorsCopied: number;
  /** Setup portion of command execution in microseconds. */
  executeSetupUs: number;
  /** Command execution portion in microseconds. */
  executeCommandsUs: number;
  /** Finalization portion in microseconds. */
  executeFinalizeUs: number;
  /** Per-pass records in execution order. */
  passes: PassTimingEntry[];
}

/** One structured native GPU error retained in the device history. */
export interface DeviceErrorRecord {
  /** Monotonic error sequence number. */
  seq: number;
  /** Stable native error code name. */
  code: string;
  /** Error category name assigned by the native graphics layer. */
  category: string;
  /** Native phase that produced the failure. */
  phase: string;
  /** Resource or operation context attached to the error. */
  context: string;
  /** Human-readable diagnostic text. */
  message: string;
  /** Unix epoch timestamp in milliseconds when available. */
  timestampMs?: number;
}

/** Errors returned after a requested sequence number. */
export interface DeviceErrorHistory {
  /** Latest native error sequence. */
  errorSeq: number;
  /** Errors newer than the requested sequence, oldest first. */
  recentErrors: DeviceErrorRecord[];
}

/** Color formats accepted by the graphics-pipeline convenience fields. */
export type GraphicsColorFormat =
  | number
  | 'rgba8unorm' | 'rgba16float' | 'bgra8unorm' | 'r32float' | 'rg16float'
  | 'r32uint' | 'rg32uint' | 'r8uint';

/** Depth formats accepted by the graphics-pipeline convenience fields. */
export type GraphicsDepthFormat = number | 'd32float' | 'depth32float' | 'none' | 'invalid';

/** Descriptor for a D3D12 graphics pipeline compiled from native shader modules. */
export interface GraphicsPipelineDescriptor {
  /** Vertex shader module. */
  vertexShader: ResourceRef<ShaderResource>;
  /** Pixel shader module; equivalent to the `pixelShader` alias. */
  fragmentShader?: ResourceRef<ShaderResource>;
  /** Pixel shader alias accepted for callers that use the explicit RHI stage name. */
  pixelShader?: ResourceRef<ShaderResource>;
  /** Optional root signature descriptor. */
  rootSignature?: RootSignatureDescriptor;
  /** Input elements consumed by the vertex shader. */
  inputStreams?: readonly InputElementDescriptor[];
  /** Rasterizer configuration forwarded to the native pipeline. */
  rasterizer?: RasterizerDescriptor;
  /** Depth-stencil configuration forwarded to the native pipeline. */
  depthStencil?: DepthStencilStateDescriptor;
  /** Blend configuration for render targets. */
  blend?: BlendStateDescriptor;
  /** Optional per-render-target blend states enabling D3D12 `IndependentBlendEnable` across up to 4 color attachments. */
  blendStates?: readonly BlendStateDescriptor[];
  /** Primitive topology name or native numeric value. */
  topology?: 'triangle-list' | 'triangle-strip' | 'line-list' | 'line-strip' | 'point-list' | number;
  /** Depth attachment format; defaults to D32 when depth testing is enabled and invalid otherwise. */
  depthFormat?: GraphicsDepthFormat | TextureFormat;
  /** Color attachment format applied to the first target and defaulting to RGBA8 UNORM. */
  colorFormat?: GraphicsColorFormat | TextureFormat;
  /** Color attachment formats in pipeline order. */
  colorFormats?: readonly (GraphicsColorFormat | TextureFormat)[];
  /** Face culling mode name or native numeric value; defaults to none. */
  cullMode?: 'none' | 'front' | 'back' | number;
  /** Color blend mode name or native numeric value; defaults to opaque. */
  blendMode?: 'opaque' | 'alpha' | 'additive' | number;
  /** Enables depth testing and selects D32 by default when no explicit format is supplied. */
  depthTest?: boolean | 0 | 1;
  /** Enables writes to passing depth samples. */
  depthWrite?: boolean | 0 | 1;
  /** Depth comparison name or native numeric value; defaults to less. */
  depthFunc?: 'never' | 'less' | 'equal' | 'less-equal' | 'greater' | 'not-equal'
    | 'greater-equal' | 'always' | number;
  /** Alias of `depthFunc`. */
  depthCompare?: 'never' | 'less' | 'equal' | 'less-equal' | 'greater' | 'not-equal'
    | 'greater-equal' | 'always' | number;
  /** Submit specialized compiler flags. */
  flags?: number;
}

/** Root-signature settings used when a pipeline does not take an existing native signature. */
export interface RootSignatureDescriptor {
  /** Number of root constants available to the shader. */
  rootConstants?: number;
  /** Number of descriptor tables in the signature. */
  descriptorTables?: number;
  /** Whether the signature exposes the SDK bindless heap. */
  bindless?: boolean;
  /** Native root-signature flags. */
  flags?: number;
}

/** One vertex-input element used to create a graphics pipeline. */
export interface InputElementDescriptor {
  /** HLSL semantic name. */
  semanticName: string;
  /** Numeric semantic index, defaulting to zero. */
  semanticIndex?: number;
  /** Portable vertex format identifier. */
  format: number;
  /** Vertex-buffer slot. */
  inputSlot?: number;
  /** Byte offset within the input slot. */
  alignedByteOffset?: number;
  /** Byte distance between adjacent vertices. */
  stride?: number;
  /** Per-instance step rate when nonzero. */
  stepRate?: number;
}

/** Rasterizer and cull settings for graphics pipelines and render passes. */
export interface RasterizerDescriptor {
  /** Primitive fill mode. */
  fillMode?: 'solid' | 'wireframe';
  /** Cull mode for triangle faces. */
  cullMode?: 'none' | 'front' | 'back';
  /** Front-face winding used by the cull test. */
  frontFace?: 'clockwise' | 'counter-clockwise';
  /** Whether depth values receive bias. */
  depthBias?: number;
  /** Maximum depth bias applied to a primitive. */
  depthBiasClamp?: number;
  /** Slope-scaled depth bias. */
  slopeScaledDepthBias?: number;
  /** Whether to discard primitives outside the clip volume. */
  depthClipEnable?: boolean;
  /** Whether conservative rasterization is requested. */
  conservative?: boolean;
}

/** Depth comparison and write configuration for a pipeline. */
export interface DepthStencilStateDescriptor {
  /** Whether depth testing is enabled. */
  depthEnable?: boolean;
  /** Whether passing samples write depth. */
  depthWriteEnable?: boolean;
  /** Portable depth comparison value. */
  depthFunc?: number;
  /** Whether stencil testing is enabled. */
  stencilEnable?: boolean;
}

/** Blend state for one color attachment. */
export interface BlendStateDescriptor {
  /** Whether color blending is enabled. */
  enabled?: boolean;
  /** Source-color blend factor. */
  srcColor?: string;
  /** Destination-color blend factor. */
  dstColor?: string;
  /** Color blend operation. */
  colorOp?: string;
  /** Source-alpha blend factor. */
  srcAlpha?: string;
  /** Destination-alpha blend factor. */
  dstAlpha?: string;
  /** Alpha blend operation. */
  alphaOp?: string;
  /** Color-channel write mask. */
  colorWriteMask?: number;
}

/** Descriptor for a mesh-shader pipeline. */
export interface MeshPipelineDescriptor {
  /** Optional amplification shader that may cull or expand mesh work. */
  asShader?: ResourceRef<ShaderResource>;
  /** Mesh-shader module. */
  meshShader: ResourceRef<ShaderResource>;
  /** Pixel shader module. */
  pixelShader?: ResourceRef<ShaderResource>;
  /** Alias of `pixelShader`. */
  fragmentShader?: ResourceRef<ShaderResource>;
  /** Rasterizer configuration. */
  rasterizer?: RasterizerDescriptor;
  /** Depth-stencil configuration. */
  depthStencil?: DepthStencilStateDescriptor;
  /** Blend configuration. */
  blend?: BlendStateDescriptor;
  /** Depth attachment format. */
  depthFormat?: TextureFormat;
  /** Color attachment formats. */
  colorFormats?: readonly TextureFormat[];
  /** Native pipeline flags. */
  flags?: number;
}

/** Descriptor for a compute pipeline. */
export interface ComputePipelineDescriptor {
  /** Compute shader module. */
  shader: ResourceRef<ShaderResource>;
  /** Enable bindless resource indexing. */
  bindless?: boolean;
}

/** Configuration for a hardware recorder resource. */
export interface RecorderDescriptor {
  /** Output width in pixels. */
  width: number;
  /** Output height in pixels. */
  height: number;
  /** Recorded frames per second. */
  fps: number;
  /** Hardware codec profile. */
  codec: 'h264' | 'hevc' | 'hevc-10bit' | 'hevc10' | 'av1' | 'av1-10';
  /** Target bitrate in megabits per second. */
  bitrateMbps?: number;
  /** Whether the output carries a ten-bit capture signal. */
  hdr10Bit?: boolean;
  /** Color transfer function for 10-bit encodes (`'sdr'` G22/BT.709 default, or `'pq'` ST.2084/BT.2020 HDR10). */
  hdrTransfer?: 'sdr' | 'pq';
  /** Safe, single-segment MP4 or MKV filename managed by Casimir Browser. */
  fileName: string;
  /** Compatibility alias accepted in place of `fileName`. */
  outputPath?: string;
  /** Compatibility alias accepted in place of `fileName`. */
  outputUri?: string;
}

/** Descriptor for a top-level acceleration structure and its initial instances. */
export interface TlasDescriptor {
  /** Bottom-level resources and transforms placed into the structure. */
  instances: readonly TlasInstance[];
  /** Native acceleration-structure flags. */
  flags?: number;
}

/** Selects the command representation returned by a new encoder. */
export interface CommandEncoderOptions {
  /** Produce a compact binary command stream instead of the legacy record form. */
  binary?: boolean;
}

/** Context identifiers accepted by a canvas target. */
export type CanvasContextId = '2d' | 'bitmaprenderer' | 'webgpu';

/** Options accepted when requesting a canvas drawing context. */
export type CanvasContextOptions =
  | CanvasRenderingContext2DSettings
  | WebGpuCanvasConfigurationLike;

/** Structural WebGPU canvas configuration accepted without requiring DOM WebGPU typings. */
export interface WebGpuCanvasConfigurationLike {
  /** Presenter device returned by the host WebGPU adapter. */
  device: unknown;
  /** Preferred swap-chain texture format. */
  format: string;
  /** Canvas alpha composition mode. */
  alphaMode?: 'opaque' | 'premultiplied';
  /** GPUTextureUsage bitmask. */
  usage?: number;
}

/** Structural WebGPU canvas context returned by `getContext('webgpu')`. */
export interface WebGpuCanvasContextLike {
  /** Configures the Dawn swap chain for the supplied presenter device. */
  configure(configuration: WebGpuCanvasConfigurationLike): void;
  /** Releases the current presentation configuration. */
  unconfigure(): void;
  /** Acquires the current presentation texture. */
  getCurrentTexture(): unknown;
}

/** Structural handle to a WebGPU texture that the native bridge can import. */
export interface WebGpuTextureLike {
  /** Optional diagnostic label. */
  readonly label?: string;
  /** Texture width in texels when exposed. */
  readonly width?: number;
  /** Texture height in texels when exposed. */
  readonly height?: number;
  /** External native handle when exposed by the embedding browser. */
  readonly handle?: number;
}

/** Structural handle to a WebGPU buffer that the native bridge can import. */
export interface WebGpuBufferLike {
  /** Optional diagnostic label. */
  readonly label?: string;
  /** Buffer size in bytes when exposed. */
  readonly size?: number;
  /** External native handle when exposed by the embedding browser. */
  readonly handle?: number;
}

/** Options for transferring an authorized asset into a buffer. */
export interface AssetBufferTransferOptions {
  /** Destination byte offset. */
  bufferOffset?: number;
  /** Source file offset in bytes. */
  fileOffset?: number;
  /** Number of bytes to transfer. */
  byteSize?: number;
  /** Compression applied to the source asset. */
  compression?: 'none' | 'gdeflate';
  /** Expected uncompressed byte count. */
  uncompressedSize?: number;
}

/** Options for transferring an authorized asset into a texture. */
export interface AssetTextureTransferOptions extends AssetBufferTransferOptions {
  /** Destination mip level. */
  mipLevel?: number;
  /** Destination array layer. */
  arrayLayer?: number;
  /** Destination x coordinate in texels. */
  originX?: number;
  /** Destination y coordinate in texels. */
  originY?: number;
  /** Transfer width in texels. */
  width?: number;
  /** Transfer height in texels. */
  height?: number;
  /** Byte stride between uploaded rows. */
  bytesPerRow?: number;
}

/** Completed result of a native DirectStorage transfer. */
export interface DirectStorageTransferResult {
  /** Whether the transfer completed without a native error. */
  readonly ok: boolean;
  /** Bytes written to the destination. */
  readonly bytesTransferred: number;
  /** Bytes read from the compressed source. */
  readonly sourceBytesRead: number;
  /** Whether source bytes were decompressed. */
  readonly compressed: boolean;
  /** Backend that serviced the transfer. */
  readonly backend: string;
  /** Transfer duration in milliseconds. */
  readonly durationMs: number;
  /** Native error text when `ok` is false. */
  readonly error?: string;
}

/** Input color metadata attached to a decoded video texture. */
export interface VideoColorMetadata {
  /** Transfer function such as `srgb` or `pq`. */
  readonly transfer?: string;
  /** Primaries such as `bt709` or `bt2020`. */
  readonly primaries?: string;
  /** Matrix coefficients used to decode the video. */
  readonly matrix?: string;
  /** Signal range. */
  readonly range?: 'limited' | 'full';
  /** Maximum content light level in nits. */
  readonly maxCll?: number;
  /** Average content light level in nits. */
  readonly maxFall?: number;
}

/** Initial state for a hardware-decoded video texture. */
export interface VideoDecoderDescriptor {
  /** Decode width in pixels. */
  width?: number;
  /** Decode height in pixels. */
  height?: number;
  /** Initial frame index. */
  frameIndex?: number;
  /** Whether playback repeats. */
  loop?: boolean;
  /** Whether decoding starts immediately. */
  autoplay?: boolean;
  /** Whether decoded audio is muted. */
  muted?: boolean;
  /** Optional color metadata for conversion and presentation. */
  colorMetadata?: VideoColorMetadata;
}

/** Single mip/layer slice payload for CPU-decoded compressed texture upload. */
export interface CompressedTextureLevel {
  /** Target mipmap level index. */
  mipLevel?: number;
  /** Target array layer or cube face index. */
  arrayLayer?: number;
  /** Slice width in texels. */
  width: number;
  /** Slice height in texels. */
  height: number;
  /** Encoded block bytes for this slice. */
  data: ArrayBuffer | ArrayBufferView;
}

/** Input used by `decodeAndUploadCompressedTexture` to decode ASTC/ETC block textures on the host. */
export interface CompressedTextureDescriptor {
  /** Source block compression format (for example `'astc-4x4'` or `'etc2-rgba'`). */
  sourceFormat?: string;
  /** Encoded image bytes for single-level uploads. */
  data?: ArrayBuffer | ArrayBufferView;
  /** Authorized encoded-image URI when bytes are not supplied. */
  uri?: string;
  /** Expected base-level width in texels. */
  width?: number;
  /** Expected base-level height in texels. */
  height?: number;
  /** Total mipmap levels in the uploaded texture. */
  mipLevels?: number;
  /** Total array layers (6 for cube textures). */
  arrayLayers?: number;
  /** Whether the texture is a 6-face cubemap. */
  isCube?: boolean;
  /** Whether decoded color data uses sRGB encoding. */
  srgb?: boolean;
  /** Explicit per-level compressed block payloads. */
  levels?: readonly CompressedTextureLevel[];
  /** Destination format when decoding does not choose one. */
  format?: TextureFormat;
  /** Resource usage mask. */
  usage?: number;
  /** Whether the texture receives a bindless descriptor. */
  bindless?: boolean;
  /** Diagnostic label. */
  label?: string;
}

/** Explicit target block format and transfer overrides for native KTX2 transcoding. */
export interface Ktx2TranscodeOptions {
  /** Target BCn block format (`'auto'` selects BC7 when alpha is present and BC1 otherwise). */
  format?: 'auto' | 'bc1' | 'bc3' | 'bc4' | 'bc5' | 'bc7'
    | 'bc1-unorm' | 'bc1-unorm-srgb' | 'bc3-unorm' | 'bc3-unorm-srgb'
    | 'bc4-unorm' | 'bc5-unorm' | 'bc7-unorm' | 'bc7-unorm-srgb';
  /** Explicit sRGB override (`true` forces `*-unorm-srgb` on BC1/BC3/BC7, `false` forces linear, omitted follows KTX2 DFD). */
  srgb?: boolean;
  /** Optional Three.js colorSpace hint (`'srgb'` or `'srgb-linear'`) used when `srgb` is not explicitly set. */
  colorSpace?: string;
}

/** Asynchronous state of a compressed texture transcode or upload. */
export interface CompressedTextureState {
  /** Whether the native service accepted the request. */
  valid: boolean;
  /** Whether decoded pixels are ready for sampling. */
  ready: boolean;
  /** Whether decoding or upload failed. */
  failed: boolean;
  /** Native error text when a request failed. */
  error?: string;
  /** Decoded width in texels. */
  width?: number;
  /** Decoded height in texels. */
  height?: number;
  /** Destination texture format. */
  format?: string;
  /** Uploaded mipmap level count reported by the host transcoder. */
  mipLevels?: number;
  /** Uploaded array layer count (6 for cubemaps) reported by the host. */
  arrayLayers?: number;
  /** Whether the uploaded texture is a 6-face cubemap. */
  isCube?: boolean;
  /** Color space of the uploaded texture (`'srgb'` or `'linear'`). */
  colorSpace?: 'srgb' | 'linear';
}

/** Inputs for a temporal or vendor denoiser command. */
export interface DenoiserPassDescriptor {
  /** Denoiser backend. */
  backend?: DenoiserBackendName | number;
  /** Noise-free color input. */
  colorIn: ResourceRef<TextureResource>;
  /** Depth buffer aligned with color. */
  depth: ResourceRef<TextureResource>;
  /** Screen-space motion vectors. */
  mvec: ResourceRef<TextureResource>;
  /** Diffuse albedo guide. */
  diffAlbedo: ResourceRef<TextureResource>;
  /** Specular albedo guide. */
  specAlbedo: ResourceRef<TextureResource>;
  /** Encoded normal and roughness guide. */
  normalRough: ResourceRef<TextureResource>;
  /** Denoised color output. */
  colorOut: ResourceRef<TextureResource>;
  /** Reset temporal history. */
  resetHistory?: boolean;
  /** Horizontal jitter in pixels. */
  jitterX?: number;
  /** Vertical jitter in pixels. */
  jitterY?: number;
  /** Elapsed frame time in milliseconds. */
  frameTimeDeltaMs?: number;
  /** Specular hit-distance guide. */
  specHitDist?: ResourceRef<TextureResource>;
  /** Whether depth uses an inverted convention. */
  depthInverted?: boolean;
  /** Vendor reconstruction mode identifier. */
  dlssMode?: number;
  /** Current view matrix in column-major order. */
  viewMatrix?: ArrayLike<number>;
  /** Current projection matrix in column-major order. */
  projMatrix?: ArrayLike<number>;
  /** Previous view matrix in column-major order. */
  prevViewMatrix?: ArrayLike<number>;
  /** Previous projection matrix in column-major order. */
  prevProjMatrix?: ArrayLike<number>;
  /** Camera position in world coordinates. */
  cameraPos?: ArrayLike<number>;
  /** Reconstruction sharpening strength. */
  sharpness?: number;
}

/** Inputs for one direct-illumination ReSTIR command. */
export interface RestirDiPassDescriptor {
  /** Top-level acceleration structure. */
  tlas: ResourceRef<TlasResource>;
  /** Packed native light storage buffer. */
  lightsBuffer: ResourceRef<BufferResource>;
  /** Color output texture. */
  colorOut: ResourceRef<TextureResource>;
  /** Active light count. */
  lightCount?: number;
  /** Use the canvas depth target. */
  useCanvasDepth?: boolean;
  /** Reset temporal reservoirs. */
  resetHistory?: boolean;
  /** Use the split-comparison resampling path. */
  splitCompare?: boolean;
  /** Inverse view-projection matrix in column-major order. */
  invViewProj?: ArrayLike<number>;
  /** Camera position in world coordinates. */
  cameraPos?: ArrayLike<number>;
  /** Ambient radiance floor. */
  ambient?: number;
  /** Exposure multiplier. */
  exposure?: number;
  /** Surface bias in scene units. */
  bias?: number;
  /** Confidence weight for split samples. */
  splitRatio?: number;
}

/** Inputs for one indirect-illumination ReSTIR command. */
export interface RestirGiPassDescriptor {
  /** Top-level acceleration structure. */
  tlas: ResourceRef<TlasResource>;
  /** Color output texture. */
  colorOut: ResourceRef<TextureResource>;
  /** Use the canvas depth target. */
  useCanvasDepth?: boolean;
  /** Reset temporal reservoirs. */
  resetHistory?: boolean;
  /** Use the split-comparison resampling path. */
  splitCompare?: boolean;
  /** Inverse view-projection matrix in column-major order. */
  invViewProj?: ArrayLike<number>;
  /** Camera position in world coordinates. */
  cameraPos?: ArrayLike<number>;
  /** Sky radiance multiplier. */
  skyIntensity?: number;
  /** Direction to the directional light. */
  sunDir?: ArrayLike<number>;
  /** Global-illumination intensity multiplier. */
  giStrength?: number;
  /** Exposure multiplier. */
  exposure?: number;
  /** Surface bias in scene units. */
  bias?: number;
  /** Confidence weight for split samples. */
  splitRatio?: number;
}

/** Object-form command accepted by the compatibility submission path. */
export interface EncodedCommandRecord {
  /** Command operation name. */
  readonly op: string;
  /** Native resource handle targeted by the command. */
  readonly handle?: number;
  /** Native pipeline handle. */
  readonly pipeline?: number;
  /** Ordered shader-resource handles. */
  readonly srvs?: readonly number[];
  /** Ordered unordered-access handles. */
  readonly uavs?: readonly number[];
  /** Thread-group counts or encoded dispatch dimensions. */
  readonly workgroups?: readonly [number, number, number];
  /** Raw push-constant dwords. */
  readonly constants?: readonly number[] | null;
  /** Render-target descriptions. */
  readonly colors?: readonly { texture: number; loadOp?: string; clear?: readonly number[] }[];
  /** Depth attachment description. */
  readonly depth?: { texture: number; loadOp?: string; clear?: number } | null;
  /** Native timeline value. */
  readonly value?: number | bigint;
  /** Submission queue identifier. */
  readonly queue?: number | string;
  /** Backup byte offset in bytes. */
  readonly offsetBytes?: number;
  /** Backup byte count. */
  readonly dataBytes?: number;
  /** Application request identifier. */
  readonly requestId?: number;
}

/**
 * Native device interface covering resource creation, shader compilation,
 * command submission, synchronization, ray tracing, video, and diagnostics.
 */
export interface NativeGpuDevice {
  /**
   * Whether this facade is backed by the native implementation.
   */

  readonly isNative: boolean;
  /**
   * Graphics backend selected for the native device.
   */

  readonly backend: Backend;
  /**
   * Reserved handle for the default canvas color target.
   */

  readonly canvasColor: Handle;
  /**
   * Reserved handle for the default canvas depth target.
   */

  readonly canvasDepth: Handle;
  /**
   * Binds a canvas as the native composition target.
   * @param {CanvasTarget | null} canvas - Canvas that receives the native device output.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  bindCanvas(canvas: CanvasTarget | null, options?: { alpha?: boolean }): boolean;
  /**
   * Reconfigures the bound WebGPU canvas context so Chromium refreshes its
   * SwapBuffer SharedImagePool after compositor layer attachment or
   * presentation mode changes.
   * @returns {boolean} Returns true when the bound canvas was reconfigured.
   */
  reconfigureCanvas(): boolean;
  /**
   * Advances native GPU work without acquiring a WebGPU canvas texture.
   * @returns {boolean} Returns true when the native queue accepts the pump request.
   */
  pumpNativeQueue(): boolean;
  /**
   * Advances native canvas composition by one frame.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  pumpFrame(): boolean;
  /**
   * Resolves after the page-wide WebGPU presenter device has configured the
   * active canvas. Resolves to false outside Casimir or when WebGPU is absent.
   * @returns {Promise<boolean>} Whether the active canvas is ready to present.
   */
  whenCanvasReady(): Promise<boolean>;
  /**
   * Waits for asynchronous shader compilation and returns its diagnostic.
   * @param {ResourceRef<ShaderResource>} shader - Native shader GPU resource used by this operation.
   * @param {{ maxFrames?: number; label?: string; }} [options] - Native tuning and limit overrides applied to the call.
   * @returns {Promise<{ diagnostic: ShaderDiagnostic; reflection: ShaderReflection | null }>}
   */
  waitForShader(shader: ResourceRef<ShaderResource>, options?: {
    maxFrames?: number;
    label?: string;
  }): Promise<{ diagnostic: ShaderDiagnostic; reflection: ShaderReflection | null }>;
  /**
   * Releases or resets resources owned by this type.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  reset(): boolean;
  /**
   * Returns reset generation for this device.
   * @returns {number} Returns the scalar quantity computed by this call.
   */
  getResetGeneration(): number;
  /** Returns current native IPC resource upload queue occupancy. */
  getUploadQueueStats(): { valid: boolean; usedBytes: number; capacityBytes: number; freeBytes: number };
  /** Returns the status code and name of the most recent binary frame submission. */
  getLastSubmitStatus(): { code: number; name: string };
  /** Pumps frames until the native IPC resource upload queue drains or maxFrames elapses. */
  flushUploadQueue(options?: { maxFrames?: number }): Promise<boolean>;
  /**
   * Returns adapter info for this device.
   * @returns {AdapterInfo}
   */
  getAdapterInfo(): AdapterInfo;
  /**
   * Returns memory stats for this device.
   * @returns {MemoryStats}
   */
  getMemoryStats(): MemoryStats;
  /**
   * Returns pass timings for this device.
   * @returns {PassTimings | null} Returns the PassTimings value, or null when unavailable.
   */
  getPassTimings(): PassTimings | null;
  /**
   * Sets the target canvas size for this device.
   * @param {number} width - Width in the coordinate space used by the owning declaration.
   * @param {number} height - Height in the coordinate space used by the owning declaration.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  setTargetCanvasSize(width: number, height: number): boolean;
  /**
   * Returns last error for this device.
   * @returns {DeviceErrorRecord}
   */
  getLastError(): DeviceErrorRecord;
  /**
   * Returns error history for this device.
   * @param {number} [sinceSeq] - Since seq used by this call.
   * @returns {DeviceErrorHistory}
   */
  getErrorHistory(sinceSeq?: number): DeviceErrorHistory;
  /**
   * Releases or resets resources owned by this type.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  clearLastError(): boolean;
  /**
   * Returns last shader diag for this device.
   * @param {ResourceRef<ShaderResource> | null} [shader] - Native shader GPU resource used by this operation.
   * @returns {ShaderDiagnostic}
   */
  getLastShaderDiag(shader?: ResourceRef<ShaderResource> | null): ShaderDiagnostic;
  /**
   * Returns shader reflection for this device.
   * @param {ResourceRef<ShaderResource>} shader - Native shader GPU resource used by this operation.
   * @returns {ShaderReflection | null} Returns the ShaderReflection value, or null when unavailable.
   */
  getShaderReflection(shader: ResourceRef<ShaderResource>): ShaderReflection | null;
  /**
   * Returns descriptor index for this device.
   * @param {ResourceRef} resource - Native GPU resource.
   * @param {'srv' | 'uav'} [viewKind] - View kind used by this call.
   * @param {number} [mipLevel] - Optional non-negative single-mip view level.
   * @returns {number} Returns the scalar quantity computed by this call.
   */
  getDescriptorIndex(resource: ResourceRef, viewKind?: 'srv' | 'uav', mipLevel?: number): number;
  /**
   * Creates a buffer for NativeGpuDevice.
   * @param {BufferDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {BufferResource}
   */
  createBuffer(descriptor: BufferDescriptor): BufferResource;
  /**
   * Sets the buffer for NativeGpuDevice.
   * @param {ResourceRef<BufferResource>} buffer - Native buffer GPU resource used by this operation.
   * @param {number} offsetBytes - Byte offset from the start of the allocation.
   * @param {ArrayBufferView} data - Initial contents stored in the resource or object.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  writeBuffer(buffer: ResourceRef<BufferResource>, offsetBytes: number, data: ArrayBufferView): boolean;
  /**
   * Asynchronously reads a byte range from a GPU buffer into a Uint8Array.
   * @param {ResourceRef<BufferResource>} buffer - Native buffer GPU resource used by this operation.
   * @param {number} [offsetBytes] - Byte offset from the start of the allocation.
   * @param {number} [sizeBytes] - Allocation size in bytes.
   * @param {{ requestId?: number; maxAttempts?: number; intervalMs?: number }} [options] - Native tuning and limit overrides applied to the call.
   * @returns {Promise<Uint8Array>}
   */
  readbackBufferAsync(
    buffer: ResourceRef<BufferResource>, offsetBytes?: number, sizeBytes?: number,
    options?: { requestId?: number; maxAttempts?: number; intervalMs?: number },
  ): Promise<Uint8Array>;
  /**
   * Returns buffer readback for this device.
   * @returns {{ valid?: boolean; requestId: number; status: number; seq: number; data: Uint8Array; } | null} Returns the { valid?: boolean; requestId: number; status: number; seq: number; data: Uint8Array; } value, or null when unavailable.
   */
  getBufferReadback(): {
    valid?: boolean; requestId: number; status: number;
    seq: number; data: Uint8Array;
  } | null;
  /**
   * Creates a texture for NativeGpuDevice.
   * @param {TextureDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {TextureResource}
   */
  createTexture(descriptor: TextureDescriptor): TextureResource;
  /**
   * Creates a transient texture for NativeGpuDevice.
   * @param {TransientTextureDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {TextureResource}
   */
  createTransientTexture(descriptor: TransientTextureDescriptor): TextureResource;
  /**
   * Sets the texture for NativeGpuDevice.
   * @param {ResourceRef<TextureResource>} texture - Native texture GPU resource used by this operation.
   * @param {TextureWriteDescriptor} descriptor - Descriptor for the object or operation.
   * @param {ArrayBufferView} data - Initial contents stored in the resource or object.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  writeTexture(texture: ResourceRef<TextureResource>, descriptor: TextureWriteDescriptor, data: ArrayBufferView): boolean;
  /**
   * Import web gputextures data into NativeGpuDevice.
   * @param {WebGpuTextureLike} texture - Native texture resource used by this operation.
   * @returns {TextureResource}
   */
  importWebGPUTexture(texture: WebGpuTextureLike): TextureResource;
  /**
   * Import web gpubuffers data into NativeGpuDevice.
   * @param {WebGpuBufferLike} buffer - Buffer used by this call.
   * @returns {BufferResource}
   */
  importWebGPUBuffer(buffer: WebGpuBufferLike): BufferResource;
  /**
   * Import web GPU resources data into NativeGpuDevice.
   * @param {string} label - Human-readable label retained for diagnostics.
   * @param {boolean} [isBuffer] - Whether buffer is true for this operation.
   * @returns {BufferResource | TextureResource}
   */
  importWebGpuResource(label: string, isBuffer?: boolean): BufferResource | TextureResource;
  /**
   * Creates a shader module for NativeGpuDevice.
   * @param {ShaderModuleDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {ShaderResource}
   */
  createShaderModule(descriptor: ShaderModuleDescriptor): ShaderResource;
  /**
   * Creates a graphics pipeline for NativeGpuDevice.
   * @param {GraphicsPipelineDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {PipelineResource}
   */
  createGraphicsPipeline(descriptor: GraphicsPipelineDescriptor): PipelineResource;
  /**
   * Creates a compute pipeline for NativeGpuDevice.
   * @param {ComputePipelineDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {PipelineResource}
   */
  createComputePipeline(descriptor: ComputePipelineDescriptor): PipelineResource;
  /**
   * Creates a mesh pipeline for NativeGpuDevice.
   * @param {MeshPipelineDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {PipelineResource}
   */
  createMeshPipeline(descriptor: MeshPipelineDescriptor): PipelineResource;
  /**
   * Creates a ray tracing pipeline for NativeGpuDevice.
   * @param {RayTracingPipelineDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {PipelineResource}
   */
  createRayTracingPipeline(descriptor: RayTracingPipelineDescriptor): PipelineResource;
  /**
   * Creates a BLAS for NativeGpuDevice.
   * @param {BlasDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {BlasResource}
   */
  createBLAS(descriptor: BlasDescriptor): BlasResource;
  /**
   * Updates the blas state of this NativeGpuDevice.
   * @param {ResourceRef<BlasResource>} blas - Blas used by this call.
   * @param {BlasDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  updateBLAS(blas: ResourceRef<BlasResource>, descriptor: BlasDescriptor): boolean;
  /**
   * Creates a TLAS for NativeGpuDevice.
   * @param {TlasDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {TlasResource}
   */
  createTLAS(descriptor: TlasDescriptor): TlasResource;
  /**
   * Updates the tlas state of this NativeGpuDevice.
   * @param {ResourceRef<TlasResource>} tlas - Tlas used by this call.
   * @param {TlasInstance[]} instances - Ordered values supplied through `instances`.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  updateTLAS(tlas: ResourceRef<TlasResource>, instances: TlasInstance[]): boolean;
  /**
   * Creates a fence for NativeGpuDevice.
   * @param {number} [initialValue] - Initial completed timeline value for the new fence.
   * @returns {FenceResource}
   */
  createFence(initialValue?: number): FenceResource;
  /**
   * Creates a command encoder for NativeGpuDevice.
   * @param {CommandEncoderOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {BinaryCommandEncoder}
   */
  createCommandEncoder(options?: CommandEncoderOptions): BinaryCommandEncoder;
  /**
   * Records the submit commands command through NativeGpuDevice.
   * @param {readonly EncodedCommandRecord[]} commands - Ordered values supplied through `commands`.
   * @param {boolean} [active] - Whether active is true for this operation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  submitCommands(commands: readonly EncodedCommandRecord[], active?: boolean): boolean;
  /**
   * Records the submit binary commands command through NativeGpuDevice.
   * @param {ArrayBuffer | ArrayBufferView} commands - Encoded commands to submit on the selected device queue.
   * @param {boolean} [active] - Whether active is true for this operation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  submitBinaryCommands(commands: ArrayBuffer | ArrayBufferView, active?: boolean): boolean;
  /**
   * Releases native resources held by this NativeGpuDevice.
   * @param {ResourceRef} resource - Native GPU resource.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  destroy(resource: ResourceRef): boolean;
  /**
   * Load asset to buffers data into NativeGpuDevice.
   * @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// authorized asset URI.
   * @param {ResourceRef<BufferResource>} buffer - Native buffer GPU resource used by this operation.
   * @param {AssetBufferTransferOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  loadAssetToBuffer(uri: string, buffer: ResourceRef<BufferResource>, options?: AssetBufferTransferOptions): boolean;
  /**
   * Load asset to textures data into NativeGpuDevice.
   * @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// authorized asset URI.
   * @param {ResourceRef<TextureResource>} texture - Native texture GPU resource used by this operation.
   * @param {AssetTextureTransferOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  loadAssetToTexture(uri: string, texture: ResourceRef<TextureResource>, options?: AssetTextureTransferOptions): boolean;
  /**
   * Creates a video texture for NativeGpuDevice.
   * @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// authorized video URI.
   * @param {VideoDecoderDescriptor} [descriptor] - Descriptor for the object or operation.
   * @returns {TextureResource}
   */
  createVideoTexture(uri: string, descriptor?: VideoDecoderDescriptor): TextureResource;
  /**
   * Transcode compressed texture using the native resources bound to the owning object.
   * @param {ArrayBufferView | ArrayBuffer} data - Initial contents stored in the resource or object.
   * @returns {TextureResource}
   */
  transcodeCompressedTexture(data: ArrayBufferView | ArrayBuffer): TextureResource;
  /**
   * Transcodes KTX2 bytes on native workers and uploads the resulting BCn texture hierarchy.
   * @param {ArrayBufferView | ArrayBuffer} data - Source KTX2 bytes.
   * @param {Ktx2TranscodeOptions} [options] - Optional explicit BCn format and sRGB overrides.
   * @returns {TextureResource}
   */
  transcodeAndUploadCompressedTexture(data: ArrayBufferView | ArrayBuffer, options?: Ktx2TranscodeOptions): TextureResource;
  /**
   * Decode compressed textures data into NativeGpuDevice.
   * @param {CompressedTextureDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {TextureResource}
   */
  decodeCompressedTexture(descriptor: CompressedTextureDescriptor): TextureResource;
  /**
   * Decode and upload compressed textures data into NativeGpuDevice.
   * @param {CompressedTextureDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {TextureResource}
   */
  decodeAndUploadCompressedTexture(descriptor: CompressedTextureDescriptor): TextureResource;
  /**
   * Returns compressed texture state for this device.
   * @param {ResourceRef<TextureResource>} texture - Native texture GPU resource used by this operation.
   * @returns {CompressedTextureState | null} Returns the CompressedTextureState value, or null when unavailable.
   */
  getCompressedTextureState(texture: ResourceRef<TextureResource>): CompressedTextureState | null;
  /**
   * Creates a hardware recorder for NativeGpuDevice.
   * @param {RecorderDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {RecorderResource}
   */
  createHardwareRecorder(descriptor: RecorderDescriptor): RecorderResource;
  /**
   * Adds the supplied input to this NativeGpuDevice.
   * @param {ResourceRef<RecorderResource>} recorder - Recorder used by this call.
   * @param {RecorderAudioTrack} descriptor - Descriptor for the object or operation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  addRecorderAudioTrack(recorder: ResourceRef<RecorderResource>, descriptor: RecorderAudioTrack): boolean;
  /**
   * Records the record texture command through NativeGpuDevice.
   * @param {ResourceRef<RecorderResource>} recorder - Recorder used by this call.
   * @param {ResourceRef<TextureResource>} texture - Native texture GPU resource used by this operation.
   * @param {number} [frameIndex] - Zero-based frame index used by this operation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  recordTexture(recorder: ResourceRef<RecorderResource>, texture: ResourceRef<TextureResource>, frameIndex?: number): boolean;
  /**
   * Finish hardware recorder using the native resources bound to the owning object.
   * @param {ResourceRef<RecorderResource>} recorder - Recorder used by this call.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  finishHardwareRecorder(recorder: ResourceRef<RecorderResource>): boolean;
  /**
   * Returns recorder stats for this device.
   * @param {ResourceRef<RecorderResource>} recorder - Recorder used by this call.
   * @returns {RecorderStats}
   */
  getRecorderStats(recorder: ResourceRef<RecorderResource>): RecorderStats;
}

/**
 * Structured native record returned or accepted by this facade.
 */

export interface VendorAdapterInfo {
  /**
   * Text identifier or label for `slVersion`.
   */

  slVersion: string;
  /**
   * Installed DLSS super-resolution version string.
   */

  dlssVersion: string;
  /**
   * Installed DLSS Ray Reconstruction version string.
   */

  dlssRrVersion: string;
  /**
   * Text identifier or label for `fsrUpscaleVersion`.
   */

  fsrUpscaleVersion: string;
  /**
   * Text identifier or label for `fsrFrameGenVersion`.
   */

  fsrFrameGenVersion: string;
  /**
   * Numeric setting or measurement for `reflexMode`.
   */

  reflexMode: 0 | 1 | 2 | number;
  /**
   * Dlss sr evaluated stored by this object.
   */

  dlssSrEvaluated: boolean;
  /**
   * Dlss rr evaluated stored by this object.
   */

  dlssRrEvaluated: boolean;
  /**
   * Fsr3 evaluated stored by this object.
   */

  fsr3Evaluated: boolean;
  /** Whether AMD FidelityFX Frame Generation evaluated a GPU frame. */
  fsr3FgEvaluated?: boolean;
  /** Whether NVIDIA DLSS Frame Generation evaluated a GPU frame. */
  dlssgEvaluated?: boolean;
}
/**
 * Structured native record returned or accepted by this facade.
 */

/** Graphics features reported for the active adapter. */
export interface AdapterFeatures {
  /** DirectX Raytracing availability. */
  dxr: boolean;
  /** DirectX Raytracing Tier 1.2 availability. */
  dxr12: boolean;
  /** Shader Execution Reordering (SER) availability. */
  shaderExecutionReordering: boolean;
  /** Opacity Micro-Maps (OMM) availability. */
  opacityMicroMaps: boolean;
  /** Hardware Async Compute BLAS/TLAS acceleration structure build availability. */
  asyncBvhBuild: boolean;
  /** DLSS super-resolution availability. */
  dlss: boolean;
  /** DLSS ray-reconstruction availability. */
  dlssRayReconstruction: boolean;
  /** DLSS frame-generation availability. */
  dlssFrameGen: boolean;
  /** FSR 3 availability. */
  fsr3: boolean;
  /** FSR frame-generation availability. */
  fsr3FrameGen: boolean;
  /** Reflex availability. */
  reflex: boolean;
  /** DXC just-in-time shader compilation availability. */
  dxcJit: boolean;
  /** Mesh-shader support. */
  meshShader: boolean;
  /** Shader Model 6.6 bindless-resource support. */
  bindlessSm66: boolean;
  /** Typed 64-bit atomic operations. */
  int64TypedAtomics: boolean;
  /** Group-shared 64-bit atomic operations. */
  int64GroupSharedAtomics: boolean;
  /** Descriptor-heap 64-bit atomic operations (D3D12 Options11). */
  int64DescriptorHeapAtomics: boolean;
  /** Wave intrinsic support. */
  waveOps: boolean;
  /** Native half-precision support. */
  nativeFp16: boolean;
  /** Variable-rate shading Tier 2 support. */
  vrsTier2: boolean;
  /** Asynchronous compute queue support. */
  asyncCompute: boolean;
  /** Execute-indirect count support. */
  executeIndirectCount: boolean;
  /** Hardware-assisted asset streaming. */
  directStorage: boolean;
  /** Rasterizer-ordered views. */
  rov: boolean;
  /** Conservative rasterization. */
  conservativeRaster: boolean;
  /** Hardware video encoding. */
  videoEncode: boolean;
  /** Hardware video decoding. */
  videoDecode: boolean;
  /** GDeflate decompression. */
  gdeflateSupported: boolean;
}

/** Identity, features, diagnostics, and cache counters reported by the selected D3D12 adapter. */
export interface AdapterInfo {
  /**
   * Valid stored by this object.
   */

  valid: boolean;
  /**
   * Numeric setting or measurement for `vendorId`.
   */

  vendorId: number;
  /**
   * Text identifier or label for `api`.
   */

  api: string;
  /**
   * Numeric setting or measurement for `dxrTier`.
   */

  dxrTier: number;
  /**
   * Numeric setting or measurement for `shaderModel`.
   */

  shaderModel: number;
  /**
   * Text identifier or label for `deviceName`.
   */

  deviceName: string;
  /** Largest individual buffer allocation in megabytes. */
  maxBufferBytesMB: number;
  /** Number of resources that have not been destroyed. */
  activeResourceCount: number;
  /** Frames submitted by the native device. */
  framesExecuted: number;
  /** Most recently created top-level acceleration-structure handle. */
  lastTlasHandle: number;
  /** Instance count in the most recent top-level structure. */
  lastTlasInstanceCount: number;
  /** Recent top-level instances with mask 0x02. */
  lastTlasMask02Count: number;
  /** Recent top-level instances with mask 0xff. */
  lastTlasMaskFFCount: number;
  /** Recent top-level instances using another mask. */
  lastTlasMaskOtherCount: number;
  /** DXIL cache hits. */
  dxilCacheHits: number;
  /** DXIL cache misses. */
  dxilCacheMisses: number;
  /** Pipeline-state cache hits. */
  psoCacheHits: number;
  /** Pipeline-state cache misses. */
  psoCacheMisses: number;
  /** Directory containing cached shader artifacts. */
  shaderCacheDir: string;
  /** Ahead-of-time shader cache hits. */
  aotShaderHits: number;
  /** Ahead-of-time shader cache misses. */
  aotShaderMisses: number;
  /** Shader compilations performed at runtime. */
  runtimeDxcCompiles: number;
  /** Number of entries in the ahead-of-time shader pack. */
  aotPackEntries: number;
  /** Whether the ahead-of-time shader pack loaded. */
  aotPackLoaded: boolean;
  /** Active DirectStorage backend name. */
  directStorageBackend: string;
  /** Whether GDeflate acceleration is available. */
  gdeflateSupported: boolean;
  /**
   * Capabilities reported by the active graphics adapter.
   */

  features: AdapterFeatures;
  /**
   * Vendor and adapter metadata reported by the GPU.
   */

  vendor: VendorAdapterInfo;
}

/**
 * Structured native record returned or accepted by this facade.
 */

export interface TlasInstance {
  /**
   * Bottom-level acceleration structure referenced by the renderer.
   */

  blas: ResourceRef<BlasResource>;
  /**
   * Stable application identifier for this acceleration-structure instance.
   */

  instanceId?: number;
  /**
   * Bit mask controlling which instances participate.
   */

  mask?: number;
  /**
   * Bit mask of operation flags.
   */

  flags?: number;
  /**
   * Transform applied to the object in its parent coordinate space.
   */

  transform?: ArrayLike<number>;
}
/**
 * Standard relative or HTTP(S) WAV/MP3 URL.
 */

export interface RecorderAudioTrack {
  /**
   * Standard relative or HTTP(S) WAV/MP3 URL.
   */

  assetUri: string;
  /**
   * Start offset in seconds.
   */

  startSec?: number;
  /**
   * Linear playback volume multiplier.
   */

  volume?: number;
  /**
   * Whether playback restarts after the final frame.
   */

  loop?: boolean;
}
/**
 * Value returned by this operation.
 */

export interface RecorderStats {
  /**
   * Graphics backend selected for the resource or operation.
   */

  backend: 'unavailable' | 'nvenc' | 'amf' | 'mediafoundation';
  /**
   * Whether capture consumes the GPU texture without a CPU pixel readback.
   */

  zeroCopyInput: boolean;
  /**
   * Whether the capture path copied pixels into CPU memory.
   */

  cpuPixelReadback: boolean;
  /**
   * Number of frames accepted by the hardware video encoder.
   */

  encodedFrames: number;
  /**
   * Number of frames that were not submitted to the encoder.
   */

  droppedFrames: number;
  /**
   * avg encode time in milliseconds.
   */

  avgEncodeMs: number;
  /**
   * Text identifier or label for `codec`.
   */

  codec: '' | 'h264' | 'hevc' | 'hevc-10bit' | 'hevc10' | 'av1' | 'av1-10';
  /**
   * Whether the encoder accepted the 10-bit capture path.
   */

  hdr10Bit: boolean;
  /**
   * Active color transfer curve (`'sdr'` G22/BT.709 or `'pq'` ST.2084/BT.2020).
   */
  hdrTransfer?: 'sdr' | 'pq';
  /**
   * Number of audio track values represented by RecorderStats.
   */

  audioTrackCount?: number;
  /** Safe managed output filename when reported by an exporter. */
  fileName?: string;
}
/**
 * Structured native record returned or accepted by this facade.
 */

export interface RecorderResource extends GpuResource<'recorder'> {
  /** Safe managed output filename. */
  readonly fileName: string;
  /**
   * Number of audio track values represented by RecorderResource.
   */

  readonly audioTrackCount: number;
  /**
   * Adds the supplied input to this RecorderResource.
   * @param {RecorderAudioTrack} descriptor - Descriptor for the object or operation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  addAudioTrack(descriptor: RecorderAudioTrack): boolean;
  /**
   * Records the record texture command through RecorderResource.
   * @param {ResourceRef<TextureResource>} texture - Native texture GPU resource used by this operation.
   * @param {number} [frameIndex] - Zero-based frame index used by this operation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  recordTexture(texture: ResourceRef<TextureResource>, frameIndex?: number): boolean;
  /**
   * Closes command recording and returns the encoded byte stream.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  finish(): boolean;
  /**
   * Returns the stats represented by this RecorderResource.
   * @returns {RecorderStats}
   */
  getStats(): RecorderStats;
}

/**
 * Packed shader constants uploaded for the dispatch or draw.
 */

export interface CommandConstants {
/**
 * Packed shader constants uploaded for the dispatch or draw.
 */

constants?: ArrayLike<number>; }
/**
 * Describes the dispatch values consumed by the native API.
 */

export interface DispatchDescriptor extends CommandConstants {
  /**
   * Native pipeline GPU resource used by DispatchDescriptor.
   */

  pipeline: ResourceRef<PipelineResource>;
  /**
   * Ordered entries exposed through `srvs`.
   */

  srvs?: ResourceRef[];
  /**
   * Ordered entries exposed through `uavs`.
   */

  uavs?: ResourceRef[];
  /**
   * Thread-group dimensions used by the compute dispatch.
   */

  workgroups?: [number, number, number] | ArrayLike<number>;
  /**
   * The x component of DispatchDescriptor.
   */

  x?: number;
  /**
   * The y component of DispatchDescriptor.
   */

  y?: number;
  /**
   * The z component of DispatchDescriptor.
   */

  z?: number;
}
/**
 * Describes the simple dispatch values consumed by the native API.
 */

export interface SimpleDispatchDescriptor extends CommandConstants {
  /**
   * Native pipeline GPU resource used by SimpleDispatchDescriptor.
   */

  pipeline: ResourceRef<PipelineResource>;
  /**
   * Thread-group dimensions used by the compute dispatch.
   */

  workgroups?: [number, number, number] | ArrayLike<number>;
  /**
   * The x component of SimpleDispatchDescriptor.
   */

  x?: number;
  /**
   * The y component of SimpleDispatchDescriptor.
   */

  y?: number;
  /**
   * The z component of SimpleDispatchDescriptor.
   */

  z?: number;
}
/**
 * Describes the render pass values consumed by the native API.
 */

export interface RenderPassDescriptor {
  /**
   * Ordered color attachments and their load, store, and resolve behavior.
   */

  colors?: Array<{
    texture: ResourceRef<TextureResource>;
    loadOp?: 'load' | 'clear';
    clear?: ArrayLike<number>;
    arrayLayer?: number;
    mipLevel?: number;
  }>;
  /**
   * Depth-stencil or depth attachment used by the render pass.
   */

  depth?: {
    texture: ResourceRef<TextureResource>;
    loadOp?: 'load' | 'clear';
    clear?: number;
    arrayLayer?: number;
    mipLevel?: number;
  } | ResourceRef<TextureResource>;
  /**
   * Selected state of `depthLoadOp`.
   */

  depthLoadOp?: 'load' | 'clear';
  /**
   * Numeric setting or measurement for `depthClear`.
   */

  depthClear?: number;
  /**
   * Stencil attachment paired with the depth target.
   */

  stencil?: { loadOp?: 'load' | 'clear'; clear?: number };
  /**
   * Selected state of `stencilLoadOp`.
   */

  stencilLoadOp?: 'load' | 'clear';
  /**
   * Numeric setting or measurement for `stencilClear`.
   */

  stencilClear?: number;
  /**
   * Explicit render-pass width in pixels for attachment-less UAV-only passes.
   */

  width?: number;
  /**
   * Explicit render-pass height in pixels for attachment-less UAV-only passes.
   */

  height?: number;
  /**
   * Variable-rate shading attachment and its per-pass decoding state.
   */

  vrs?: {
    texture?: ResourceRef<TextureResource>; shadingRateImage?: ResourceRef<TextureResource>;
    baseRate?: string; baseShadingRate?: number | string;
    combiner?: number | string; shadingRateCombiner?: number | string;
  };
  /**
   * Native shading rate image GPU resource used by RenderPassDescriptor.
   */

  shadingRateImage?: ResourceRef<TextureResource>;
  /**
   * Numeric setting or measurement for `baseShadingRate`.
   */

  baseShadingRate?: number | string;
  /**
   * Numeric setting or measurement for `shadingRateCombiner`.
   */

  shadingRateCombiner?: number | string;
}
/**
 * Describes the draw indexed values consumed by the native API.
 */

export interface DrawIndexedDescriptor {
  /**
   * Native pipeline GPU resource used by DrawIndexedDescriptor.
   */

  pipeline: ResourceRef<PipelineResource>;
  /**
   * Numeric setting or measurement for `vertexBuffers`.
   */

  vertexBuffers?: Array<ResourceRef<BufferResource> | { buffer: ResourceRef<BufferResource>; offset?: number; stride?: number }>;
  /**
   * Ordered entries exposed through `vertexBufferHandles`.
   */

  vertexBufferHandles?: ResourceRef<BufferResource>[];
  /**
   * Numeric setting or measurement for `vertexBufferOffsets`.
   */

  vertexBufferOffsets?: ArrayLike<number>;
  /**
   * Numeric setting or measurement for `vertexBufferStrides`.
   */

  vertexBufferStrides?: ArrayLike<number>;
  /**
   * Native index buffer GPU resource used by DrawIndexedDescriptor.
   */

  indexBuffer?: ResourceRef<BufferResource>;
  /**
   * Selected state of `indexFormat`.
   */

  indexFormat?: 'uint16' | 'uint32' | 0 | 1;
  /**
   * The index Offset Bytes value in bytes for DrawIndexedDescriptor.
   */

  indexOffsetBytes?: number;
  /**
   * Number of index values represented by DrawIndexedDescriptor.
   */

  indexCount?: number;
  /**
   * Number of index or vertex values represented by DrawIndexedDescriptor.
   */

  indexOrVertexCount?: number;
  /**
   * Number of instance values represented by DrawIndexedDescriptor.
   */

  instanceCount?: number;
  /**
   * Zero-based first index used by DrawIndexedDescriptor.
   */

  firstIndex?: number;
  /**
   * Numeric setting or measurement for `firstIndexOrVertex`.
   */

  firstIndexOrVertex?: number;
  /**
   * Numeric setting or measurement for `baseVertex`.
   */

  baseVertex?: number;
  /**
   * Ordered entries exposed through `cbvHandles`.
   */

  cbvHandles?: ResourceRef<BufferResource>[];
  /**
   * Numeric setting or measurement for `cbvOffsets`.
   */

  cbvOffsets?: ArrayLike<number>;
  /**
   * Native instance buffer GPU resource used by DrawIndexedDescriptor.
   */

  instanceBuffer?: ResourceRef<BufferResource>;
  /**
   * Numeric setting or measurement for `instanceBufferOffset`.
   */

  instanceBufferOffset?: number;
  /**
   * Ordered entries exposed through `srvs`.
   */

  srvs?: ResourceRef[];
  /**
   * Ordered entries exposed through `srvTextures`.
   */

  srvTextures?: ResourceRef[];
  /**
   * Numeric setting or measurement for `samplerModes`.
   */

  samplerModes?: ArrayLike<number>;
}
/**
 * Describes the execute indirect values consumed by the native API.
 */

export interface ExecuteIndirectDescriptor extends CommandConstants {
  /**
   * Category selected for this item.
   */

  kind?: 'compute' | 'mesh' | 0 | 1;
  /**
   * Native pipeline GPU resource used by ExecuteIndirectDescriptor.
   */

  pipeline: ResourceRef<PipelineResource>;
  /**
   * Native args buffer GPU resource used by ExecuteIndirectDescriptor.
   */

  argsBuffer: ResourceRef<BufferResource>;
  /**
   * The args Offset Bytes value in bytes for ExecuteIndirectDescriptor.
   */

  argsOffsetBytes?: number;
  /**
   * Number of max command values represented by ExecuteIndirectDescriptor.
   */

  maxCommandCount?: number;
  /**
   * Native count buffer GPU resource used by ExecuteIndirectDescriptor.
   */

  countBuffer?: ResourceRef<BufferResource>;
  /**
   * The count Offset Bytes value in bytes for ExecuteIndirectDescriptor.
   */

  countOffsetBytes?: number;
}
/**
 * Describes the overlap values consumed by the native API.
 */

export interface OverlapDescriptor {
/**
 * Overlap stored by this object.
 */

overlap?: boolean; }
/**
 * Type used for reflex mode name values in the Casimir SDK.
 */

export type ReflexModeName = 'off' | 'on' | 'boost';
/**
 * Configuration values accepted by step video texture.
 */

export interface StepVideoTextureOptions {
  /**
   * Zero-based frame index used by StepVideoTextureOptions.
   */

  frameIndex?: number;
  /**
   * Whether playback restarts after the final frame.
   */

  loop?: boolean;
  /**
   * Numeric setting or measurement for `playbackTimeSec`.
   */

  playbackTimeSec?: number;
}
/**
 * Encodes GPU work into a compact binary command stream.
 */

export class BinaryCommandEncoder {
  /**
   * Records the dispatch compute command through BinaryCommandEncoder.
   * @param {DispatchDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  dispatchCompute(descriptor: DispatchDescriptor): this;
  /**
   * Opens a render pass and configures its attachments.
   * @param {RenderPassDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  beginRenderPass(descriptor: RenderPassDescriptor): this;
  /**
   * Closes the active render pass.
   * @returns {this} Returns this instance for method chaining.
   */
  endRenderPass(): this;
  /**
   * Sets the viewport scissor represented by this BinaryCommandEncoder.
   * @param {{ x?: number; y?: number; width?: number; height?: number; minDepth?: number; maxDepth?: number; scissorLeft?: number; scissorTop?: number; scissorRight?: number; scissorBottom?: number; }} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  setViewportScissor(descriptor: {
    x?: number; y?: number; width?: number; height?: number;
    minDepth?: number; maxDepth?: number; scissorLeft?: number; scissorTop?: number;
    scissorRight?: number; scissorBottom?: number;
  }): this;
  /**
   * Records the draw indexed command through BinaryCommandEncoder.
   * @param {DrawIndexedDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  drawIndexed(descriptor: DrawIndexedDescriptor): this;
  /**
   * Records the dispatch mesh command through BinaryCommandEncoder.
   * @param {SimpleDispatchDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  dispatchMesh(descriptor: SimpleDispatchDescriptor): this;
  /**
   * Records the dispatch async compute command through BinaryCommandEncoder.
   * @param {SimpleDispatchDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  dispatchAsyncCompute(descriptor: SimpleDispatchDescriptor): this;
  /**
   * Records the dispatch rays command through BinaryCommandEncoder.
   * @param {SimpleDispatchDescriptor & { output?: ResourceRef<TextureResource | BufferResource>; outputTexture?: ResourceRef<TextureResource>; width: number; height: number; depth?: number; }} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  dispatchRays(descriptor: SimpleDispatchDescriptor & {
    output?: ResourceRef<TextureResource | BufferResource>;
    outputTexture?: ResourceRef<TextureResource>;
    width: number; height: number; depth?: number;
  }): this;
  /**
   * Executes draw or mesh work described by GPU argument buffers.
   * @param {ExecuteIndirectDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  executeIndirect(descriptor: ExecuteIndirectDescriptor): this;
  /**
   * Encodes an explicit batch of resource transition, per-resource UAV, or aliasing barriers.
   * @param {ReadonlyArray<ResourceBarrierEntry>} entries - Barrier descriptors.
   * @param {{ queue?: 'direct' | 'compute' | 'async' | 0 | 1 }} [options] - Target queue hint.
   * @returns {this} Returns this instance for method chaining.
   */
  barrier(entries: ReadonlyArray<ResourceBarrierEntry>, options?: { queue?: 'direct' | 'compute' | 'async' | 0 | 1 }): this;
  /**
   * Zero-CPU GPU clear of a raw bindless UAV buffer.
   * @param {ResourceRef<BufferResource>} buffer - Raw bindless storage buffer.
   * @param {ReadonlyArray<number>} [values] - Four uint32 clear values.
   * @param {{ queue?: 'direct' | 'compute' | 'async' | 0 | 1 }} [options] - Target queue hint.
   * @returns {this} Returns this instance for method chaining.
   */
  clearUavUint(buffer: ResourceRef<BufferResource>, values?: ReadonlyArray<number>, options?: { queue?: 'direct' | 'compute' | 'async' | 0 | 1 }): this;
  /**
   * Zero-fills a 4-byte-aligned sub-range of any raw or structured GPU buffer on the GPU timeline.
   * @param {ResourceRef<BufferResource>} buffer - Destination GPU buffer.
   * @param {number} [offsetBytes] - 4-byte aligned byte offset into the buffer.
   * @param {number} [sizeBytes] - 4-byte aligned byte length to clear (`0` clears through the end of the buffer).
   * @param {{ queue?: 'direct' | 'compute' | 'async' | 0 | 1 }} [options] - Target queue hint.
   * @returns {this} Returns this instance for method chaining.
   */
  clearBuffer(buffer: ResourceRef<BufferResource>, offsetBytes?: number, sizeBytes?: number, options?: { queue?: 'direct' | 'compute' | 'async' | 0 | 1 }): this;
  /**
   * Encodes a GPU-driven bindless DrawIndexed ExecuteIndirect command.
   * @param {ExecuteIndirectDrawIndexedDescriptor} descriptor - Indirect draw configuration.
   * @returns {this} Returns this instance for method chaining.
   */
  executeIndirectDrawIndexed(descriptor: ExecuteIndirectDrawIndexedDescriptor): this;
  /**
   * Enqueues a monotonic fence signal on a device queue.
   * @param {'direct' | 'compute' | 'async' | 0 | 1} queue - Queue that performs the synchronization operation.
   * @param {ResourceRef<FenceResource>} fence - Fence used by this call.
   * @param {number | bigint} [value] - Operand consumed by this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  queueSignal(queue: 'direct' | 'compute' | 'async' | 0 | 1, fence: ResourceRef<FenceResource>, value?: number | bigint): this;
  /**
   * Makes a queue wait until a fence reaches the requested value.
   * @param {'direct' | 'compute' | 'async' | 0 | 1} queue - Queue that performs the synchronization operation.
   * @param {ResourceRef<FenceResource>} fence - Fence used by this call.
   * @param {number | bigint} [value] - Operand consumed by this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  queueWait(queue: 'direct' | 'compute' | 'async' | 0 | 1, fence: ResourceRef<FenceResource>, value?: number | bigint): this;
  /**
   * Acquire transient texture using the native resources bound to the owning object.
   * @param {ResourceRef<TextureResource>} texture - Native texture GPU resource used by this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  acquireTransientTexture(texture: ResourceRef<TextureResource>): this;
  /**
   * Releases native resources held by this BinaryCommandEncoder.
   * @param {ResourceRef<TextureResource>} texture - Native texture GPU resource used by this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  releaseTransientTexture(texture: ResourceRef<TextureResource>): this;
  /**
   * Inserts a named begin or end marker for GPU profiling.
   * @param {{ passId: number; phase?: 'begin' | 'end'; name: string }} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  timestampMarker(descriptor: { passId: number; phase?: 'begin' | 'end'; name: string }): this;
  /**
   * Creates a BLAS for BinaryCommandEncoder.
   * @param {BlasDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  createBLAS(descriptor: BlasDescriptor): this;
  /**
   * Updates the blas state of this BinaryCommandEncoder.
   * @param {ResourceRef<BlasResource>} blas - Blas used by this call.
   * @param {BlasDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  updateBLAS(blas: ResourceRef<BlasResource>, descriptor: BlasDescriptor): this;
  /**
   * Updates the tlas state of this BinaryCommandEncoder.
   * @param {ResourceRef<TlasResource>} tlas - Tlas used by this call.
   * @param {TlasInstance[]} [instances] - Ordered values supplied through `this parameter`.
   * @param {{ queue?: 'direct' | 'compute' }} [options] - Optional command queue routing.
   * @returns {this} Returns this instance for method chaining.
   */
  updateTLAS(tlas: ResourceRef<TlasResource>, instances?: TlasInstance[], options?: { queue?: 'direct' | 'compute' }): this;
  /**
   * Returns the back buffer for BinaryCommandEncoder.
   * @param {ResourceRef<BufferResource>} buffer - Native buffer GPU resource used by this operation.
   * @param {{ offsetBytes?: number; dataBytes: number; requestId: number; }} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  readbackBuffer(buffer: ResourceRef<BufferResource>, descriptor: {
    offsetBytes?: number; dataBytes: number; requestId: number;
  }): this;
  /**
   * Copies buffer rows directly into one texture mip subresource on the GPU.
   * @param {ResourceRef<BufferResource>} buffer - Source storage buffer.
   * @param {ResourceRef<TextureResource>} texture - Destination texture.
   * @param {{ mipLevel?: number; originY?: number; width: number; height: number; bytesPerRow: number; arrayLayer?: number; }} descriptor - Copy region.
   * @returns {this} Returns this instance for method chaining.
   */
  copyBufferToTexture(buffer: ResourceRef<BufferResource>, texture: ResourceRef<TextureResource>, descriptor: {
    mipLevel?: number; originY?: number; width: number; height: number; bytesPerRow: number; arrayLayer?: number;
  }): this;
  /**
   * Run denoiser pass using the native resources bound to the owning object.
   * @param {DenoiserPassDescriptor} descriptor - Scene color, guides, matrices, and denoiser settings.
   * @returns {this} Returns this instance for method chaining.
   */
  runDenoiserPass(descriptor: DenoiserPassDescriptor): this;
  /**
   * Run restir di pass using the native resources bound to the owning object.
   * @param {RestirDiPassDescriptor} descriptor - Scene, lights, output, camera, and sampling settings.
   * @returns {this} Returns this instance for method chaining.
   */
  runRestirDiPass(descriptor: RestirDiPassDescriptor): this;
  /**
   * Run restir gi pass using the native resources bound to the owning object.
   * @param {RestirGiPassDescriptor} descriptor - Scene, output, camera, and sampling settings.
   * @returns {this} Returns this instance for method chaining.
   */
  runRestirGiPass(descriptor: RestirGiPassDescriptor): this;
  /**
   * Blends a rendered texture into the canvas back buffer.
   * @param {{ source: ResourceRef<TextureResource>; mode?: CompositeModeName; opacity?: number; preserveSourceAlpha?: boolean; }} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  compositeToCanvas(descriptor: {
    source: ResourceRef<TextureResource>; mode?: CompositeModeName | number;
    opacity?: number; preserveSourceAlpha?: boolean;
  }): this;
  /**
   * Creates a transient texture for BinaryCommandEncoder.
   * @param {TransientTextureDescriptor & { handle: ResourceRef<TextureResource> }} descriptor - Descriptor for the object or operation.
   * @returns {this} Returns this instance for method chaining.
   */
  createTransientTexture(descriptor: TransientTextureDescriptor & { handle: ResourceRef<TextureResource> }): this;
  /**
   * Sets the reflex mode represented by this BinaryCommandEncoder.
   * @param {ReflexModeName | 0 | 1 | 2} mode - Mode selected for this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  setReflexMode(mode: ReflexModeName | 0 | 1 | 2): this;
  /**
   * Publishes native D3D12 depth, motion-vector, and camera guides for
   * FidelityFX frame generation without requiring a denoiser pass.
   * @param inputs Render-resolution guides and camera state.
   * @returns This encoder for chaining.
   */
  setFrameGenerationInputs(inputs: {
    depth: ResourceRef<TextureResource>;
    motionVectors: ResourceRef<TextureResource>;
    renderWidth: number;
    renderHeight: number;
    jitterX?: number;
    jitterY?: number;
    frameTimeDeltaMs?: number;
    cameraNear?: number;
    cameraFar?: number;
    cameraFovVertical?: number;
    reset?: boolean;
    depthInverted?: boolean;
    viewMatrix?: ArrayLike<number>;
    projectionMatrix?: ArrayLike<number>;
    cameraPosition?: ArrayLike<number> | { x: number; y: number; z: number };
  }): this;
  /**
   * Updates video texture on BinaryCommandEncoder.
   * @param {ResourceRef<TextureResource>} texture - Native texture GPU resource used by this operation.
   * @param {StepVideoTextureOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {this} Returns this instance for method chaining.
   */
  stepVideoTexture(
    texture: ResourceRef<TextureResource>,
    options?: StepVideoTextureOptions,
  ): this;
  /**
   * Number of command bytes currently encoded into this command stream.
   */
  readonly byteLength: number;
  /**
   * Closes command recording and returns the encoded byte stream.
   * @returns {Uint8Array}
   */
  finish(): Uint8Array;
  /**
   * Records the submit command through BinaryCommandEncoder.
   * @param {boolean} [active] - Whether active is true for this operation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  submit(active?: boolean): boolean;
}

/**
 * Reports whether the current host provides a native GPU implementation.
 */

export function isNativeGpuSupported(): boolean;
/** Resolves a relative, HTTP(S), or canonical casimir-asset:// asset URI. */
export function resolveAssetUrl(value: string): string;
/** Resolves only relative or HTTP(S) asset URLs against the current browser page. */
export function resolveHttpAssetUrl(value: string): string;
/** Validates and canonicalizes a public casimir-asset:// virtual-mount URI. */
export function resolveVirtualAssetUrl(value: string): string;
/**
 * Exported package constant.
 */

export const NativeGpuDevice: { readonly prototype: NativeGpuDevice };
/**
 * Creates a native GPU device or a safe fallback facade when native execution is unavailable.
 */

export function requestNativeDevice(options?: { canvas?: CanvasTarget | null, alpha?: boolean }): NativeGpuDevice;
export default requestNativeDevice;
