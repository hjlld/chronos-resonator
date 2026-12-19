import {
	ConstraintType, ContactEventType, MotionType, requestPhysics,
} from '@casimir-gpu/jolt-physics';
import { Quaternion, Vector3 } from '../../src/math.mjs';
import { extractCollisionShape } from './shape-extraction.mjs';

const MOTION_NAMES = [ 'static', 'kinematic', 'dynamic' ];
const CONSTRAINT_NAMES = {
	fixed: ConstraintType.FIXED,
	hinge: ConstraintType.HINGE,
	point: ConstraintType.POINT,
	distance: ConstraintType.DISTANCE,
	'sixdof': ConstraintType.SIX_DOF,
	six_dof: ConstraintType.SIX_DOF,
	sixdofconstraint: ConstraintType.SIX_DOF,
};
const CONTACT_NAMES = [];
CONTACT_NAMES[ ContactEventType.ADDED ] = 'added';
CONTACT_NAMES[ ContactEventType.PERSISTED ] = 'persisted';
CONTACT_NAMES[ ContactEventType.REMOVED ] = 'removed';
const scratchPosition = new Vector3();
const scratchRotation = new Quaternion();
const scratchParentPosition = new Vector3();
const scratchParentRotation = new Quaternion();
const scratchParentInverse = new Quaternion();

function handleId( value ) {

	if ( typeof value === 'number' ) return Math.trunc( value );
	return Math.trunc( Number( value?.id ) || 0 );

}

function motionInfo( value ) {

	if ( typeof value === 'number' ) {

		const name = MOTION_NAMES[ value ] || 'dynamic';
		return { type: value, name };

	}

	const name = String( value || 'dynamic' ).toLowerCase();
	const type = MotionType[ name.toUpperCase() ] ?? MotionType.DYNAMIC;
	return { type, name: MOTION_NAMES[ type ] || 'dynamic' };

}

function constraintType( value ) {

	if ( typeof value === 'number' && Number.isInteger( value ) ) return value;
	const normalized = String( value || 'fixed' ).replace( /[\s_-]/g, '' ).toLowerCase();
	const type = CONSTRAINT_NAMES[ normalized ] ?? CONSTRAINT_NAMES[ String( value ).toLowerCase() ];
	if ( type == null ) throw new TypeError( `unsupported constraint type: ${value}` );
	return type;

}

function vec3( value, fallback = [ 0, 0, 0 ] ) {

	if ( value?.isVector3 ) return [ value.x, value.y, value.z ];
	if ( Array.isArray( value ) || ArrayBuffer.isView( value ) ) {

		return [ Number( value[ 0 ] ), Number( value[ 1 ] ), Number( value[ 2 ] ) ];

	}

	return fallback.slice();

}

function arrayVec3( values ) {

	const result = new Float32Array( 3 );
	for ( let i = 0; i < 3; i ++ ) result[ i ] = Number( values?.[ i ] ) || 0;
	return result;

}

function worldPose( object ) {

	object?.updateWorldMatrix?.( true, false );
	const position = new Vector3();
	const rotation = new Quaternion();
	object?.getWorldPosition?.( position );
	object?.getWorldQuaternion?.( rotation );
	return { position, rotation };

}

function parentLocalPose( object, position, rotation ) {

	if ( ! object.parent ) {

		object.position?.copy?.( position );
		object.quaternion?.copy?.( rotation );
		return;

	}

	object.parent.updateWorldMatrix?.( true, false );
	scratchParentPosition.set( 0, 0, 0 ); scratchParentRotation.set( 0, 0, 0, 1 );
	object.parent.getWorldPosition?.( scratchParentPosition );
	object.parent.getWorldQuaternion?.( scratchParentRotation );
	scratchParentInverse.copy( scratchParentRotation ).conjugate();
	scratchRotation.copy( scratchParentInverse ).multiply( rotation );
	scratchPosition.copy( position ).sub( scratchParentPosition );
	scratchPosition.applyQuaternion( scratchParentInverse );
	object.position?.copy?.( scratchPosition );
	object.quaternion?.copy?.( scratchRotation );

}

