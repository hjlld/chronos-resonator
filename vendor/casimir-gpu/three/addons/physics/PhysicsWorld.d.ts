import type { BufferGeometry, Mesh, Object3D } from '@casimir-gpu/three';
import type {
  BodyDescriptor, BodyHandle, CharacterHandle, CharacterState, ConstraintHandle,
  JoltPhysics, JoltWorld, ShapeDescriptor, ShapeHandle, StepStats, Vec3, WorldOptions,
} from '@casimir-gpu/jolt-physics';

/** Geometry or collision descriptor accepted when adding a body. */
export type PhysicsGeometrySource = Object3D | Mesh | BufferGeometry | ShapeDescriptor;

/** Options for constructing an adapter around an existing or newly created native world. */
export interface PhysicsWorldOptions extends WorldOptions {
  /** Native physics factory used when no world is supplied. */
  physics?: JoltPhysics;
  /** Pre-existing native world that the adapter owns. */
  world?: JoltWorld;
}

/**
 * Configuration values accepted by physics body.
 */

export interface PhysicsBodyOptions {
  /**
   * Selected state of `motionType`.
   */

  motionType?: 'static' | 'kinematic' | 'dynamic' | 0 | 1 | 2;
  /**
   * Numeric setting or measurement for `shapeType`.
   */

  shapeType?: 'box' | 'sphere' | 'convexHull' | 'convex' | 'staticMesh' | 'mesh' | number;
  /**
   * Collision shape stored by this object.
   */

  collisionShape?: PhysicsBodyOptions['shapeType'];
  /**
   * Position vector in the coordinate space documented by the owner.
   */

  position?: Vec3;
  /**
   * Rotation represented in the convention documented by the owner.
   */

  rotation?: readonly [number, number, number, number] | Float32Array;
  /**
   * Rigid-body mass in kilograms; zero denotes an immovable body.
   */

  mass?: number;
  /**
   * Numeric setting or measurement for `friction`.
   */

  friction?: number;
  /**
   * Numeric setting or measurement for `restitution`.
   */

  restitution?: number;
  /**
   * Numeric setting or measurement for `linearDamping`.
   */

  linearDamping?: number;
  /**
   * Numeric setting or measurement for `angularDamping`.
   */

  angularDamping?: number;
  /**
   * Read-only type-guard flag for the `isSensor` capability check.
   */

  isSensor?: boolean;
  /**
   * Whether the body reports contacts without participating in collision response.
   */

  sensor?: boolean;
  /**
   * Geometry buffers and primitive layout used for rasterization.
   */

  geometry?: PhysicsGeometrySource;
}

/**
 * Represents one physics body entry item returned by the API.
 */

export interface PhysicsBodyEntry {
  /**
   * Physics body represented by this wrapper.
   */

  readonly body: BodyHandle;
  /**
   * Collision shape geometry used by the body.
   */

  readonly shape: ShapeHandle;
  /**
   * Scene object affected by this operation.
   */

  readonly object: Object3D;
  /**
   * Selected state of `motionType`.
   */

  readonly motionType: 0 | 1 | 2;
  /**
   * Selected state of `motionName`.
   */

  readonly motionName: 'static' | 'kinematic' | 'dynamic';
  /**
   * Whether the body reports contacts without participating in collision response.
   */

  readonly sensor: boolean;
}

/**
 * Configuration values accepted by physics constraint.
 */

export interface PhysicsConstraintOptions {
  /**
   * Kind or type selected for this value.
   */

  type?: 'fixed' | 'hinge' | 'point' | 'distance' | 'sixDOF' | 0 | 1 | 2 | 3 | 4;
  /**
   * Selected state of `bodyA`.
   */

  bodyA?: PhysicsBodyEntry | BodyHandle | Object3D;
  /**
   * Selected state of `bodyB`.
   */

  bodyB?: PhysicsBodyEntry | BodyHandle | Object3D;
  /**
   * First endpoint of the segment.
   */

  pointA?: Vec3;
  /**
   * Second endpoint of the segment.
   */

  pointB?: Vec3;
  /**
   * Axis stored by this object.
   */

  axis?: Vec3;
  /**
   * Secondary axis stored by this object.
   */

  secondaryAxis?: Vec3;
  /**
   * limit min bound used by PhysicsConstraintOptions.
   */

  limitMin?: number;
  /**
   * limit max bound used by PhysicsConstraintOptions.
   */

  limitMax?: number;
  /**
   * Desired joint velocity used by the enabled motor.
   */

  targetVelocity?: number;
  /**
   * max force bound used by PhysicsConstraintOptions.
   */

  maxForce?: number;
  /**
   * Whether joint limits are enforced during simulation.
   */

  enableLimits?: boolean;
  /**
   * Whether the joint motor drives toward targetVelocity.
   */

  enableMotor?: boolean;
}

/**
 * Configuration values accepted by physics character.
 */

export interface PhysicsCharacterOptions {
  /**
   * Radius in scene units.
   */

  radius?: number;
  /**
   * Half-height of the capsule segment in scene units.
   */

  halfHeight?: number;
  /**
   * Position vector in the coordinate space documented by the owner.
   */

  position?: Vec3;
  /**
   * max slope angle deg bound used by PhysicsCharacterOptions.
   */

  maxSlopeAngleDeg?: number;
  /**
   * Rigid-body mass in kilograms; zero denotes an immovable body.
   */

  mass?: number;
  /**
   * max strength bound used by PhysicsCharacterOptions.
   */

  maxStrength?: number;
  /**
   * Maximum obstacle height the character may step over.
   */

  stepUpHeight?: number;
}

/**
 * Structured native record returned or accepted by this facade.
 */

export interface PhysicsContactEvent {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 1 | 2 | 3;
  /**
   * Selected state of `typeName`.
   */

