import type { NativeGpuDevice, RecorderStats } from '@casimir-gpu/gpu';
import type { Camera, Scene } from '@casimir-gpu/three';

/** Physics service advanced before each exported frame is rendered. */
export interface OfflineExporterPhysics {
  /** Advances simulation by a fixed frame interval in seconds. */
  step(deltaSeconds: number, collisionSteps?: number): void;
  /** Copies simulated transforms to scene objects when supported. */
  syncTransforms?(): void;
}

/**
 * Structured native record returned or accepted by this facade.
 */

export interface OfflineAudioTrack {
  /**
   * Text identifier or label for `uri`.
   */

  uri?: string;
  /**
   * Standard relative or HTTP(S) WAV/MP3 URL.
   */

  assetUri?: string;
  /**
   * Optional in-memory PCM samples (`Float32Array`, channel array, or `AudioBuffer`-like) encoded as WAV.
   */

  pcm?: Float32Array | readonly Float32Array[] | { readonly numberOfChannels: number; readonly sampleRate: number; readonly length: number; getChannelData(channel: number): Float32Array };
  /**
   * Sample rate in Hz for in-memory `pcm` audio tracks (defaults to 48000).
   */

  sampleRate?: number;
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
 * Structured native record returned or accepted by this facade.
 */

export interface OfflineExportStep {
  /**
   * Zero-based frame index used by OfflineExportStep.
   */

  readonly frameIndex: number;
  /**
   * Timeline position in seconds.
   */

  readonly timeSec: number;
  /**
   * Numeric setting or measurement for `dt`.
   */

  readonly dt: number;
  /**
   * Number of frames written successfully to the output.
   */

  readonly recordedFrames: number;
}

/**
 * Value returned by this operation.
 */

export interface OfflineExportResult extends RecorderStats {
  /**
   * Sanitized managed export filename.
   */

  readonly fileName: string;
  /**
   * Compatibility alias of `fileName`.
   */

  readonly outputPath: string;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  readonly width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  readonly height: number;
  /**
   * Frame rate in frames per second.
   */

  readonly fps: number;
  /**
   * Selected state of `codec`.
   */

  readonly codec: 'h264' | 'hevc' | 'hevc-10bit' | 'av1' | 'av1-10';
  /**
   * Total number of frames requested for the export or measurement.
   */

  readonly totalFrames: number;
  /**
   * Frames rendered before recorded output begins.
   */

  readonly warmupFrames: number;
  /**
   * Number of frames written successfully to the output.
   */

  readonly recordedFrames: number;
  /**
   * Number of audio track values represented by OfflineExportResult.
   */

  readonly audioTrackCount: number;
  /**
   * elapsed wall time in milliseconds.
   */

  readonly elapsedWallMs: number;
  /**
   * Numeric setting or measurement for `effectiveExportFps`.
   */

  readonly effectiveExportFps: number;
  /**
   * Number of page animation callbacks suppressed while exporting.
   */

  readonly rafCallbacksSuppressed: number;
  /**
   * Whether the progress overlay was displayed during export.
   */

  readonly overlayShown: boolean;
  /**
   * Whether the user cancelled the active operation.
   */

  readonly cancelled: boolean;
  /**
   * Counters reported by the hardware recorder.
   */

  readonly recorderStats: RecorderStats;
  /**
   * Numeric setting or measurement for `gpuError`.
   */

  readonly gpuError: { readonly seq: number; readonly message?: string };
}

/**
 * Configuration values accepted by offline exporter.
 */

export interface OfflineExporterOptions {
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width?: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height?: number;
  /**
   * Frame rate in frames per second.
   */

  fps?: number;
  /**
   * Selected state of `codec`.
   */

  codec?: 'h264' | 'hevc' | 'hevc-10bit' | 'hevc10' | 'hdr10' | 'av1' | 'av1-10';
  /**
   * Optional transfer function for 10-bit exports: `'sdr'` (default) or `'pq'` (HDR10 ST.2084 + BT.2020).
   */

