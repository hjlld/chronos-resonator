import type { BinaryCommandEncoder, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
/**
 * Depth-of-field post pass with camera focus distance, focal length, aperture, and blur limits.
 */

export class DepthOfFieldPass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'DepthOfFieldPass';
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
   * Whether the renderer requires the gbuffer input.
   */

  readonly needsGBuffer: true;
  /**
   * Numeric setting or measurement for `focusDistance`.
   */

  focusDistance: number;
  /**
   * Numeric setting or measurement for `focalLength`.
   */

  focalLength: number;
  /**
   * Numeric setting or measurement for `fStop`.
   */

  fStop: number;
  /**
   * max blur bound used by DepthOfFieldPass.
   */

  maxBlur: number;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {{ id?: string; name?: string; enabled?: boolean; focusDistance?: number; focalLength?: number; fStop?: number; maxBlur?: number }} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: { id?: string; name?: string; enabled?: boolean; focusDistance?: number;
    focalLength?: number; fStop?: number; maxBlur?: number });
  /**
   * Attaches this stage to the render pipeline.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {this} Returns this instance for method chaining.
   */
  attach(renderer: NativeRenderer): this;
  /**
   * Compiles the shader and pipeline resources required by DepthOfFieldPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} [renderer] - Casimir renderer associated with the operation.
   * @returns {Promise<void>}
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer): Promise<void>;
  /**
   * Encodes this pass into the command stream through DepthOfFieldPass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} context - Canvas context selector used to create or replace the drawing context.
   * @returns {void} Completes without returning a value.
   */
  record(encoder: BinaryCommandEncoder, context: PassRecordContext): void;
  /**
   * Sets the enabled represented by this DepthOfFieldPass.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this DepthOfFieldPass for method chaining.
   */
  setEnabled(enabled: boolean): this;
  /**
   * Releases native resources held by this DepthOfFieldPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
export default DepthOfFieldPass;
