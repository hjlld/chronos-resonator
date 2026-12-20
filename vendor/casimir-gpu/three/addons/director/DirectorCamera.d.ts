import type { PerspectiveCamera } from '@casimir-gpu/three';

/** Camera shot names understood by the Director camera presets. */
export type DirectorCameraShot = 'wide' | 'medium' | 'closeup' | 'orbit' | 'tracking';

/** Built-in shot names accepted by `cameraPreset` and `applyCameraShot`. */
export declare const CAMERA_SHOTS: readonly DirectorCameraShot[];

/** Parameters for a deterministic camera composition. */
export interface CameraPresetOptions {
  /** Camera distance from the subject in scene units. */
  distance?: number;
  /** Timeline time used by tracking and orbit compositions. */
  time?: number;
  /** Azimuth around the subject in radians. */
  azimuth?: number;
  /** Elevation above the subject plane in radians. */
  elevation?: number;
  /** Vertical field of view in radians. */
  fov?: number;
}

/** Resolved camera position, orientation, and projection. */
export interface CameraPreset {
  /** Selected shot name. */
  readonly name: DirectorCameraShot;
  /** World-space camera position. */
  readonly position: readonly [number, number, number];
  /** World-space point observed by the camera. */
  readonly target: readonly [number, number, number];
  /** Vertical field of view in radians. */
  readonly fov: number;
  /** Timeline time in seconds. */
  readonly time: number;
}

/** Named shot selection and optional preset overrides. */
export interface CameraShotSpec extends CameraPresetOptions {
  /** Shot name. */
  name?: DirectorCameraShot;
  /** Alternate shot name. */
  preset?: DirectorCameraShot;
  /** Alternate shot name used by timeline data. */
  shot?: DirectorCameraShot;
  /** Subject position in world coordinates. */
  subject?: readonly [number, number, number];
  /** Alternate subject position. */
  target?: readonly [number, number, number];
}

/** Native physics query required for camera occlusion checks. */
export interface CameraOcclusionHit {
  /** Whether the ray intersected a collider. */
  readonly hit?: boolean;
}

/** Native physics query required for camera occlusion checks. */
export interface CameraObstructionWorld {
  /** Returns a hit when a ray intersects geometry within the supplied distance. */
  raycast(origin: readonly [number, number, number], direction: readonly [number, number, number], maxDistance?: number): CameraOcclusionHit | null;
}

/** Computes a deterministic camera position and projection without mutating a camera. */
export declare function cameraPreset(name: string, subject?: readonly number[], options?: CameraPresetOptions): Readonly<CameraPreset>;

/** Applies a resolved Director shot to a camera and returns the resolved values. */
export declare function applyCameraShot(camera: PerspectiveCamera, spec?: CameraShotSpec): Readonly<CameraPreset>;

/** Tests whether native physics geometry obstructs the line from camera to target. */
export declare function hasCameraObstruction(camera: PerspectiveCamera, target: readonly number[], physicsWorld?: CameraObstructionWorld | null): boolean;
