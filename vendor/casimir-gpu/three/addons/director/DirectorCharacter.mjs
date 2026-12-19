import { Group, Vector3 } from '@casimir-gpu/three';

function clamp01( value ) {

	return Math.max( 0, Math.min( 1, Number( value ) || 0 ) );

}

/**
		* Creates a procedural articulated character group.
		* @param {string} name - Rig name.
		* @param {number|string} [color] - Optional rig color.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').createCharacterRig>} Character rig with named body parts.
		*/
export function createCharacterRig( name, color ) {

	const rig = new Group();
	rig.name = name;
	rig.userData.rig = { color: color ?? 0x5f8fa8, pose: 'idle', poseTime: 0, lookTarget: null, visemes: {} };
	for ( const part of [ 'head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg', 'mouth' ] ) {

		const bone = new Group();
		bone.name = part;
		rig.add( bone );

	}

	rig.userData.partNames = rig.children.map( ( child ) => child.name );
	return rig;

}

/**
		* Applies a named procedural body pose.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').setCharacterPose>[0]} rig - Character rig.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').setCharacterPose>[1]} [spec] - Pose name, time, phase, and intensity.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').setCharacterPose>} Updated rig state.
		*/
export function setCharacterPose( rig, spec = {} ) {

	const state = rig.userData.rig;
	state.pose = String( spec.pose ?? spec.name ?? 'idle' );
	state.poseTime = Number( spec.time ?? spec.phase ?? 0 );
	const amount = clamp01( spec.amount ?? spec.intensity ?? 1 );
	const phase = Math.sin( state.poseTime * Math.PI * 2 );
	const part = ( name ) => rig.getObjectByName( name );
	const rotations = {
		idle: [ 0.02 * phase, - 0.02 * phase, 0.05 * phase ],
		walk: [ 0.55 * phase, - 0.55 * phase, 0.18 * phase ],
		wave: [ 0.08 * phase, 2.25 * amount + 0.3 * phase, - 0.12 ],
		talk: [ 0.06 * phase, - 0.04 * phase, 0.16 * amount ],
	};
	const [ left, right, lean ] = rotations[ state.pose ] ?? rotations.idle;
	const leftLeg = part( 'leftLeg' ); const rightLeg = part( 'rightLeg' );
	const leftArm = part( 'leftArm' ); const rightArm = part( 'rightArm' );
	const torso = part( 'torso' );
	if ( leftLeg ) leftLeg.rotation.x = left;
	if ( rightLeg ) rightLeg.rotation.x = right;
	if ( leftArm ) leftArm.rotation.z = - 0.25 - Math.max( 0, left ) * 0.4;
	if ( rightArm ) rightArm.rotation.x = right;
	if ( torso ) torso.rotation.z = lean;
	rig.userData.rig.morphWeights = { ...rig.userData.rig.visemes };
	return rig.userData.rig;

}

/**
		* Aims a character head toward a world-space point.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').setCharacterLookAt>[0]} rig - Character rig.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').setCharacterLookAt>[1]} target - Target vector, array, or null.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').setCharacterLookAt>[2]} [options] - Gaze weight.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').setCharacterLookAt>} Updated rig state.
		*/
export function setCharacterLookAt( rig, target, options = {} ) {

	const state = rig.userData.rig;
	state.lookTarget = target == null ? null : [
		Number( target.x ?? target[ 0 ] ?? 0 ), Number( target.y ?? target[ 1 ] ?? 0 ), Number( target.z ?? target[ 2 ] ?? 0 ),
	];
	state.gazeWeight = clamp01( options.weight ?? 1 );
	const head = rig.getObjectByName( 'head' );
	if ( head && state.lookTarget ) {

		const origin = rig.getWorldPosition( new Vector3() );
		const delta = new Vector3( ...state.lookTarget ).sub( origin );
		const yaw = Math.atan2( delta.x, delta.z ) * state.gazeWeight;
		const pitch = - Math.atan2( delta.y, Math.max( 0.001, Math.hypot( delta.x, delta.z ) ) ) * state.gazeWeight;
		head.rotation.y = Math.max( - 0.9, Math.min( 0.9, yaw ) );
		head.rotation.x = Math.max( - 0.6, Math.min( 0.6, pitch ) );

	}

	return state;

}

/**
		* Applies normalized speech viseme weights to a character mouth.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').applyVisemeWeights>[0]} rig - Character rig.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').applyVisemeWeights>[1]} [weights] - Named viseme weights.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorCharacter').applyVisemeWeights>} Clamped morph weights.
		*/
export function applyVisemeWeights( rig, weights = {} ) {

	const state = rig.userData.rig;
	state.visemes = Object.fromEntries( Object.entries( weights ).map( ( [ key, value ] ) => [ key, clamp01( value ) ] ) );
	const jaw = Math.max( state.visemes.aa ?? 0, state.visemes.ah ?? 0, state.visemes.eh ?? 0 );
	const mouth = rig.getObjectByName( 'mouth' );
	if ( mouth ) mouth.scale.y = 0.35 + jaw * 1.65;
	state.morphWeights = { ...state.visemes };
	return state.morphWeights;

}
