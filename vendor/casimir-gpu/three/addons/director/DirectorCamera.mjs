import { Vector3 } from '@casimir-gpu/three';

/**
		* Supported Director camera shot names.
		* @type {ReadonlyArray<string>}
		*/
export const CAMERA_SHOTS = Object.freeze( [ 'wide', 'medium', 'closeup', 'orbit', 'tracking' ] );

/**
		* Computes a named camera composition.
		* @param {string} name - Shot name.
		* @param {number[]} [subject] - Target position.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCamera').cameraPreset>[2]} [options] - Distance, time, angles, and field of view.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorCamera').cameraPreset>} Position, target, and lens preset.
		* @throws {RangeError} When the shot name is unknown.
		*/
export function cameraPreset( name, subject = [ 0, 1, 0 ], options = {} ) {

	const shot = String( name ?? 'medium' );
	if ( ! CAMERA_SHOTS.includes( shot ) ) throw new RangeError( `Unknown camera shot: ${shot}` );
	const target = [ ...subject.map( Number ) ];
	const distance = Number( options.distance ?? ( { wide: 7, medium: 4, closeup: 2, orbit: 5, tracking: 4.5 } )[ shot ] );
	const time = Number( options.time ?? 0 );
	const angles = {
		wide: [ 0.35, 0.4 ], medium: [ 0.25, 0.15 ], closeup: [ 0.08, 0.05 ],
		orbit: [ 0.52 + time * 0.35, 0.32 ], tracking: [ 0.42 + Math.sin( time ) * 0.12, 0.22 ],
	};
	const [ azimuth, elevation ] = options.azimuth == null && options.elevation == null
		? angles[ shot ] : [ Number( options.azimuth ?? 0 ), Number( options.elevation ?? 0.2 ) ];
	const horizontal = Math.cos( elevation ) * distance;
	return Object.freeze( {
		name: shot, target,
		position: [ target[ 0 ] + Math.sin( azimuth ) * horizontal, target[ 1 ] + Math.sin( elevation ) * distance, target[ 2 ] + Math.cos( azimuth ) * horizontal ],
		fov: Number( options.fov ?? ( shot === 'closeup' ? 28 : shot === 'wide' ? 58 : 42 ) ),
	} );

}

/**
		* Applies a named shot to a camera.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCamera').applyCameraShot>[0]} camera - Camera to update.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCamera').applyCameraShot>[1]} [spec] - Shot, subject, and composition settings.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorCamera').applyCameraShot>} Applied camera preset.
		*/
export function applyCameraShot( camera, spec = {} ) {

	const preset = cameraPreset( spec.name ?? spec.preset ?? spec.shot, spec.subject ?? spec.target ?? [ 0, 1, 0 ], spec );
	camera.position.set( ...preset.position );
	camera.fov = preset.fov;
	camera.lookAt( new Vector3( ...preset.target ) );
	camera.updateProjectionMatrix?.();
	camera.updateMatrixWorld( true );
	return preset;

}

/**
		* Tests for scene geometry between a camera and target.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCamera').hasCameraObstruction>[0]} camera - Source camera.
		* @param {number[]} target - Target position.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorCamera').hasCameraObstruction>[2]} physicsWorld - Physics world used for ray queries.
		* @returns {boolean} Whether an obstruction lies before the target.
		*/
export function hasCameraObstruction( camera, target, physicsWorld ) {

	if ( ! physicsWorld?.raycast ) return false;
	const direction = new Vector3( ...target ).sub( camera.position );
	const distance = direction.length();
	if ( distance < 0.001 ) return false;
	direction.multiplyScalar( 1 / distance );
	const hit = physicsWorld.raycast( [ camera.position.x, camera.position.y, camera.position.z ],
		[ direction.x, direction.y, direction.z ], distance - 0.1 );
	return !! hit;

}
