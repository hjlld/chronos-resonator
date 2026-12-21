/** Flat scalar metadata accepted by the Casimir Browser host bridge. */
export type RuntimeMetadataValue = string | number | boolean | null;

/** Quality tiers accepted by the native graphics settings validator. */
export type GraphicsQuality = 'low' | 'medium' | 'med' | 'high';

/** Graphics presets accepted by Casimir Browser. */
export type GraphicsPreset = 'native' | 'low' | 'medium' | 'high' | 'custom';

/** Spatial reconstruction modes accepted by Casimir Browser. */
export type GraphicsUpscaler = 'fsr' | 'dlss' | 'off';

/** Denoiser modes accepted by Casimir Browser. */
export type GraphicsDenoiser = 'auto' | 'atrous' | 'dlss_rr' | 'off';

/** NVIDIA Reflex modes accepted by Casimir Browser. */
export type GraphicsReflex = 'on' | 'boost' | 'off';

/** Frame-generation modes accepted by Casimir Browser. */
export type GraphicsFrameGeneration = 'fsr31' | 'fsr' | 'dlssg' | 'off';

/** Ambient-occlusion modes accepted by Casimir Browser. */
export type GraphicsAmbientOcclusion = 'off' | 'gtao' | 'dxr';

/** Global-illumination modes accepted by Casimir Browser. */
export type GraphicsGlobalIllumination = 'off' | 'ssgi' | 'dxr';

/** Reflection modes accepted by Casimir Browser. */
export type GraphicsReflections = 'off' | 'ssr' | 'dxr';

/** Temporal filtering modes accepted by Casimir Browser. */
export type GraphicsTemporal = 'auto' | 'off' | 'on';

/** DLSS ray-reconstruction modes accepted by Casimir Browser. */
export type GraphicsRayReconstruction = 'dlaa' | 'quality' | 'balanced' | 'off';

/** Complete graphics settings returned by the native host. */
export interface GraphicsSettings {
  /** Quality preset. */
  preset: GraphicsPreset;
  /** Spatial upscaler. */
  upscaler: GraphicsUpscaler;
  /** Internal resolution divided by display resolution. */
  renderScale: number;
  /** Reconstruction sharpening strength. */
  sharpness: number;
  /** Denoiser selection. */
  denoiser: GraphicsDenoiser;
  /** Reflex latency mode. */
  reflex: GraphicsReflex;
  /** Frame-generation mode. */
  frameGen: GraphicsFrameGeneration;
  /** Ambient-occlusion mode. */
  ao: GraphicsAmbientOcclusion;
  /** Ambient-occlusion quality tier. */
  aoQuality: GraphicsQuality;
  /** Ambient-occlusion intensity multiplier. */
  aoIntensity: number;
  /** Global-illumination mode. */
  gi: GraphicsGlobalIllumination;
  /** Global-illumination quality tier. */
  giQuality: GraphicsQuality;
  /** Global-illumination intensity multiplier. */
  giIntensity: number;
  /** Reflection mode. */
  reflections: GraphicsReflections;
  /** Reflection quality tier. */
  reflQuality: GraphicsQuality;
  /** Reflection intensity multiplier. */
  reflIntensity: number;
  /** Temporal filtering mode. */
  temporal: GraphicsTemporal;
  /** Whether tone mapping is enabled. */
  tonemap: boolean;
  /** Exposure multiplier. */
  exposure: number;
  /** Contrast multiplier. */
  contrast: number;
  /** Saturation multiplier. */
  saturation: number;
  /** Lower automatic-exposure guard. */
  highlightGuardLow: number;
  /** Upper automatic-exposure guard. */
  highlightGuardHigh: number;
  /** Whether automatic quality tuning is enabled. */
  autoTune: boolean;
  /** Whether progressive path tracing is enabled. */
  pathTracing: boolean;
  /** Ray-reconstruction mode. */
  dlssRr: GraphicsRayReconstruction;
  /** Whether DXR reflections are enabled. */
  dxrReflections: boolean;
  /** Whether DXR shadows are enabled. */
  dxrShadows: boolean;
  /** Whether ReSTIR global illumination is enabled. */
  restirGi: boolean;
  /** Whether ray-traced ambient occlusion is enabled. */
  rtao: boolean;
  /** Whether volumetric effects are enabled. */
  volumetric: boolean;
  /** Whether additional bloom is enabled. */
  extraBloom: boolean;
  /** Whether super resolution is enabled. */
  superResolution: boolean;
  /** Whether DLSS ray reconstruction is enabled. */
  dlssRrEnabled: boolean;
}

