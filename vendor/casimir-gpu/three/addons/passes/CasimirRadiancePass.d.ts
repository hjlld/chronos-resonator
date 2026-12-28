import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource } from '@casimir-gpu/gpu';
import type { NativeRenderer, PassRecordContext, RenderGraphContext } from '@casimir-gpu/three';
import type { DXRReflectionPass } from './DXRReflectionPass.js';
import type { DXRShadowPass } from './DXRShadowPass.js';
import type { DualChannelDenoiserPass } from './DualChannelDenoiserPass.js';
import type { RadianceDebugView, RadianceResolvePass } from './RadianceResolvePass.js';
import type { ReSTIRDIPass } from './ReSTIRDIPass.js';
import type { ReSTIRGIPass } from './ReSTIRGIPass.js';
import type { ScreenSpaceBentNormalPass } from './ScreenSpaceBentNormalPass.js';
import type { WorldRadianceCache } from './WorldRadianceCache.js';

/**
 * Insertion target options for attaching a radiance orchestrator pass into a RenderGraph.
 */
export interface RadianceAttachOptions {
  /** Target pass identifier before which the radiance orchestrator is inserted. */
  before?: string;
}

/**
 * Configuration options accepted by CasimirRadiancePass.
 */
export interface CasimirRadiancePassOptions {
  /** Stable pass identifier. */
  id?: string;
  /** Diagnostic pass name. */
  name?: string;
  /** Whether the radiance system is active. */
  enabled?: boolean;
  /** Enable DXR 1.1 hardware ray-traced GI, reflections, and shadows when supported. */
  enableRayTracing?: boolean;
  /** Force stochastic ReSTIR DI even below manyLightThreshold. */
  enableManyLightDi?: boolean;
  /** Scene light count threshold above which stochastic ReSTIR DI activates automatically. */
  manyLightThreshold?: number;
  /** Micro-scale Visibility Bitmask world radius in meters. */
  microRadius?: number;
  /** Micro-scale Visibility Bitmask assumed thickness in meters. */
  microThickness?: number;
  /** Micro-scale HZB contact shadow ray length in meters. */
  contactShadowLength?: number;
  /** Finest cascade voxel size in meters for WorldRadianceCache. */
  worldCacheCellSize?: number;
  /** Maximum temporal history samples per WorldRadianceCache cell. */
  worldCacheHistory?: number;
  /** Soft shadow light angular radius for DXRShadowPass. */
  lightRadius?: number;
  /** Primary shadow ray samples per pixel. */
  shadowSamples?: number;
  /** Glossy reflection ray samples per pixel. */
  reflectionSamples?: number;
  /** Maximum surface roughness traced by DXRReflectionPass (up to 1.0). */
  maxRoughness?: number;
  /** Maximum indirect bounce ray distance in meters. */
  maxDistance?: number;
  /** Surface normal ray-origin bias in meters. */
  bias?: number;
  /** Spatial ATrous iterations in DualChannelDenoiserPass (0 to 5). */
  denoiseIterations?: number;
  /** Indirect diffuse GI multiplier. */
  giIntensity?: number;
  /** Indirect specular reflection multiplier. */
  reflectionIntensity?: number;
  /** Directional ambient occlusion strength in [0, 2]. */
  aoIntensity?: number;
  /** Micro-scale screen-space Contact GI multiplier. */
  contactGiIntensity?: number;
  /** Optional debug inspection channel view. */
  debugView?: RadianceDebugView;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies?: string[];
}

/**
 * Unified three-scale physical global illumination and Split-Lighting orchestrator.
 */
export declare class RadianceSystemPass {
  /** Pass type tag. */
  readonly type: 'CasimirRadiancePass';
  /** Stable pass identifier. */
  readonly id: string;
  /** Diagnostic pass name. */
  readonly name: string;
  /** Whether the radiance system is active. */
  enabled: boolean;
  /** Marks this object as a RenderGraph pass. */
  readonly isRenderPass: true;
  /** Signals temporal jitter consumers that a temporal denoiser is active. */
  readonly isTemporalDenoiser: true;
  /** Requests on-demand G-Buffer generation from NativeRenderer. */
  readonly needsGBuffer: true;
  /** Instructs NativeRenderer MRT and VirtualGeometry passes to output pure emission only. */
  readonly requiresSplitLighting: true;
  /** True when DXR 1.1 ray tracing is enabled and supported. */
  isRayTracingPass: boolean;
  /** Micro-scale HZB Visibility Bitmask sub-pass. */
  readonly bentNormalPass: ScreenSpaceBentNormalPass;
  /** Macro-scale 4-cascade spatial hash radiance cache sub-pass. */
  readonly worldCache: WorldRadianceCache;
  /** Primary contact-hardening DXR shadow sub-pass. */
  readonly shadowPass: DXRShadowPass;
  /** Multi-light stochastic ReSTIR DI sub-pass. */
  readonly restirDiPass: ReSTIRDIPass;
  /** Jacobian-corrected ReSTIR GI sub-pass. */
  readonly restirGiPass: ReSTIRGIPass;
  /** All-roughness VNDF DXR reflection sub-pass. */
  readonly reflectionPass: DXRReflectionPass;
  /** Dual-channel ReBLUR-style spatiotemporal denoiser sub-pass. */
  readonly denoiserPass: DualChannelDenoiserPass;
  /** Split-Lighting multi-scattering physical composition sub-pass. */
  readonly resolvePass: RadianceResolvePass;
  /** True once DXR 1.1 compilation succeeds on the active adapter. */
  dxrActive: boolean;
  /** Active debug inspection channel view. */
  debugView: RadianceDebugView;
  /** Composed linear HDR radiance output texture. */
  outputResource: TextureResource | null;

  /**
   * Creates a CasimirRadiancePass orchestrator.
   * @param {CasimirRadiancePassOptions} [options] - Multi-scale lighting and denoising options.
   */
  constructor( options?: CasimirRadiancePassOptions );
  /**
   * Registers the radiance orchestrator before TransparentForwardPass on a NativeRenderer.
   * @param {NativeRenderer} renderer - Target NativeRenderer.
   * @param {RadianceAttachOptions} [options] - Optional insertion target.
   * @returns {this}
   */
  attach( renderer: NativeRenderer, options?: RadianceAttachOptions ): this;
  /**
   * Resets temporal reservoirs, spatial hash world cache, and denoiser history.
   * @returns {this}
   */
  reset(): this;
  /**
   * Compiles all sub-passes for the active GPU device.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {NativeRenderer} renderer - Active renderer.
   * @returns {Promise<this>}
   */
  compile( device: NativeGpuDevice, renderer: NativeRenderer ): Promise<this>;
  /**
   * Prepares world cache and previous-frame radiance references prior to frame recording.
   * @param {RenderGraphContext} context - Pre-render context.
   */
  beforeRender( context: RenderGraphContext ): void;
  /**
   * Records the complete three-scale radiance, denoising, and resolve pipeline.
   * @param {BinaryCommandEncoder} encoder - Command encoder.
   * @param {PassRecordContext} [context] - Frame render context.
   * @returns {this}
   */
  record( encoder: BinaryCommandEncoder, context?: PassRecordContext ): this;
  /**
   * Disposes all sub-passes and removes graph registration if attached.
   */
  dispose(): void;
}

/** Public alias for the unified Casimir three-scale physical radiance orchestrator. */
export { RadianceSystemPass as CasimirRadiancePass };
