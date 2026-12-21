import type { BinaryCommandEncoder, NativeGpuDevice  } from '@casimir-gpu/gpu';
import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
/**
 * Type used for dlssmode values in the Casimir SDK.
 */

export type DLSSMode = 'dlaa' | 'quality' | 'balanced' | 'performance';
/**
 * Configuration values accepted by dlss.
 */

export interface DLSSOptions {
/**
 * Stable identifier.
 */

id?: string;
/**
 * Name used to identify this object in diagnostics.
 */

name?: string;
/**
 * Whether the feature is active.
 */

enabled?: boolean;
/**
 * Mode selected for this operation.
 */

mode?: DLSSMode;
  /**
   * Whether DLSS Ray Reconstruction is enabled for this pass.
   */

  rayReconstruction?: boolean;
  /**
   * Sharpening strength in the reconstruction filter range.
   */

  sharpness?: number; }
/**
 * Structured native record returned or accepted by this facade.
 */

export interface DLSSVersions {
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
   * Whether the adapter and driver expose frame-generation support.
   */

  frameGenSupported: boolean; }
/**
 * DLSS upscaler for supported NVIDIA graphics adapters, with optional Ray Reconstruction.
 */

export class DLSS {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'DLSS';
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

  enabled: boolean;
  /**
   * Mode selected for this operation.
   */

  mode: DLSSMode;
  /**
   * Whether DLSS Ray Reconstruction is enabled for this pass.
   */

  rayReconstruction: boolean;
  /**
   * Sharpening strength in the reconstruction filter range.
   */

  sharpness: number;
  /**
   * Whether the renderer requires the gbuffer input.
   */

  readonly needsGBuffer: true;
  /**
   * Casimir renderer associated with the operation.
   */

  renderer: NativeRenderer | null;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {DLSSOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: DLSSOptions);
  /**
   * Tests whether the condition represented by supported holds.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {boolean} Returns whether the tested condition holds.
   */
  static isSupported(device: NativeGpuDevice): boolean;
  /**
   * Advances native NVIDIA provider initialization in concise frames until the
   * capability is resolved or the bounded warmup budget expires.
   * @param {NativeGpuDevice} device - Native Casimir GPU device.
   * @param {{maxFrames?: number, intervalMs?: number}} [options] - Bounded warmup budget.
   * @returns {Promise<boolean>} Whether DLSS is available after warmup.
   */
  static whenReady(device: NativeGpuDevice, options?: {maxFrames?: number, intervalMs?: number}): Promise<boolean>;
  /**
   * Tests whether the condition represented by ray reconstruction supported holds.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {boolean} Returns whether the tested condition holds.
   */
  static isRayReconstructionSupported(device: NativeGpuDevice): boolean;
  /**
   * Returns the supported versions represented by this DLSS.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {DLSSVersions}
   */
  static getSupportedVersions(device: NativeGpuDevice): DLSSVersions;
  /**
   * Attaches this stage to the render pipeline.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {this} Returns this instance for method chaining.
   */
  attach(renderer: NativeRenderer, options?: { before?: string }): this;
  /**
   * Sets the enabled represented by this DLSS.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this DLSS for method chaining.
   */
  setEnabled(enabled: boolean): this;
  /**
   * Sets the mode represented by this DLSS.
   * @param {DLSSMode} mode - Mode selected for this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  setMode(mode: DLSSMode): this;
  /**
   * Sets the ray reconstruction represented by this DLSS.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this DLSS for method chaining.
   */
  setRayReconstruction(enabled: boolean): this;
  /**
   * Compiles the shader and pipeline resources required by DLSS.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} [renderer] - Casimir renderer associated with the operation.
   * @returns {void} Completes without returning a value.
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer): void;
  /**
   * Encodes this pass into the command stream through DLSS.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} context - Canvas context selector used to create or replace the drawing context.
   * @returns {void} Completes without returning a value.
   */
  record(encoder: BinaryCommandEncoder, context: PassRecordContext): void;
  /**
   * Releases native resources held by this DLSS.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
export default DLSS;