/** Partial settings patch accepted by the host validator. */
export type GraphicsSettingsPatch = Partial<GraphicsSettings>;

/** Capabilities reported by Casimir Browser for the active adapter. */
export interface RuntimeCapabilities {
  /** Rendering backend. */
  readonly backend: 'd3d12';
  /** Capability probe completion state. */
  readonly probeState: number;
  /** PCI vendor identifier. */
  readonly vendorId: number;
  /** DXR 1.1 availability. */
  readonly dxr11: boolean;
  /** Native progressive path-tracing availability. */
  readonly pathTracing: boolean;
  /** DLSS super-resolution availability. */
  readonly dlssSr: boolean;
  /** DLSS ray-reconstruction availability. */
  readonly dlssRR: boolean;
  /** Loaded DLSS ray-reconstruction version. */
  readonly dlssRrVersion: string;
  /** Whether ray reconstruction was evaluated. */
  readonly dlssRrEvaluated: boolean;
  /** Last native ray-reconstruction diagnostic. */
  readonly dlssRrLastError: string;
  /** FSR 3.1 availability. */
  readonly fsr31: boolean;
  /** FSR frame-generation availability. */
  readonly fsr31FrameGen: boolean;
  /** DLSS frame-generation availability. */
  readonly dlssFrameGeneration: boolean;
  /** Reflex availability. */
  readonly reflex: boolean;
  /** Automatic quality tuning availability. */
  readonly aiAutoTune: boolean;
  /** Native GPU tier-one availability. */
  readonly nativeGpuTier1: boolean;
  /** Hardware encoding availability. */
  readonly nvenc: boolean;
  /** DirectStorage availability. */
  readonly directStorage: boolean;
  /** Authorized virtual-mount support. */
  readonly virtualMounts: boolean;
}

/** Result of requesting access to an asset mount. */
export interface MountResult {
  /** Whether the host accepted the request. */
  readonly ok: boolean;
  /** Whether the origin is authorized. */
  readonly authorized: boolean;
  /** Mount identifier when available. */
  readonly mountId?: string;
  /** Native diagnostic text when available. */
  readonly message?: string;
}

/** One asset origin exposed by the host. */
export interface MountedAsset {
  /** Stable mount identifier. */
  readonly id: string;
  /** Display label. */
  readonly label?: string;
  /** Authorized origin or virtual path prefix. */
  readonly origin?: string;
}

/** Graphics settings operations. */
export interface GraphicsClient {
  /** Returns the latest host settings, or null outside a native host. */
  get(): GraphicsSettings | null;
  /** Validates and applies a partial settings patch. */
  set(settings: GraphicsSettingsPatch): boolean;
}

/** Authorized mount operations. */
export interface MountsClient {
  /** Lists mounts visible to the current origin. */
  list(): Promise<readonly MountedAsset[]>;
  /** Requests access to one mount. */
  requestMount(mountId: string): Promise<MountResult>;
}

/** Host telemetry operations. */
export interface TelemetryClient {
  /** Returns flat telemetry values, or null when unavailable. */
  getStats(): Readonly<Record<string, RuntimeMetadataValue>> | null;
}

/** Pass state retained in a renderer health snapshot. */
export interface RuntimePassStatus {
  /** Stable pass identifier. */
  readonly id?: string;
  /** Diagnostic display name. */
  readonly name?: string;
  /** Whether the pass executed in the recorded frame. */
  readonly executed?: boolean;
  /** Whether the pass is enabled. */
  readonly enabled?: boolean;
  /** Inclusive GPU duration in milliseconds, or null when unavailable. */
  readonly gpuTimeMs?: number | null;
  /** Explanation for a skipped pass. */
  readonly skippedReason?: string | null;
}

/** Vendor feature evaluation embedded in runtime health. */
export interface RuntimeVendorStatus {
  /** Whether DLSS super resolution was evaluated. */
  readonly dlssSrEvaluated: boolean;
  /** Whether DLSS ray reconstruction was evaluated. */
  readonly dlssRrEvaluated: boolean;
  /** Whether FSR 3 was evaluated. */
  readonly fsr3Evaluated: boolean;
  /** Whether AMD FidelityFX Frame Generation was evaluated. */
  readonly fsr3FgEvaluated?: boolean;
  /** Whether NVIDIA DLSS Frame Generation was evaluated. */
  readonly dlssgEvaluated?: boolean;
  /** Active Reflex mode identifier. */
  readonly reflexMode: number;
}

