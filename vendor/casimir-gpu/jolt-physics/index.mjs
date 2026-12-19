// Tier 1 engine-independent Casimir physics API.
// Native availability is detected once at the package boundary. In a regular
// browser every world and handle remains a safe no-op object.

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

const GROUND_STATE_NAMES = Object.freeze( [
	'on_ground', 'on_steep_ground', 'not_supported', 'in_air',
] );

function characterizeGroundState( state ) {

	if ( ! state ) return null;
	const groundState = Number( state.groundState );
	return Object.freeze( {
		...state,
		groundStateName: GROUND_STATE_NAMES[ groundState ] ?? 'not_supported',
	} );

}

const EMPTY_STEP_STATS = Object.freeze( {
	activeCount: 0,
	totalBodies: 0,
	stepMs: 0,
	errorSeq: 0,
} );

class PhysicsHandle {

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

function createFallbackNative() {

	return Object.freeze( {
		getCaps: () => null,
		getLastError: () => ( { seq: 0, message: 'native physics unavailable' } ),
		createWorld: () => 0,
	} );

}

function resolveHandleId( value ) {

	if ( value && typeof value === 'object' ) return Number( value.id ) || 0;
	return Number( value ) || 0;

}

/**
		* Reports whether the current host provides native physics.
		* @returns {boolean} True when a native world factory is available.
		*/
export function isNativePhysicsSupported() {

	const native = globalThis.casimir?.physics;
	return !! native && typeof native.createWorld === 'function';

}

/** Factory for independent Jolt simulation worlds. */
export class JoltPhysics {

	/**
		* Creates a physics factory.
		* @param {ReturnType<typeof createFallbackNative> | null} [native=null] - Native host implementation.
		*/
	constructor( native = null ) {

		this._native = native ?? createFallbackNative();
		this.isNative = native !== null;
		this.capabilities = this.isNative
			? this._native.getCaps?.() ?? null
			: null;

	}

	/**
		* Creates an isolated simulation world.
		* @param {Parameters<import('@casimir-gpu/jolt-physics').JoltPhysics["createWorld"]>[0]} [options] - Capacity limits for rays and contact events.
		* @returns {JoltWorld} New world.
		*/
	createWorld( options = {} ) {

		const worldId = this.isNative
			? Number( this._native.createWorld( options ) ) || 0
			: 0;
		return new JoltWorld( this, worldId, options );

	}

	/**
		* Returns the most recent native physics error.
		* @returns {ReturnType<import('@casimir-gpu/jolt-physics').JoltPhysics["getLastError"]>} Error sequence and message.
		*/
	getLastError() {

		return this._native.getLastError?.() ?? {
			seq: 0,
			message: 'native physics unavailable',
		};

	}

}

/** Physics world containing owned bodies, constraints, characters, and query storage. */
export class JoltWorld {

	/**
		* Creates a world owned by a physics factory.
		* @param {JoltPhysics} physics - Owning factory.
		* @param {number} worldId - Native world identifier.
		* @param {import('@casimir-gpu/jolt-physics').WorldOptions} [options] - Query capacity limits.
		*/
	constructor( physics, worldId, options = {} ) {

		this._physics = physics;
		this._native = physics._native;
		this._nativeWorld = physics.isNative && worldId > 0;
		this.id = worldId;
		this.destroyed = false;
		this.maxRays = Math.max(
			1,
			Math.trunc( Number( options.maxRays ) || 256 ),
		);
		this.maxContactEvents = Math.max(
			1,
			Math.trunc( Number( options.maxContactEvents ) || 256 ),
		);
		this.raycastScratch = Object.freeze( {
			origins: new Float32Array( this.maxRays * 3 ),
			directions: new Float32Array( this.maxRays * 3 ),
			maxDistances: new Float32Array( this.maxRays ),
			bodyIds: new Uint32Array( this.maxRays ),
			hits: new Float32Array( this.maxRays * 8 ),
		} );
		this._contactMeta = new Uint32Array( this.maxContactEvents * 3 );
		this._contactData = new Float32Array( this.maxContactEvents * 7 );
		this.lastContactCount = 0;
		this.lastContactDroppedCount = 0;
		this.lastContactDrain = {
			count: 0,
			droppedCount: 0,
		};
		this.lastStepStats = EMPTY_STEP_STATS;

	}

	/**
		* Whether this world is backed by native simulation.
		* @type {boolean}
		*/
	get isNative() {

		return this._nativeWorld;

	}

