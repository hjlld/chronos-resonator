import type { NativeRenderer , PassRecordContext } from '@casimir-gpu/three';
import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource  } from '@casimir-gpu/gpu';
/**
 * Configuration values accepted by dxrreflection pass.
 */

export interface DXRReflectionPassOptions {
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
   * max roughness bound used by DXRReflectionPassOptions.
   */

  maxRoughness?: number;
  /**
   * Bias applied in scene units or the owner-defined range.
   */

  bias?: number;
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
 * Provides dxrreflection pass operations and state for the Casimir SDK.
 */

export declare class DXRReflectionPass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'DXRReflectionPass';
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
   * max roughness bound used by DXRReflectionPass.
   */

  maxRoughness: number;
  /**
   * Native output resource GPU resource used by DXRReflectionPass.
   */

  outputResource: TextureResource | null;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {DXRReflectionPassOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: DXRReflectionPassOptions);
  /**
   * Compiles the shader and pipeline resources required by DXRReflectionPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {Promise<this>}
   */
  compile(device: NativeGpuDevice, renderer: NativeRenderer): Promise<this>;
  /**
   * Encodes this pass into the command stream through DXRReflectionPass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} [context] - Canvas context selector used to create or replace the drawing context.
   * @returns {this} Returns this instance for method chaining.
   */
  record(encoder: BinaryCommandEncoder, context?: PassRecordContext): this;
  /**
   * Releases native resources held by this DXRReflectionPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
