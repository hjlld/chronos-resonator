import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource } from '@casimir-gpu/gpu';
import type { NativeRenderer, PassRecordContext } from '@casimir-gpu/three';

/**
 * Configuration options accepted by DualChannelDenoiserPass.
 */
export interface DualChannelDenoiserPassOptions {
  /** Stable pass identifier. */
  id?: string;
  /** Diagnostic pass name. */
  name?: string;
  /** Whether the denoiser is active. */
  enabled?: boolean;
  /** Number of spatial ATrous rounds (0 to 5, default 4). */
  iterations?: number;
  /** Maximum temporal history frames accumulated for diffuse GI. */
  diffuseMaxFrames?: number;
  /** Maximum temporal history frames accumulated for rough specular reflections. */
  specularMaxFrames?: number;
  /** Neighborhood standard-deviation multiplier for fast temporal history clamping. */
  colorBoxSigma?: number;
  /** Variance-guided luminance edge-stopping multiplier. */
  phiColorScale?: number;
  /** Plane-distance depth edge-stopping multiplier. */
  phiDepthScale?: number;
  /** Surface normal similarity power exponent. */
  normalPower?: number;
  /** Automatically skip spatial ATrous kernels when DLSS Ray Reconstruction is active. */
  bypassSpatialWhenDlssRr?: boolean;
  /** Upstream diffuse GI pass (e.g. ReSTIRGIPass). */
  diffusePass?: { id?: string; name?: string; type?: string; enabled?: boolean; outputResource?: TextureResource | null } | null;
  /** Alias for diffusePass. */
  restirGiPass?: { id?: string; name?: string; type?: string; enabled?: boolean; outputResource?: TextureResource | null } | null;
  /** Upstream specular reflection pass (e.g. DXRReflectionPass). */
  specularPass?: { id?: string; name?: string; type?: string; enabled?: boolean; outputResource?: TextureResource | null } | null;
  /** Alias for specularPass. */
  reflectionPass?: { id?: string; name?: string; type?: string; enabled?: boolean; outputResource?: TextureResource | null } | null;
  /** Upstream primary shadow pass (e.g. DXRShadowPass). */
  shadowPass?: { id?: string; name?: string; type?: string; enabled?: boolean; lightRadius?: number; outputResource?: TextureResource | null } | null;
  /** Upstream micro-scale ScreenSpaceBentNormalPass providing contact shadows. */
  bentNormalPass?: { id?: string; name?: string; type?: string; enabled?: boolean; contactResource?: TextureResource | null } | null;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies?: string[];
}

/**
 * NRD ReBLUR-inspired dual-channel spatiotemporal denoiser filtering demodulated
 * Diffuse GI, Specular Reflections (with Virtual Hit-Point Reprojection), and
 * Contact-Hardening Shadows simultaneously.
 */
export declare class DualChannelDenoiserPass {
  /** Pass type tag. */
  readonly type: 'DualChannelDenoiserPass';
  /** Stable pass identifier. */
  readonly id: string;
  /** Diagnostic pass name. */
  readonly name: string;
  /** Whether the denoiser is active. */
  enabled: boolean;
  /** Marks this object as a RenderGraph pass. */
  readonly isRenderPass: true;
  /** Signals temporal jitter consumers that a temporal denoiser is active. */
  readonly isTemporalDenoiser: true;
  /** Requests on-demand G-Buffer generation from NativeRenderer. */
  readonly needsGBuffer: true;
  /** Number of spatial ATrous rounds. */
  iterations: number;
  /** Maximum temporal history frames for diffuse GI. */
  diffuseMaxFrames: number;
  /** Maximum temporal history frames for specular reflections. */
  specularMaxFrames: number;
  /** Neighborhood standard-deviation clamp multiplier. */
  colorBoxSigma: number;
  /** Variance-guided luminance edge-stopping multiplier. */
  phiColorScale: number;
  /** Plane-distance depth edge-stopping multiplier. */
  phiDepthScale: number;
  /** Surface normal similarity power exponent. */
  normalPower: number;
  /** Whether spatial ATrous passes are skipped when DLSS Ray Reconstruction is active. */
  bypassSpatialWhenDlssRr: boolean;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies: string[];
  /** Denoised demodulated diffuse irradiance texture. */
  diffuseOutput: TextureResource | null;
  /** Denoised demodulated specular radiance texture. */
  specularOutput: TextureResource | null;
  /** Denoised contact-hardening primary shadow visibility texture. */
  shadowOutput: TextureResource | null;
  /** Primary denoised output texture alias. */
  outputResource: TextureResource | null;

  /**
   * Creates a DualChannelDenoiserPass.
   * @param {DualChannelDenoiserPassOptions} [options] - Input passes and filter tuning options.
   */
  constructor( options?: DualChannelDenoiserPassOptions );
  /**
   * Resets accumulated temporal history on scene cuts or lighting changes.
   * @returns {this}
   */
  resetHistory(): this;
  /**
   * Compiles temporal accumulation and multi-channel spatial ATrous compute pipelines.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {NativeRenderer} renderer - Active renderer.
   * @returns {Promise<this>}
   */
  compile( device: NativeGpuDevice, renderer: NativeRenderer ): Promise<this>;
  /**
   * Records dual-channel temporal accumulation and multi-round spatial ATrous filtering.
   * @param {BinaryCommandEncoder} encoder - Active command encoder.
   * @param {PassRecordContext} [context] - Frame render context.
   * @returns {this}
   */
  record( encoder: BinaryCommandEncoder, context?: PassRecordContext ): this;
  /**
   * Destroys denoiser history, ping-pong targets, and compiled compute pipelines.
   */
  dispose(): void;
}
