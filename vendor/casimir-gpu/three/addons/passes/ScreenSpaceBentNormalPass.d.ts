import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource } from '@casimir-gpu/gpu';
import type { NativeRenderer, PassRecordContext } from '@casimir-gpu/three';

/**
 * Configuration options accepted by ScreenSpaceBentNormalPass.
 */
export interface ScreenSpaceBentNormalPassOptions {
  /** Stable pass identifier. */
  id?: string;
  /** Diagnostic pass name. */
  name?: string;
  /** Whether the pass is active. */
  enabled?: boolean;
  /** World-space visibility bitmask search radius in meters. */
  radius?: number;
  /** Assumed occluder thickness in meters for thin-object light pass-through. */
  thickness?: number;
  /** World-space HZB micro contact shadow ray length in meters. */
  contactShadowLength?: number;
  /** Multiplier for 1-bounce screen-space micro contact GI. */
  contactGiIntensity?: number;
  /** Temporal history blend weight in [0, 0.95]. */
  temporalBlend?: number;
  /** Internal resolution scale relative to render viewport in [0.5, 1.0]. */
  resolutionScale?: number;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies?: string[];
}

/**
 * Micro-scale screen-space indirect lighting pass using a 32-bit Visibility Bitmask
 * over the shared Reversed-Z HZB pyramid to output Bent Normals, thickness-aware AO,
 * 1-bounce screen-space Contact GI, and primary-light micro Contact Shadows.
 */
export declare class ScreenSpaceBentNormalPass {
  /** Pass type tag. */
  readonly type: 'ScreenSpaceBentNormalPass';
  /** Stable pass identifier. */
  readonly id: string;
  /** Diagnostic pass name. */
  readonly name: string;
  /** Whether the pass is active. */
  enabled: boolean;
  /** Marks this object as a RenderGraph pass. */
  readonly isRenderPass: true;
  /** Requests on-demand G-Buffer generation from NativeRenderer. */
  readonly needsGBuffer: true;
  /** World-space search radius in meters. */
  radius: number;
  /** Assumed occluder thickness in meters. */
  thickness: number;
  /** World-space micro contact shadow ray length in meters. */
  contactShadowLength: number;
  /** Multiplier for 1-bounce screen-space micro contact GI. */
  contactGiIntensity: number;
  /** Temporal history blend weight. */
  temporalBlend: number;
  /** Internal resolution scale in [0.5, 1.0]. */
  resolutionScale: number;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies: string[];
  /** Output RGBA16_FLOAT texture containing encoded world Bent Normal (.xyz) and AO (.w). */
  outputResource: TextureResource | null;
  /** Output RGBA16_FLOAT texture containing micro Contact GI (.rgb) and Contact Shadow (.a). */
  contactResource: TextureResource | null;

  /**
   * Creates a ScreenSpaceBentNormalPass.
   * @param {ScreenSpaceBentNormalPassOptions} [options] - Tuning and scheduling options.
   */
  constructor( options?: ScreenSpaceBentNormalPassOptions );
  /**
   * Compiles the Visibility Bitmask compute pipeline and fallback HZB pyramid.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {NativeRenderer} renderer - Active renderer.
   * @returns {Promise<this>}
   */
  compile( device: NativeGpuDevice, renderer: NativeRenderer ): Promise<this>;
  /**
   * Records HZB polarity normalization and dispatches Visibility Bitmask evaluation.
   * @param {BinaryCommandEncoder} encoder - Active command encoder.
   * @param {PassRecordContext} [context] - Frame render context.
   * @returns {this}
   */
  record( encoder: BinaryCommandEncoder, context?: PassRecordContext ): this;
  /**
   * Releases GPU textures, fallback HZB buffers, and compiled pipeline state.
   */
  dispose(): void;
}
