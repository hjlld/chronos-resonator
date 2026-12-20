import type { BinaryCommandEncoder, NativeGpuDevice, BufferResource  } from '@casimir-gpu/gpu';
import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
/**
 * Configuration values accepted by auto exposure pass.
 */

export interface AutoExposurePassOptions {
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
   * min exposure bound used by AutoExposurePassOptions.
   */

  minExposure?: number;
  /**
   * max exposure bound used by AutoExposurePassOptions.
   */

  maxExposure?: number;
  /**
   * Exponential rate at which exposure approaches the measured luminance.
   */

  adaptationSpeed?: number;
  /**
   * Packed constant-buffer value associated with this uniform key.
   */

  keyValue?: number;
  /**
   * min log luminance bound used by AutoExposurePassOptions.
   */

  minLogLuminance?: number;
  /**
   * max log luminance bound used by AutoExposurePassOptions.
   */

  maxLogLuminance?: number; }
/**
 * HDR auto-exposure pass using scene luminance histograms and temporal adaptation.
 */

export class AutoExposurePass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'AutoExposurePass';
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
   * Read-only type-guard flag identifying AutoExposurePass instances.
   */

  readonly isAutoExposurePass: true;
  /**
   * Exposure multiplier in scene-referred linear units.
   */

  exposure: number;
  /**
   * Native exposure buffer GPU resource used by AutoExposurePass.
   */

  exposureBuffer: BufferResource | null;
  /**
   * min exposure bound used by AutoExposurePass.
   */

  minExposure: number;
  /**
   * max exposure bound used by AutoExposurePass.
   */

  maxExposure: number;
  /**
   * Exponential rate at which exposure approaches the measured luminance.
   */

  adaptationSpeed: number;
  /**
   * Packed constant-buffer value associated with this uniform key.
   */

  keyValue: number;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {AutoExposurePassOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: AutoExposurePassOptions);
  /**
   * Releases or resets resources owned by this type.
   * @returns {this} Returns this instance for method chaining.
   */
  reset(): this;
  /**
   * Returns the exposure buffer represented by this AutoExposurePass.
   * @returns {BufferResource | null} Returns the BufferResource value, or null when unavailable.
   */
  getExposureBuffer(): BufferResource | null;
  /**
   * Attaches this stage to the render pipeline.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {this} Returns this instance for method chaining.
   */
  attach(renderer: NativeRenderer): this;
  /**
   * Compiles the shader and pipeline resources required by AutoExposurePass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} [renderer] - Casimir renderer associated with the operation.
   * @returns {Promise<void>}
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer): Promise<void>;
  /**
   * Encodes this pass into the command stream through AutoExposurePass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} context - Canvas context selector used to create or replace the drawing context.
   * @returns {void} Completes without returning a value.
   */
  record(encoder: BinaryCommandEncoder, context: PassRecordContext): void;
  /**
   * Sets the enabled represented by this AutoExposurePass.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this AutoExposurePass for method chaining.
   */
  setEnabled(enabled: boolean): this;
  /**
   * Releases native resources held by this AutoExposurePass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
export default AutoExposurePass;
