/**
 * Type used for vec3 values in the Casimir SDK.
 */

export type Vec3 = readonly [number, number, number] | Float32Array;
/**
 * Type used for quat values in the Casimir SDK.
 */

export type Quat = readonly [number, number, number, number] | Float32Array;
/**
 * Type used for world ID values in the Casimir SDK.
 */

export type WorldId = number;
/**
 * Type used for shape ID values in the Casimir SDK.
 */

export type ShapeId = number;
/**
 * Type used for body ID values in the Casimir SDK.
 */

export type BodyId = number;
/**
 * Type used for constraint ID values in the Casimir SDK.
 */

export type ConstraintId = number;
/**
 * Type used for character ID values in the Casimir SDK.
 */

export type CharacterId = number;
/**
 * Type used for handle ID values in the Casimir SDK.
 */

export type HandleId<T> = T | { readonly id: T | 0 };

/**
 * Named numeric values exposed as MotionType.
 */

export const MotionType: Readonly<{ STATIC: 0; KINEMATIC: 1; DYNAMIC: 2 }>;
/**
 * Named numeric values exposed as ShapeType.
 */

export const ShapeType: Readonly<{
  BOX: 0; SPHERE: 1; CAPSULE: 2; CONVEX_HULL: 3; STATIC_MESH: 4;
}>;
/**
 * Named numeric values exposed as ConstraintType.
 */

export const ConstraintType: Readonly<{
  FIXED: 0; HINGE: 1; POINT: 2; DISTANCE: 3; SIX_DOF: 4;
}>;
/**
 * Named numeric values exposed as ContactEventType.
 */

export const ContactEventType: Readonly<{ ADDED: 1; PERSISTED: 2; REMOVED: 3 }>;
/**
 * Named numeric values exposed as GroundState.
 */

export const GroundState: Readonly<{
  ON_GROUND: 0; STEEP_GROUND: 1; NOT_SUPPORTED: 2; IN_AIR: 3;
}>;

/**
 * Native C structure size reported by the runtime ABI.
 */

export interface PhysicsCapabilities {
  /**
   * Native C structure size reported by the runtime ABI.
   */

  readonly structSize: number;
  /**
   * Numeric setting or measurement for `abiVersion`.
   */

  readonly abiVersion: number;
  /**
   * Text identifier or label for `joltVersion`.
   */

  readonly joltVersion: string;
  /**
   * deterministic bound used by PhysicsCapabilities.
   */

  readonly deterministic: boolean;
  /**
   * Avx2 stored by this object.
   */

  readonly avx2: boolean;
  /**
   * max threads bound used by PhysicsCapabilities.
   */

  readonly maxThreads: number;
  /**
   * Numeric setting or measurement for `supportedShapes`.
   */

  readonly supportedShapes: number;
}
/**
 * Configuration values accepted by world.
 */

export interface WorldOptions {
  /**
   * max bodies bound used by WorldOptions.
   */

  maxBodies?: number;
  /**
   * max body pairs bound used by WorldOptions.
   */

  maxBodyPairs?: number;
  /**
   * max contact constraints bound used by WorldOptions.
   */

  maxContactConstraints?: number;
  /**
   * The temp Allocator Bytes value in bytes for WorldOptions.
   */

  tempAllocatorBytes?: number;
  /**
   * max threads bound used by WorldOptions.
   */

  maxThreads?: number;
  /**
   * Acceleration vector applied to dynamic bodies in meters per second squared.
   */

  gravity?: Vec3;
  /**
   * max rays bound used by WorldOptions.
   */

  maxRays?: number;
  /**
   * max contact events bound used by WorldOptions.
   */

  maxContactEvents?: number;
}
interface BodyCommon {
  motionType?: 'static' | 'kinematic' | 'dynamic';
  position?: Vec3; rotation?: Quat; mass?: number; friction?: number;
  restitution?: number; linearDamping?: number; angularDamping?: number; isSensor?: boolean;
}
/**
 * Type used for shape descriptor values in the Casimir SDK.
 */