  readonly typeName: 'added' | 'persisted' | 'removed';
  /**
   * Selected state of `bodyA`.
   */

  readonly bodyA: PhysicsBodyEntry | null;
  /**
   * Selected state of `bodyB`.
   */

  readonly bodyB: PhysicsBodyEntry | null;
  /**
   * Selected state of `objectA`.
   */

  readonly objectA: Object3D | null;
  /**
   * Selected state of `objectB`.
   */

  readonly objectB: Object3D | null;
  /**
   * Hit position in world space as x, y, z components.
   */

  readonly point: readonly [number, number, number];
  /**
   * Surface normal at the intersection in world space.
   */

  readonly normal: readonly [number, number, number];
  /**
   * Contact impulse magnitude applied during the simulation step.
   */

  readonly impulse: number;
}

/**
 * Whether the query found an intersection.
 */

export interface PhysicsRaycastHit {
  /**
   * Hit stored by this object.
   */

  readonly hit: true;
  /**
   * Selected state of `body`.
   */

  readonly body: PhysicsBodyEntry | null;
  /**
   * Selected state of `object`.
   */

  readonly object: Object3D | null;
  /**
   * Distance along the ray from its origin to the intersection.
   */

  readonly distance: number;
  /**
   * Normalized distance to the first hit along the cast segment.
   */

  readonly fraction: number;
  /**
   * Hit position in world space as x, y, z components.
   */

  readonly point: readonly [number, number, number];
  /**
   * Surface normal at the intersection in world space.
   */

  readonly normal: readonly [number, number, number];
}

/**
 * Three-scene adapter for owned rigid bodies, constraints, characters, and queries.
 */

export class PhysicsWorld {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {PhysicsWorldOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: PhysicsWorldOptions);
  /**
   * Physics world simulation state.
   */

  readonly world: JoltWorld;
  /**
   * Whether this facade is backed by the native implementation.
   */

  readonly isNative: boolean;
  /**
   * Number of live rigid bodies managed by this adapter.
   */

  readonly bodyCount: number;
  /**
   * Number of live constraints managed by this adapter.
   */

  readonly constraintCount: number;
  /**
   * Ordered entries exposed through `bodies`.
   */

  readonly bodies: readonly PhysicsBodyEntry[];
  /**
   * Disposed stored by this object.
   */

  readonly disposed: boolean;
  /**
   * Last step stats stored by this object.
   */

  readonly lastStepStats: StepStats;
  /**
   * Ordered entries exposed through `lastContacts`.
   */

  readonly lastContacts: readonly PhysicsContactEvent[];
  /**
   * Adds the supplied input to this PhysicsWorld.
   * @param {Object3D} object3d - Object whose transform is read or changed.
   * @param {PhysicsBodyOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {PhysicsBodyEntry}
   */
  addBody(object3d: Object3D, options?: PhysicsBodyOptions): PhysicsBodyEntry;
  /**
   * Removes the identified item from this PhysicsWorld.
   * @param {PhysicsBodyEntry | BodyHandle} entry - Entry used by this call.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  removeBody(entry: PhysicsBodyEntry | BodyHandle): boolean;
  /**
   * Adds the supplied input to this PhysicsWorld.
   * @param {PhysicsConstraintOptions} description - Description of the object or operation.
   * @returns {ConstraintHandle}
   */
  addConstraint(description: PhysicsConstraintOptions): ConstraintHandle;
  /**
   * Removes the identified item from this PhysicsWorld.
   * @param {ConstraintHandle | number} handle - Handle used by this call.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  removeConstraint(handle: ConstraintHandle | number): boolean;
  /**
   * Creates a character for PhysicsWorld.
   * @param {Object3D} object3d - Object whose transform is read or changed.
   * @param {PhysicsCharacterOptions} [description] - Description of the object or operation.
   * @returns {CharacterHandle}
   */
  createCharacter(object3d: Object3D, description?: PhysicsCharacterOptions): CharacterHandle;
  /**
   * Updates the character state of this PhysicsWorld.
   * @param {CharacterHandle | number} handle - Handle used by this call.
   * @param {number} deltaSeconds - Elapsed time in seconds.
   * @param {Vec3} [velocity] - Velocity used by this call.
   * @returns {CharacterState | null} Returns the CharacterState value, or null when unavailable.
   */
  updateCharacter(
    handle: CharacterHandle | number, deltaSeconds: number, velocity?: Vec3,
  ): CharacterState | null;
  /**
   * On contact using the native resources bound to the owning object.
   * @param {(event: PhysicsContactEvent) => void} callback - Callback that handles callback for this operation.
   * @returns {() => boolean}
   */
  onContact(callback: (event: PhysicsContactEvent) => void): () => boolean;
  /**
   * Computes raycast results for PhysicsWorld.
   * @param {Vec3} origin - Origin used by this call.
   * @param {Vec3} direction - Normalized direction in world coordinates.
   * @param {number} [maxDistance] - max distance bound used by this operation.
   * @returns {PhysicsRaycastHit | null} Returns the PhysicsRaycastHit value, or null when unavailable.
   */
  raycast(origin: Vec3, direction: Vec3, maxDistance?: number): PhysicsRaycastHit | null;
  /**
   * Updates  on PhysicsWorld.
   * @param {number} deltaSeconds - Elapsed time in seconds.
   * @param {number} [collisionSteps] - Collision steps used by this call.
   * @returns {{ syncedBodies: number; contacts: PhysicsContactEvent[]; droppedContacts: number; }}
   */
  step(deltaSeconds: number, collisionSteps?: number): {
    syncedBodies: number; contacts: PhysicsContactEvent[]; droppedContacts: number;
  };
  /**
   * Releases native resources held by this PhysicsWorld.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}

export default PhysicsWorld;