/** Renderer inspection data embedded in runtime health. */
export interface RuntimeRenderGraphSnapshot {
  /** Snapshot schema version. */
  readonly schemaVersion?: '2.0.0';
  /** Pass states in execution order. */
  readonly passes?: readonly RuntimePassStatus[];
  /** Vendor evaluation state. */
  readonly vendor?: RuntimeVendorStatus;
  /** Internal render extent in pixels. */
  readonly renderSize?: readonly [number, number];
  /** Presentation extent in pixels. */
  readonly displaySize?: readonly [number, number];
  /** Inspection error text when the snapshot could not be collected. */
  readonly error?: string;
}

/** Renderer interface required for diagnostic binding. */
export interface RuntimeDiagnosticsRenderer {
  /** Returns a JSON-safe render-graph snapshot. */
  inspectRenderGraph(): RuntimeRenderGraphSnapshot;
}

/** Immutable health snapshot published by the host bridge. */
export interface RuntimeHealth {
  /** Snapshot schema version. */
  readonly schemaVersion: '2.0.0';
  /** SDK version string. */
  readonly version: string;
  /** Whether a native host is present. */
  readonly native: boolean;
  /** Monotonic publication revision. */
  readonly revision: number;
  /** Bound renderer snapshot, or null. */
  readonly renderGraph: Readonly<RuntimeRenderGraphSnapshot> | null;
  /** Current graphics settings, or null. */
  readonly settings: GraphicsSettings | null;
  /** Identifiers of passes that executed in the bound snapshot. */
  readonly activePasses: readonly string[];
  /** Vendor status copied from renderer diagnostics. */
  readonly vendorStatus: Readonly<RuntimeVendorStatus> | null;
  /** Additional flat scalar metadata published by the application. */
  readonly [key: string]: RuntimeMetadataValue | Readonly<RuntimeRenderGraphSnapshot> | GraphicsSettings | readonly string[] | Readonly<RuntimeVendorStatus> | null;
}

/** Values accepted when publishing runtime health. */
export interface RuntimeHealthInput {
  /** Renderer to bind, or null to remove the binding. */
  renderer?: RuntimeDiagnosticsRenderer | null;
  /** Settings snapshot to publish. */
  settings?: GraphicsSettings | null;
  /** Additional flat scalar metadata. */
  readonly [key: string]: RuntimeMetadataValue | RuntimeDiagnosticsRenderer | GraphicsSettings | null | undefined;
}

/** Frozen SDK client safe to construct in standard browsers. */
export interface Client {
  /** Whether Casimir Browser provides a native host. */
  readonly isNative: boolean;
  /** Host version, or null outside Casimir Browser. */
  readonly version: string | null;
  /** Adapter capabilities, or null when unavailable. */
  readonly capabilities: RuntimeCapabilities | null;
  /** Graphics setting operations. */
  readonly graphics: GraphicsClient;
  /** Authorized mount operations. */
  readonly mounts: MountsClient;
  /** Host telemetry operations. */
  readonly telemetry: TelemetryClient;
  /** Returns flat host telemetry, or null when unavailable. */
  getStats(): Readonly<Record<string, RuntimeMetadataValue>> | null;
  /** Binds a renderer for health inspection and returns this client. */
  bindRenderer(renderer: RuntimeDiagnosticsRenderer): this;
}

/** Ordered names of every mutable graphics setting. */
export const GRAPHICS_SETTINGS_KEYS: readonly (keyof GraphicsSettings)[];

/** Reports whether the current context exposes the Casimir Browser host bridge. */
export function isCasimirRuntime(): boolean;

/** Creates a frozen client exposing graphics, mounts, telemetry, and renderer binding. */
export function createClient(): Client;

/** Publishes health fields and optionally binds a renderer. */
export function publishRuntimeHealth(input?: RuntimeHealthInput): RuntimeHealth;

/** Reads and publishes a fresh health snapshot from the current host. */
export function getRuntimeHealth(): RuntimeHealth;

export default createClient;
