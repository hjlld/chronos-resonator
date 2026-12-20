/**
 * Normalized jaw-opening weight from zero to one.
 */

export interface VisemeWeights {
  /**
   * Normalized jaw-opening weight from zero to one.
   */

  readonly jawOpen: number;
  /**
   * Numeric setting or measurement for `visemeAa`.
   */

  readonly visemeAa: number;
  /**
   * Numeric setting or measurement for `visemeEe`.
   */

  readonly visemeEe: number;
  /**
   * Numeric setting or measurement for `visemeOo`.
   */

  readonly visemeOo: number;
  /**
   * Numeric setting or measurement for `energy`.
   */

  readonly energy: number;
}

/**
 * Normalized jaw-opening weight from zero to one.
 */

export interface VisemeEnvelope {
  /**
   * Jaw open stored by this object.
   */

  readonly jawOpen: Float32Array;
  /**
   * Viseme aa stored by this object.
   */

  readonly visemeAa: Float32Array;
  /**
   * Viseme ee stored by this object.
   */

  readonly visemeEe: Float32Array;
  /**
   * Viseme oo stored by this object.
   */

  readonly visemeOo: Float32Array;
  /**
   * Energy scale applied to the sampled light or effect.
   */

  readonly energy: Float32Array;
  /**
   * Text identifier or label for `channelNames`.
   */

  readonly channelNames: readonly string[];
  /**
   * Numeric setting or measurement for `sampleRate`.
   */

  readonly sampleRate: number;
  /**
   * Selected state of `channels`.
   */

  readonly channels: 1 | 2;
  /**
   * Duration in seconds.
   */

  readonly durationSec: number;
  /**
   * Frame rate in frames per second.
   */

  readonly fps: number;
  /**
   * Number of frame values represented by VisemeEnvelope.
   */

  readonly frameCount: number;
  /**
   * Numeric setting or measurement for `normalizedGain`.
   */

  readonly normalizedGain: number;
}

/**
 * Configuration values accepted by viseme envelope.
 */

export interface VisemeEnvelopeOptions {
  /**
   * Frame rate in frames per second.
   */

  fps?: number;
}

/**
 * Exported package constant.
 */

export const VISEME_CHANNELS: readonly string[];
/**
 * Builds a deterministic viseme envelope from integer PCM or 32-bit float WAV data.
 */

export function buildVisemeEnvelopeFromWav(
  input: ArrayBuffer | ArrayBufferView,
  options?: VisemeEnvelopeOptions,
): VisemeEnvelope;
/**
 * Samples a linearly interpolated viseme pose.
 */

export function sampleVisemeWeights(
  envelope: VisemeEnvelope | null | undefined,
  timeSec: number,
): VisemeWeights;
