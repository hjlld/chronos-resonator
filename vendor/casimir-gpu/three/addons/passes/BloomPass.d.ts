import type { BinaryCommandEncoder, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
import type { TransientTexturePoolStats } from '@casimir-gpu/three/addons/passes/TransientTexturePool';
/**
 * HDR bloom pass built from threshold, downsample, upsample, and combine stages.
 */

export class BloomPass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'BloomPass';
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
   * Numeric setting or measurement for `threshold`.
   */

  threshold: number;
  /**
   * Numeric setting or measurement for `strength`.
   */

  strength: number;
  /**
   * Radius in scene units.
   */

  radius: number;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {{ id?: string; name?: string; enabled?: boolean; threshold?: number; strength?: number; radius?: number; dependencies?: string[] }} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: { id?: string; name?: string; enabled?: boolean;
    threshold?: number; strength?: number; radius?: number; dependencies?: string[] });
  /**
   * Attaches this stage to the render pipeline.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @param {{ before?: string }} [options] - Optional insertion target for sequential post chaining.
   * @returns {this} Returns this instance for method chaining.
   */
  attach(renderer: NativeRenderer, options?: { before?: string }): this;
  /**
   * Compiles the shader and pipeline resources required by BloomPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} [renderer] - Casimir renderer associated with the operation.
   * @returns {Promise<void>}
   */
  compile(device: NativeGpuDevice, renderer?: NativeRenderer): Promise<void>;
  /**
   * Encodes this pass into the command stream through BloomPass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} context - Canvas context selector used to create or replace the drawing context.
   * @returns {void} Completes without returning a value.
   */
  record(encoder: BinaryCommandEncoder, context: PassRecordContext): void;
  /**
   * Sets the enabled represented by this BloomPass.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this BloomPass for method chaining.
   */
  setEnabled(enabled: boolean): this;
  /**
   * Returns the stats represented by this BloomPass.
   * @returns {TransientTexturePoolStats}
   */
  getStats(): TransientTexturePoolStats;
  /**
   * Releases native resources held by this BloomPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
export default BloomPass;