export type ShapeDescriptor =
  | { shapeType: 'box'; halfExtents: Vec3 }
  | { shapeType: 'sphere'; radius: number }
  | { shapeType: 'capsule'; radius: number; halfHeight: number }
  | { shapeType: 'convex_hull'; vertices: Float32Array }
  | { shapeType: 'static_mesh'; vertices: Float32Array; indices: Uint32Array };
/**
 * Type used for body descriptor values in the Casimir SDK.
 */

export type BodyDescriptor =
  | (BodyCommon & { shapeId: HandleId<ShapeId>; shapeType?: never })
  | (BodyCommon & ShapeDescriptor);
/**
 * Type used for shape cast descriptor values in the Casimir SDK.
 */

export type ShapeCastDescriptor =
  | { shapeType: 'box'; position: Vec3; rotation?: Quat; direction: Vec3; halfExtents: Vec3 }
  | { shapeType: 'sphere'; position: Vec3; rotation?: Quat; direction: Vec3; radius: number }
  | { shapeType: 'capsule'; position: Vec3; rotation?: Quat; direction: Vec3; radius: number; halfHeight: number }
  | { shapeId: HandleId<ShapeId>; shapeType?: never; position: Vec3; rotation?: Quat; direction: Vec3 };
/**
 * Describes the constraint values consumed by the native API.
 */

export interface ConstraintDescriptor {
  /**
   * Kind or type selected for this value.
   */

  type: 0 | 1 | 2 | 3 | 4;
  /**
   * Selected state of `bodyA`.
   */

  bodyA?: HandleId<BodyId> | 0;
  /**
   * Second rigid body participating in the contact.
   */

  bodyB: HandleId<BodyId>;
  /**
   * First endpoint of the segment.
   */

  pointA: Vec3;
  /**
   * Second endpoint of the segment.
   */

  pointB: Vec3;
  /**
   * Axis stored by this object.
   */

  axis?: Vec3;
  /**
   * Secondary axis stored by this object.
   */

  secondaryAxis?: Vec3;
  /**
   * limit min bound used by ConstraintDescriptor.
   */

  limitMin?: number;
  /**
   * limit max bound used by ConstraintDescriptor.
   */

  limitMax?: number;
  /**
   * Desired joint velocity used by the enabled motor.
   */

  targetVelocity?: number;
  /**
   * max force bound used by ConstraintDescriptor.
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
 * Describes the character values consumed by the native API.
 */

export interface CharacterDescriptor {
  /**
   * Radius in scene units.
   */

  radius: number;
  /**
   * Half-height of the capsule segment in scene units.
   */

  halfHeight: number;
  /**
   * Position vector in the coordinate space documented by the owner.
   */

  position: Vec3;
  /**
   * max slope angle deg bound used by CharacterDescriptor.
   */

  maxSlopeAngleDeg?: number;
  /**
   * Rigid-body mass in kilograms; zero denotes an immovable body.
   */

  mass?: number;
  /**
   * max strength bound used by CharacterDescriptor.
   */

  maxStrength?: number;
  /**
   * Maximum obstacle height the character may step over.
   */

  stepUpHeight?: number;
}
/**
 * Value returned by this operation.
 */

export interface CharacterState {
  /**
   * Position vector in the coordinate space documented by the owner.
   */

  readonly position: readonly [number, number, number];
  /**
   * Numeric setting or measurement for `velocity`.
   */

  readonly velocity: readonly [number, number, number];
  /**
   * Numeric setting or measurement for `groundNormal`.
   */

  readonly groundNormal: readonly [number, number, number];
  /**
   * Selected state of `groundState`.
   */

  readonly groundState: 0 | 1 | 2 | 3;
  /** Readable classification of `groundState`. */
  readonly groundStateName:
    'on_ground' | 'on_steep_ground' | 'not_supported' | 'in_air';
  /**
   * Selected state of `groundBodyId`.
   */

  readonly groundBodyId: BodyId | 0;
}
/**
 * Whether the query found an intersection.
 */

export interface ShapeCastHit {
  /**
   * Whether the query found an intersection.
   */

