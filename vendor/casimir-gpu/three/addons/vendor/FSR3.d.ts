import type { BinaryCommandEncoder, NativeGpuDevice  } from '@casimir-gpu/gpu';
import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
/**
 * Type used for fsr3 mode values in the Casimir SDK.
 */

export type FSR3Mode = 'native-aa' | 'quality' | 'balanced' | 'performance';
/**
 * Configuration values accepted by fsr3.
 */

export interface FSR3Options {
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

mode?: FSR3Mode;
/**
 * Sharpening strength in the reconstruction filter range.
 */

sharpness?: number; }
/**
 * Installed FSR upscaling version string.
 */

export interface FSR3Versions {
/**
 * Installed FSR upscaling version string.
 */

upscaleVersion: string;
/**
 * Installed FSR frame-generation version string.
 */

frameGenVersion: string;
/**
 * Whether the adapter and driver expose frame-generation support.
 */

frameGenSupported: boolean; }
/**
 * FSR 3 temporal upscaler for supported AMD and compatible graphics adapters.
 */

export class FSR3 {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'FSR3';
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

  mode: FSR3Mode;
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
   * @param {FSR3Options} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: FSR3Options);
  /**
   * Tests whether the condition represented by supported holds.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {boolean} Returns whether the tested condition holds.
   */
  static isSupported(device: NativeGpuDevice): boolean;
  /**
   * Returns the supported versions represented by this FSR3.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {FSR3Versions}
   */
  static getSupportedVersions(device: NativeGpuDevice): FSR3Versions;
  /**
   * Attaches this stage to the render pipeline.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {this} Returns this instance for method chaining.
   */
  attach(renderer: NativeRenderer, options?: { before?: string }): this;
  /**
   * Sets the enabled represented by this FSR3.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this FSR3 for method chaining.
   */
  setEnabled(enabled: boolean): this;
  /**
   * Sets the mode represented by this FSR3.
   * @param {FSR3Mode} mode - Mode selected for this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  setMode(mode: FSR3Mode): this;
  /**
   * Compiles the shader and pipeline resources required by FSR3.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} [renderer] - Casimir renderer associated with the operation.
   * @returns {void} Completes without returning a value.
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer): void;
  /**
   * Encodes this pass into the command stream through FSR3.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} context - Canvas context selector used to create or replace the drawing context.
   * @returns {void} Completes without returning a value.
   */
  record(encoder: BinaryCommandEncoder, context: PassRecordContext): void;
  /**
   * Releases native resources held by this FSR3.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
export default FSR3;
