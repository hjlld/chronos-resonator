import type { CameraPreset } from './DirectorCamera.js';
import type { CharacterRigState } from './DirectorCharacter.js';

/** Serialized entity state in a deterministic Director snapshot. */
export interface DirectorSerializedEntity {
  /** Entity identifier. */
  readonly id: string;
  /** Asset identifier or inline asset description. */
  readonly asset: DirectorAssetReference;
  /** Entity category. */
  readonly kind: string;
  /** World position in scene units. */
  readonly position: readonly [number, number, number];
  /** Euler rotation in radians. */
  readonly rotation: readonly [number, number, number];
  /** Active procedural pose, or null. */
  readonly pose: string | null;
  /** Gaze target, or null. */
  readonly lookTarget: readonly [number, number, number] | null;
  /** Named speech weights. */
  readonly visemeWeights: Readonly<Record<string, number>>;
}

/** Asset identifier or descriptor retained by a stage entity. */
export type DirectorAssetReference = string | Readonly<Record<string, string | number | boolean | null>>;

/** Audio track metadata included in Director telemetry. */
export interface DirectorAudioTrackRecord {
  /** Authorized asset URI. */
  readonly uri?: string | null;
  /** Alternate authorized asset URI field. */
  readonly assetUri?: string;
  /** Start offset in seconds. */
  readonly startSec?: number;
  /** Playback volume multiplier. */
  readonly volume?: number;
  /** Whether audio repeats. */
  readonly loop?: boolean;
}

/** Input consumed by deterministic state serialization. */
export interface DirectorTelemetryStage {
  /** Current timeline position in seconds. */
  readonly timeSec: number;
  /** Current rendered frame index. */
  readonly frame: number;
  /** Active camera shot, or null before a shot is selected. */
  readonly activeShot: CameraPreset | null;
  /** Registered audio tracks. */
  readonly audioTracks: readonly DirectorAudioTrackRecord[];
  /** Returns entity records in their stable insertion order. */
  listEntityRecords(): readonly {
    /** Entity identifier. */
    readonly id: string;
    /** Asset description. */
    readonly asset: string;
    /** Entity kind. */
    readonly kind: string;
    /** Scene object whose world transform is captured. */
    readonly object: {
      /** World position. */
      readonly position: DirectorVectorLike;
      /** Local Euler rotation. */
      readonly rotation: DirectorVectorLike;
    };
    /** Optional pose name. */
    readonly pose?: CharacterRigState | null;
    /** Optional gaze target. */
    readonly lookTarget?: readonly [number, number, number] | null;
    /** Optional viseme weights. */
    readonly visemeWeights?: Readonly<Record<string, number>>;
  }[];
}

/** Vector accepted by telemetry helpers for transform capture. */
export type DirectorVectorLike = ArrayLike<number> | {
  readonly x: number;
  readonly y: number;
  readonly z: number;
};

/** Stable, JSON-serializable Director state snapshot. */
export interface DirectorStateSnapshot {
  /** Snapshot schema version. */
  readonly schemaVersion: '2.0.0';
  /** Timeline time in seconds. */
  readonly timeSec: number;
  /** Rendered frame index. */
  readonly frame: number;
  /** Entity states in stable identifier order. */
  readonly entities: readonly DirectorSerializedEntity[];
  /** Active camera shot. */
  readonly camera: CameraPreset | null;
  /** Audio track metadata. */
  readonly audio: readonly DirectorAudioTrackRecord[];
}

/** Serializes stage entities, camera, audio, and timeline with sorted object keys. */
export declare function serializeDirectorState(stage: DirectorTelemetryStage): Readonly<DirectorStateSnapshot>;

/** Computes a prefixed FNV-1a 32-bit hash over deterministic JSON state. */
export declare function hashDirectorState(state: DirectorStateSnapshot): string;