function finitePose( buffer, offset ) {

	for ( let i = 0; i < 7; i ++ ) {

		if ( ! Number.isFinite( buffer[ offset + i ] ) ) return false;

	}

	return true;

}

/** Three-scene adapter for owned rigid bodies, constraints, characters, and queries. */
export class PhysicsWorld {

	/**
		* Creates a physics world.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld>[0]} [options] - Physics factory, world instance, and capacity settings.
		*/
	constructor( options = {} ) {

		this._physics = options.physics || requestPhysics();
		this._world = options.world || this._physics.createWorld( options );
		this._bodies = new Map();
		// A dense, stable list avoids rebuilding an Array and typed arrays on every
		// frame. Only dynamic bodies need transform synchronization.
		this._activeBodies = [];
		this._syncIds = new Uint32Array( 16 );
		this._syncTransforms = new Float32Array( 16 * 7 );
		this._constraints = new Map();
		this._characters = new Map();
		this._contactCallbacks = new Set();
		this._disposed = false;
		this.lastStepStats = this._world.lastStepStats;
		this.lastContacts = [];

	}

	/**
		* Lower-level Jolt world.
		* @type {import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["world"]}
		*/
	get world() {

		return this._world;

	}
	/**
		* Whether native simulation backs the world.
		* @type {boolean}
		*/
	get isNative() {

		return this._world.isNative === true;

	}
	/**
		* Number of live rigid bodies.
		* @type {number}
		*/
	get bodyCount() {

		return this._bodies.size;

	}
	/**
		* Number of live constraints.
		* @type {number}
		*/
	get constraintCount() {

		return this._constraints.size;

	}
	/**
		* Live body records.
		* @type {import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["bodies"]}
		*/
	get bodies() {

		return Array.from( this._bodies.values() );

	}
	/**
		* Whether the world has been disposed.
		* @type {boolean}
		*/
	get disposed() {

		return this._disposed;

	}

	/**
		* Adds a physics body for an object.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["addBody"]>[0]} object3d - Body transform and render object.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["addBody"]>[1]} [options] - Motion, shape, mass, friction, damping, and sensor settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["addBody"]>} Owned body record.
		* @throws {TypeError} When no object is supplied.
		*/
	addBody( object3d, options = {} ) {

		this._assertAlive();
		if ( ! object3d ) throw new TypeError( 'PhysicsWorld.addBody requires an Object3D' );
		const motion = motionInfo( options.motionType ?? options.type ?? options.motion ?? 'dynamic' );
		const shapeDesc = extractCollisionShape(
			options.geometry || options.shapeGeometry || object3d,
			options,
			motion.name,
		);
		const shape = this._world.createShape( shapeDesc );
		const pose = worldPose( object3d );
		const bodyDesc = {
			shapeId: shape,
			motionType: motion.name,
			position: vec3( options.position, pose.position.toArray() ),
			rotation: options.rotation || pose.rotation.toArray(),
			mass: Number( options.mass ?? ( motion.type === MotionType.DYNAMIC ? 1 : 0 ) ),
			friction: Number( options.friction ?? 0.5 ),
			restitution: Number( options.restitution ?? 0 ),
			linearDamping: Number( options.linearDamping ?? 0 ),
			angularDamping: Number( options.angularDamping ?? 0 ),
			isSensor: options.isSensor === true || options.sensor === true,
		};
		const body = this._world.createBody( bodyDesc );
		const entry = {
			body, shape, object: object3d, motionType: motion.type,
			motionName: motion.name, options: { ...options },
			sensor: bodyDesc.isSensor,
		};
		if ( handleId( body ) > 0 ) this._bodies.set( handleId( body ), entry );
		if ( motion.type === MotionType.DYNAMIC ) {

			this._activeBodies.push( entry );
			this._resizeSyncBuffers( this._activeBodies.length );

		}

		return entry;

	}