	/**
		* Creates a collision shape.
		* @param {Parameters<import('@casimir-gpu/jolt-physics').JoltWorld["createShape"]>[0]} desc - Shape type and dimensions.
		* @returns {ShapeHandle} Shape reference.
		*/
	createShape( desc ) {

		if ( ! this._nativeWorld ) return new ShapeHandle( this, 0 );
		return new ShapeHandle(
			this,
			Number( this._native.createShape( this.id, desc ) ) || 0,
		);

	}

	/**
		* Destroys a collision shape.
		* @param {ShapeHandle|number} shapeId - Shape to release.
		*/
	destroyShape( shapeId ) {

		const id = resolveHandleId( shapeId );
		if ( ! this._nativeWorld || ! id ) return;
		this._native.destroyShape( this.id, id );

	}

	/**
		* Creates a rigid body.
		* @param {Parameters<import('@casimir-gpu/jolt-physics').JoltWorld["createBody"]>[0]} desc - Shape, motion type, mass, and transform settings.
		* @returns {BodyHandle} Body reference.
		*/
	createBody( desc ) {

		if ( ! this._nativeWorld ) return new BodyHandle( this, 0 );
		return new BodyHandle(
			this,
			Number( this._native.createBody( this.id, {
				...desc,
				shapeId: desc?.shapeId == null ? undefined : resolveHandleId( desc.shapeId ),
			} ) ) || 0,
		);

	}

	/**
		* Removes a rigid body from the world.
		* @param {BodyHandle|number} bodyId - Body to remove.
		*/
	removeBody( bodyId ) {

		const id = resolveHandleId( bodyId );
		if ( ! this._nativeWorld || ! id ) return;
		this._native.removeBody( this.id, id );

	}

	/**
		* Sets a body transform.
		* @param {BodyHandle|number} bodyId - Target body.
		* @param {number[]} position - World position.
		* @param {number[]} rotation - Rotation quaternion.
		* @param {boolean} [activate=true] - Whether to wake the body.
		*/
	setBodyTransform( bodyId, position, rotation, activate = true ) {

		const id = resolveHandleId( bodyId );
		if ( ! this._nativeWorld || ! id ) return;
		this._native.setBodyTransform(
			this.id,
			id,
			position,
			rotation,
			activate,
		);

	}

	/**
		* Sets linear and angular velocity.
		* @param {BodyHandle|number} bodyId - Target body.
		* @param {number[]} linearVelocity - Linear velocity.
		* @param {number[]} angularVelocity - Angular velocity.
		*/
	setBodyVelocity( bodyId, linearVelocity, angularVelocity ) {

		const id = resolveHandleId( bodyId );
		if ( ! this._nativeWorld || ! id ) return;
		this._native.setBodyVelocity(
			this.id,
			id,
			linearVelocity,
			angularVelocity,
		);

	}

	/**
		* Applies an impulse.
		* @param {BodyHandle|number} bodyId - Target body.
		* @param {number[]} impulse - Linear impulse.
		* @param {number[]|null} [worldPoint=null] - Optional contact point.
		*/
	applyImpulse( bodyId, impulse, worldPoint = null ) {

		const id = resolveHandleId( bodyId );
		if ( ! this._nativeWorld || ! id ) return;
		this._native.applyImpulse(
			this.id,
			id,
			impulse,
			worldPoint ?? undefined,
		);

	}

	/**
		* Applies a force.
		* @param {BodyHandle|number} bodyId - Target body.
		* @param {number[]} force - Force vector.
		* @param {number[]|null} [worldPoint=null] - Optional application point.
		*/
	applyForce( bodyId, force, worldPoint = null ) {

		const id = resolveHandleId( bodyId );
		if ( ! this._nativeWorld || ! id ) return;
		this._native.applyForce(
			this.id,
			id,
			force,
			worldPoint ?? undefined,
		);

	}

	/**
		* Advances the simulation.
		* @param {number} fixedDeltaSeconds - Fixed time step.
		* @param {number} [collisionSteps=1] - Collision substeps.
		* @returns {ReturnType<import('@casimir-gpu/jolt-physics').JoltWorld["step"]>} Step statistics.
		*/
	step( fixedDeltaSeconds, collisionSteps = 1 ) {

		if ( ! this._nativeWorld ) return this.lastStepStats;
		const stats = this._native.step(
			this.id,
			fixedDeltaSeconds,
			collisionSteps,
		);
		this.lastStepStats = stats ?? EMPTY_STEP_STATS;
		return this.lastStepStats;

	}

