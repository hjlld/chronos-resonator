import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource  } from '@casimir-gpu/gpu';
/**
 * Configuration values accepted by re stirdipass.
 */

export interface ReSTIRDIPassOptions {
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
   * History blend weight used by the temporal filter.
   */

  temporalBlend?: number;
  /**
   * max distance bound used by ReSTIRDIPassOptions.
   */

  maxDistance?: number;
  /**
   * Width in the coordinate space used by the owning declaration.
   */

  width?: number;
  /**
   * Height in the coordinate space used by the owning declaration.
   */

  height?: number;
  /**
   * Optional deterministic primary shadow light index excluded from stochastic DI resampling.
   */
  excludeLightIndex?: number;
  /**
   * Output resource or value.
   */

  output?: TextureResource;
}
/**
 * ReSTIR direct-illumination pass for many-light reservoir resampling with temporal reuse.
 */

export declare class ReSTIRDIPass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'ReSTIRDIPass';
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
   * Native output resource GPU resource used by ReSTIRDIPass.
   */

  outputResource: TextureResource | null;
  /**
   * Optional deterministic primary shadow light index excluded from stochastic DI resampling.
   */
  excludeLightIndex: number;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {ReSTIRDIPassOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: ReSTIRDIPassOptions);
  /**
   * Compiles the shader and pipeline resources required by ReSTIRDIPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {Promise<this>}
   */
  compile(device: NativeGpuDevice, renderer: NativeRenderer): Promise<this>;
  /**
   * Encodes this pass into the command stream through ReSTIRDIPass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} [context] - Canvas context selector used to create or replace the drawing context.
   * @returns {this} Returns this instance for method chaining.
   */
  record(encoder: BinaryCommandEncoder, context?: PassRecordContext): this;
  /**
   * Releases native resources held by this ReSTIRDIPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
