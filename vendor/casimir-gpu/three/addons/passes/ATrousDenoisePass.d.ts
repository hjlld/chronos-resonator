import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource  } from '@casimir-gpu/gpu';
type RTPass = { outputResource: TextureResource | null };
/**
 * Configuration values accepted by atrous denoise pass.
 */

export interface ATrousDenoisePassOptions {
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
   * Selected state of `iterations`.
   */

  iterations?: 1 | 2 | 3 | 4;
  /**
   * Numeric setting or measurement for `depthWeight`.
   */

  depthWeight?: number;
  /**
   * Numeric setting or measurement for `normalPower`.
   */

  normalPower?: number;
  /**
   * Bias applied in scene units or the owner-defined range.
   */

  bias?: number;
  /**
   * Compose stored by this object.
   */

  compose?: boolean;
  /**
   * Shadow pass stored by this object.
   */

  shadowPass?: RTPass;
  /**
   * Ambient-occlusion pass attached to the render stack.
   */

  aoPass?: RTPass;
  /**
   * Reflection pass stored by this object.
   */

  reflectionPass?: RTPass;
  /**
   * Restir di pass stored by this object.
   */

  restirDiPass?: RTPass;
  /**
   * Restir gi pass stored by this object.
   */

  restirGiPass?: RTPass;
  /**
   * Pass whose output is consumed by this stage.
   */

  inputPass?: RTPass;
}
/**
 * Edge-aware à-trous denoiser for ray-traced shadows, reflections, ReSTIR, and path-traced signals.
 */

export declare class ATrousDenoisePass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'ATrousDenoisePass';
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
   * Numeric setting or measurement for `iterations`.
   */

  iterations: number;
  /**
   * Selected state of `shadowPass`.
   */

  shadowPass: RTPass | null;
  /**
   * Selected state of `aoPass`.
   */

  aoPass: RTPass | null;
  /**
   * Selected state of `reflectionPass`.
   */

  reflectionPass: RTPass | null;
  /**
   * Compose stored by this object.
   */

  compose: boolean;
  /**
   * Selected state of `restirDiPass`.
   */

  restirDiPass: RTPass | null;
  /**
   * Selected state of `restirGiPass`.
   */

  restirGiPass: RTPass | null;
  /**
   * Native output resource GPU resource used by ATrousDenoisePass.
   */

  outputResource: TextureResource | null;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {ATrousDenoisePassOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: ATrousDenoisePassOptions);
  /**
   * Compiles the shader and pipeline resources required by ATrousDenoisePass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {Promise<this>}
   */
  compile(device: NativeGpuDevice, renderer: NativeRenderer): Promise<this>;
  /**
   * Encodes this pass into the command stream through ATrousDenoisePass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} [context] - Canvas context selector used to create or replace the drawing context.
   * @returns {this} Returns this instance for method chaining.
   */
  record(encoder: BinaryCommandEncoder, context?: PassRecordContext): this;
  /**
   * Releases native resources held by this ATrousDenoisePass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