	/**
		* Removes a body and its collision shape.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["removeBody"]>[0]} entry - Body record, body, or identifier.
		* @returns {boolean} Whether a body was removed.
		*/
	removeBody( entry ) {

		if ( this._disposed ) return false;
		const id = handleId( entry?.body ?? entry );
		const record = this._bodies.get( id );
		if ( ! record ) return false;
		this._bodies.delete( id );
		const activeIndex = this._activeBodies.indexOf( record );
		if ( activeIndex >= 0 ) {

			const last = this._activeBodies.pop();
			if ( activeIndex < this._activeBodies.length ) this._activeBodies[ activeIndex ] = last;
			this._resizeSyncBuffers( this._activeBodies.length );

		}

		record.body?.destroy?.();
		record.shape?.destroy?.();
		return true;

	}

	_resizeSyncBuffers( length ) {

		if ( this._syncIds.length === length ) return;
		this._syncIds = new Uint32Array( length );
		this._syncTransforms = new Float32Array( length * 7 );

	}

	_resolveBody( value ) {

		if ( value == null ) return null;
		const direct = this._bodies.get( handleId( value?.body ?? value ) );
		if ( direct ) return direct;
		for ( const entry of this._bodies.values() ) {

			if ( entry === value || entry.object === value ) return entry;

		}

		return null;

	}

	/**
		* Adds a constraint between bound bodies.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["addConstraint"]>[0]} [description] - Type, bodies, anchors, axes, limits, and motor settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["addConstraint"]>} Constraint handle.
		* @throws {TypeError} When bodyB is not bound.
		*/
	addConstraint( description = {} ) {

		this._assertAlive();
		const type = constraintType( description.type ?? description.constraintType );
		const bodyA = this._resolveBody( description.bodyA ?? description.objectA );
		const bodyB = this._resolveBody( description.bodyB ?? description.objectB );
		if ( ! bodyB ) throw new TypeError( 'PhysicsWorld.addConstraint requires a bound bodyB' );
		const poseA = bodyA ? worldPose( bodyA.object ) : null;
		const poseB = worldPose( bodyB.object );
		const descriptor = {
			type,
			bodyA: bodyA?.body ?? 0,
			bodyB: bodyB.body,
			pointA: vec3( description.pointA ?? description.positionA,
				poseA ? poseA.position.toArray() : [ 0, 0, 0 ] ),
			pointB: vec3( description.pointB ?? description.positionB,
				poseB.position.toArray() ),
			axis: vec3( description.axis, [ 1, 0, 0 ] ),
			secondaryAxis: vec3( description.secondaryAxis, [ 0, 1, 0 ] ),
			limitMin: Number( description.limitMin ?? 0 ),
			limitMax: Number( description.limitMax ?? 0 ),
			targetVelocity: Number( description.targetVelocity ?? 0 ),
			maxForce: Number( description.maxForce ?? 0 ),
			enableLimits: description.enableLimits === true,
			enableMotor: description.enableMotor === true,
		};
		const handle = this._world.createConstraint( descriptor );
		if ( handleId( handle ) > 0 ) {

			this._constraints.set( handleId( handle ), {
				handle, descriptor, bodyA: bodyA ?? null, bodyB,
			} );

		}

		return handle;

	}

	/**
		* Removes a constraint.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["removeConstraint"]>[0]} handle - Constraint handle or identifier.
		* @returns {boolean} Whether a constraint was removed.
		*/
	removeConstraint( handle ) {

		if ( this._disposed ) return false;
		const id = handleId( handle );
		if ( ! this._constraints.delete( id ) ) return false;
		handle?.destroy?.();
		return true;

	}

