import type { NativeGpuDevice } from '@casimir-gpu/gpu';
import type { NativeRenderer } from '@casimir-gpu/three';

/** Host swap-chain frame-generation backends. */
export type FrameGenerationMode = 'off' | 'fsr31' | 'dlssg';

/** Minimal public SDK client surface used by the controller. */
export interface FrameGenerationHostClient {
  /** Reads current host graphics settings. */
  readonly graphics: {
    /** Returns the current settings snapshot. */
    get(): Readonly<Record<string, string | number | boolean | null>> | null;
    /** Applies a partial settings patch. */
    set(settings: Readonly<Record<string, string | number | boolean | null>>): boolean;
  };
  /** Reads flat native telemetry values. */
  readonly telemetry: {
    /** Returns the latest host telemetry snapshot. */
    getStats(): Readonly<Record<string, string | number | boolean | null>> | null;
  };
}

/** Settings and public SDK client used by the decoupled controller. */
export interface FrameGenerationOptions {
  /** Stable controller identifier. */
  id?: string;
  /** Initial host swap-chain backend. */
  mode?: FrameGenerationMode;
  /** Whether enabling frame generation requests Reflex Boost. */
  autoReflex?: boolean;
  /** Public Casimir SDK client that owns graphics and telemetry access. */
  client?: FrameGenerationHostClient;
}

/** Hardware-backed counters reported by the active host backend. */
export interface FrameGenerationStats {
  /** Requested host backend. */
  readonly mode: FrameGenerationMode;
  /** Whether the host presented at least one generated visual. */
  readonly active: boolean;
  /** Whether FidelityFX performed optical-flow frame generation. */
  readonly fsr3FgEvaluated: boolean;
  /** Whether DLSS produced a generated frame. */
  readonly dlssgEvaluated: boolean;
  /** Base rendered frames per second reported by the host hardware counter. */
  readonly renderFps: number;
  /** Final real plus generated presented frames per second. */
  readonly outputFps: number;
  /** Count of GPU-interpolated frames delivered to output. */
  readonly interpolatedFramesPresented: number;
}

/** Controls frame generation independently from super resolution. */
export class FrameGeneration {
  /** Stable controller identifier. */
  readonly id: string;
  /** Current requested backend. */
  mode: FrameGenerationMode;
  /** Whether Reflex Boost is managed automatically. */
  readonly autoReflex: boolean;
  /** Creates a decoupled hardware frame-generation controller. */
  constructor(options?: FrameGenerationOptions);
  /** Lists frame-generation modes supported by an adapter. */
  static supportedModes(device: NativeGpuDevice): FrameGenerationMode[];
  /**
   * Detects hardware support together with compatible host presentation.
   * @param device - Native graphics device.
   * @param client - Public SDK client with host telemetry.
   * @returns Per-backend and aggregate presentation availability.
   */
  static getAvailability(device: NativeGpuDevice, client?: FrameGenerationHostClient): {
    fsr31: boolean;
    dlssg: boolean;
    presentationSupported: boolean;
  };
  /**
   * Reports whether the active canvas can present generated frames.
   * @param device - Native graphics device.
   * @param client - Public SDK client with host telemetry.
   * @returns True for a compatible host swap-chain presentation path.
   */
  static isPresentationSupported(device: NativeGpuDevice, client?: FrameGenerationHostClient): boolean;
  /** Binds a renderer and optional public SDK client. */
  attach(renderer: NativeRenderer | null, client?: FrameGenerationHostClient): this;
  /** Applies a validated host frame-generation mode. */
  setMode(mode: FrameGenerationMode, options?: { reflex?: 'on' | 'boost'; manageReflex?: boolean }): boolean;
  /** Enables the previous mode or turns frame generation off. */
  setEnabled(enabled: boolean, options?: { reflex?: 'on' | 'boost'; manageReflex?: boolean }): boolean;
  /** Reads counters published by the active host swap chain. */
  getStats(): FrameGenerationStats;
  /** Restores the previous settings and releases controller references. */
  dispose(): void;
}
