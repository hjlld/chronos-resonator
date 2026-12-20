import { DataTexture, Loader } from '@casimir-gpu/three';
/** Loads Radiance RGBE high-dynamic-range environments. */
export class HDRLoader extends Loader {
  /** Decodes a Radiance HDR buffer into half-float image data. */
  parse(buffer: ArrayBuffer): { width: number; height: number; data: Uint16Array; header: string; gamma: boolean; exposure: number; type: number };
}
