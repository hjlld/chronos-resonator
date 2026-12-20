import type { Group } from '@casimir-gpu/three';

/** Named poses supported by the procedural character rig. */
export type CharacterPoseName = 'idle' | 'walk' | 'wave' | 'talk';

/** World-space point observed by a character. */
export type CharacterLookTarget =
  | ArrayLike<number>
  | { readonly x: number; readonly y: number; readonly z: number }
  | null;

/** Input values for a procedural body pose. */
export interface CharacterPoseSpec {
  /** Pose name. */
  pose?: CharacterPoseName;
  /** Alternate pose-name field. */
  name?: CharacterPoseName;
  /** Normalized pose phase in cycles. */
  time?: number;
  /** Alternate normalized phase field. */
  phase?: number;
  /** Motion amplitude in the range 0 through 1. */
  amount?: number;
  /** Alternate amplitude field. */
  intensity?: number;
}

/** Gaze controls for a character head. */
export interface CharacterLookOptions {
  /** Blend weight in the range 0 through 1. */
  weight?: number;
}

/** Mutable state retained in each rig's `userData.rig` object. */
export interface CharacterRigState {
  /** Rig tint. */
  color: number | string;
  /** Current procedural pose. */
  pose: CharacterPoseName;
  /** Pose phase in cycles. */
  poseTime: number;
  /** World-space gaze target, or null when gaze is cleared. */
  lookTarget: [number, number, number] | null;
  /** Gaze blend weight in the range 0 through 1. */
  gazeWeight: number;
  /** Named speech viseme weights in the range 0 through 1. */
  visemes: Record<string, number>;
  /** Weight snapshot copied to the renderer. */
  morphWeights: Record<string, number>;
}

/** Creates a named group with head, torso, limb, and mouth child groups. */
export declare function createCharacterRig(name: string, color?: number | string): Group;

/** Applies a procedural pose and returns the mutated rig state. */
export declare function setCharacterPose(rig: Group, spec?: CharacterPoseSpec): CharacterRigState;

/** Rotates the head toward a world point and records the gaze weight. */
export declare function setCharacterLookAt(rig: Group, target: CharacterLookTarget, options?: CharacterLookOptions): CharacterRigState;

/** Clamps named viseme weights, updates the mouth, and returns the morph snapshot. */
export declare function applyVisemeWeights(rig: Group, weights?: Record<string, number>): Record<string, number>;
