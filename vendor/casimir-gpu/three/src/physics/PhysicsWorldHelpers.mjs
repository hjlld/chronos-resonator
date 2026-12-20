import { ConstraintType, ContactEventType, MotionType } from '@casimir-gpu/jolt-physics';
import { Quaternion, Vector3 } from '../math.mjs';

export const MOTION_NAMES = [ 'static', 'kinematic', 'dynamic' ];
export const CONSTRAINT_NAMES = {
	fixed: ConstraintType.FIXED,
	hinge: ConstraintType.HINGE,
	point: ConstraintType.POINT,
	distance: ConstraintType.DISTANCE,
	'sixdof': ConstraintType.SIX_DOF,
	six_dof: ConstraintType.SIX_DOF,
	sixdofconstraint: ConstraintType.SIX_DOF,
};
export const CONTACT_NAMES = [];
CONTACT_NAMES[ ContactEventType.ADDED ] = 'added';
CONTACT_NAMES[ ContactEventType.PERSISTED ] = 'persisted';
CONTACT_NAMES[ ContactEventType.REMOVED ] = 'removed';
export const scratchPosition = new Vector3();
export const scratchRotation = new Quaternion();
export const scratchParentPosition = new Vector3();
export const scratchParentRotation = new Quaternion();
export const scratchParentInverse = new Quaternion();

export function handleId( value ) {

	if ( typeof value === 'number' ) return Math.trunc( value );
	return Math.trunc( Number( value?.id ) || 0 );

}

export function motionInfo( value ) {

	if ( typeof value === 'number' ) {

		const name = MOTION_NAMES[ value ] || 'dynamic';
		return { type: value, name };

	}

	const name = String( value || 'dynamic' ).toLowerCase();
	const type = MotionType[ name.toUpperCase() ] ?? MotionType.DYNAMIC;
	return { type, name: MOTION_NAMES[ type ] || 'dynamic' };

}

export function constraintType( value ) {

	if ( typeof value === 'number' && Number.isInteger( value ) ) return value;
	const normalized = String( value || 'fixed' ).replace( /[\s_-]/g, '' ).toLowerCase();
	const type = CONSTRAINT_NAMES[ normalized ] ?? CONSTRAINT_NAMES[ String( value ).toLowerCase() ];
	if ( type == null ) throw new TypeError( `unsupported constraint type: ${value}` );
	return type;

}

/**
	* Converts a vector-like value into a dense three-component tuple.
	* @param {Vector3|ArrayLike<number>|null} value - Vector-like source value.
	* @param {ArrayLike<number>} [fallback] - Fallback used for unsupported values; defaults to `[0,0,0]`.
	* @returns {number[]} Three-component numeric tuple.
	*/
export function vec3( value, fallback = [ 0, 0, 0 ] ) {

	if ( value?.isVector3 ) return [ value.x, value.y, value.z ];
	if ( Array.isArray( value ) || ArrayBuffer.isView( value ) ) {

		return [ Number( value[ 0 ] ), Number( value[ 1 ] ), Number( value[ 2 ] ) ];

	}

	return fallback.slice();

}

export function arrayVec3( values ) {

	const result = new Float32Array( 3 );
	for ( let i = 0; i < 3; i ++ ) result[ i ] = Number( values?.[ i ] ) || 0;
	return result;

}

export function worldPose( object ) {

	object?.updateWorldMatrix?.( true, false );
	const position = new Vector3();
	const rotation = new Quaternion();
	object?.getWorldPosition?.( position );
	object?.getWorldQuaternion?.( rotation );
	return { position, rotation };

}

export function parentLocalPose( object, position, rotation ) {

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

export function finitePose( buffer, offset ) {

	for ( let i = 0; i < 7; i ++ ) {

		if ( ! Number.isFinite( buffer[ offset + i ] ) ) return false;

	}

	return true;

}
