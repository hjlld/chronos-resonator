import type {
  BinaryCommandEncoder, BufferResource, DeviceErrorRecord, DispatchDescriptor, Handle, InputElementDescriptor, NativeGpuDevice,
  PipelineResource, ShaderCBufferReflection, ShaderReflection, ShaderResource, StepVideoTextureOptions, TextureResource, TlasResource,
} from '@casimir-gpu/gpu';import {
  Fog, FogExp2, MaterialParameters, Curve, CatmullRomCurve3, Shape, TubeGeometry, ExtrudeGeometry,
  GridHelper, AxesHelper, BoxHelper, MeshNormalMaterial, Vector2, Vector3, Vector4, Quaternion,
  Euler, Matrix3, Matrix4, Color, Box2, Box3, Sphere, Plane,
  Ray, Frustum, Spherical, Cylindrical, EventDispatcher, Layers, Object3D, Scene,
  Group, BufferAttribute, Float32BufferAttribute, Uint16BufferAttribute, Uint32BufferAttribute, InterleavedBuffer, InterleavedBufferAttribute, InstancedBufferAttribute,
  InstancedInterleavedBuffer, BufferGeometry, InstancedBufferGeometry, PlaneGeometry, BoxGeometry, SphereGeometry, CylinderGeometry, ConeGeometry,
  TorusGeometry, Source, Texture, DataTexture, CompressedTexture, CubeTexture, DepthTexture, RenderTarget,
  Material, MeshBasicMaterial, MeshStandardMaterial, MeshPhysicalMaterial, LineBasicMaterial, PointsMaterial, Camera, PerspectiveCamera,
  OrthographicCamera, ArrayCamera, Light, AmbientLight, HemisphereLight, DirectionalLight, PointLight, SpotLight,
  Mesh, InstancedMesh, Bone, Skeleton, SkinnedMesh, LOD, Line, LineSegments,
  Points, Sprite, Clock, KeyframeTrack, NumberKeyframeTrack, VectorKeyframeTrack, QuaternionKeyframeTrack, BooleanKeyframeTrack,
  StringKeyframeTrack, AnimationClip, AnimationAction, AnimationMixer, LoadingManager, Loader, FileLoader, ImageBitmapLoader,
  TextureLoader,
} from './r187-types/index.js';
import type { BufferAttributeEventMap, TextureEventMap } from './r187-types/index.js';

declare module './r187-types/index.js' {
  interface BufferAttribute<TEventMap extends BufferAttributeEventMap = BufferAttributeEventMap> {
    /** Optional native storage buffer backing this attribute. */
    gpuBuffer?: StorageBuffer | null;
  }
  interface Texture<TImage = unknown, TEventMap extends TextureEventMap = TextureEventMap> {
    /** Optional native texture resource owned by this CPU description. */
    gpuResource?: TextureResource | null;
  }
}

declare module './r187-types/src/materials/nodes/NodeMaterial.js' {
  interface NodeMaterialNodeProperties {
    /** Opts an opaque PBR TSL NodeMaterial into 4-RT MRT Split-Lighting deferred global illumination when active. */
    splitLighting?: boolean;
  }
  interface NodeMaterial {
    /** Opts an opaque PBR TSL NodeMaterial into 4-RT MRT Split-Lighting deferred global illumination when active. */
    splitLighting?: boolean;
  }
}


/** JSON object used by extensible metadata, loader data, and automation payloads. */
export type JsonObject = { [key: string]: JsonValue };

/** JSON-compatible value. Arrays and objects contain recursively typed members. */
export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;

/** CPU image, binary, or canvas data accepted by a texture source. */
export type TextureDataSource =
  | ImageData
  | ImageBitmap
  | HTMLImageElement
  | HTMLCanvasElement
  | OffscreenCanvas
  | ArrayBuffer
  | ArrayBufferView
  | null;

/** Compressed pixel data for one mip level. */
export interface CompressedMipmap {
  /** Encoded block bytes. */
  data: ArrayBuffer | ArrayBufferView;
  /** Mip width in texels. */
  width: number;
  /** Mip height in texels. */
  height: number;
}

/** Value accepted by a reflected HLSL uniform. */
export type UniformValue =
  | number
  | boolean
  | Color
  | Vector2
  | Vector3
  | Vector4
  | Matrix3
  | Matrix4
  | Texture
  | TextureResource
  | StorageBuffer
  | ArrayBufferView;

/** Named reflected uniforms or compute constants. */
export type UniformMap = Record<string, UniformValue>;

/** Values accepted when initializing or updating a material. */
export type MaterialParameterValue =
  | number
  | boolean
  | string
  | Color
  | Vector2
  | Vector3
  | Vector4
  | Matrix3
  | Matrix4
  | Texture
  | null
  | undefined;

/** Textures produced by the native G-buffer pipeline. */
export interface GBufferTargets {
  /** Internal width in pixels. */
  readonly width: number;
  /** Internal height in pixels. */
  readonly height: number;
  /** Linear scene depth. */
  readonly depth: TextureResource;
  /** Encoded view-space normal and roughness. */
  readonly normalRoughness: TextureResource;
  /** Albedo and metallic response. */
  readonly albedoMetallic: TextureResource;
  /** Screen-space motion in pixels. */
  readonly motionVectors: TextureResource;
}

/** Camera matrices retained from the preceding rendered frame. */
export interface PreviousCameraState {
  /** World-to-view matrix. */
  readonly view: Matrix4;
  /** View-to-clip matrix. */
  readonly projection: Matrix4;
  /** World-space camera position. */
  readonly position: Vector3;
  /** Capture time in milliseconds. */
  readonly time: number;
}

/** GPU light table indices exposed to the scene shader. */
export interface SceneLightTable {
  /** Number of active lights. */
  readonly count: number;
  /** Bindless descriptor index of the light storage buffer. */
  readonly srvIndex: number;
}

/** Frame bookkeeping shared by the renderer and graph passes. */
export interface RendererRenderState {
  /** Renderer recording the current frame. */
  readonly renderer: NativeRenderer;
  /** Active scene camera. */
  readonly camera: Camera;
  /** Scene being rendered. */
  readonly scene: Scene;
  /** Monotonic renderer frame number. */
  readonly frame: number;
  /** Current scene-color target; post-processing passes redirect this to hand off their output. */
  colorTarget: TextureResource;
  /** Current presentation target. */
  readonly displayTarget: TextureResource;
  /** Primary depth attachment matching `colorTarget`. */
  readonly depthTarget?: TextureResource | null;
  /** G-buffer targets, or null when the scene did not request one. */
  readonly gBuffer: GBufferTargets | null;
  /** Matrices and camera position from the previous frame. */
  readonly previousCamera: PreviousCameraState | null;
  /** Subpixel projection jitter in pixels. */
  readonly jitter: readonly [number, number];
  /** Whether an earlier pass already populated the active color and depth attachments. */
  targetsPrepopulated?: boolean;
}

/** Built-in pass identifiers registered on every NativeRenderer render graph. */
export type BuiltinRenderPassId = 'OpaqueForwardPass' | 'TransparentForwardPass' | 'CompositePass';

/** Policy controlling how NativeRenderer reacts when a NodeMaterial has not been compiled yet. */
export type MissingMaterialPolicy = 'throw' | 'skip' | 'queue';

/** Three.js-compatible shadow map toggle state exposed on NativeRenderer. */
export interface NativeShadowMapState {
  /** Whether built-in Three.js shadow-map evaluation is enabled on the renderer. */
  enabled: boolean;
  /** Three.js shadow map filtering mode constant. */
  type: number;
}

/** Debug inspection helpers exposed on NativeRenderer. */
export interface NativeRendererDebug {
  /** Returns the generated HLSL vertex/fragment source and pipeline metadata for a compiled NodeMaterial. */
  getNodeMaterialShader(material: Material): {
    vertexShader: string;
    fragmentShader: string;
    pipelineKey: string;
    vertexStride: number;
  } | null;
}

/** Submission options accepted by `NativeRenderer.render()`. */
export interface NativeRenderSubmissionOptions {
  /** When true, skips the synchronous host queue pump at the end of submission. */
  deferPump?: boolean;
}

/** Construction options for the GPU-driven indirect mesh batcher. */
export interface GpuSceneBatcherOptions {
  /** Rasterizer cull mode constant applied to batched graphics pipelines. */
  cullMode?: number;
}

/** Options accepted by `NativeRenderer.compileMaterial()` for custom attachment layouts. */
export interface CompileMaterialOptions {
  /** Custom color attachment formats (up to 4) for caller-defined MRT passes. */
  colorFormats?: readonly (string | number)[];
  /** Custom depth attachment format (`D32_FLOAT` by default). */
  depthFormat?: string | number;
  /** Optional per-RT blend states enabling `IndependentBlendEnable`. */
  blendStates?: readonly {
    enabled?: boolean;
    srcColor?: string;
    dstColor?: string;
    colorOp?: string;
    srcAlpha?: string;
    dstAlpha?: string;
    alphaOp?: string;
    colorWriteMask?: number;
  }[];
}

/** Options accepted by `NativeRenderer.generateMipmaps()` and `GpuMipmapCompute.generate()`. */
export interface GenerateMipmapsOptions {
  /** Explicit texture format override when not inferable from the resource. */
  format?: string;
  /** Starting output mip level (`1` by default). */
  baseMip?: number;
  /** Total mip levels to process (defaults to full mip chain). */
  mipCount?: number;
  /** First array layer or cube face index (`0` by default). */
  baseArrayLayer?: number;
  /** Number of array layers or cube faces to process (defaults to all remaining layers). */
  layerCount?: number;
  /** Optional active BinaryCommandEncoder to record dispatches inline without a separate submit. */
  encoder?: BinaryCommandEncoder | null;
}

/** Composable SM 6.6 compute mipmap generator supporting Texture2D, Texture2DArray, and CubeMap textures. */
export class GpuMipmapCompute {
  /** Creates a GPU mipmap compute helper bound to a native device. */
  constructor(device: NativeGpuDevice);
  /** Native graphics device owning the compiled mipmap compute pipelines. */
  readonly device: NativeGpuDevice;
  /** Precompiles 2D (and optionally array/cube) mipmap compute pipelines for the requested texture formats. */
  prepare(formats?: readonly string[], options?: { includeArray?: boolean }): Promise<this>;
  /** Reports whether a compute pipeline for the given format and dimension is already compiled. */
  isPrepared(format: string, isArray?: boolean): boolean;
  /** Records and optionally submits compute mipmap generation for a native texture resource. */
  generate(resource: TextureResource, format: string, width: number, height: number, options?: GenerateMipmapsOptions): boolean;
  /** Releases compiled shaders and pipelines owned by this generator. */
  dispose(): void;
}

/** Composable GPU-driven indirect mesh batcher built on native D3D12 compute culling and ExecuteIndirect. */
export class GpuSceneBatcher {
  /** Creates a GPU-driven indirect batcher bound to the given native device. */
  constructor(device: NativeGpuDevice, options?: GpuSceneBatcherOptions);
  /** Native graphics device owning the batcher pipelines and buffers. */
  readonly device: NativeGpuDevice;
  /** Rasterizer cull mode applied to color and MRT batch pipelines. */
  cullMode: number;
  /** Whether compute culling and indirect draw pipelines have been compiled. */
  compiled: boolean;
  /** Total number of registered mesh draws currently packed in the batch table. */
  drawCount: number;
  /** Compiles the compute frustum-cull and indirect graphics pipelines. */
  compile(options?: { includeMrt?: boolean; renderer?: NativeRenderer }): Promise<this>;
  /** Registers meshes and uploads their packed draw table, vertex, and index buffers. */
  build(meshes: readonly Object3D[], cache: GpuResourceCache): this;
  /** Records indirect argument clear, frustum culling, barriers, and ExecuteIndirect drawing. */
  record(
    encoder: BinaryCommandEncoder,
    camera: Camera,
    options?: { renderer?: NativeRenderer; useMrt?: boolean },
  ): boolean;
  /** Releases GPU pipelines, shaders, and buffers owned by the batcher. */
  dispose(): void;
}

/** Viewport size in framebuffer pixels. */
export interface RendererViewport {
  /** Viewport width in pixels. */
  readonly width: number;
  /** Viewport height in pixels. */
  readonly height: number;
}

/** Texture output used as a denoiser input or guide. */
export interface DenoiserResourceBinding {
  /** GPU texture consumed by the denoiser. */
  readonly outputResource?: TextureResource;
  /** Width in pixels when a texture is present. */
  readonly width?: number;
  /** Height in pixels when a texture is present. */
  readonly height?: number;
}

