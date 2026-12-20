import type { NativeGpuDevice } from '@casimir-gpu/gpu';
import type { NativeRenderer } from '@casimir-gpu/three';
/**
 * Type used for reflex mode values in the Casimir SDK.
 */

export type ReflexMode = 'off' | 'on' | 'boost';

/** Command encoder operation required by the Reflex pass. */
export interface ReflexEncoder {
  /** Selects the host latency-reduction mode. */
  setReflexMode(mode: ReflexMode | number): this;
}
/**
 * Reflex latency-control pass for supported NVIDIA graphics adapters.
 */

export class Reflex {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'Reflex';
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

  mode: ReflexMode | 0 | 1 | 2;
  /**
   * Casimir renderer associated with the operation.
   */

  renderer: NativeRenderer | null;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {{ id?: string; name?: string; enabled?: boolean; mode?: ReflexMode | 0 | 1 | 2 }} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: { id?: string; name?: string; enabled?: boolean; mode?: ReflexMode | 0 | 1 | 2 });
  /**
   * Tests whether the condition represented by supported holds.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @returns {boolean} Returns whether the tested condition holds.
   */
  static isSupported(device: NativeGpuDevice): boolean;
  /**
   * Mode value using the native resources bound to the owning object.
   * @param {ReflexMode | 0 | 1 | 2} mode - Mode selected for this operation.
   * @returns {number} Returns the scalar quantity computed by this call.
   */
  static modeValue(mode: ReflexMode | 0 | 1 | 2): number;
  /**
   * Attaches this stage to the render pipeline.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {this} Returns this instance for method chaining.
   */
  attach(renderer: NativeRenderer): this;
  /**
   * Sets the mode represented by this Reflex.
   * @param {ReflexMode | 0 | 1 | 2} mode - Mode selected for this operation.
   * @returns {this} Returns this instance for method chaining.
   */
  setMode(mode: ReflexMode | 0 | 1 | 2): this;
  /**
   * Sets the enabled represented by this Reflex.
   * @param {boolean} enabled - Whether the feature is active.
   * @returns {this} Returns this Reflex for method chaining.
   */
  setEnabled(enabled: boolean): this;
  /**
   * Encodes this pass into the command stream through Reflex.
   * @param {ReflexEncoder} encoder - Command encoder receiving the recorded commands.
   * @returns {void} Completes without returning a value.
   */
  record(encoder: ReflexEncoder): void;
  /**
   * Releases native resources held by this Reflex.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
export default Reflex;