  hdrTransfer?: 'sdr' | 'pq';
  /**
   * Optional custom frame-render callback decoupling recording from `NativeRenderer.render`.
   */

  renderFrame?: (step: { frameIndex: number; timeSec: number; dt: number; isWarmup: boolean }) => boolean | void;
  /**
   * Optional explicit GPU color texture or getter supplying the texture recorded each frame.
   */

  recordTarget?: { readonly handle: number } | (() => { readonly handle: number } | null);
  /**
   * Numeric setting or measurement for `bitrateMbps`.
   */

  bitrateMbps?: number;
  /**
   * Sanitized single-segment MP4 or MKV filename.
   */

  fileName?: string;
  /**
   * Compatibility alias of `fileName`.
   */

  outputPath?: string;
  /**
   * Text identifier or label for `outputUri`.
   */

  outputUri?: string;
  /**
   * Frames rendered before recorded output begins.
   */

  warmupFrames?: number;
  /**
   * Ordered entries exposed through `audioTracks`.
   */

  audioTracks?: readonly OfflineAudioTrack[];
  /**
   * Audio stream mixed into the exported recording.
   */

  audioTrack?: OfflineAudioTrack;
  /**
   * Physics world that advances bodies and reports contacts.
   */

  physicsWorld?: OfflineExporterPhysics;
  /**
   * On step stored by this object.
   */

  onStep?: (step: {
    frameIndex: number;
    timeSec: number;
    dt: number;
    isWarmup: boolean;
  }) => void;
  /**
   * Native GPU resource associated with this object.
   */

  gpu?: NativeGpuDevice;
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  device?: NativeGpuDevice;
  /**
   * Text identifier or label for `overlayTitle`.
   */

  overlayTitle?: string;
  /**
   * Show progress overlay stored by this object.
   */

  showProgressOverlay?: boolean;
  /**
   * Pause page raf stored by this object.
   */

  pausePageRaf?: boolean;
}

/**
 * Configuration values accepted by offline render range.
 */

export interface OfflineRenderRangeOptions {
  /**
   * Numeric setting or measurement for `frames`.
   */

  frames?: number;
  /**
   * Total number of frames requested for the export or measurement.
   */

  totalFrames?: number;
  /**
   * Duration in seconds.
   */

  durationSec?: number;
  /**
   * Numeric setting or measurement for `onProgress`.
   */

  onProgress?: (progress: {
    completedFrames: number;
    totalFrames: number;
    frameIndex: number;
  }) => void;
}

/**
 * Whether this facade is backed by the native implementation.
 */

export interface OfflineRecordTargetRenderer {
  /**
   * Whether this facade is backed by the native implementation.
   */

  readonly isNative?: boolean;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  readonly width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  readonly height: number;
  /**
   * Device-pixel ratio applied to the renderer drawing buffer.
   */

  readonly pixelRatio?: number;
  /**
   * Scale factor applied to internal render dimensions.
   */

