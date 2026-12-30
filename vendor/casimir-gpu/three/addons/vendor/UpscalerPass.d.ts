import type { AdapterInfo, NativeGpuDevice, TextureResource, VendorAdapterInfo } from '@casimir-gpu/gpu';
import type { NativeRenderer } from '@casimir-gpu/three';

/** Supported temporal reconstruction mode names. */
export type UpscalerMode = 'dlaa' | 'quality' | 'balanced' | 'performance' | 'native-aa';

/** Scale and vendor-mode mapping for one reconstruction preset. */
export interface UpscalerModeSettings {
  /** Internal resolution divided by output resolution. */
  readonly scale: number;
  /** Vendor Streamline mode identifier. */
  readonly dlssMode: number;
}

/** Adapter identity, features, and vendor versions used by upscaler selection. */
export interface AdapterUpscalerFeatures {
  /** Complete adapter information. */
  readonly info: AdapterInfo;
  /** Boolean graphics feature flags. */
  readonly features: AdapterInfo['features'];
  /** Vendor middleware versions. */
  readonly vendor: VendorAdapterInfo;
}

/** Optional caller-supplied guide textures overriding the renderer G-buffer for an upscaler pass. */
export interface UpscalerGuideOverrides {
  /** Optional input color texture replacing `renderState.colorTarget`. */
  color?: TextureResource;
  /** Optional output texture replacing `renderState.displayTarget`. */
  colorOut?: TextureResource;
  /** Depth buffer matching the input color resolution. */
  depth?: TextureResource;
  /** Motion vector texture encoded as `prevUv - currUv` in RG16F UV space. */
  motionVectors?: TextureResource;
  /** Normal and roughness guide texture for ray reconstruction. */
  normalRoughness?: TextureResource;
  /** Albedo and metallic guide texture for ray reconstruction. */
  albedoMetallic?: TextureResource;
  /** Diffuse albedo guide override. */
  diffAlbedo?: TextureResource;
  /** Specular albedo guide override. */
  specAlbedo?: TextureResource;
  /** Specular hit-distance guide override. */
  specHitDist?: TextureResource;
}

/** Initial state for an upscaler pass. */
export interface UpscalerPassOptions {
  /** Stable graph identifier. */
  id?: string;
  /** Diagnostic display name. */
  name?: string;
  /** Reconstruction quality preset. */
  mode?: UpscalerMode;
  /** Sharpening strength in the vendor-defined range. */
  sharpness?: number;
  /** Whether the pass is enabled. */
  enabled?: boolean;
  /** Whether `attach()`/`dispose()` owns `renderer.setRenderScale()` (defaults to `true`). */
  manageRenderScale?: boolean;
  /** Whether `beforeRender()` emits internal Halton subpixel jitter (defaults to `true`). */
  temporalJitter?: boolean;
  /** Optional caller-managed guide textures overriding `context.gBuffer`. */
  guides?: UpscalerGuideOverrides;
  /** World-space camera jump distance that automatically resets temporal history (`0` disables). */
  cameraJumpThreshold?: number;
}
/**
 * Exported package constant.
 */

export declare const UPSCALER_MODES: Readonly<Record<UpscalerMode, UpscalerModeSettings>>;
/**
 * Returns a centered Halton sequence sample in the range -0.5 to 0.5.
 */

export declare function halton(index: number, base: number): number;
/**
 * Reads adapter identity, features, and vendor from a graphics device.
 */

export declare function adapterFeatures(device: NativeGpuDevice): AdapterUpscalerFeatures;
/**
 * Base render-graph pass for temporal or vendor image upscalers.
 */

export declare class UpscalerPass {
/**
 * Creates the native wrapper and prepares its resource bindings.
 * @param {UpscalerPassOptions} [options] - Native tuning and limit overrides applied to the call.
 */
constructor(options?: UpscalerPassOptions, type?: string);
/**
 * Registers the upscaler with the renderer at the requested insertion target.
 * @param {NativeRenderer} renderer - Native renderer that owns the render graph.
 * @param {{ before?: string }} [options] - Insertion target within the render graph.
 * @returns {this} This pass.
 */
attach(renderer: NativeRenderer, options?: { before?: string }): this;
/**
 * Requests temporal history reset on the next recorded frame (for example after a camera cut).
 * @returns {this} This pass.
 */
reset(): this;
/**
 * Reason the most recent `record()` call skipped upscaling, or `null` when upscaling executed.
 */
lastSkippedReason: string | null;
}
