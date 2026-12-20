// Tier 1 engine-independent Casimir physics API.
// Native availability is detected once at the package boundary. In a regular
// browser every world and handle remains a safe no-op object.
import { createFallbackNative, isNativePhysicsSupported } from './jolt-common.mjs';
import { JoltWorld } from './jolt-world.mjs';
export { JoltWorld };
export {
	BodyHandle, CharacterHandle, ConstraintHandle, ContactEventType, ConstraintType, GroundState, MotionType, ShapeHandle, ShapeType, isNativePhysicsSupported,
} from './jolt-common.mjs';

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
