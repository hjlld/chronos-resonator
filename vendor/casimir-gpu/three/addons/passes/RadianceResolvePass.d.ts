import type { BinaryCommandEncoder, NativeGpuDevice, TextureResource } from '@casimir-gpu/gpu';
import type { NativeRenderer, PassRecordContext, RenderGraphContext } from '@casimir-gpu/three';
import type { DualChannelDenoiserPass } from './DualChannelDenoiserPass.js';
import type { ScreenSpaceBentNormalPass } from './ScreenSpaceBentNormalPass.js';

/** Upstream pass exposing a single HDR output texture resource. */
export interface RadianceOutputSourcePass {
  /** Optional pass identifier. */
  id?: string;
  /** Optional human-readable pass label. */
  name?: string;
  /** Optional active toggle. */
  enabled?: boolean;
  /** Output GPU texture produced by the upstream pass. */
  outputResource?: TextureResource | null;
}

/** Supported debug inspection views on RadianceResolvePass. */
export type RadianceDebugView =
  | 'none'
  | 'bent-normal'
  | 'ao'
  | 'shadow'
  | 'diffuse-gi'
  | 'specular-gi'
  | 'multi-scatter';

/**
 * Configuration options accepted by RadianceResolvePass.
 */
export interface RadianceResolvePassOptions {
  /** Stable pass identifier. */
  id?: string;
  /** Diagnostic pass name. */
  name?: string;
  /** Whether Split-Lighting composition is active. */
  enabled?: boolean;
  /** Indirect diffuse GI multiplier. */
  giIntensity?: number;
  /** Indirect specular reflection multiplier. */
  reflectionIntensity?: number;
  /** Directional ambient occlusion strength in [0, 2]. */
  aoIntensity?: number;
  /** Micro-scale screen-space Contact GI multiplier. */
  contactGiIntensity?: number;
  /** Explicit primary shadow-casting light index (-1 for automatic highest-energy selection). */
  primaryLightIndex?: number;
  /** Optional debug inspection channel view. */
  debugView?: RadianceDebugView;
  /** Optional upstream DualChannelDenoiserPass reference. */
  denoiserPass?: DualChannelDenoiserPass | null;
  /** Optional upstream diffuse GI pass reference. */
  diffusePass?: RadianceOutputSourcePass | null;
  /** Alias for diffusePass. */
  restirGiPass?: RadianceOutputSourcePass | null;
  /** Optional upstream specular reflection pass reference. */
  specularPass?: RadianceOutputSourcePass | null;
  /** Alias for specularPass. */
  reflectionPass?: RadianceOutputSourcePass | null;
  /** Optional upstream primary shadow pass reference. */
  shadowPass?: RadianceOutputSourcePass | null;
  /** Optional upstream ReSTIR DI pass reference. */
  restirDiPass?: RadianceOutputSourcePass | null;
  /** Optional upstream ScreenSpaceBentNormalPass reference. */
  bentNormalPass?: ScreenSpaceBentNormalPass | null;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies?: string[];
}

/**
 * Split-Lighting physical radiance composition pass uniting unmodulated emission,
 * deterministic key-light shadows, multi-light ReSTIR DI, multi-bounce SHaRC + ReSTIR GI,
 * Visibility-Bitmask Bent Normals, all-roughness reflections, multiple-scattering GGX
 * energy compensation, and Streamline DLSS Ray Reconstruction guide buffer export.
 */
export declare class RadianceResolvePass {
  /** Pass type tag. */
  readonly type: 'RadianceResolvePass';
  /** Stable pass identifier. */
  readonly id: string;
  /** Diagnostic pass name. */
  readonly name: string;
  /** Whether Split-Lighting composition is active. */
  enabled: boolean;
  /** Marks this object as a RenderGraph pass. */
  readonly isRenderPass: true;
  /** Requests on-demand G-Buffer generation from NativeRenderer. */
  readonly needsGBuffer: true;
  /** Instructs NativeRenderer MRT and VirtualGeometry passes to output pure emission only. */
  readonly requiresSplitLighting: true;
  /** Indirect diffuse GI multiplier. */
  giIntensity: number;
  /** Indirect specular reflection multiplier. */
  reflectionIntensity: number;
  /** Directional ambient occlusion strength. */
  aoIntensity: number;
  /** Micro-scale screen-space Contact GI multiplier. */
  contactGiIntensity: number;
  /** Explicit primary shadow light index (-1 for automatic). */
  primaryLightIndex: number;
  /** Active debug inspection channel view. */
  debugView: RadianceDebugView;
  /** Explicit RenderGraph dependency pass IDs. */
  dependencies: string[];
  /** Composed linear HDR radiance output texture. */
  outputResource: TextureResource | null;

  /**
   * Creates a RadianceResolvePass.
   * @param {RadianceResolvePassOptions} [options] - Input passes, intensities, and debug options.
   */
  constructor( options?: RadianceResolvePassOptions );
  /**
   * Compiles the RadianceResolveCS compute pipeline.
   * @param {NativeGpuDevice} device - Native GPU device.
   * @param {NativeRenderer} renderer - Active renderer.
   * @returns {Promise<this>}
   */
  compile( device: NativeGpuDevice, renderer: NativeRenderer ): Promise<this>;
  /**
   * Publishes previous-frame resolved HDR radiance onto the renderer before micro-GI sampling.
   * @param {RenderGraphContext} context - Pre-render context.
   */
  beforeRender( context: RenderGraphContext ): void;
  /**
   * Records Split-Lighting energy-conserving radiance composition and optional DLSS-RR guide export.
   * @param {BinaryCommandEncoder} encoder - Active command encoder.
   * @param {PassRecordContext} [context] - Frame render context.
   * @returns {this}
   */
  record( encoder: BinaryCommandEncoder, context?: PassRecordContext ): this;
  /**
   * Destroys resolved HDR radiance buffers, DLSS-RR guide textures, and compiled pipeline state.
   */
  dispose(): void;
}
