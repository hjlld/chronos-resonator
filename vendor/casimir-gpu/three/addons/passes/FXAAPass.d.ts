import type { BinaryCommandEncoder, NativeGpuDevice  } from '@casimir-gpu/gpu';
import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
/**
 * Configuration values accepted by fxaapass.
 */

export interface FXAAPassOptions {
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
   * Numeric setting or measurement for `contrastThreshold`.
   */

  contrastThreshold?: number;
  /**
   * Numeric setting or measurement for `relativeThreshold`.
   */

  relativeThreshold?: number;
  /**
   * Numeric setting or measurement for `subpixelBlend`.
   */

  subpixelBlend?: number;
  /**
   * Numeric setting or measurement for `edgeThreshold`.
   */

  edgeThreshold?: number; }
/**
 * Spatial FXAA post pass with configurable edge, contrast, and subpixel filtering.
 */

export class FXAAPass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'FXAAPass';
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
   * Creates the native wrapper and prepares its resource bindings.
   * @param {FXAAPassOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: FXAAPassOptions);
  /**
   * Attaches this stage to the render pipeline.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {this} Returns this instance for method chaining.
   */
  attach(renderer: NativeRenderer): this;
  /**
   * Compiles the shader and pipeline resources required by FXAAPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} [renderer] - Casimir renderer associated with the operation.
   * @returns {Promise<void>}
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer): Promise<void>;
  /**
   * Encodes this pass into the command stream through FXAAPass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} context - Canvas context selector used to create or replace the drawing context.
   * @returns {void} Completes without returning a value.
   */
  record(encoder: BinaryCommandEncoder, context: PassRecordContext): void;
  /**
   * Sets the enabled represented by this FXAAPass.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this FXAAPass for method chaining.
   */
  setEnabled(enabled: boolean): this;
  /**
   * Releases native resources held by this FXAAPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
export default FXAAPass;