  readonly hit: boolean;
  /**
   * Selected state of `bodyId`.
   */

  readonly bodyId: BodyId | 0;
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
 * Structured native record returned or accepted by this facade.
 */

export interface ContactEvent {
  /**
   * Kind or type selected for this value.
   */

  readonly type: 1 | 2 | 3;
  /**
   * First rigid body participating in the contact.
   */

  readonly bodyA: BodyId;
  /**
   * Second rigid body participating in the contact.
   */

  readonly bodyB: BodyId;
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
 * Value returned by this operation.
 */

export interface StepStats {
  /**
   * Number of active values represented by StepStats.
   */

  readonly activeCount: number;
  /**
   * Numeric setting or measurement for `totalBodies`.
   */

  readonly totalBodies: number;
  /**
   * step time in milliseconds.
   */

  readonly stepMs: number;
  /**
   * Numeric setting or measurement for `errorSeq`.
   */

  readonly errorSeq: number;
}
/**
 * Structured native record returned or accepted by this facade.
 */

export interface RaycastScratch {
  /**
   * Start points of rays traced by the operation.
   */

  readonly origins: Float32Array;
  /**
   * Direction vectors sampled or returned by the operation.
   */

  readonly directions: Float32Array;
  /**
   * max distances bound used by RaycastScratch.
   */

  readonly maxDistances: Float32Array;
  /**
   * Rigid-body identifiers selected for the query.
   */

  readonly bodyIds: Uint32Array;
  /**
   * Ordered raycast intersections returned by the query.
   */

  readonly hits: Float32Array;
}

/**
 * Owned reference to a collision shape.
 */

export class ShapeHandle {
  /**
   * Stable identifier.
   */

  readonly id: ShapeId | 0;
  /**
   * Whether the owning resource has been destroyed and must no longer be used.
   */

  readonly destroyed: boolean;
  /**
   * Releases native resources held by this ShapeHandle.
   * @returns {void} Completes without returning a value.
   */
  destroy(): void;
}
/**
 * Owned reference to a rigid body.
 */

export class BodyHandle {
  /**
   * Stable identifier.
   */

  readonly id: BodyId | 0;
  /**
   * Whether the owning resource has been destroyed and must no longer be used.
   */

  readonly destroyed: boolean;
  /**
   * Releases native resources held by this BodyHandle.
   * @returns {void} Completes without returning a value.
   */
  destroy(): void;
}
/**
 * Owned reference to a joint or constraint.
 */

export class ConstraintHandle {
  /**
   * Stable identifier.
   */

  readonly id: ConstraintId | 0;
  /**
   * Whether the owning resource has been destroyed and must no longer be used.
   */

  readonly destroyed: boolean;
  /**
   * Releases native resources held by this ConstraintHandle.
   * @returns {void} Completes without returning a value.
   */
  destroy(): void;
}
/**
 * Owned reference to a virtual character.
 */

export class CharacterHandle {
  /**
   * Stable identifier.
   */

  readonly id: CharacterId | 0;
  /**
   * Whether the owning resource has been destroyed and must no longer be used.
   */

  readonly destroyed: boolean;
  /**
   * Releases native resources held by this CharacterHandle.
   * @returns {void} Completes without returning a value.
   */
  destroy(): void;
}

/**
 * Physics world containing owned bodies, constraints, characters, and query storage.
 */

export class JoltWorld {
  /**
   * Stable identifier.
   */

  readonly id: WorldId | 0;
  /**
   * Whether this facade is backed by the native implementation.
   */

  readonly isNative: boolean;
  /**
   * Whether the owning resource has been destroyed and must no longer be used.
   */

  readonly destroyed: boolean;
  /**
   * max rays bound used by JoltWorld.
   */

  readonly maxRays: number;
  /**
   * max contact events bound used by JoltWorld.
   */

  readonly maxContactEvents: number;
  /**
   * Raycast scratch stored by this object.
   */

  readonly raycastScratch: RaycastScratch;
  /**
   * Number of last contact values represented by JoltWorld.
   */

