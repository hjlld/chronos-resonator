import type { EmissiveLightTable, NativeRenderer, PassRecordContext } from '@casimir-gpu/three';
import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource } from '@casimir-gpu/gpu';
import type { WorldLightGridPass } from './WorldLightGridPass.js';
/**
 * Configuration values accepted by path tracing pass.
 */

export interface PathTracingPassOptions {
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
   * max bounces bound used by PathTracingPassOptions.
   */

  maxBounces?: number;
  /**
   * Number of path or reconstruction samples accumulated per frame.
   */

  samplesPerFrame?: number;
  /**
   * Numeric setting or measurement for `fireflyClamp`.
   */

  fireflyClamp?: number;
  /**
   * Tone map stored by this object.
   */

  toneMap?: boolean;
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
  /**
   * Takeover stored by this object.
   */

  takeover?: boolean;
  /**
   * Native output target GPU resource used by PathTracingPassOptions.
   */

  outputTarget?: TextureResource | null;
  /**
   * Ray origin bias applied along surface normals.
   */

  bias?: number;
  /**
   * Explicit RenderGraph dependency pass identifiers.
   */

  dependencies?: string[];
  /**
   * Primary surface visibility mode: exact ray query ('ray', default) or rasterized G-Buffer ('gbuffer').
   */

  primaryVisibility?: 'ray' | 'gbuffer';
  /**
   * Frame accumulation policy: progressive stationary averaging ('progressive', default) or stateless single-frame output ('none').
   */

  accumulation?: 'progressive' | 'none';
  /**
   * Number of Streaming RIS analytic-light candidates evaluated per bounce (1..32, default 8).
   */

  lightCandidates?: number;
  /**
   * Whether to build and sample a Walker alias table for non-textured emissive meshes with unbiased MIS (default true).
   */

  sampleEmissiveLights?: boolean;
  /**
   * Optional developer-owned EmissiveLightTable shared across passes.
   */

  emissiveLightTable?: EmissiveLightTable | null;
  /**
   * Optional developer-owned WorldLightGridPass used for world-space light culling.
   */

  worldLightGrid?: WorldLightGridPass | null;
  /**
   * Whether to query an active WorldRadianceCache (SHaRC) on the final bounce tail (default false).
   */

  useWorldRadianceCache?: boolean;
}
/**
 * Progressive path-tracing pass using DXR 1.1 ray generation and accumulated samples.
 */

export declare class PathTracingPass {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 'PathTracingPass';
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
   * Number of sample values represented by PathTracingPass.
   */

  sampleCount: number;
  /**
   * max bounces bound used by PathTracingPass.
   */

  maxBounces: number;
  /**
   * Number of path or reconstruction samples accumulated per frame.
   */

  samplesPerFrame: number;
  /**
   * Takeover stored by this object.
   */

  takeover: boolean;
  /**
   * Primary surface visibility mode ('ray' or 'gbuffer').
   */

  primaryVisibility: 'ray' | 'gbuffer';
  /**
   * Frame accumulation policy ('progressive' or 'none').
   */

  accumulation: 'progressive' | 'none';
  /**
   * Number of Streaming RIS analytic-light candidates evaluated per bounce.
   */

  lightCandidates: number;
  /**
   * Whether explicit emissive triangle NEE + MIS is enabled.
   */

  sampleEmissiveLights: boolean;
  /**
   * Optional shared EmissiveLightTable instance.
   */

  emissiveLightTable: EmissiveLightTable | null;
  /**
   * Optional WorldLightGridPass instance.
   */

  worldLightGrid: WorldLightGridPass | null;
  /**
   * Whether SHaRC tail queries are enabled on the final bounce.
   */

  useWorldRadianceCache: boolean;
  /**
   * Native output resource GPU resource used by PathTracingPass.
   */

  outputResource: TextureResource | null;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {PathTracingPassOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: PathTracingPassOptions);
  /**
   * Compiles the shader and pipeline resources required by PathTracingPass.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {NativeRenderer} renderer - Casimir renderer associated with the operation.
   * @returns {Promise<this>}
   */
  compile(device: NativeGpuDevice, renderer: NativeRenderer): Promise<this>;
  /**
   * Encodes this pass into the command stream through PathTracingPass.
   * @param {BinaryCommandEncoder} encoder - Command encoder receiving the recorded commands.
   * @param {PassRecordContext} [context] - Canvas context selector used to create or replace the drawing context.
   * @returns {this} Returns this instance for method chaining.
   */
  record(encoder: BinaryCommandEncoder, context?: PassRecordContext): this;
  /**
   * Releases native resources held by this PathTracingPass.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}