	/**
		* Creates a virtual character controller for an object.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["createCharacter"]>[0]} object3d - Render object to move.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["createCharacter"]>[1]} [description] - Capsule dimensions, mass, slope, strength, and step settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["createCharacter"]>} Character handle.
		* @throws {TypeError} When no object is supplied.
		*/
	createCharacter( object3d, description = {} ) {

		this._assertAlive();
		if ( ! object3d ) throw new TypeError( 'PhysicsWorld.createCharacter requires an Object3D' );
		const pose = worldPose( object3d );
		const handle = this._world.createCharacter( {
			radius: Math.max( 0.001, Number( description.radius ?? 0.3 ) ),
			halfHeight: Math.max( 0.001, Number( description.halfHeight ?? 0.5 ) ),
			position: vec3( description.position, pose.position.toArray() ),
			maxSlopeAngleDeg: Number( description.maxSlopeAngleDeg ?? 45 ),
			mass: Number( description.mass ?? 75 ),
			maxStrength: Number( description.maxStrength ?? 100 ),
			stepUpHeight: Number( description.stepUpHeight ?? 0.3 ),
		} );
		const id = handleId( handle );
		if ( id > 0 ) this._characters.set( id, { handle, object: object3d } );
		return handle;

	}

	/**
		* Advances a character and updates its object transform.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["updateCharacter"]>[0]} handle - Character handle.
		* @param {number} deltaSeconds - Time step.
		* @param {number[]} [velocity] - Desired velocity.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["updateCharacter"]>} Updated movement state.
		*/
	updateCharacter( handle, deltaSeconds, velocity = [ 0, 0, 0 ] ) {

		this._assertAlive();
		const id = handleId( handle );
		const state = this._world.updateCharacter(
			handle, Math.max( 0, Number( deltaSeconds ) || 0 ), vec3( velocity ),
		);
		const record = this._characters.get( id );
		if ( state && record ) {

			const position = new Vector3().fromArray( state.position );
			parentLocalPose( record.object, position, record.object.quaternion.clone() );
			record.object.matrixWorldNeedsUpdate = true;

		}

		return state;

	}

	/**
		* Subscribes to contact events.
		* @param {Parameters<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["onContact"]>[0]} callback - Receives each contact record.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["onContact"]>} Unsubscribe callback.
		* @throws {TypeError} When callback is not a function.
		*/
	onContact( callback ) {

		if ( typeof callback !== 'function' ) throw new TypeError( 'contact callback must be a function' );
		this._contactCallbacks.add( callback );
		return () => this._contactCallbacks.delete( callback );

	}

	_dispatchContacts() {

		if ( this._contactCallbacks.size === 0 ) {

			this.lastContacts = [];
			return { count: 0, droppedCount: 0, events: [] };

		}

		const drain = this._world.drainContactEvents();
		const events = [];
		for ( let i = 0; i < drain.count; i ++ ) {

			const raw = this._world.getContactEvent( i );
			if ( ! raw ) continue;
			const entryA = this._bodies.get( handleId( raw.bodyA ) ) || null;
			const entryB = this._bodies.get( handleId( raw.bodyB ) ) || null;
			const event = {
				...raw,
				typeName: CONTACT_NAMES[ raw.type ] || 'unknown',
				bodyA: entryA,
				bodyB: entryB,
				objectA: entryA?.object || null,
				objectB: entryB?.object || null,
			};
			events.push( event );
			for ( const callback of Array.from( this._contactCallbacks ) ) callback( event );

		}

		this.lastContacts = events;
		return { ...drain, events };

	}

