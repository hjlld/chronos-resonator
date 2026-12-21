import type { BinaryCommandEncoder, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
/**
 * MetalFX upscaler for Apple graphics backends that expose the MetalFX capability.
 */

export class MetalFX {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'MetalFX';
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
   * Casimir renderer associated with the operation.
   */

  renderer: NativeRenderer | null;
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  device: NativeGpuDevice | null;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {{ id?: string; name?: string; enabled?: boolean; device?: NativeGpuDevice }} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: { id?: string; name?: string; enabled?: boolean; device?: NativeGpuDevice });
  /**
   * Tests whether the condition represented by supported holds.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {boolean} Returns whether the tested condition holds.
   */
  static isSupported(device: NativeGpuDevice): boolean;
  /**
   * Attaches this stage to the render pipeline.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {this} Returns this instance for method chaining.
   */
  attach(renderer: NativeRenderer, options?: { before?: string }): this;
  /**
   * Compiles the shader and pipeline resources required by MetalFX.
   * @param {NativeGpuDevice} [device] - Native Casimir GPU device that owns and executes the resource.
   * @returns {void} Completes without returning a value.
   */
  compile(device?: NativeGpuDevice): void;
  /**
   * Encodes this pass into the command stream through MetalFX.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} context - Canvas context selector used to create or replace the drawing context.
   * @returns {void} Completes without returning a value.
   */
  record(encoder: BinaryCommandEncoder, context: PassRecordContext): void;
  /**
   * Releases native resources held by this MetalFX.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
export default MetalFX;