/** Values available while a graph pass records commands for one frame. */
export interface PassRecordContext {
  /** Native device selected for the pass. */
  device?: NativeGpuDevice;
  /** Renderer that owns the frame. */
  renderer?: NativeRenderer;
  /** Camera used for the frame. */
  camera?: Camera;
  /** Scene submitted to the renderer. */
  scene?: Scene;
  /** Objects selected for this frame. */
  objects?: readonly Object3D[];
  /** Native light tables exposed by the scene. */
  lights?: SceneLightTable | null;
  /** Scene color target before post-processing. */
  frameTarget?: TextureResource;
  /** Final output target. */
  displayTarget?: TextureResource;
  /** Primary depth target matching `frameTarget`. */
  depthTarget?: TextureResource | null;
  /** G-buffer targets when available. */
  gBuffer?: GBufferTargets | null;
  /** Renderer state associated with this frame. */
  renderState?: RendererRenderState;
  /** Camera state from the previous frame. */
  previousCamera?: PreviousCameraState | null;
  /** Previous view-projection matrix in column-major order. */
  previousViewProj?: ArrayLike<number>;
  /** Current viewport in pixels. */
  viewport?: RendererViewport;
  /** Elapsed simulation time in seconds. */
  deltaSeconds?: number;
  /** Explicit denoiser color input. */
  denoiseInput?: DenoiserResourceBinding | null;
  /** Explicit normal and depth guides for denoising. */
  denoiseGuide?: DenoiserResourceBinding | null;
  /** Callback that invokes MetalFX with the active encoder. */
  runMetalFX?: (encoder: BinaryCommandEncoder | CommandEncoderLike) => boolean | void;
  /** Graph currently recording the pass. */
  graph?: RenderGraph;
  /** Stable pass identifier. */
  passId?: string;
}

/** Resource or resource name referenced by a graph pass declaration. */
export type RenderGraphResourceReference =
  | string
  | Texture
  | StorageBuffer
  | TextureResource
  | BufferResource
  | { name?: string; key?: string; resource?: TextureResource | BufferResource };

/** Pass identifier, name, or object accepted in dependency lists. */
export type RenderGraphPassReference = string | RenderGraphPass;

/** One timing record returned for a graph pass. */
export interface RenderGraphTimingEntry {
  /** Numeric command marker identifier. */
  passId?: number;
  /** Native operation kind. */
  opType?: number;
  /** Pass name. */
  name?: string;
  /** Alternative pass name. */
  pass?: string;
  /** Identifier used by a custom timing provider. */
  id?: string;
  /** Inclusive GPU duration in milliseconds. */
  gpuMs?: number;
  /** Alternative inclusive GPU duration in milliseconds. */
  gpuTimeMs?: number;
  /** Alternative duration field in milliseconds. */
  durationMs?: number;
}

/** Native timing collection supplied to render-graph inspection. */
export type RenderGraphTiming =
  | readonly RenderGraphTimingEntry[]
  | Readonly<{ passes: readonly RenderGraphTimingEntry[] }>
  | null;

/** GPU buffer and source attribute represented by one geometry view. */
export interface GeometryAttributeView {
  /** Source attribute. */
  readonly attribute: BufferAttribute | InterleavedBufferAttribute;
  /** Attribute name in the geometry. */
  readonly name: string;
  /** GPU vertex or storage buffer. */
  readonly resource: BufferResource;
  /** Byte offset of the first element. */
  readonly offset: number;
  /** Byte stride between adjacent elements. */
  readonly stride: number;
  /** Number of scalar components per element. */
  readonly itemSize: number;
  /** Number of represented elements. */
  readonly count: number;
  /** Whether the attribute advances once per instance. */
  readonly instance: boolean;
}

/** GPU index buffer and draw index metadata. */
export interface GeometryIndexView {
  /** Source index attribute. */
  readonly attribute: BufferAttribute;
  /** GPU index buffer. */
  readonly resource: BufferResource;
  /** Index width used by draw recording. */
  readonly format: 'uint16' | 'uint32';
  /** Byte offset into the source index buffer. */
  readonly offset: number;
  /** Number of represented indices. */
  readonly count: number;
}

/** Native resources cached for one geometry or instanced render object. */
export interface GeometryCacheRecord {
  /** Geometry whose attributes were uploaded. */
  readonly geometry: BufferGeometry;
  /** Views indexed by attribute name. */
  readonly attributes: Map<string, GeometryAttributeView>;
  /** Views in attribute declaration order. */
  readonly views: GeometryAttributeView[];
  /** Index view, or null for non-indexed geometry. */
  readonly index: GeometryIndexView | null;
  /** Per-instance model matrices, when supplied. */
  readonly instanceMatrix: BufferResource | null;
  /** Per-instance colors, when supplied. */
  readonly instanceColor: BufferResource | null;
  /** Every buffer owned by this geometry record. */
  readonly resources: BufferResource[];
}

/** Shader and reflection pair created for one built-in pipeline stage. */
export interface BuiltinShaderState {
  /** Compiled shader module. */
  readonly shader: ShaderResource;
  /** Reflection, or null when compilation produced no layout. */
  readonly reflection: ShaderReflection | null;
}

/** Pipelines for the opaque, transparent, and basic material paths. */
export interface BuiltinPipelineSet {
  /** Opaque standard pipeline. */
  readonly basic: PipelineResource;
  /** Standard physically based pixel pipeline. */
  readonly standard: PipelineResource;
  /** Alpha-blended standard pipeline. */
  readonly transparent: PipelineResource;
}

/** Compiled variant of the built-in material pipelines. */
export interface BuiltinVariantState {
  /** Bit mask describing available vertex attributes. */
  readonly flags: number;
  /** Vertex streams used to create the variant. */
  readonly streams: readonly InputElementDescriptor[];
  /** Variant cache key. */
  readonly key: string;
  /** Compiled vertex shader. */
  readonly vs: BuiltinShaderState;
  /** Pipeline objects selected by material kind. */
  readonly pipelines: BuiltinPipelineSet;
}

/** Shared built-in shaders and cached geometry variants. */
export interface CompiledBuiltinPipelines {
  /** Basic pixel shader state. */
  readonly basic: BuiltinShaderState;
  /** Standard PBR pixel shader state. */
  readonly standard: BuiltinShaderState;
  /** Compiled variants keyed by geometry layout. */
  readonly variants: Map<string, BuiltinVariantState>;
  /** Pipeline lookup keyed by variant and material kind. */
  readonly pipelines: Map<string, PipelineResource>;
}

/** Native compute pipeline compiled by the G-buffer pass. */
export interface CompiledGBufferPipeline {
  /** G-buffer compute shader. */
  readonly shader: ShaderResource;
  /** G-buffer compute pipeline. */
  readonly pipeline: PipelineResource;
}

/** Public controller for the G-buffer compute stage. */
export interface NativeGBufferPipeline {
  /** Native objects after compilation, or null before compilation. */
  readonly compiled: CompiledGBufferPipeline | null;
  /** Allocated G-buffer textures, or null when disabled. */
  gBuffer: GBufferTargets | null;
  /** Compiles the compute shader and pipeline. */
  compile(): Promise<void>;
  /** Sets projection jitter in pixels. */
  setJitter(x: number, y: number): void;
  /** Allocates or resizes internal G-buffer textures. */
  ensureTargets(): GBufferTargets;
  /** Disables the pass without destroying its compiled pipeline. */
  disable(): void;
  /** Releases compiled native resources. */
  dispose(): void;
}

/** Compiled ray-query or ray-tracing pipeline state. */
export interface CompiledRayTracingPass {
  /** Device that owns the compiled objects. */
  readonly device: NativeGpuDevice;
  /** Compiled pipeline. */
  readonly pipeline: PipelineResource;
  /** Ray-query shader, when using `rayquery` mode. */
  readonly shader?: ShaderResource;
  /** Shader modules used by an RTPSO. */
  readonly shaders?: Readonly<{
    /** Ray-generation shader module. */
    rayGenShader: ShaderResource;
    /** Miss shader module. */
    missShader: ShaderResource;
    /** Closest-hit shader module. */
    closestHitShader: ShaderResource;
  }>;
}

/** Compiled resources used by the fullscreen ray-tracing blit. */
export interface CompiledRayTracingBlit {
  /** Device that owns the blit resources. */
  readonly device: NativeGpuDevice;
  /** Fullscreen vertex shader. */
  readonly vertexShader: ShaderResource;
  /** Fullscreen pixel shader. */
  readonly fragmentShader: ShaderResource;
  /** Graphics pipeline. */
  readonly pipeline: PipelineResource;
  /** Constant and viewport storage buffer. */
  readonly uniformBuffer: BufferResource;
  /** Fullscreen triangle index buffer. */
  readonly indexBuffer: BufferResource;
}

/**
 * Type used for number array values in the Casimir SDK.
 */

export type NumberArray = number[] | Float32Array | Uint16Array | Uint32Array | Int32Array;
/**
 * Type used for vector like values in the Casimir SDK.
 */

export type VectorLike = Vector2 | Vector3 | Vector4 | Color;
/**
 * Exported package constant.
 */

export const REVISION: string;
/**
 * Exported package constant.
 */

export const FrontSide: 0, BackSide: 1, DoubleSide: 2;
/**
 * Exported package constant.
 */

export const NoBlending: 0, NormalBlending: 1, AdditiveBlending: 2, SubtractBlending: 3, MultiplyBlending: 4;
/**
 * Exported package constant.
 */

export const CullFaceNone: 0, CullFaceBack: 1, CullFaceFront: 2, CullFaceFrontBack: 3;
/**
 * Exported package constant.
 */

export const NeverDepth: 0, AlwaysDepth: 1, LessDepth: 2, LessEqualDepth: 3, EqualDepth: 4,
  GreaterEqualDepth: 5, GreaterDepth: 6, NotEqualDepth: 7;
/**
 * Exported package constant.
 */

export const RepeatWrapping: 1000, ClampToEdgeWrapping: 1001, MirroredRepeatWrapping: 1002;
/**
 * Exported package constant.
 */

export const NearestFilter: 1003, NearestMipmapNearestFilter: 1004, NearestMipmapLinearFilter: 1005,
  LinearFilter: 1006, LinearMipmapNearestFilter: 1007, LinearMipmapLinearFilter: 1008;
/**
 * Exported package constant.
 */

export const UnsignedByteType: 1009, ByteType: 1010, ShortType: 1011, UnsignedShortType: 1012,
  IntType: 1013, UnsignedIntType: 1014, FloatType: 1015, HalfFloatType: 1016;
/**
 * Exported package constant.
 */

export const RGBAFormat: 1023, RGBFormat: 1022, AlphaFormat: 1021, RedFormat: 1028,
  RGFormat: 1030, DepthFormat: 1026, DepthStencilFormat: 1027;
/**
 * Exported package constant.
 */

export const NoColorSpace: '', SRGBColorSpace: 'srgb', LinearSRGBColorSpace: 'srgb-linear';
/**
 * Exported package constant.
 */

export const NoToneMapping: 0, LinearToneMapping: 1, ReinhardToneMapping: 2, CineonToneMapping: 3,
  ACESFilmicToneMapping: 4, AgXToneMapping: 6, NeutralToneMapping: 7;
/**
 * Exported package constant.
 */

export const LoopOnce: 2200, LoopRepeat: 2201, LoopPingPong: 2202;
/**
 * Exported package constant.
 */

export const StaticDrawUsage: 35044, DynamicDrawUsage: 35048, StreamDrawUsage: 35040;

/**
 * Named numeric values exposed as MathUtils.
 */

export const MathUtils: Readonly<{
  DEG2RAD: number; RAD2DEG: number; generateUUID(): string; clamp(v: number, min: number, max: number): number;
  lerp(a: number, b: number, t: number): number; degToRad(v: number): number; radToDeg(v: number): number;
  smoothstep(x: number, min: number, max: number): number;
}>;

/**
 * Structured native record returned or accepted by this facade.
 */

export interface EventLike {
/**
 * Kind or type selected for this value.
 */

type: string;
/**
 * Destination or target selected for this operation.
 */

target?: EventDispatcher | Object3D | null }

/** Options for decoding and playing a hardware-backed video texture. */
export interface HardwareVideoTextureOptions {
  /** Device used by the single-argument asset URI overload. */
  device?: NativeGpuDevice;
  /** Authorized asset URI when it is supplied in the options object. */
  assetUri?: string;
  /** Decode width in pixels. */
  width?: number;
  /** Decode height in pixels. */
  height?: number;
  /** Nominal source frame rate. */
  fps?: number;
  /** Whether playback wraps after the final frame. */
  loop?: boolean;
  /** Whether playback begins active. */
  playing?: boolean;
  /** Known source frame count, or zero when unknown. */
  frameCount?: number;
}

