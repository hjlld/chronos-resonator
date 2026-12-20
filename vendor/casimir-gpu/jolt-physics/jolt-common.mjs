/**
		* Rigid-body motion behaviors.
		* @type {typeof import('@casimir-gpu/jolt-physics').MotionType}
		*/
export const MotionType = Object.freeze( {
	STATIC: 0,
	KINEMATIC: 1,
	DYNAMIC: 2,
} );

/**
		* Collision-shape kinds.
		* @type {typeof import('@casimir-gpu/jolt-physics').ShapeType}
		*/
export const ShapeType = Object.freeze( {
	BOX: 0,
	SPHERE: 1,
	CAPSULE: 2,
	CONVEX_HULL: 3,
	STATIC_MESH: 4,
} );

/**
		* Supported joint and constraint kinds.
		* @type {typeof import('@casimir-gpu/jolt-physics').ConstraintType}
		*/
export const ConstraintType = Object.freeze( {
	FIXED: 0,
	HINGE: 1,
	POINT: 2,
	DISTANCE: 3,
	SIX_DOF: 4,
} );

/**
		* Lifecycle values for contact events.
		* @type {typeof import('@casimir-gpu/jolt-physics').ContactEventType}
		*/
export const ContactEventType = Object.freeze( {
	ADDED: 1,
	PERSISTED: 2,
	REMOVED: 3,
} );

/**
		* Surface-support classifications for character controllers.
		* @type {typeof import('@casimir-gpu/jolt-physics').GroundState}
		*/
export const GroundState = Object.freeze( {
	ON_GROUND: 0,
	STEEP_GROUND: 1,
	NOT_SUPPORTED: 2,
	IN_AIR: 3,
} );

export const GROUND_STATE_NAMES = Object.freeze( [
	'on_ground', 'on_steep_ground', 'not_supported', 'in_air',
] );

export function characterizeGroundState( state ) {

	if ( ! state ) return null;
	const groundState = Number( state.groundState );
	return Object.freeze( {
		...state,
		groundStateName: GROUND_STATE_NAMES[ groundState ] ?? 'not_supported',
	} );

}

export const EMPTY_STEP_STATS = Object.freeze( {
	activeCount: 0,
	totalBodies: 0,
	stepMs: 0,
	errorSeq: 0,
} );

export class PhysicsHandle {

	constructor( world, id ) {

		this._world = world;
		this.id = Number( id ) || 0;
		this.destroyed = false;

	}

	destroy() {

		if ( this.destroyed ) return;
		this.destroyed = true;
		this._destroyOwner();

	}

	_destroyOwner() {}

}

/** Owned reference to a collision shape. */
export class ShapeHandle extends PhysicsHandle {

	_destroyOwner() {

		this._world?.destroyShape( this.id );

	}

}

/** Owned reference to a rigid body. */
export class BodyHandle extends PhysicsHandle {

	_destroyOwner() {

		this._world?.removeBody( this.id );

	}

}

/** Owned reference to a joint or constraint. */
export class ConstraintHandle extends PhysicsHandle {

	_destroyOwner() {

		this._world?.removeConstraint( this.id );

	}

}

/** Owned reference to a virtual character. */
export class CharacterHandle extends PhysicsHandle {

	_destroyOwner() {

		this._world?.destroyCharacter( this.id );

	}

}

export function createFallbackNative() {

	return Object.freeze( {
		getCaps: () => null,
		getLastError: () => ( { seq: 0, message: 'native physics unavailable' } ),
		createWorld: () => 0,
	} );

}

export function resolveHandleId( value ) {

	if ( value && typeof value === 'object' ) return Number( value.id ) || 0;
	return Number( value ) || 0;

}

export function controlsLength( value ) {

	return Number.isFinite( value?.length ) ? Math.max( 0, value.length ) : 0;

}

/**
		* Reports whether the current host provides native physics.
		* @returns {boolean} True when a native world factory is available.
		*/
export function isNativePhysicsSupported() {

	const native = globalThis.casimir?.physics;
	return !! native && typeof native.createWorld === 'function';

}