	/**
		* Traces one ray through the world.
		* @param {number[]} origin - Ray origin.
		* @param {number[]} direction - Ray direction.
		* @param {number} [maxDistance=Infinity] - Query distance.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["raycast"]>} Closest hit or null.
		*/
	raycast( origin, direction, maxDistance = Infinity ) {

		if ( this._disposed ) return null;
		const originArray = vec3( origin );
		const directionArray = vec3( direction );
		const distance = Number( maxDistance );
		const maxDist = Number.isFinite( distance ) ? Math.max( 0, distance ) : 1e30;
		const origins = new Float32Array( originArray );
		const directions = new Float32Array( directionArray );
		const distances = new Float32Array( [ maxDist ] );
		const bodyIds = new Uint32Array( 1 );
		const hits = new Float32Array( 8 );
		const count = this._world.raycastBatch(
			origins, directions, distances, bodyIds, hits,
		);
		if ( ! count || hits[ 0 ] < 0.5 ) return null;
		const body = this._bodies.get( handleId( bodyIds[ 0 ] ) ) || null;
		return {
			hit: true,
			body,
			object: body?.object || null,
			distance: hits[ 1 ] * maxDist,
			fraction: hits[ 1 ],
			point: [ hits[ 2 ], hits[ 3 ], hits[ 4 ] ],
			normal: [ hits[ 5 ], hits[ 6 ], hits[ 7 ] ],
		};

	}

	/**
		* Steps simulation and synchronizes moved objects.
		* @param {number} deltaSeconds - Non-negative time step.
		* @param {number} [collisionSteps=1] - Collision substeps.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/physics/PhysicsWorld').PhysicsWorld["step"]>} Step, synchronization, and contact statistics.
		* @throws {RangeError} When the time step is invalid.
		*/
	step( deltaSeconds, collisionSteps = 1 ) {

		this._assertAlive();
		const dt = Number( deltaSeconds );
		if ( ! Number.isFinite( dt ) || dt < 0 ) throw new RangeError( 'deltaSeconds must be finite and nonnegative' );
		this.lastStepStats = this._world.step( dt, Math.max( 1, Math.trunc( collisionSteps ) || 1 ) );
		const length = this._activeBodies.length;
		const ids = this._syncIds;
		const transforms = this._syncTransforms;
		for ( let i = 0; i < length; i ++ ) ids[ i ] = handleId( this._activeBodies[ i ].body );
		const count = length ? this._world.readActiveTransforms( ids, transforms ) : 0;
		for ( let i = 0; i < count; i ++ ) {

			const offset = i * 7;
			const entry = this._bodies.get( handleId( ids[ i ] ) );
			if ( ! entry || ! finitePose( transforms, offset ) ) continue;
			scratchPosition.set(
				transforms[ offset ], transforms[ offset + 1 ], transforms[ offset + 2 ],
			);
			scratchRotation.set(
				transforms[ offset + 3 ], transforms[ offset + 4 ],
				transforms[ offset + 5 ], transforms[ offset + 6 ],
			).normalize();
			const object = entry.object;
			const parent = object.parent;
			if ( ! parent || parent.isScene ) {

				object.position?.copy?.( scratchPosition );
				object.quaternion?.copy?.( scratchRotation );
				object.matrixWorld?.compose?.( scratchPosition, scratchRotation, object.scale );
				object.matrixWorldNeedsUpdate = false;

			} else {

				// Parented bodies still require one parent-chain transform, but reuse
				// the module scratch objects instead of allocating vectors per body.
				parentLocalPose( object, scratchPosition, scratchRotation );
				object.matrixWorldNeedsUpdate = true;

			}

		}

		const contacts = this._dispatchContacts();
		return {
			...this.lastStepStats,
			syncedBodies: count,
			contacts: contacts.events,
			droppedContacts: contacts.droppedCount,
		};

	}

	/** Destroys owned bodies, constraints, characters, callbacks, and the world. */
	dispose() {

		if ( this._disposed ) return;
		for ( const record of this._constraints.values() ) record.handle?.destroy?.();
		this._constraints.clear();
		for ( const entry of this._bodies.values() ) {

			entry.body?.destroy?.();
			entry.shape?.destroy?.();

		}

		this._bodies.clear();
		this._activeBodies.length = 0;
		for ( const record of this._characters.values() ) record.handle?.destroy?.();
		this._characters.clear();
		this._contactCallbacks.clear();
		this._world.destroy?.();
		this._disposed = true;

	}

	_assertAlive() {

		if ( this._disposed ) throw new Error( 'PhysicsWorld has been disposed' );

	}

}

export default PhysicsWorld;