	/**
		* Reads transforms for active bodies.
		* @param {TypedArray|number[]} bodyIds - Body identifiers.
		* @param {Float32Array} transforms - Destination matrix storage.
		* @returns {number} Transforms written.
		*/
	readActiveTransforms( bodyIds, transforms ) {

		if ( ! this._nativeWorld ) return 0;
		return Number(
			this._native.readActiveTransforms( this.id, bodyIds, transforms ),
		) || 0;

	}

	/**
		* Traces a batch of rays.
		* @param {Float32Array} origins - Packed origin coordinates.
		* @param {Float32Array} directions - Packed directions.
		* @param {Float32Array} maxDistances - Distance limit per ray.
		* @param {Uint32Array|null} [outBodyIds=null] - Body hit output.
		* @param {Float32Array|null} [outHits=null] - Packed hit output.
		* @returns {number} Hits written.
		* @throws {RangeError} When output buffers are too small.
		*/
	raycastBatch(
		origins,
		directions,
		maxDistances,
		outBodyIds = null,
		outHits = null,
	) {

		if ( ! this._nativeWorld ) return 0;
		let originBuffer = origins;
		let directionBuffer = directions;
		let distanceBuffer = maxDistances;
		const frameCount = Math.min(
			Math.floor( controlsLength( origins ) / 3 ),
			Math.floor( controlsLength( directions ) / 3 ),
			this.maxRays,
		);
		if ( controlsLength( maxDistances ) < frameCount ) {

			throw new RangeError(
				`raycastBatch maxDistances requires at least ${frameCount} entries`,
			);

		}

		if ( outBodyIds != null && outBodyIds.length < frameCount ) {

			throw new RangeError(
				`raycastBatch outBodyIds requires at least ${frameCount} entries`,
			);

		}

		if ( outHits != null && outHits.length < frameCount * 8 ) {

			throw new RangeError(
				`raycastBatch outHits requires at least ${frameCount * 8} entries`,
			);

		}

		if ( originBuffer.length !== frameCount * 3 ) {

			originBuffer = this.raycastScratch.origins;
			originBuffer.set( origins.subarray( 0, frameCount * 3 ) );

		}

		if ( directionBuffer.length !== frameCount * 3 ) {

			directionBuffer = this.raycastScratch.directions;
			directionBuffer.set( directions.subarray( 0, frameCount * 3 ) );

		}

		if ( distanceBuffer.length !== frameCount ) {

			distanceBuffer = maxDistances.subarray( 0, frameCount );

		}

		const ids = outBodyIds ?? this.raycastScratch.bodyIds;
		const hits = outHits ?? this.raycastScratch.hits;
		return Number(
			this._native.raycastBatch(
				this.id,
				originBuffer,
				directionBuffer,
				distanceBuffer,
				ids,
				hits,
			),
		) || 0;

	}

	/**
		* Performs a shape-cast query.
		* @param {Parameters<import('@casimir-gpu/jolt-physics').JoltWorld["shapeCast"]>[0]} desc - Shape, start, direction, and filter settings.
		* @returns {ReturnType<import('@casimir-gpu/jolt-physics').JoltWorld["shapeCast"]>} Closest hit or null.
		*/
	shapeCast( desc ) {

		if ( ! this._nativeWorld ) return null;
		return this._native.shapeCast( this.id, desc ) ?? null;

	}

	/**
		* Copies and clears queued contact events.
		* @returns {ReturnType<import('@casimir-gpu/jolt-physics').JoltWorld["drainContactEvents"]>} Delivered and dropped event counts.
		*/
	drainContactEvents() {

		if ( ! this._nativeWorld ) {

			return this.lastContactDrain;

		}

		const result = this._native.drainContactEvents(
			this.id,
			this._contactMeta,
			this._contactData,
		);
		this.lastContactCount = Number( result?.count || 0 );
		this.lastContactDroppedCount = Number( result?.droppedCount || 0 );
		this.lastContactDrain.count = this.lastContactCount;
		this.lastContactDrain.droppedCount = this.lastContactDroppedCount;
		return this.lastContactDrain;

	}

	/**
		* Reads a delivered contact event.
		* @param {number} index - Event index.
		* @returns {ReturnType<import('@casimir-gpu/jolt-physics').JoltWorld["getContactEvent"]>} Contact data or null when out of range.
		*/
	getContactEvent( index ) {

		const eventIndex = Math.trunc( Number( index ) );
		if ( eventIndex < 0 || eventIndex >= this.lastContactCount ) return null;
		const metaOffset = eventIndex * 3;
		const dataOffset = eventIndex * 7;
		return {
			type: this._contactMeta[ metaOffset ],
			bodyA: this._contactMeta[ metaOffset + 1 ],
			bodyB: this._contactMeta[ metaOffset + 2 ],
			point: [
				this._contactData[ dataOffset ],
				this._contactData[ dataOffset + 1 ],
				this._contactData[ dataOffset + 2 ],
			],
			normal: [
				this._contactData[ dataOffset + 3 ],
				this._contactData[ dataOffset + 4 ],
				this._contactData[ dataOffset + 5 ],
			],
			impulse: this._contactData[ dataOffset + 6 ],
		};

	}