/** Command encoder capability used to step one hardware video frame. */
export interface HardwareVideoEncoderLike {
  /** Records the selected video frame and playback state. */
  stepVideoTexture(texture: HardwareVideoTexture, options?: StepVideoTextureOptions): this;
}

/**
 * Video texture backed by hardware decoding and native frame playback.
 */

export class HardwareVideoTexture extends Texture {
  /**
   * Read-only type-guard flag for the `isHardwareVideoTexture` capability check.
   */

  readonly isHardwareVideoTexture: true;
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  readonly device: NativeGpuDevice;
  /**
   * Standard relative or HTTP(S) video URL.
   */

  readonly assetUri: string;
  /**
   * Frame rate in frames per second.
   */

  fps: number;
  /**
   * Whether playback restarts after the final frame.
   */

  loop: boolean;
  /**
   * Playing stored by this object.
   */

  playing: boolean;
  /**
   * Numeric setting or measurement for `currentFrame`.
   */

  currentFrame: number;
  /**
   * Numeric setting or measurement for `currentTime`.
   */

  currentTime: number;
  /**
   * Number of frame values represented by HardwareVideoTexture.
   */

  frameCount: number;
  /**
   * Native GPU resource GPU resource used by HardwareVideoTexture.
   */

  gpuResource: TextureResource | undefined;
  /**
   * Opaque native handle used to identify the GPU resource.
   */

