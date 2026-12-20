import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource  } from '@casimir-gpu/gpu';
/**
 * Configuration values accepted by rtaopass.
 */

export interface RTAOPassOptions {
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
   * Radius in scene units.
   */

  radius?: number;
  /**
   * Bias applied in scene units or the owner-defined range.
   */

  bias?: number;
  /**
   * Number of spatial samples accumulated for each output pixel.
   */

  samplesPerPixel?: number;
  /**
   * Intensity multiplier.
   */

  intensity?: number;
  /**
   * History blend weight used by the temporal filter.
   */

  temporalBlend?: number;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width?: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height?: number;
  /**
   * Output resource or value.
   */

  output?: TextureResource;
}
/**
 * Ray-traced ambient-occlusion pass with configurable samples per pixel.
 */

export declare class RTAOPass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'RTAOPass';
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
   * Radius in scene units.
   */

  radius: number;
  /**
   * Bias applied in scene units or the owner-defined range.
   */

  bias: number;
  /**
   * Number of spatial samples accumulated for each output pixel.
   */

  samplesPerPixel: number;
  /**
   * Intensity multiplier.
   */

  intensity: number;
  /**
   * Native output resource GPU resource used by RTAOPass.
   */

  outputResource: TextureResource | null;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {RTAOPassOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: RTAOPassOptions);
  /**
   * Compiles the shader and pipeline resources required by RTAOPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {Promise<this>}
   */
  compile(device: NativeGpuDevice, renderer: NativeRenderer): Promise<this>;
  /**
   * Encodes this pass into the command stream through RTAOPass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} [context] - Canvas context selector used to create or replace the drawing context.
   * @returns {this} Returns this instance for method chaining.
   */
  record(encoder: BinaryCommandEncoder, context?: PassRecordContext): this;
  /**
   * Releases native resources held by this RTAOPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