  readonly renderScale?: number;
  /**
   * Sets the pixel ratio represented by this OfflineRecordTargetRenderer.
   * @param {number} ratio - Ratio used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  setPixelRatio?(ratio: number): this;
  /**
   * Sets the size represented by this OfflineRecordTargetRenderer.
   * @param {number} width - Width in the coordinate space used by the owning declaration.
   * @param {number} height - Height in the coordinate space used by the owning declaration.
   * @param {boolean} [updateStyle] - Whether update style is enabled for this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  setSize(width: number, height: number, updateStyle?: boolean): this;
  /**
   * Sets the render scale represented by this OfflineRecordTargetRenderer.
   * @param {number} scale - Scale factors applied on each axis.
   * @returns {this} Returns this instance for method chaining.
   */
  setRenderScale?(scale: number): this;
  /**
   * Sets the simulation time represented by this OfflineRecordTargetRenderer.
   * @param {number} seconds - Duration or time value in seconds.
   * @returns {this} Returns this instance for method chaining.
   */
  setSimulationTime?(seconds: number): this;
  /**
   * Returns the record target represented by this OfflineRecordTargetRenderer.
   * @returns {{ readonly handle: number } | null} Returns the { readonly handle: number } value, or null when unavailable.
   */
  getRecordTarget(): { readonly handle: number } | null;
  /**
   * Records and submits one rendered frame.
   * @param {Scene} scene - Root scene graph to render.
   * @param {Camera} camera - Camera supplying view and projection state.
   * @param {number} [deltaSeconds] - Elapsed time in seconds.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  render(scene: Scene, camera: Camera, deltaSeconds?: number): boolean;
  /**
   * Returns the y for OfflineRecordTargetRenderer.
   * @param {Scene} [scene] - Root scene graph to render.
   * @returns {Promise<boolean>}
   */
  ready?(scene?: Scene): Promise<boolean>;
}

/**
 * Deterministic hardware-video exporter.
 */

export class OfflineExporter {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {OfflineRecordTargetRenderer} renderer - Casimir renderer associated with the operation.
   * @param {Scene} scene - Root scene graph to render.
   * @param {Camera} camera - Camera supplying view and projection state.
   * @param {OfflineExporterOptions} options - Native tuning and limit overrides applied to the call.
   */
  constructor(
    renderer: OfflineRecordTargetRenderer | null,
    scene: Scene | null,
    camera: Camera | null,
    options: OfflineExporterOptions,
  );
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  readonly width: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  readonly height: number;
  /**
   * Frame rate in frames per second.
   */

  readonly fps: number;
  /**
   * Selected state of `codec`.
   */

  readonly codec: 'h264' | 'hevc' | 'hevc-10bit' | 'av1' | 'av1-10';
  /**
   * Sanitized managed export filename.
   */

  readonly fileName: string;
  /**
   * Compatibility alias of `fileName`.
   */

  readonly outputPath: string;
  /**
   * Whether this facade is backed by the native implementation.
   */

  readonly isNative: boolean;
  /**
   * Counters reported by the hardware recorder.
   */

  readonly recorderStats: Readonly<RecorderStats>;
  /**
   * Whether the user cancelled the active operation.
   */

  readonly cancelled: boolean;
  /**
   * Number of page animation callbacks suppressed while exporting.
   */

  readonly rafCallbacksSuppressed: number;
  /**
   * Zero-based frame index used by OfflineExporter.
   */

  frameIndex: number;
  /**
   * Timeline position in seconds.
   */

  timeSec: number;
  /**
   * Number of frames written successfully to the output.
   */

  recordedFrames: number;
  /**
   * Starts the activity or playback loop.
   * @returns {Promise<this>}
   */
  start(): Promise<this>;
  /**
   * Updates frame on OfflineExporter.
   * @param {number} [dt] - Dt used by this call.
   * @returns {OfflineExportStep}
   */
  stepFrame(dt?: number): OfflineExportStep;
  /**
   * Closes command recording and returns the encoded byte stream.
   * @returns {Promise<RecorderStats & { gpuError: { seq: number } }>}
   */
  finish(): Promise<RecorderStats & { gpuError: { seq: number } }>;
  /**
   * Renders the selected range of objects or passes.
   * @param {OfflineRenderRangeOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {Promise<OfflineExportResult>}
   */
  renderRange(options?: OfflineRenderRangeOptions): Promise<OfflineExportResult>;
  /**
   * Aborts an active recording session and restores the renderer and camera state.
   * @returns {Promise<void>}
   */
  cancel(): Promise<void>;
  /**
   * Releases native resources held by this OfflineExporter.
   * @returns {Promise<void>}
   */
  dispose(): Promise<void>;
}

export default OfflineExporter;