  readonly handle: Handle;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {string} assetUri - Relative or HTTP(S) URL to read from hardware-backed storage.
   * @param {HardwareVideoTextureOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(device: NativeGpuDevice, assetUri: string, options?: HardwareVideoTextureOptions);
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {string} assetUri - Relative or HTTP(S) URL to read from hardware-backed storage.
   * @param {HardwareVideoTextureOptions & { device: NativeGpuDevice }} options - Native tuning and limit overrides applied to the call.
   */
  constructor(assetUri: string, options: HardwareVideoTextureOptions & { device: NativeGpuDevice });
  /**
   * Starts or resumes playback.
   * @returns {this} Returns this instance for method chaining.
   */
  play(): this;
  /**
   * Pauses playback while retaining the current position.
   * @returns {this} Returns this instance for method chaining.
   */
  pause(): this;
  /**
   * Moves playback to the requested time or frame.
   * @param {number | string} frameOrTimeSec - Frame or time sec used by this call.
   * @param {{ unit?: 'frames' | 'seconds'; frame?: number; timeSec?: number }} [options] - Native tuning and limit overrides applied to the call.
   * @returns {this} Returns this instance for method chaining.
   */
  seek(frameOrTimeSec: number | string,
    options?: { unit?: 'frames' | 'seconds'; frame?: number; timeSec?: number }): this;
  /**
   * Updates frame on HardwareVideoTexture.
   * @param {number} frameIndex - Zero-based frame index used by this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  stepFrame(frameIndex: number): this;
  /**
   * Updates the  state of this HardwareVideoTexture.
   * @param {number} [deltaSeconds] - Elapsed time in seconds.
   * @param {HardwareVideoEncoderLike | null} [encoder] - Command encoder receiving the recorded commands.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  update(deltaSeconds?: number, encoder?: HardwareVideoEncoderLike | null): boolean;
  /**
   * Releases native resources held by this HardwareVideoTexture.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Provides vector2 keyframe track operations and state for the Casimir SDK.
 */

export class Vector2KeyframeTrack extends KeyframeTrack {}
/**
 * Provides vector3 keyframe track operations and state for the Casimir SDK.
 */

export class Vector3KeyframeTrack extends KeyframeTrack {}
/**
 * Provides vector4 keyframe track operations and state for the Casimir SDK.
 */

export class Vector4KeyframeTrack extends KeyframeTrack {}
/**
 * Exported package constant.
 */

export const DefaultLoadingManager: LoadingManager;

/** Values retained by the shared loader cache. */
export type LoaderCacheEntry = ArrayBuffer | Texture | BufferGeometry | Material | Object3D | JsonObject;

/** Shared cache used by loader implementations. */
export interface LoaderCache {
  /** Whether cache writes are enabled. */
  enabled: boolean;
  /** Cached entries keyed by resolved URL. */
  files: Map<string, LoaderCacheEntry>;
  /** Stores a value when caching is enabled. */
  add(key: string, file: LoaderCacheEntry): void;
  /** Returns the cached value, or undefined when the key is absent. */
  get(key: string): LoaderCacheEntry | undefined;
  /** Removes one cached key. */
  remove(key: string): void;
  /** Removes every cached entry. */
  clear(): void;
}

/**
 * Exported package constant.
 */

export const Cache: LoaderCache;
/**
 * Readonly constants exposed as LoaderUtils.
 */

export const LoaderUtils: Readonly<{ decodeText(array: ArrayBuffer | ArrayBufferView): string; extractUrlBase(url: string): string; resolveURL(url: string, path: string): string }>;

/**
 * Configuration values accepted by storage buffer.
 */

export interface StorageBufferOptions {
/**
 * Native Casimir GPU device that owns and executes the resource.
 */

device?: NativeGpuDevice;
/**
 * Distance between adjacent elements in the units defined by the owning declaration.
 */

stride?: number;
/**
 * Number of scalar components stored per vertex attribute.
 */

itemSize?: number;
/**
 * Number of represented items.
 */

count?: number;
/**
 * Bit mask of usage flags accepted by this resource.
 */

usage?: number;
/**
 * Whether the resource or operation uses descriptor-heap indexing.
 */

bindless?: boolean;
/**
 * Human-readable label retained for diagnostics.
 */

label?: string }
/**
 * Typed storage buffer that can also be exposed as a rendered buffer attribute.
 */

export class StorageBuffer {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {number | ArrayBuffer | ArrayBufferView | number[]} dataOrByteLength - Data or byte length used by this call.
   * @param {StorageBufferOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(dataOrByteLength: number | ArrayBuffer | ArrayBufferView | number[], options?: StorageBufferOptions);
  /**
   * Read-only type-guard flag identifying StorageBuffer instances.
   */

  readonly isStorageBuffer: true;
  /**
   * Native buffer GPU resource used by StorageBuffer.
   */

  readonly buffer: BufferResource | null;
  /**
   * The byte Length value in bytes for StorageBuffer.
   */

  readonly byteLength: number;
  /**
   * Distance between adjacent elements in the units defined by the owning declaration.
   */

  stride: number;
  /**
   * Number of scalar components stored per vertex attribute.
   */

  itemSize: number;
  /**
   * Number of represented items.
   */

  count: number;
  /**
   * Zero-based srv index used by StorageBuffer.
   */

  readonly srvIndex: number;
  /**
   * Zero-based uav index used by StorageBuffer.
   */

  readonly uavIndex: number;
  /**
   * Configures automatic full-scene traversal (`'auto'`) or explicit dirty-only updates (`'manual'`).
   * @param {'auto' | 'manual'} mode - Update scheduling mode.
   * @returns {this}
   */
  setUpdateMode(mode: 'auto' | 'manual'): this;
  /**
   * Enables or disables routing dynamic BLAS/TLAS updates onto the Async Compute Queue when an encoder is provided.
   * @param {boolean} enabled - Whether ensure() defaults to the Async Compute Queue.
   * @returns {this}
   */
  setAsyncBuild(enabled: boolean): this;
  /**
   * Marks one ray-traced object dirty so its BLAS and transform refresh on the next frame.
   * @param {Object3D} object - Scene object to refresh.
   * @returns {this}
   */
  markDirty(object: Object3D): this;
  /**
   * Marks scene ray-tracing membership dirty so the next `ensure()` rebuilds the visible instance list.
   * @param {Scene | null} [scene] - Optional specific scene, or null for all tracked scenes.
   * @returns {this}
   */
  markStructureDirty(scene?: Scene | null): this;
  /**
   * Creates the required resource when it is not already present.
   * @param {NativeGpuDevice} [device] - Native Casimir GPU device that owns and executes the resource.
   * @returns {BufferResource}
   */
  ensure(device?: NativeGpuDevice): BufferResource;
  /**
   * Writes the supplied data and reports whether the update succeeded.
   * @param {ArrayBuffer | ArrayBufferView | number[]} data - Initial contents stored in the resource or object.
   * @param {number} [offsetBytes] - Byte offset from the start of the allocation.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  write(data: ArrayBuffer | ArrayBufferView | number[], offsetBytes?: number): boolean;
  /**
   * Returns the back async for StorageBuffer.
   * @param {number} [offsetBytes] - Byte offset from the start of the allocation.
   * @param {number} [sizeBytes] - Allocation size in bytes.
   * @returns {Promise<Uint8Array>}
   */
  readbackAsync(offsetBytes?: number, sizeBytes?: number): Promise<Uint8Array>;
  /**
   * As buffer attribute using the native resources bound to the owning object.
   * @param {number} [itemSize] - Components copied into each vertex or buffer element.
   * @param {number} [byteOffset] - Byte offset for byte offset.
   * @param {number} [byteStride] - Size or offset in bytes.
   * @returns {BufferAttribute}
   */
  asBufferAttribute(itemSize?: number, byteOffset?: number, byteStride?: number): BufferAttribute;
  /**
   * Releases native resources held by this StorageBuffer.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  dispose(): boolean;
}
/**
 * Configuration values accepted by hlslmaterial.
 */

export interface HLSLMaterialOptions {
  /**
   * HLSL source containing the vertex shader entry point.
   */

  vertexSource?: string;
  /**
   * HLSL source containing the fragment shader entry point.
   */

  fragmentSource?: string;
  /**
   * HLSL source containing the pixel shader entry point.
   */

  pixelSource?: string;
  /**
   * Text identifier or label for `hlslSource`.
   */

  hlslSource?: string;
  /**
   * Vertex shader entry-point name.
   */

  vertexEntry?: string;
  /**
   * Fragment shader entry-point name.
   */

  fragmentEntry?: string;
  /**
   * Pixel shader entry-point name.
   */

  pixelEntry?: string;
  /**
   * Named uniform values keyed by reflected shader name.
   */

  uniforms?: UniformMap;
  /**
   * Preprocessor definitions applied when compiling shaders.
   */

  defines?: Record<string, string | number | boolean>;
  /**
   * Text identifier or label for `cbufferName`.
   */

  cbufferName?: string;
}
/**
 * Material compiled from HLSL vertex and pixel entry points with reflected uniform packing.
 */

export class HLSLMaterial extends Material {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {HLSLMaterialOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: HLSLMaterialOptions);
  /**
   * Read-only type-guard flag for the `isHLSLMaterial` capability check.
   */

  readonly isHLSLMaterial: true;
  /**
   * HLSL source containing the vertex shader entry point.
   */

  vertexSource: string;
  /**
   * HLSL source containing the fragment shader entry point.
   */

  fragmentSource: string;
  /**
   * HLSL source containing the pixel shader entry point.
   */

  pixelSource: string;
  /**
   * Named uniform values keyed by reflected shader name.
   */

  uniforms: UniformMap;
  /**
   * Preprocessor definitions applied when compiling shaders.
   */

  defines: Record<string, string | number | boolean>;
  /**
   * Vertex shader entry-point name.
   */

  vertexEntry: string;
  /**
   * Fragment shader entry-point name.
   */

  fragmentEntry: string;
  /**
   * Pixel shader entry-point name.
   */

  pixelEntry: string;
  /**
   * Compiles the shader and pipeline resources required by HLSLMaterial.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {GpuResourceCache | null} [cache] - Native cache GPU resource used by this operation.
   * @returns {Promise<{ pipeline: PipelineResource; uniformBuffer: BufferResource | null; uniformBytes: Uint8Array; vertexReflection: ShaderReflection | null; fragmentReflection: ShaderReflection | null }>}
   */
  compile(device: NativeGpuDevice, cache?: GpuResourceCache | null): Promise<{ pipeline: PipelineResource; uniformBuffer: BufferResource | null; uniformBytes: Uint8Array; vertexReflection: ShaderReflection | null; fragmentReflection: ShaderReflection | null }>;
  /**
   * Sets the uniform represented by this HLSLMaterial.
   * @param {string} name - Name used to identify this object in diagnostics.
   * @param {UniformValue} value - Operand consumed by this operation.
   * @returns {this} Returns this HLSLMaterial for method chaining.
   */
  setUniform(name: string, value: UniformValue): this;
  /**
   * Returns the uniform represented by this HLSLMaterial.
   * @param {string} name - Name used to identify this object in diagnostics.
   * @returns {UniformValue | undefined}
   */
  getUniform(name: string): UniformValue | undefined;
  /**
   * Repacks live uniforms with cached DXC reflection and uploads them to the existing buffer.
   * @param device - Native graphics device that compiled the material.
   * @param cache - Resource cache for newly assigned texture uniforms.
   * @returns Whether an existing uniform buffer was updated.
   */
  syncUniforms(device?: NativeGpuDevice, cache?: GpuResourceCache | null): boolean;
}

/** Overrides used while recording one compute dispatch. */
export interface ComputePassOverrides {
  /** Thread-group counts in x, y, and z order. */
  workgroups?: ArrayLike<number>;
  /** Raw push constants for this dispatch. */
  pushConstants?: ArrayLike<number>;
  /** Constant values keyed by reflected shader name. */
  constants?: UniformMap;
  /** Select the asynchronous compute queue. */
  asyncCompute?: boolean;
}

/** Uniform data packed into a constant buffer for a compiled compute pass. */
export interface PackedComputeUniforms {
  /** Reflected constant buffer selected for the pass. */
  cbuffer: ShaderCBufferReflection | null;
  /** Packer retaining reflected offsets and alignment. */
  packer: import('@casimir-gpu/gpu').CBufferPacker | null;
  /** Packed constant bytes. */
  bytes: Uint8Array;
  /** Resolved values keyed by reflected variable name. */
  uniforms: Record<string, UniformValue>;
}

/** Native objects produced when a compute pass compiles. */
export interface CompiledComputePass {
  /** Device that owns the compiled resources. */
  device: NativeGpuDevice;
  /** Compiled shader module. */
  shader: ShaderResource;
  /** Native compute pipeline. */
  pipeline: PipelineResource;
  /** Reflected resources and constant buffers, when available. */
  reflection: ShaderReflection | null;
  /** Packed default constants, or null when the shader has no cbuffer. */
  packed: PackedComputeUniforms | null;
}

/**
 * Configuration values accepted by compute pass.
 */

export interface ComputePassOptions {
/**
 * Name used to identify this object in diagnostics.
 */

name?: string;
/**
 * Text identifier or label for `hlslSource`.
 */

hlslSource: string;
/**
 * Shader entry-point name compiled for this stage.
 */

entryPoint?: string;
/**
 * Named uniform values keyed by reflected shader name.
 */

uniforms?: UniformMap;
/**
 * Numeric setting or measurement for `pushConstants`.
 */

pushConstants?: ArrayLike<number>;
/**
 * Thread-group dimensions used by the compute dispatch.
 */

workgroups?: ArrayLike<number> | number;
/**
 * Whether this pass or operation is assigned to the asynchronous compute queue.
 */

asyncCompute?: boolean;
/**
 * Whether the resource or operation uses descriptor-heap indexing.
 */

bindless?: boolean;
/**
 * Preprocessor definitions applied when compiling shaders.
 */

defines?: Record<string, string | number | boolean> }
/**
 * Reusable HLSL compute pass with uniforms, push constants, and direct or asynchronous dispatch.
 */

export class ComputePass {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {ComputePassOptions} options - Native tuning and limit overrides applied to the call.
   */
  constructor(options: ComputePassOptions);
  /**
   * Read-only type-guard flag identifying ComputePass instances.
   */

  readonly isComputePass: true;
  /**
   * Name used to identify this object in diagnostics.
   */

  name: string;
  /**
   * Thread-group dimensions used by the compute dispatch.
   */

  workgroups: number[];
  /**
   * Whether this pass or operation is assigned to the asynchronous compute queue.
   */

  asyncCompute: boolean;
  /**
   * Compiles the shader and pipeline resources required by ComputePass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {GpuResourceCache | null} [cache] - Native cache GPU resource used by this operation.
   * @returns {Promise<CompiledComputePass>}
   */
  compile(device: NativeGpuDevice, cache?: GpuResourceCache | null): Promise<CompiledComputePass>;
  /**
   * Encodes this pass into the command stream through ComputePass.
   * @param {T} encoder - Command encoder receiving the recorded commands.
   * @param {ComputePassOverrides} [overrides] - Overrides used by this call.
   * @returns {T}
   */
  record<T extends BinaryCommandEncoder | CommandEncoderLike>(encoder: T, overrides?: ComputePassOverrides): T;
  /**
   * Records the dispatch command through ComputePass.
   * @param {NativeRenderer | BinaryCommandEncoder | CommandEncoderLike} rendererOrEncoder - Renderer or encoder used by this call.
   * @param {ArrayLike<number>} [workgroups] - Compute thread-group counts along X, Y, and Z.
   * @param {ComputePassOverrides} [overrides] - Overrides used by this call.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  dispatch(rendererOrEncoder: NativeRenderer | BinaryCommandEncoder | CommandEncoderLike, workgroups?: ArrayLike<number>, overrides?: ComputePassOverrides): boolean;
  /**
   * Releases native resources held by this ComputePass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Structured native record returned or accepted by this facade.
 */

export interface CommandEncoderLike {
/**
 * Records the dispatch compute command through CommandEncoderLike.
 * @param {DispatchDescriptor} desc - Descriptor for the object or operation.
 * @returns {this} Returns this instance for method chaining.
 */
dispatchCompute(desc: DispatchDescriptor): this;
/**
 * Records the dispatch async compute command through CommandEncoderLike.
 * @param {DispatchDescriptor} desc - Descriptor for the object or operation.
 * @returns {this} Returns this instance for method chaining.
 */
dispatchAsyncCompute(desc: DispatchDescriptor): this }
/**
 * Type used for render pass callback values in the Casimir SDK.
 */

export type RenderPassCallback = (encoder: BinaryCommandEncoder | CommandEncoderLike, context: RenderGraphContext) => void;
/**
 * Structured native record returned or accepted by this facade.
 */

export interface RenderGraphPass {
  /**
   * Stable identifier.
   */

  id?: string;
  /**
   * Name used to identify this object in diagnostics.
   */

  name?: string;
  /**
   * Pass stored by this object.
   */

  pass?: { record?: RenderPassCallback; execute?: RenderPassCallback; isComputePass?: boolean; asyncCompute?: boolean };
  /**
   * Function invoked when the operation completes.
   */

  callback?: RenderPassCallback;
  /**
   * Resources consumed by this operation.
   */

  inputs?: RenderGraphResourceReference[];
  /**
   * Resources produced by this operation.
   */

  outputs?: RenderGraphResourceReference[];
  /**
   * Operations that must complete before this one.
   */

  dependencies?: RenderGraphPassReference[];
  /**
   * Whether the feature is active.
   */

  enabled?: boolean;
  /**
   * Whether this pass or operation is assigned to the asynchronous compute queue.
   */

  asyncCompute?: boolean;
  /**
   * Category selected for this item.
   */

  kind?: string;
  /**
   * Variable-rate shading attachment and its per-pass decoding state.
   */

  vrs?: { image?: TextureResource; baseRate?: string; combiner?: string | number };
}
/**
 * Structured native record returned or accepted by this facade.
 */

export interface RenderGraphContext extends PassRecordContext {
/**
 * Native Casimir GPU device that owns and executes the resource.
 */

device: NativeGpuDevice;
/**
 * Render graph that schedules the recorded passes.
 */

graph: RenderGraph;
/**
 * Text identifier or label for `passId`.
 */

passId: string;
/**
 * Text identifier or label for `resources`.
 */

resources: Map<string, { resource: TextureResource }>;
}
/**
 * Structured native record returned or accepted by this facade.
 */

export interface RenderGraphPassInspection {
  /**
   * Stable identifier.
   */

  readonly id: string;
  /**
   * Name used to identify this object in diagnostics.
   */

  readonly name: string;
  /**
   * Whether the feature is active.
   */

  readonly enabled: boolean;
  /**
   * Executed stored by this object.
   */

  readonly executed: boolean;
  /**
   * Text identifier or label for `skippedReason`.
   */

  readonly skippedReason: string | null;
  /**
   * Text identifier or label for `degradedReason`.
   */

  readonly degradedReason: string | null;
  /**
   * Category selected for this item.
   */

  readonly kind: string;
  /**
   * Whether this pass or operation is assigned to the asynchronous compute queue.
   */

  readonly asyncCompute: boolean;
  /**
   * Numeric setting or measurement for `fenceValue`.
   */

  readonly fenceValue: number | null;
  /**
   * Resources consumed by this operation.
   */

  readonly inputs: readonly RenderGraphResourceReference[];
  /**
   * Resources produced by this operation.
   */

  readonly outputs: readonly RenderGraphResourceReference[];
  /**
   * Operations that must complete before this one.
   */

  readonly dependencies: readonly string[];
  /**
   * GPU time time in milliseconds.
   */

  readonly gpuTimeMs: number | null;
  /**
   * timing bound used by RenderGraphPassInspection.
   */

  readonly timing: RenderGraphTimingEntry | null;
}
/**
 * Structured native record returned or accepted by this facade.
 */

export interface RenderGraphTransientInspection {
  /**
   * Text identifier or label for `key`.
   */

  readonly key: string;
  /**
   * Native resource handle used to identify the GPU object.
   */

  readonly handle: number;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  readonly width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  readonly height: number;
  /**
   * Storage or pixel format of the resource.
   */

  readonly format: string;
  /**
   * Text identifier or label for `firstPass`.
   */

  readonly firstPass: string | null;
  /**
   * Text identifier or label for `lastPass`.
   */

  readonly lastPass: string | null;
}
/**
 * Stable display name used in diagnostics.
 */

export interface RenderGraphInspection {
  /**
   * Name used to identify this object in diagnostics.
   */

  readonly name: string;
  /**
   * Numeric setting or measurement for `frame`.
   */

  readonly frame: number;
  /**
   * timings bound used by RenderGraphInspection.
   */

  readonly timings: RenderGraphTiming;
  /**
   * Ordered entries exposed through `passes`.
   */

  readonly passes: readonly RenderGraphPassInspection[];
  /**
   * Last recorded stored by this object.
   */

  readonly lastRecorded: readonly { id: string; name: string; kind: string; asyncCompute: boolean }[];
  /**
   * Ordered entries exposed through `transients`.
   */

  readonly transients: readonly RenderGraphTransientInspection[];
}
/**
 * Value returned by this operation.
 */

export interface RenderGraphDiagnosticSnapshot {
  /**
   * Schema version stored by this object.
   */

  readonly schemaVersion: '2.0.0';
  /**
   * Numeric setting or measurement for `frame`.
   */

  readonly frame: number;
  /**
   * Numeric setting or measurement for `renderSize`.
   */

  readonly renderSize: readonly [number, number];
  /**
   * Numeric setting or measurement for `displaySize`.
   */

  readonly displaySize: readonly [number, number];
  /**
   * Scale factor applied to internal render dimensions.
   */

  readonly renderScale: number;
  /**
   * G buffer active stored by this object.
   */

  readonly gBufferActive: boolean;
  /**
   * Variable-rate shading attachment and its per-pass decoding state.
   */

  readonly vrs: {
    readonly enabled: boolean;
    readonly baseRate: string | null;
    readonly combiner: string | null;
    readonly tileSize: number;
  };
  /**
   * Numeric setting or measurement for `descriptors`.
   */

  readonly descriptors: {
    readonly activeResourceCount: number;
    readonly maxSrvDescriptors: number;
    readonly maxUavDescriptors: number;
    readonly cachedTextures: number;
    readonly cachedGeometries: number;
  };
  /**
   * Numeric setting or measurement for `memory`.
   */

  readonly memory: Readonly<Record<string, number | null>>;
  /**
   * Vendor and adapter metadata reported by the GPU.
   */

  readonly vendor: {
    readonly dlssSrEvaluated: boolean;
    readonly dlssRrEvaluated: boolean;
    readonly fsr3FgEvaluated: boolean;
    readonly dlssgEvaluated: boolean;
    readonly fsr3Evaluated: boolean;
    readonly reflexMode: number;
  };
  /**
   * Ordered entries exposed through `passes`.
   */

  readonly passes: readonly RenderGraphPassInspection[];
  /**
   * Ordered entries exposed through `transients`.
   */

  readonly transients: readonly RenderGraphTransientInspection[];
  /**
   * Selected state of `lastError`.
   */

  readonly lastError: Readonly<DeviceErrorRecord> | null;
}
/**
 * Ordered graph of render and compute passes with dependency and transient-resource management.
 */

export class RenderGraph {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {{ name?: string }} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(device: NativeGpuDevice, options?: { name?: string });
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  device: NativeGpuDevice;
  /**
   * Numeric setting or measurement for `frame`.
   */

  frame: number;
  /**
   * Adds the supplied input to this RenderGraph.
   * @param {RenderGraphPass | RenderPassCallback} pass - Pass used by this call.
   * @returns {string} Returns the textual result produced by the operation.
   */
  addPass(pass: RenderGraphPass | RenderPassCallback): string;
  /**
   * Adds the supplied input to this RenderGraph.
   * @param {string | RenderGraphPass} reference - Reference used by this call.
   * @param {RenderGraphPass | RenderPassCallback} pass - Pass used by this call.
   * @returns {string} Returns the textual result produced by the operation.
   */
  insertPassBefore(reference: BuiltinRenderPassId | string | RenderGraphPass, pass: RenderGraphPass | RenderPassCallback): string;
  /**
   * Removes the identified item from this RenderGraph.
   * @param {string | RenderGraphPass} reference - Reference used by this call.
   * @returns {RenderGraphPass}
   */
  removePass(reference: string | RenderGraphPass): RenderGraphPass;
  /**
   * Sets the pass enabled represented by this RenderGraph.
   * @param {string | RenderGraphPass} reference - Reference used by this call.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this instance for method chaining.
   */
  setPassEnabled(reference: string | RenderGraphPass, enabled: boolean): this;
  /**
   * Sets the shading rate represented by this RenderGraph.
   * @param {string | RenderGraphPass} reference - Reference used by this call.
   * @param {{ image: TextureResource; baseRate?: string; combiner?: string | number }} options - Native tuning and limit overrides applied to the call.
   * @returns {this} Returns this instance for method chaining.
   */
  setShadingRate(reference: string | RenderGraphPass, options: { image: TextureResource; baseRate?: string; combiner?: string | number }): this;
  /**
   * Releases or resets resources owned by this type.
   * @param {string | RenderGraphPass} reference - Reference used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  clearShadingRate(reference: string | RenderGraphPass): this;
  /**
   * Sets the pass dependencies represented by this RenderGraph.
   * @param {RenderGraphPassReference} reference - Reference used by this call.
   * @param {readonly RenderGraphPassReference[]} dependencies - Operations that must complete before this one.
   * @returns {this} Returns this instance for method chaining.
   */
  setPassDependencies(reference: RenderGraphPassReference, dependencies: readonly RenderGraphPassReference[]): this;
  /**
   * Releases or resets resources owned by this type.
   * @returns {this} Returns this instance for method chaining.
   */
  clearPasses(): this;
  /**
   * Encodes this pass into the command stream through RenderGraph.
   * @param {T} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} [context] - Canvas context selector used to create or replace the drawing context.
   * @returns {T}
   */
  record<T extends BinaryCommandEncoder | CommandEncoderLike>(encoder: T, context?: PassRecordContext): T;
  /**
   * Returns a snapshot of the current resource or render state.
   * @returns {RenderGraphInspection}
   */
  inspect(): RenderGraphInspection;
  /**
   * Releases native resources held by this RenderGraph.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Cache of uploaded geometry, textures, pipelines, and descriptor indices for one device.
 */

export class GpuResourceCache {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   */
  constructor(device: NativeGpuDevice);
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  device: NativeGpuDevice;
  /**
   * Numeric setting or measurement for `info`.
   */

  info: { geometries: number; textures: number; buffers: number; pipelines: number };
  /**
   * Returns the geometry represented by this GpuResourceCache.
   * @param {BufferGeometry | Mesh} owner - Owner used by this call.
   * @returns {GeometryCacheRecord}
   */
  getGeometry(owner: BufferGeometry | Mesh): GeometryCacheRecord;
  /**
   * Returns an existing texture or allocates and initializes one.
   * @param {Texture} texture - Native texture resource used by this operation.
   * @returns {TextureResource}
   */
  ensureTexture(texture: Texture): TextureResource;
  /**
   * Prepares GPU-generated mip levels before the texture enters rendering.
   */
  prepareTexture(texture: Texture): Promise<TextureResource>;
  /**
   * Returns whether a cached environment resource uses Texture2DArray layers.
   */
  isEnvironmentMapArray(resource: TextureResource): boolean;
  /**
   * Returns the descriptor index represented by this GpuResourceCache.
   * @param {BufferResource | TextureResource} resource - Native GPU resource.
   * @param {'srv' | 'uav'} [view] - View used by this call.
   * @param {number} [mipLevel] - Optional non-negative single-mip view level.
   * @returns {number} Returns the scalar quantity computed by this call.
   */
  getDescriptorIndex(resource: BufferResource | TextureResource, view?: 'srv' | 'uav', mipLevel?: number): number;
  /**
   * Returns the pipeline represented by this GpuResourceCache.
   * @param {string} key - Key used by this call.
   * @returns {PipelineResource | null} Returns the PipelineResource value, or null when unavailable.
   */
  getPipeline(key: string): PipelineResource | null;
  /**
   * Sets the pipeline represented by this GpuResourceCache.
   * @param {string} key - Key used by this call.
   * @param {PipelineResource} pipeline - Native pipeline GPU resource used by this operation.
   * @returns {PipelineResource}
   */
  setPipeline(key: string, pipeline: PipelineResource): PipelineResource;
  /**
   * Releases native resources held by this GpuResourceCache.
   * @param {BufferGeometry | Mesh} owner - Owner used by this call.
   * @returns {void} Completes without returning a value.
   */
  releaseGeometry(owner: BufferGeometry | Mesh): void;
  /**
   * Releases native resources held by this GpuResourceCache.
   * @param {Texture} texture - Native texture resource used by this operation.
   * @returns {void} Completes without returning a value.
   */
  releaseTexture(texture: Texture): void;
  /**
   * Releases native resources held by this GpuResourceCache.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Compiler and cache for built-in basic, PBR, and transparent pipelines.
 */

export class BuiltinPipelines {
/**
 * Creates the native wrapper and prepares its resource bindings.
 * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
 * @param {GpuResourceCache} cache - Native cache GPU resource used by this operation.
 */
constructor(device: NativeGpuDevice, cache: GpuResourceCache);
/**
 * Compiles the shader and pipeline resources required by BuiltinPipelines.
 * @returns {Promise<CompiledBuiltinPipelines>}
 */
  compile(): Promise<CompiledBuiltinPipelines>;
/**
 * Returns the y for BuiltinPipelines.
 * @returns {CompiledBuiltinPipelines | null} Returns the CompiledBuiltinPipelines value, or null when unavailable.
 */
  ready(): CompiledBuiltinPipelines | null;
/**
 * Packs reflected values into a GPU constant-buffer layout.
 * @param {UniformMap} values - Values used by this call.
 * @param {ShaderReflection} [reflection] - Reflection used by this call.
 * @returns {Uint8Array}
 */
  pack(values: UniformMap, reflection?: ShaderReflection): Uint8Array;
/**
 * Releases native resources held by this BuiltinPipelines.
 * @returns {void} Completes without returning a value.
 */
dispose(): void }
/**
 * Configuration values accepted by native renderer.
 */

export interface NativeRendererOptions {
  /**
   * Canvas stored by this object.
   */

  canvas?: HTMLCanvasElement | OffscreenCanvas | null;
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  device?: NativeGpuDevice;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width?: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height?: number;
  /**
   * Device-pixel ratio applied to the renderer drawing buffer.
   */

  pixelRatio?: number;
  /**
   * Numeric setting or measurement for `clearColor`.
   */

  clearColor?: number | string | Color;
  /**
   * Numeric setting or measurement for `clearAlpha`.
   */

  clearAlpha?: number;
  /**
   * Selected state of `compositeMode`.
   */

  compositeMode?: 'replace' | 'alpha' | 'additive' | 'multiply';
  /**
   * G-buffer backend. `auto` uses the multi-RTV raster fast path when no
   * ray-tracing pass or meshlet geometry requires RayQuery.
   */

  gBufferMode?: 'auto' | 'rayquery' | 'raster-separate';
  /**
   * Enables Reversed-Z depth (near=1, far=0, clear=0, GREATER_EQUAL). Defaults to `true`.
   */

  reversedDepthBuffer?: boolean;
  /**
   * Requests a premultiplied transparent swapchain canvas when supported by the host.
   */
  alpha?: boolean;
  /**
   * Controls how `render()` behaves when encountering an uncompiled NodeMaterial (`'throw'` by default).
   */
  missingMaterialPolicy?: MissingMaterialPolicy;
  /**
   * Allocates internal frame, display, and depth targets automatically (`true` by default). Set `false` for custom RenderGraph pipelines supplying external targets.
   */
  allocateTargets?: boolean;
}
/**
 * Three-compatible renderer that records scenes into an explicit native render graph.
 */

export class NativeRenderer {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {NativeRendererOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: NativeRendererOptions);
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  readonly device: NativeGpuDevice;
  /**
   * Selected state of `backend`.
   */

  readonly backend: 'd3d12' | 'vulkan' | 'metal' | 'unsupported';
  /**
   * Whether this facade is backed by the native implementation.
   */

  readonly isNative: boolean;
  /**
   * Selected state of `domElement`.
   */

  readonly domElement: HTMLCanvasElement | OffscreenCanvas | null;
  /**
   * Render graph stored by this object.
   */

  readonly renderGraph: RenderGraph;
  /**
   * GPU geometry, texture, and environment resource cache owned by this renderer.
   */
  readonly cache: GpuResourceCache;
  /**
   * Built-in forward and MRT graphics pipeline registry owned by this renderer.
   */
  readonly builtins: BuiltinPipelines;
  /**
   * NodeMaterial shader inspection utilities for debugging generated HLSL source.
   */
  readonly debug: NativeRendererDebug;
  /**
   * Top-level and bottom-level acceleration structures owned by the scene.
   */

  readonly accelerationStructures: AccelerationStructureManager;
  /**
   * Selected state of `gBufferPipeline`.
   */

  readonly gBufferPipeline: NativeGBufferPipeline | null;
  /**
   * Selected state of `gBuffer`.
   */

  gBuffer: GBufferTargets | null;
  /**
   * G buffer enabled stored by this object.
   */

  gBufferEnabled: boolean;
  /**
   * Selected automatic or explicit RayQuery G-buffer backend.
   */

  gBufferMode: 'auto' | 'rayquery' | 'raster-separate';
  /**
   * Whether the renderer uses Reversed-Z depth (default `true`).
   */

  reversedDepthBuffer: boolean;
  /**
   * Depth clear value matching the active depth convention (`0.0` for Reversed-Z, `1.0` for Forward-Z).
   */

  readonly depthClearValue: number;
  /**
   * Depth comparison function matching the active depth convention (`DepthFunc.GREATER_EQUAL` or `DepthFunc.LESS_EQUAL`).
   */

  readonly depthCompare: number;
  /**
   * Clip-space coordinate system constant (`2001` / WebGPU & D3D12 `[0, 1]` depth).
   */

  readonly coordinateSystem: number;
  /**
   * Whether render passes automatically clear color and depth attachments.
   */

  autoClear: boolean;
  /**
   * Three.js-compatible shadow map configuration stub (`enabled` defaults to `false`).
   */
  shadowMap: NativeShadowMapState;
  /**
   * Policy applied when `render()` encounters an uncompiled NodeMaterial (`'throw'`, `'skip'`, or `'queue'`).
   */
  missingMaterialPolicy: MissingMaterialPolicy;
  /**
   * Composite blend mode applied during swapchain presentation.
   */
  compositeMode: 'replace' | 'alpha' | 'additive' | 'multiply' | number;
  /**
   * Target presentation color space (`'srgb'` by default).
   */
  outputColorSpace: string;
  /**
   * Tone-mapping mode applied by CompositePass when no external post-processing pass owns tone mapping.
   */
  toneMapping: string;
  /**
   * Logical viewport rectangle in CSS pixels.
   */
  viewport: { x: number; y: number; width: number; height: number };
  /**
   * Logical scissor rectangle in CSS pixels.
   */
  scissor: { x: number; y: number; width: number; height: number };
  /**
   * Three.js XR compatibility stub (`{ enabled: false }`).
   */

  readonly xr: { enabled: boolean };
  /**
   * Numeric setting or measurement for `info`.
   */

  readonly info: { render: { frame: number; calls: number; triangles: number }; memory: { geometries: number; textures: number; buffers: number } };
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height: number;
  /**
   * Device-pixel ratio applied to the renderer drawing buffer.
   */

  pixelRatio: number;
  /**
   * Scale factor applied to internal render dimensions.
   */

  renderScale: number;
  /**
   * Prepares built-in pipelines, scene materials, textures, and render graph passes for native execution.
   * @param {Scene | null} [scene] - Root scene graph to render.
   * @param {Camera | { camera?: Camera | null; visibleOnly?: boolean; concurrency?: number; onProgress?: (progress: { completed: number; total: number; material: Material; object: Object3D }) => void; signal?: AbortSignal } | null} [cameraOrOptions] - Optional camera or prepare options.
   * @param {{ visibleOnly?: boolean; concurrency?: number; onProgress?: (progress: { completed: number; total: number; material: Material; object: Object3D }) => void; signal?: AbortSignal }} [options] - Pre-compilation options.
   * @returns {Promise<boolean>}
   */
  ready(
    scene?: Scene | null,
    cameraOrOptions?: Camera | {
      camera?: Camera | null;
      visibleOnly?: boolean;
      concurrency?: number;
      onProgress?: (progress: { completed: number; total: number; material: Material; object: Object3D }) => void;
      signal?: AbortSignal;
    } | null,
    options?: {
      visibleOnly?: boolean;
      concurrency?: number;
      onProgress?: (progress: { completed: number; total: number; material: Material; object: Object3D }) => void;
      signal?: AbortSignal;
    },
  ): Promise<boolean>;
  /**
   * Asynchronously compiles all NodeMaterials and HLSLMaterials in a scene with concurrency, progress, and AbortSignal support.
   * @param {Scene} scene - Scene containing materials to compile.
   * @param {Camera | null} [camera] - Optional camera for view-dependent nodes.
   * @param {{ visibleOnly?: boolean; concurrency?: number; onProgress?: (progress: { completed: number; total: number; material: Material; object: Object3D }) => void; signal?: AbortSignal }} [options] - Pre-compilation options.
   * @returns {Promise<void>}
   */
  compileAsync(
    scene: Scene,
    camera?: Camera | null,
    options?: {
      visibleOnly?: boolean;
      concurrency?: number;
      onProgress?: (progress: { completed: number; total: number; material: Material; object: Object3D }) => void;
      signal?: AbortSignal;
    },
  ): Promise<void>;
  /**
   * Returns per-frame binary command stream capacity (2 MiB) and the byte count of the last submitted frame.
   * @returns {{ readonly maxFrameCommandBytes: number; readonly lastSubmittedBytes: number }}
   */
  getCommandStreamStats(): { readonly maxFrameCommandBytes: number; readonly lastSubmittedBytes: number };
  /**
   * Computes the D3D12 clip-space view-projection matrix matching the active depth convention.
   * @param {Camera} camera - Camera supplying view and projection matrices.
   * @param {Matrix4} [target] - Optional output matrix.
   * @returns {Matrix4}
   */
  getViewProjectionMatrix(camera: Camera, target?: Matrix4): Matrix4;
  /**
   * Binds an offscreen Three.js RenderTarget (or CubeRenderTarget) for subsequent `render()` calls, or `null` for the default swapchain.
   * @param {RenderTarget | null} renderTarget - Target to bind, or null to restore the default framebuffer.
   * @param {number} [activeCubeFace] - Active cube face index (`0..5`).
   * @param {number} [activeMipmapLevel] - Active mipmap level.
   * @returns {this}
   */
  setRenderTarget(renderTarget: RenderTarget | null, activeCubeFace?: number, activeMipmapLevel?: number): this;
  /**
   * Returns the currently bound offscreen RenderTarget, or `null` when targeting the swapchain.
   * @returns {RenderTarget | null}
   */
  getRenderTarget(): RenderTarget | null;
  /**
   * Returns the active cube face index bound via `setRenderTarget`.
   * @returns {number}
   */
  getActiveCubeFace(): number;
  /**
   * Returns the active mipmap level bound via `setRenderTarget`.
   * @returns {number}
   */
  getActiveMipmapLevel(): number;
  /**
   * Compiles one NodeMaterial on demand without traversing the entire scene.
   * @param {Object3D} object - Render object owning the geometry and material.
   * @param {Material} material - NodeMaterial to compile.
   * @param {Scene | null} [scene] - Active scene for light nodes.
   * @param {Camera | null} [camera] - Active camera.
   * @param {CompileMaterialOptions} [options] - Optional custom attachment formats, depth format, and per-RT blend states.
   * @returns {Promise<unknown>}
   */
  compileMaterial(object: Object3D, material: Material, scene?: Scene | null, camera?: Camera | null, options?: CompileMaterialOptions): Promise<unknown>;
  /**
   * Sets the active caller-defined MRTNode used when compiling NodeMaterials.
   * @param {unknown | null} mrtNode - MRTNode instance, or null to clear.
   * @returns {this}
   */
  setMRT(mrtNode: unknown | null): this;
  /**
   * Returns the currently bound caller-defined MRTNode, or null.
   * @returns {unknown | null}
   */
  getMRT(): unknown | null;
  /**
   * Atomic object-level draw primitive usable inside custom RenderGraph passes.
   * @param {BinaryCommandEncoder} encoder - Active render pass command encoder.
   * @param {Object3D} object - Renderable object to draw.
   * @param {unknown | null} [frame] - Optional view frame context (defaults to active frame).
   * @param {boolean} [useMrt] - Whether to bind the 4-RT MRT pipeline variant.
   * @returns {void}
   */
  drawObject(encoder: BinaryCommandEncoder, object: Object3D, frame?: unknown | null, useMrt?: boolean): void;
  /**
   * Generates GPU mipmaps for a 2D, 2D-array, or cube texture resource without CPU readback.
   * @param {TextureResource | Texture} texture - Native texture resource or Three.js Texture with `gpuResource`.
   * @param {GenerateMipmapsOptions} [options] - Optional mip/layer range and inline encoder override.
   * @returns {Promise<boolean>}
   */
  generateMipmaps(texture: TextureResource | Texture, options?: GenerateMipmapsOptions): Promise<boolean>;
  /**
   * Returns whether the renderer can currently submit a frame.
   * @returns {boolean}
   */
  canSubmitFrame(): boolean;
  /**
   * Sets the size represented by this NativeRenderer.
   * @param {number} width - Width in the coordinate space used by the owning declaration.
   * @param {number} height - Height in the coordinate space used by the owning declaration.
   * @param {boolean} [updateStyle] - Whether update style is enabled for this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  setSize(width: number, height: number, updateStyle?: boolean): this;
  /**
   * Sets the pixel ratio applied to the renderer drawing buffer.
   * @param {number} pixelRatio - Device-pixel ratio applied to the render target.
   * @param {boolean} [resize] - Whether internal targets are reallocated immediately.
   * @returns {this} Returns this instance for method chaining.
   */
  setPixelRatio(pixelRatio: number, resize?: boolean): this;
  /**
   * Returns the current device-pixel ratio applied to the drawing buffer.
   * @returns {number}
   */
  getPixelRatio(): number;
  /**
   * Copies the logical viewport rectangle `(x, y, width, height)` into `target`.
   * @param {Vector4} target - Vector4 receiving the viewport rectangle.
   * @returns {Vector4}
   */
  getViewport(target: Vector4): Vector4;
  /**
   * Copies the physical drawing buffer dimensions `(width, height)` into `target`.
   * @param {Vector2} target - Vector2 receiving the drawing buffer dimensions.
   * @returns {Vector2}
   */
  getDrawingBufferSize(target: Vector2): Vector2;
  /**
   * Clears the active render target (or main frame/depth targets) with the configured clear state.
   * @param {boolean} [color] - Whether to clear the color attachment.
   * @param {boolean} [depth] - Whether to clear the depth attachment.
   * @param {boolean} [stencil] - Whether to clear the stencil attachment.
   * @returns {void}
   */
  clear(color?: boolean, depth?: boolean, stencil?: boolean): void;
  /**
   * Clears only the color attachment of the active render target.
   * @returns {void}
   */
  clearColor(): void;
  /**
   * Clears only the depth attachment of the active render target.
   * @returns {void}
   */
  clearDepth(): void;
  /**
   * Clears only the stencil attachment of the active render target.
   * @returns {void}
   */
  clearStencil(): void;
  /**
   * Sets the render scale applied to internal render dimensions.
   * @param {number} scale - Scale factors applied on each axis.
   * @returns {this} Returns this NativeRenderer for method chaining.
   */
  setRenderScale(scale: number): this;
  /**
   * Sets the variable-rate shading image and combiner mode.
   * @param {{ image?: TextureResource; texture?: TextureResource; baseRate?: string; combiner?: string | number }} options - Native tuning and limit overrides applied to the call.
   * @returns {this} Returns this instance for method chaining.
   */
  setShadingRate(options: { image?: TextureResource; texture?: TextureResource; baseRate?: string; combiner?: string | number }): this;
  /**
   * Releases or resets resources owned by this type.
   * @returns {this} Returns this instance for method chaining.
   */
  clearShadingRate(): this;
  /**
   * Sets the viewport represented by this NativeRenderer.
   * @param {number} x - X component of the value represented by this operation.
   * @param {number} y - Y component of the value represented by this operation.
   * @param {number} width - Width in the coordinate space used by the owning declaration.
   * @param {number} height - Height in the coordinate space used by the owning declaration.
   * @returns {this} Returns this instance for method chaining.
   */
  setViewport(x: number, y: number, width: number, height: number): this;
  /**
   * Sets the scissor represented by this NativeRenderer.
   * @param {number} x - X component of the value represented by this operation.
   * @param {number} y - Y component of the value represented by this operation.
   * @param {number} width - Width in the coordinate space used by the owning declaration.
   * @param {number} height - Height in the coordinate space used by the owning declaration.
   * @returns {this} Returns this instance for method chaining.
   */
  setScissor(x: number, y: number, width: number, height: number): this;
  /**
   * Sets the clear color represented by this NativeRenderer.
   * @param {number | string | Color} color - Color value used for rendering.
   * @param {number} [alpha] - Alpha used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  setClearColor(color: number | string | Color, alpha?: number): this;
  /**
   * Records and submits one rendered frame.
   * @param {Scene} scene - Root scene graph to render.
   * @param {Camera} camera - Camera supplying view and projection state.
   * @param {number} [deltaSeconds] - Elapsed time in seconds.
   * @param {NativeRenderSubmissionOptions} [options] - Submission controls such as deferred queue pumping.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  render(scene: Scene, camera: Camera, deltaSeconds?: number, options?: NativeRenderSubmissionOptions): boolean;
  /**
   * Returns the record target represented by this NativeRenderer.
   * @returns {TextureResource | null} Returns the TextureResource value, or null when unavailable.
   */
  getRecordTarget(): TextureResource | null;
  /**
   * Returns pass execution order, flags, and dependencies.
   * @returns {RenderGraphDiagnosticSnapshot}
   */
  inspectRenderGraph(): RenderGraphDiagnosticSnapshot;
  /**
   * Sets sub-pixel projection jitter in physical pixels (`+x` right, `+y` down; opposite in sign to `camera.setViewOffset`).
   * Applied to built-in materials, NodeMaterials (unless `material.receiveJitter === false`), G-buffer, and frame generation.
   * Built-in G-buffer motion vectors use RG16F `prevUv - currUv` in top-left UV space (`+y` down).
   * @param {number} [x] - Horizontal jitter offset in pixels (`+x` shifts rendered content right).
   * @param {number} [y] - Vertical jitter offset in pixels (`+y` shifts rendered content down).
   * @returns {this} Returns this instance for method chaining.
   */
  setJitter(x?: number, y?: number): this;
  /**
   * Releases or resets resources owned by this type.
   * @returns {this} Returns this instance for method chaining.
   */
  clearJitter(): this;
  /**
   * Updates the ray tracing scene state of this NativeRenderer.
   * @param {Scene} scene - Root scene graph to render.
   * @param {{ encoder?: BinaryCommandEncoder }} [options] - Native tuning and limit overrides applied to the call.
   * @returns {AccelerationSceneRecord | null} Returns the AccelerationSceneRecord value, or null when unavailable.
   */
  updateRayTracingScene(scene: Scene, options?: { encoder?: BinaryCommandEncoder }): AccelerationSceneRecord | null;
  /**
   * Sets the animation loop represented by this NativeRenderer.
   * @param {((time: number, frame: null) => void) | null} callback - Callback used by this call.
   * @returns {void} Completes without returning a value.
   */
  setAnimationLoop(callback: ((time: number, frame: null) => void) | null): void;
  /**
   * Releases native resources held by this NativeRenderer.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}

/**
 * Native D3D12 color and depth attachment bundle allocated for a Three.js RenderTarget.
 */
export interface OffscreenRenderTargetBundle {
  /** Native device owning the attachments. */
  readonly device: NativeGpuDevice;
  /** Color render-target texture (2D or Cube). */
  readonly color: TextureResource;
  /** Depth-stencil texture (`D32_FLOAT`). */
  readonly depth: TextureResource;
  /** Attachment width in pixels. */
  readonly width: number;
  /** Attachment height in pixels. */
  readonly height: number;
  /** True when the color attachment is a 6-layer cube texture. */
  readonly isCube: boolean;
}

/**
 * Options accepted by `recordOffscreenView` and `OffscreenViewPass`.
 */
export interface OffscreenViewPassOptions {
  /** Stable pass identifier. */
  id?: string;
  /** Display name used in diagnostics. */
  name?: string;
  /** Whether the pass executes. */
  enabled?: boolean;
  /** Pass dependencies. */
  dependencies?: RenderGraphPassReference[];
  /** Scene override (defaults to graph context scene). */
  scene?: Scene | null;
  /** Camera override (defaults to graph context camera). */
  camera?: Camera | null;
  /** Three.js RenderTarget or WebGLCubeRenderTarget to render into. */
  renderTarget?: RenderTarget | null;
  /** Explicit native color attachment texture. */
  colorTarget?: TextureResource | null;
  /** Explicit native depth attachment texture. */
  depthTarget?: TextureResource | null;
  /** Target width override in pixels. */
  width?: number;
  /** Target height override in pixels. */
  height?: number;
  /** Active cube face index (`0..5`). */
  activeCubeFace?: number;
  /** Active mipmap level. */
  activeMipmapLevel?: number;
  /** Whether to clear color before drawing (default `true`). */
  clear?: boolean;
  /** Whether to clear depth before drawing (default `true`). */
  clearDepth?: boolean;
  /** Clear color override. */
  clearColor?: number | string | Color;
  /** Clear alpha override. */
  clearAlpha?: number;
  /** Optional hook invoked immediately before recording. */
  beforeRecord?: ((context: PassRecordContext, pass: OffscreenViewPass) => void) | null;
}

/**
 * Ensures native D3D12 color and depth textures exist for a Three.js RenderTarget and binds them to `renderTarget.texture.gpuResource`.
 */
export declare function ensureRenderTargetResources(device: NativeGpuDevice, renderTarget: RenderTarget): OffscreenRenderTargetBundle;

/**
 * Records a lightweight offscreen forward+depth scene view into native color+depth targets without main-frame G-Buffer/DXR/Upscaler overhead.
 */
export declare function recordOffscreenView(
  renderer: NativeRenderer,
  encoder: BinaryCommandEncoder,
  scene: Scene,
  camera: Camera,
  options?: OffscreenViewPassOptions,
): boolean;

/**
 * Atomic, composable RenderGraph pass for offscreen multi-camera rendering (mirrors, reflections, cubemaps, portals).
 */
export class OffscreenViewPass {
  /** Read-only pass marker. */
  readonly isRenderPass: true;
  /** Pass type string. */
  readonly type: 'OffscreenViewPass';
  /** Stable pass identifier. */
  id: string;
  /** Pass display name. */
  name: string;
  /** Whether the pass executes. */
  enabled: boolean;
  /** Pass dependencies. */
  dependencies: RenderGraphPassReference[];
  /** Scene override. */
  scene: Scene | null;
  /** Camera override. */
  camera: Camera | null;
  /** Bound RenderTarget. */
  renderTarget: RenderTarget | null;
  /** Explicit native color target. */
  colorTarget: TextureResource | null;
  /** Explicit native depth target. */
  depthTarget: TextureResource | null;
  /** Active cube face index. */
  activeCubeFace: number;
  /** Active mipmap level. */
  activeMipmapLevel: number;
  /** Whether to clear color. */
  clear: boolean;
  /** Whether to clear depth. */
  clearDepth: boolean;
  /** Optional clear color override. */
  clearColor?: number | string | Color;
  /** Optional clear alpha override. */
  clearAlpha?: number;
  /** Optional pre-record hook. */
  beforeRecord: ((context: PassRecordContext, pass: OffscreenViewPass) => void) | null;
  /**
   * Creates an OffscreenViewPass.
   * @param {OffscreenViewPassOptions} [options] - Scene, camera, target, and clear options.
   */
  constructor(options?: OffscreenViewPassOptions);
  /**
   * Records the offscreen camera view into its configured target.
   * @param {BinaryCommandEncoder} encoder - Active command encoder.
   * @param {PassRecordContext} [context] - RenderGraph pass context.
   * @returns {this}
   */
  record(encoder: BinaryCommandEncoder, context?: PassRecordContext): this;
  /** Releases resources owned by this pass's RenderTarget. */
  dispose(): void;
}

/**
 * Configuration values accepted by meshlet asset.
 */

export interface MeshletAssetOptions {
  /**
   * max vertices bound used by MeshletAssetOptions.
   */

  maxVertices?: number;
  /**
   * max triangles bound used by MeshletAssetOptions.
   */

  maxTriangles?: number;
  /**
   * Whether the acceleration structure permits refit updates.
   */

  allowUpdate?: boolean;
}
/**
 * Structured native record returned or accepted by this facade.
 */

export interface PackedMeshletBuffers {
  /**
   * Interleaved vertex bytes uploaded to the mesh buffer.
   */

  vertexData?: Float32Array;
  /**
   * Vertex indices defining the indexed primitive topology.
   */

  vertexIndices?: Uint32Array;
  /**
   * Triangle topology produced or consumed by the mesh.
   */

  triangles?: Uint32Array;
  /**
   * Vertex indices grouped in triples for each triangle.
   */

  triangleIndices?: Uint32Array;
  /**
   * Meshlet descriptors and geometry ranges produced for rendering.
   */

  meshlets?: Uint8Array;
  /**
   * Native GPU buffers GPU resource used by PackedMeshletBuffers.
   */

  gpuBuffers?: Partial<Record<'vertexData' | 'vertexIndices' | 'triangles' | 'triangleIndices' | 'meshlets', BufferResource>>;
  /**
   * Number of vertex values represented by PackedMeshletBuffers.
   */

  vertexCount?: number;
  /**
   * Number of triangle values represented by PackedMeshletBuffers.
   */

  triangleCount?: number;
  /**
   * Number of meshlet values represented by PackedMeshletBuffers.
   */

  meshletCount?: number;
}
/**
 * CPU meshlet partition and native GPU buffers for mesh-shader rendering or ray tracing.
 */

export class MeshletAsset {
  /**
   * Creates a MeshletAsset with default values.
   */
  private constructor();
  /**
   * Read-only type-guard flag for the `isMeshletAsset` capability check.
   */

  readonly isMeshletAsset: true;
  /**
   * Number of vertex values represented by MeshletAsset.
   */

  vertexCount: number;
  /**
   * Number of triangle values represented by MeshletAsset.
   */

  triangleCount: number;
  /**
   * Number of meshlet values represented by MeshletAsset.
   */

  meshletCount: number;
  /**
   * Selected state of `vertexData`.
   */

  vertexData: Float32Array | null;
  /**
   * Selected state of `vertexIndices`.
   */

  vertexIndices: Uint32Array | null;
  /**
   * Selected state of `triangles`.
   */

  triangles: Uint32Array | null;
  /**
   * Selected state of `triangleIndices`.
   */

  triangleIndices: Uint32Array | null;
  /**
   * Selected state of `meshlets`.
   */

  meshlets: Uint8Array | null;
  /**
   * Native GPU buffers GPU resource used by MeshletAsset.
   */

  gpuBuffers: Partial<Record<'vertexData' | 'vertexIndices' | 'triangles' | 'triangleIndices' | 'meshlets', BufferResource>>;
  /**
   * Numeric setting or measurement for `srvIndices`.
   */

  srvIndices: Partial<Record<'vertexData' | 'vertexIndices' | 'triangles' | 'triangleIndices' | 'meshlets', number>>;
  /**
   * From geometry using the native resources bound to the owning object.
   * @param {BufferGeometry} geometry - Geometry used by this call.
   * @param {MeshletAssetOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {MeshletAsset}
   */
  static fromGeometry(geometry: BufferGeometry, options?: MeshletAssetOptions): MeshletAsset;
  /**
   * From packed using the native resources bound to the owning object.
   * @param {PackedMeshletBuffers} packed - Packed used by this call.
   * @returns {MeshletAsset}
   */
  static fromPacked(packed: PackedMeshletBuffers): MeshletAsset;
  /**
   * Copies the prepared payload into its native GPU resource.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {this} Returns this instance for method chaining.
   */
  upload(device: NativeGpuDevice): this;
  /**
   * Releases native resources held by this MeshletAsset.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Renderable meshlet cluster object using mesh-shader execution on compatible hardware.
 */

export class MeshletMesh extends Object3D {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {MeshletAsset} asset - Resolved asset descriptor whose GPU resources are inspected.
   * @param {MeshBasicMaterial | MeshStandardMaterial | HLSLMaterial} [material] - Material assigned to the renderable object.
   * @param {{ frustumCulled?: boolean; coneCulling?: boolean; statistics?: boolean; indirectArgsBuffer?: BufferResource | null; indirectCountBuffer?: BufferResource | null; indirectMaxCommandCount?: number; }} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(asset: MeshletAsset, material?: MeshBasicMaterial | MeshStandardMaterial | HLSLMaterial, options?: {
    frustumCulled?: boolean; coneCulling?: boolean; statistics?: boolean;
    indirectArgsBuffer?: BufferResource | null; indirectCountBuffer?: BufferResource | null;
    indirectMaxCommandCount?: number;
  });
  /**
   * Read-only type-guard flag for the `isMeshletMesh` capability check.
   */

  readonly isMeshletMesh: true;
  /**
   * Loaded asset and its native resource state.
   */

  asset: MeshletAsset;
  /**
   * Material assigned to the renderable object.
   */

  material: MeshBasicMaterial | MeshStandardMaterial | HLSLMaterial;
  /**
   * Whether the renderer skips this object when outside the camera frustum.
   */

  frustumCulled: boolean;
  /**
   * Cone culling stored by this object.
   */

  coneCulling: boolean;
  /**
   * Native indirect args buffer GPU resource used by MeshletMesh.
   */

  indirectArgsBuffer: BufferResource | null;
  /**
   * Compiles the shader and pipeline resources required by MeshletMesh.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} [renderer] - Casimir renderer associated with the operation.
   * @returns {Promise<this>}
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer): Promise<this>;
  /**
   * Returns the statistics async for MeshletMesh.
   * @param {NativeGpuDevice} [device] - Native Casimir GPU device that owns and executes the resource.
   * @returns {Promise<{ surviving: number; total: number }>}
   */
  readStatisticsAsync(device?: NativeGpuDevice): Promise<{ surviving: number; total: number }>;
  /**
   * Releases or resets resources owned by this type.
   * @param {NativeGpuDevice} [device] - Native Casimir GPU device that owns and executes the resource.
   * @returns {this} Returns this instance for method chaining.
   */
  resetStatistics(device?: NativeGpuDevice): this;
  /**
   * Traces a ray through the world and returns the nearest hit.
   * @param {Vector3} origin - Origin used by this call.
   * @param {Vector3} direction - Normalized direction in world coordinates.
   * @param {number} [near] - Near clipping-plane distance in world units.
   * @param {number} [far] - Far clipping-plane distance in world units.
   * @returns {{ distance: number; point: Vector3; faceIndex: number; barycentrics: number[]; } | null} Returns the { distance: number; point: Vector3; faceIndex: number; barycentrics: number[]; } value, or null when unavailable.
   */
  castRay(origin: Vector3, direction: Vector3, near?: number, far?: number): {
    distance: number; point: Vector3; faceIndex: number; barycentrics: number[];
  } | null;
  /**
   * Releases native resources held by this MeshletMesh.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Value returned by this operation.
 */

export interface AccelerationSceneRecord {
  /**
   * Selected state of `tlas`.
   */

  tlas: TlasResource | null;
  /**
   * Zero-based srv index used by AccelerationSceneRecord.
   */

  srvIndex: number;
  /**
   * Numeric setting or measurement for `mapping`.
   */

  mapping: Map<number, { object: Mesh | MeshletMesh; instanceIndex: number; blas: BufferResource }>;
}
/**
 * Manages DXR 1.1 bottom-level geometry and top-level scene acceleration structures.
 */

export class AccelerationStructureManager {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {GpuResourceCache} cache - Native cache GPU resource used by this operation.
   */
  constructor(device: NativeGpuDevice, cache: GpuResourceCache);
  /**
   * Numeric setting or measurement for `stats`.
   */

  readonly stats: {
    createBLAS: number; updateBLAS: number; createTLAS: number; updateTLAS: number;
    blasResources: number; tlasResources: number;
  };
  /**
   * Configures automatic full-scene traversal (`'auto'`) or explicit dirty-only updates (`'manual'`).
   * @param {'auto' | 'manual'} mode - Update scheduling mode.
   * @returns {this}
   */
  setUpdateMode(mode: 'auto' | 'manual'): this;
  /**
   * Enables or disables routing dynamic BLAS/TLAS updates onto the Async Compute Queue when an encoder is provided.
   * @param {boolean} enabled - Whether ensure() defaults to the Async Compute Queue.
   * @returns {this}
   */
  setAsyncBuild(enabled: boolean): this;
  /**
   * Marks one ray-traced object dirty so its BLAS and transform refresh on the next frame.
   * @param {Object3D} object - Scene object to refresh.
   * @returns {this}
   */
  markDirty(object: Object3D): this;
  /**
   * Marks scene ray-tracing membership dirty so the next `ensure()` rebuilds the visible instance list.
   * @param {Scene | null} [scene] - Optional specific scene, or null for all tracked scenes.
   * @returns {this}
   */
  markStructureDirty(scene?: Scene | null): this;
  /**
   * Creates the required resource when it is not already present.
   * @param {Scene} scene - Root scene graph to render.
   * @param {BinaryCommandEncoder | { encoder?: BinaryCommandEncoder; queue?: 'direct' | 'compute' }} [options] - Native tuning and limit overrides applied to the call.
   * @returns {AccelerationSceneRecord | null} Returns the AccelerationSceneRecord value, or null when unavailable.
   */
  ensure(scene: Scene, options?: BinaryCommandEncoder | { encoder?: BinaryCommandEncoder; queue?: 'direct' | 'compute' }): AccelerationSceneRecord | null;
  /**
   * Returns the instance for AccelerationStructureManager.
   * @param {Scene} scene - Root scene graph to render.
   * @param {number} instanceId - Instance id used by this call.
   * @returns {{ object: Mesh | MeshletMesh; instanceIndex: number } | null} Returns the { object: Mesh | MeshletMesh; instanceIndex: number } value, or null when unavailable.
   */
  resolveInstance(scene: Scene, instanceId: number): { object: Mesh | MeshletMesh; instanceIndex: number } | null;
  /**
   * Returns the current value from AccelerationStructureManager.
   * @param {Scene} scene - Root scene graph to render.
   * @returns {AccelerationSceneRecord | null} Returns the AccelerationSceneRecord value, or null when unavailable.
   */
  get(scene: Scene): AccelerationSceneRecord | null;
  /**
   * Releases native resources held by this AccelerationStructureManager.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Configuration values accepted by ray tracing pass.
 */

export interface RayTracingPassOptions {
  /**
   * Stable identifier.
   */

  id?: string;
  /**
   * Name used to identify this object in diagnostics.
   */

  name?: string;
  /**
   * Mode selected for this operation.
   */

  mode?: 'rtpso' | 'rayquery';
  /**
   * Whether this pass or operation is assigned to the asynchronous compute queue.
   */

  asyncCompute?: boolean;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width?: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height?: number;
  /**
   * Text identifier or label for `hlslSource`.
   */

  hlslSource?: string;
  /**
   * Text identifier or label for `rayGenEntry`.
   */

  rayGenEntry?: string;
  /**
   * Text identifier or label for `missEntry`.
   */

  missEntry?: string;
  /**
   * Text identifier or label for `closestHitEntry`.
   */

  closestHitEntry?: string;
  /**
   * Shader entry-point name compiled for this stage.
   */

  entryPoint?: string;
  /**
   * Output resource or value.
   */

  output?: Texture | StorageBuffer | TextureResource | BufferResource | null;
  /**
   * Packed shader constants uploaded for the dispatch or draw.
   */

  constants?: number[] | null;
}
/**
 * DXR 1.1 ray-tracing pass using ray-tracing pipeline state objects or inline RayQuery.
 */

export class RayTracingPass {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {RayTracingPassOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: RayTracingPassOptions);
  /**
   * Read-only type-guard flag for the `isRayTracingPass` capability check.
   */

  readonly isRayTracingPass: true;
  /**
   * Stable identifier.
   */

  readonly id: string;
  /**
   * Name used to identify this object in diagnostics.
   */

  readonly name: string;
  /**
   * Mode selected for this operation.
   */

  readonly mode: 'rtpso' | 'rayquery';
  /**
   * Whether this pass or operation is assigned to the asynchronous compute queue.
   */

  readonly asyncCompute: boolean;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  readonly width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  readonly height: number;
  /**
   * Output resource or value.
   */

  output: Texture | TextureResource | null;
  /**
   * Compiles the shader and pipeline resources required by RayTracingPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer | GpuResourceCache} [renderer] - Casimir renderer associated with the operation.
   * @returns {Promise<CompiledRayTracingPass>}
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer | GpuResourceCache): Promise<CompiledRayTracingPass>;
  /**
   * Encodes this pass into the command stream through RayTracingPass.
   * @param {BinaryCommandEncoder | CommandEncoderLike} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} [context] - Canvas context selector used to create or replace the drawing context.
   * @returns {this} Returns this instance for method chaining.
   */
  record(encoder: BinaryCommandEncoder | CommandEncoderLike, context?: PassRecordContext): this;
  /**
   * Releases native resources held by this RayTracingPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Displays a ray-tracing pass output in an inset viewport of a frame target.
 */

export class RayTracingBlitPass {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {RayTracingPass} tracingPass - Tracing pass used by this call.
   * @param {TextureResource} frameTarget - Native frame target GPU resource used by this operation.
   * @param {{ id?: string; name?: string; targetWidth?: number; targetHeight?: number; margin?: number; }} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(tracingPass: RayTracingPass, frameTarget: TextureResource, options?: {
    id?: string; name?: string; targetWidth?: number; targetHeight?: number; margin?: number;
  });
  /**
   * Read-only type-guard flag for the `isRayTracingBlitPass` capability check.
   */

  readonly isRayTracingBlitPass: true;
  /**
   * Stable identifier.
   */

  readonly id: string;
  /**
   * Name used to identify this object in diagnostics.
   */

  readonly name: string;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  readonly width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  readonly height: number;
  /**
   * Numeric setting or measurement for `margin`.
   */

  readonly margin: number;
  /**
   * Compiles the shader and pipeline resources required by RayTracingBlitPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {Promise<CompiledRayTracingBlit>}
   */
  compile(device: NativeGpuDevice): Promise<CompiledRayTracingBlit>;
  /**
   * Encodes this pass into the command stream through RayTracingBlitPass.
   * @param {BinaryCommandEncoder | CommandEncoderLike} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} [context] - Canvas context selector used to create or replace the drawing context.
   * @returns {this} Returns this instance for method chaining.
   */
  record(encoder: BinaryCommandEncoder | CommandEncoderLike, context?: PassRecordContext): this;
  /**
   * Releases native resources held by this RayTracingBlitPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
/**
 * Distance along the ray from its origin to the intersection.
 */

export interface GpuRayHit {
  /**
   * Distance along the ray from its origin to the intersection.
   */

  distance: number;
  /**
   * Position in the coordinate system named by the property.
   */

  point: Vector3;
  /**
   * Selected state of `object`.
   */

  object: Mesh | MeshletMesh;
  /**
   * Stable application identifier for this acceleration-structure instance.
   */

  instanceId: number;
  /**
   * Zero-based face index used by GpuRayHit.
   */

  faceIndex: number;
  /**
   * Numeric setting or measurement for `barycentrics`.
   */

  barycentrics: number[];
  /**
   * Zero-based ray index used by GpuRayHit.
   */

  rayIndex: number;
}
/**
 * GPU ray-query tool for scene picking, using hardware DXR 1.1 RayQuery support.
 */

export class GpuRaycaster {
  /**
   * Creates a GpuRaycaster with default values.
   */
  constructor();
  /**
   * Read-only type-guard flag for the `isGpuRaycaster` capability check.
   */

  readonly isGpuRaycaster: true;
  /**
   * Start point of the ray or coordinate frame.
   */

  origin: Vector3;
  /**
   * Normalized direction in the active coordinate system.
   */

  direction: Vector3;
  /**
   * Near clipping distance in scene units.
   */

  near: number;
  /**
   * Far clipping distance in scene units.
   */

  far: number;
  /**
   * Numeric setting or measurement for `layers`.
   */

  layers: { mask: number };
  /**
   * Bit mask controlling which instances participate.
   */

  mask: number;
  /**
   * Numeric setting or measurement for `lastGpuHits`.
   */

  lastGpuHits: Array<{
    hit: number; instanceId: number; primitiveIndex: number; distance: number;
    barycentrics: [number, number];
  }>;
  /**
   * Sets the value represented by GpuRaycaster.
   * @param {Vector3} origin - Origin used by this call.
   * @param {Vector3} direction - Normalized direction in world coordinates.
   * @returns {this} Returns this instance for method chaining.
   */
  set(origin: Vector3, direction: Vector3): this;
  /**
   * Configures the ray origin and direction for the supplied camera and pointer coordinates.
   * @param {{ x: number; y: number }} ndc - Normalized device coordinates in x and y order.
   * @param {Camera} camera - Camera supplying view and projection state.
   * @returns {this} Returns this instance for method chaining.
   */
  setFromCamera(ndc: { x: number; y: number }, camera: Camera): this;
  /**
   * Computes intersect scene async results for GpuRaycaster.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @param {Scene} scene - Root scene graph to render.
   * @returns {Promise<GpuRayHit | null>}
   */
  intersectSceneAsync(renderer: NativeRenderer, scene: Scene): Promise<GpuRayHit | null>;
  /**
   * Computes intersect rays async results for GpuRaycaster.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @param {Scene} scene - Root scene graph to render.
   * @param {{ origin: Vector3; direction: Vector3; near?: number; far?: number; }[]} rays - Ray descriptions with world-space origins, directions, and optional distance limits.
   * @returns {Promise<GpuRayHit[]>}
   */
  intersectRaysAsync(renderer: NativeRenderer, scene: Scene, rays: {
    origin: Vector3; direction: Vector3; near?: number; far?: number;
  }[]): Promise<GpuRayHit[]>;
  /**
   * Releases native resources held by this GpuRaycaster.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}

/** Configuration options accepted by EmissiveLightTable. */
export interface EmissiveLightTableOptions {
  /** Maximum number of world-space emissive triangles stored in the alias table. */
  maxTriangles?: number;
  /** Minimum triangle surface area included in the table. */
  minTriangleArea?: number;
}

/** Snapshot returned after synchronizing an EmissiveLightTable with a scene. */
export interface EmissiveLightTableSnapshot {
  /** Backing GPU structured buffer containing header + triangle records, or null when empty. */
  buffer: BufferResource | null;
  /** Bindless SRV descriptor index of the self-describing alias table (0 when empty). */
  srvIndex: number;
  /** Number of active emissive triangles in the table. */
  triangleCount: number;
  /** Sum of radiant flux across all emissive triangles. */
  totalFlux: number;
  /** FNV-1a scene signature of the uploaded table. */
  signature: number;
}

/**
 * Builds a Vose/Walker alias table over positive weights in O(N) time.
 * @param {ArrayLike<number>} weights - Positive per-entry weights.
 * @returns {{ prob: Float32Array; alias: Uint32Array; totalWeight: number }} Alias probability, redirect indices, and total weight.
 */
export declare function buildWalkerAliasTable(weights: ArrayLike<number>): {
  prob: Float32Array;
  alias: Uint32Array;
  totalWeight: number;
};

/**
 * Atomic GPU-resident Walker alias table of world-space emissive triangles for O(1) NEE light sampling.
 */
export declare class EmissiveLightTable {
  /** Owning native GPU device. */
  readonly device: NativeGpuDevice;
  /** Maximum triangles tracked by this table. */
  maxTriangles: number;
  /** Minimum triangle area threshold. */
  minTriangleArea: number;
  /** Backing GPU structured buffer, or null when empty. */
  buffer: BufferResource | null;
  /** Bindless SRV descriptor index (0 when empty). */
  srvIndex: number;
  /** Number of active emissive triangles. */
  triangleCount: number;
  /** Sum of radiant flux across all emissive triangles. */
  totalFlux: number;
  /** Last uploaded scene signature. */
  signature: number;
  /**
   * Creates an emissive triangle alias table.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {EmissiveLightTableOptions} [options] - Triangle cap and area threshold options.
   */
  constructor(device: NativeGpuDevice, options?: EmissiveLightTableOptions);
  /**
   * Scans visible emissive meshes in a scene, builds a flux-weighted Walker alias table,
   * and uploads it when geometry, transforms, or emissive parameters change.
   * @param {Scene | Object3D} scene - Scene hierarchy to scan.
   * @returns {EmissiveLightTableSnapshot}
   */
  sync(scene: Scene | Object3D): EmissiveLightTableSnapshot;
  /**
   * Destroys the GPU buffer backing the emissive alias table.
   */
  dispose(): void;
}

/**
 * Shared HLSL SM 6.6 light-sampling library exposing scalar proxy BSDF weights,
 * Streaming RIS, Walker alias sampling, Power-Heuristic MIS, and WorldLightGrid queries.
 */
export declare const RT_LIGHT_SAMPLING_HLSL: string;
