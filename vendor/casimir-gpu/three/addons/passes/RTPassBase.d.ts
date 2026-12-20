import type { NativeGpuDevice, TextureResource } from '@casimir-gpu/gpu';
import type { NativeRenderer, Texture } from '@casimir-gpu/three';

/** Shared dimensions, sampling, history, and output settings for ray passes. */
export interface RTPassBaseOptions {
  /** Stable graph identifier. */
  id?: string;
  /** Diagnostic display name. */
  name?: string;
  /** Whether recording is enabled. */
  enabled?: boolean;
  /** Whether scene guides must be available. */
  needsGBuffer?: boolean;
  /** Internal width in pixels, or zero to follow the renderer viewport. */
  width?: number;
  /** Internal height in pixels, or zero to follow the renderer viewport. */
  height?: number;
  /** Application-owned output texture. */
  output?: Texture | TextureResource | null;
  /** Ray-origin bias in scene distance units. */
  bias?: number;
  /** Area-light radius in scene units. */
  lightRadius?: number;
  /** Maximum roughness participating in ray generation. */
  maxRoughness?: number;
  /** Short-range kernel radius in scene units. */
  radius?: number;
  /** Effect intensity multiplier. */
  intensity?: number;
  /** Fraction of prior frame history retained per frame. */
  temporalBlend?: number;
  /** Maximum tracing distance in scene units. */
  maxDistance?: number;
  /** Maximum transport bounces. */
  maxBounces?: number;
  /** Upper radiance bound used to suppress fireflies. */
  fireflyClamp?: number;
  /** Whether the pass prepares tone-mapped output. */
  toneMap?: boolean;
}
/**
 * Shared base for DXR 1.1 ray-generation passes with history, reservoirs, and configurable filters.
 */

export declare class RTPassBase {
/**
 * Creates the native wrapper and prepares its resource bindings.
 * @param {RTPassBaseOptions} [options] - Native tuning and limit overrides applied to the call.
 */
constructor(options?: RTPassBaseOptions, mode?: string);
}