	/**
		* Creates a constraint between bodies.
		* @param {Parameters<import('@casimir-gpu/jolt-physics').JoltWorld["createConstraint"]>[0]} desc - Constraint type, bodies, anchors, and limits.
		* @returns {ConstraintHandle} Constraint reference.
		*/
	createConstraint( desc ) {

		if ( ! this._nativeWorld ) return new ConstraintHandle( this, 0 );
		return new ConstraintHandle(
			this,
			Number( this._native.createConstraint( this.id, {
				...desc,
				bodyA: desc?.bodyA == null ? 0 : resolveHandleId( desc.bodyA ),
				bodyB: resolveHandleId( desc?.bodyB ),
			} ) ) || 0,
		);

	}

	/**
		* Removes a constraint.
		* @param {ConstraintHandle|number} constraintId - Constraint to remove.
		*/
	removeConstraint( constraintId ) {

		const id = resolveHandleId( constraintId );
		if ( ! this._nativeWorld || ! id ) return;
		this._native.removeConstraint( this.id, id );

	}

	/**
		* Creates a virtual character.
		* @param {Parameters<import('@casimir-gpu/jolt-physics').JoltWorld["createCharacter"]>[0]} desc - Capsule, movement, and collision settings.
		* @returns {CharacterHandle} Character reference.
		*/
	createCharacter( desc ) {

		if ( ! this._nativeWorld ) return new CharacterHandle( this, 0 );
		return new CharacterHandle(
			this,
			Number( this._native.createCharacter( this.id, desc ) ) || 0,
		);

	}

	/**
		* Advances a virtual character.
		* @param {CharacterHandle|number} characterId - Character to update.
		* @param {number} fixedDeltaSeconds - Fixed time step.
		* @param {number[]} desiredVelocity - Requested velocity.
		* @returns {ReturnType<import('@casimir-gpu/jolt-physics').JoltWorld["updateCharacter"]>} Updated movement state or null.
		*/
	updateCharacter( characterId, fixedDeltaSeconds, desiredVelocity ) {

		const id = resolveHandleId( characterId );
		if ( ! this._nativeWorld || ! id ) return null;
		return characterizeGroundState( this._native.updateCharacter(
			this.id,
			id,
			fixedDeltaSeconds,
			desiredVelocity,
		) );

	}

	/**
		* Destroys a virtual character.
		* @param {CharacterHandle|number} characterId - Character to release.
		*/
	destroyCharacter( characterId ) {

		const id = resolveHandleId( characterId );
		if ( ! this._nativeWorld || ! id ) return;
		this._native.destroyCharacter( this.id, id );

	}

	/**
		* Returns the most recent world error.
		* @returns {ReturnType<import('@casimir-gpu/jolt-physics').JoltWorld["getLastError"]>} Error sequence and message.
		*/
	getLastError() {

		return this._native.getLastError?.() ?? {
			seq: 0,
			message: 'native physics unavailable',
		};

	}

	/** Destroys the world and its native resources. */
	destroy() {

		if ( this.destroyed ) return;
		this.destroyed = true;
		if ( this._nativeWorld ) this._native.destroyWorld( this.id );
		this._nativeWorld = false;

	}

}

function controlsLength( value ) {

	return Number.isFinite( value?.length ) ? Math.max( 0, value.length ) : 0;

}

let sharedPhysics = null;

/**
		* Returns the shared physics factory.
		* @returns {JoltPhysics} Shared factory.
		*/
export function requestPhysics() {

	if ( sharedPhysics ) return sharedPhysics;
	const native = isNativePhysicsSupported()
		? globalThis.casimir.physics
		: null;
	sharedPhysics = new JoltPhysics( native );
	return sharedPhysics;

}

/**
		* Returns native physics capabilities.
		* @returns {ReturnType<typeof import('@casimir-gpu/jolt-physics').getPhysicsCapabilities>} Capability data, or null without native physics.
		*/
export function getPhysicsCapabilities() {

	return isNativePhysicsSupported()
		? globalThis.casimir.physics.getCaps?.() ?? null
		: null;

}

if ( typeof globalThis !== 'undefined' ) globalThis.__casimirOpenSdkActive = true;
