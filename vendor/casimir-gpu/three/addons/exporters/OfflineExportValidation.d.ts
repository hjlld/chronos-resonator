import type { Camera } from '@casimir-gpu/three';
import type { OfflineAudioTrack } from './OfflineExporter.js';
/**
 * Exported package constant.
 */

export declare const DEFAULT_FPS: number;
/**
 * Exported package constant.
 */

export declare const DEFAULT_WARMUP_FRAMES: number;
/**
 * Exported package constant.
 */

export declare const DEFAULT_CODEC: string;
/**
 * Exported package constant.
 */

export declare const MAX_AUDIO_TRACKS: number;
/**
 * Exported package constant.
 */

export declare const MAX_WAIT_MS: number;
/**
 * Waits for a duration.
 */

export declare function delay(milliseconds: number): Promise<void>;
/**
 * Resolves a supported recording codec.
 */

export declare function normalizeCodec(value?: string): 'h264' | 'hevc' | 'hevc-10bit';
/**
 * Validates a single-segment MP4 or MKV recording filename.
 */

export declare function normalizeExportFileName(
  options?: { fileName?: string; outputPath?: string },
): string;
/** Compatibility alias for `normalizeExportFileName`. */
export declare function normalizeOutputUri(value: string): string;
/**
 * Normalizes recorder audio-track descriptions.
 */

export declare function normalizeAudioTracks(value?: readonly OfflineAudioTrack[]): readonly OfflineAudioTrack[];
/**
 * Copies the projection matrices needed for deterministic recording.
 */

export declare function copyProjection(camera: Camera): number[] | null;
