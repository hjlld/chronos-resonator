function array( value ) {

	if ( ! value ) return [ 0, 0, 0 ];
	if ( Array.isArray( value ) ) return value.slice( 0, 3 ).map( ( item ) => Number( item ) || 0 );
	const source = typeof value.toArray === 'function' ? value.toArray() : [ value.x, value.y, value.z ];
	return source.slice( 0, 3 ).map( ( item ) => Number( item ) || 0 );

}

function stable( value ) {

	if ( Array.isArray( value ) ) return value.map( stable );
	if ( value && typeof value === 'object' ) return Object.fromEntries(
		Object.keys( value ).sort().map( ( key ) => [ key, stable( value[ key ] ) ] ),
	);
	return value;

}

/**
		* Serializes deterministic public stage state.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorTelemetry').serializeDirectorState>[0]} stage - Director stage.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorTelemetry').serializeDirectorState>} Stable entity, camera, audio, and timeline snapshot.
		*/
export function serializeDirectorState( stage ) {

	const entities = stage.listEntityRecords().map( ( entity ) => ( {
		id: entity.id, asset: entity.asset, kind: entity.kind, position: array( entity.object.position ),
		rotation: array( entity.object.rotation ), pose: entity.pose ?? null,
		lookTarget: entity.lookTarget ?? null, visemeWeights: entity.visemeWeights ?? {},
	} ) );
	return stable( {
		schemaVersion: '2.0.0', timeSec: stage.timeSec, frame: stage.frame,
		entities, camera: stage.activeShot, audio: stage.audioTracks,
	} );

}

/**
		* Computes an FNV-1a hash of serialized stage state.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorTelemetry').hashDirectorState>[0]} state - Stage state object.
		* @returns {string} Prefixed 32-bit hexadecimal hash.
		*/
export function hashDirectorState( state ) {

	const text = JSON.stringify( stable( state ) );
	let hash = 2166136261;
	for ( let index = 0; index < text.length; index ++ ) {

		hash ^= text.charCodeAt( index );
		hash = Math.imul( hash, 16777619 );

	}

	return `fnv1a32:${( hash >>> 0 ).toString( 16 ).padStart( 8, '0' )}`;

}