  readonly lastContactCount: number;
  /**
   * Number of last contact dropped values represented by JoltWorld.
   */

  readonly lastContactDroppedCount: number;
  /**
   * Last step stats stored by this object.
   */

  readonly lastStepStats: StepStats;
  /**
   * Creates a shape for JoltWorld.
   * @param {ShapeDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {ShapeHandle}
   */
  createShape(descriptor: ShapeDescriptor): ShapeHandle;
  /**
   * Releases native resources held by this JoltWorld.
   * @param {HandleId<ShapeId>} shape - Shape used by this call.
   * @returns {void} Completes without returning a value.
   */
  destroyShape(shape: HandleId<ShapeId>): void;
  /**
   * Creates a body for JoltWorld.
   * @param {BodyDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {BodyHandle}
   */
  createBody(descriptor: BodyDescriptor): BodyHandle;
  /**
   * Removes the identified item from this JoltWorld.
   * @param {HandleId<BodyId>} body - Body used by this call.
   * @returns {void} Completes without returning a value.
   */
  removeBody(body: HandleId<BodyId>): void;
  /**
   * Sets the body transform represented by this JoltWorld.
   * @param {HandleId<BodyId>} body - Body used by this call.
   * @param {Vec3} position - Position vector in the coordinate space documented by the owner.
   * @param {Quat} rotation - Rotation represented in the convention documented by the owner.
   * @param {boolean} [activate] - Whether activate is enabled for this operation.
   * @returns {void} Completes without returning a value.
   */
  setBodyTransform(body: HandleId<BodyId>, position: Vec3, rotation: Quat, activate?: boolean): void;
  /**
   * Sets the body velocity represented by this JoltWorld.
   * @param {HandleId<BodyId>} body - Body used by this call.
   * @param {Vec3} linearVelocity - Linear velocity used by this call.
   * @param {Vec3} angularVelocity - Angular velocity used by this call.
   * @returns {void} Completes without returning a value.
   */
  setBodyVelocity(body: HandleId<BodyId>, linearVelocity: Vec3, angularVelocity: Vec3): void;
  /**
   * Applies impulse to the values held by JoltWorld.
   * @param {HandleId<BodyId>} body - Body used by this call.
   * @param {Vec3} impulse - Impulse used by this call.
   * @param {Vec3 | null} [worldPoint] - World point used by this call.
   * @returns {void} Completes without returning a value.
   */
  applyImpulse(body: HandleId<BodyId>, impulse: Vec3, worldPoint?: Vec3 | null): void;
  /**
   * Applies force to the values held by JoltWorld.
   * @param {HandleId<BodyId>} body - Body used by this call.
   * @param {Vec3} force - Force used by this call.
   * @param {Vec3 | null} [worldPoint] - World point used by this call.
   * @returns {void} Completes without returning a value.
   */
  applyForce(body: HandleId<BodyId>, force: Vec3, worldPoint?: Vec3 | null): void;
  /**
   * Computes raycast batch results for JoltWorld.
   * @param {Float32Array} origins - Origins used by this call.
   * @param {Float32Array} directions - Ordered direction vectors in world coordinates.
   * @param {Float32Array} maxDistances - max distances bound used by this operation.
   * @param {Uint32Array | null} [outBodyIds] - Identifiers selected for out body ids.
   * @param {Float32Array | null} [outHits] - Out hits used by this call.
   * @returns {number} Returns the scalar quantity computed by this call.
   */
  raycastBatch(
    origins: Float32Array, directions: Float32Array, maxDistances: Float32Array,
    outBodyIds?: Uint32Array | null, outHits?: Float32Array | null,
  ): number;
  /**
   * Computes shape cast results for JoltWorld.
   * @param {ShapeCastDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {ShapeCastHit | null} Returns the ShapeCastHit value, or null when unavailable.
   */
  shapeCast(descriptor: ShapeCastDescriptor): ShapeCastHit | null;
  /**
   * Creates a constraint for JoltWorld.
   * @param {ConstraintDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {ConstraintHandle}
   */
  createConstraint(descriptor: ConstraintDescriptor): ConstraintHandle;
  /**
   * Removes the identified item from this JoltWorld.
   * @param {HandleId<ConstraintId>} constraint - Constraint used by this call.
   * @returns {void} Completes without returning a value.
   */
  removeConstraint(constraint: HandleId<ConstraintId>): void;
  /**
   * Removes and returns queued contact events records for JoltWorld.
   * @returns {Readonly<{ count: number; droppedCount: number }>}
   */
  drainContactEvents(): Readonly<{ count: number; droppedCount: number }>;
  /**
   * Returns the contact event represented by this JoltWorld.
   * @param {number} index - Zero-based position in the owning collection.
   * @returns {ContactEvent | null} Returns the ContactEvent value, or null when unavailable.
   */
  getContactEvent(index: number): ContactEvent | null;
  /**
   * Creates a character for JoltWorld.
   * @param {CharacterDescriptor} descriptor - Descriptor for the object or operation.
   * @returns {CharacterHandle}
   */
  createCharacter(descriptor: CharacterDescriptor): CharacterHandle;
  /**
   * Updates the character state of this JoltWorld.
   * @param {HandleId<CharacterId>} character - Character used by this call.
   * @param {number} fixedDeltaSeconds - Duration or time value in seconds.
   * @param {Vec3} desiredVelocity - Desired velocity used by this call.
   * @returns {CharacterState | null} Returns the CharacterState value, or null when unavailable.
   */
  updateCharacter(character: HandleId<CharacterId>, fixedDeltaSeconds: number, desiredVelocity: Vec3): CharacterState | null;
  /**
   * Releases native resources held by this JoltWorld.
   * @param {HandleId<CharacterId>} character - Character used by this call.
   * @returns {void} Completes without returning a value.
   */
  destroyCharacter(character: HandleId<CharacterId>): void;
  /**
   * Updates  on JoltWorld.
   * @param {number} fixedDeltaSeconds - Duration or time value in seconds.
   * @param {number} [collisionSteps] - Collision steps used by this call.
   * @returns {StepStats}
   */
  step(fixedDeltaSeconds: number, collisionSteps?: number): StepStats;
  /**
   * Returns the active transforms for JoltWorld.
   * @param {Uint32Array} bodyIds - Identifiers selected for body ids.
   * @param {Float32Array} transforms - transforms time in milliseconds.
   * @returns {number} Returns the scalar quantity computed by this call.
   */
  readActiveTransforms(bodyIds: Uint32Array, transforms: Float32Array): number;
  /**
   * Returns the last error represented by this JoltWorld.
   * @returns {Readonly<{ seq: number; message: string }>}
   */
  getLastError(): Readonly<{ seq: number; message: string }>;
  /**
   * Releases native resources held by this JoltWorld.
   * @returns {void} Completes without returning a value.
   */
  destroy(): void;
}
/**
 * Factory for independent Jolt simulation worlds.
 */

export class JoltPhysics {
  /**
   * Whether this facade is backed by the native implementation.
   */

  readonly isNative: boolean;
  /**
   * Selected state of `capabilities`.
   */

  readonly capabilities: PhysicsCapabilities | null;
  /**
   * Creates a world for JoltPhysics.
   * @param {WorldOptions} [options] - Native tuning and limit overrides applied to the call.
   * @returns {JoltWorld}
   */
  createWorld(options?: WorldOptions): JoltWorld;
  /**
   * Returns the last error represented by this JoltPhysics.
   * @returns {Readonly<{ seq: number; message: string }>}
   */
  getLastError(): Readonly<{ seq: number; message: string }>;
}
/**
 * Reports whether the current host provides native physics.
 */

export function isNativePhysicsSupported(): boolean;
/**
 * Returns native physics capabilities.
 */

export function getPhysicsCapabilities(): PhysicsCapabilities | null;
/**
 * Returns the shared physics factory.
 */

export function requestPhysics(): JoltPhysics;
