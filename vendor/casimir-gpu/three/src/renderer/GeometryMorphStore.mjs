/** CPU morphology baking and uploads for cached geometry variants. */
export class GeometryMorphStore {

	constructor( device ) {

		this.device = device;

	}

	initialize( object, geometry, record ) {

		const targets = geometry.morphAttributes?.position;
		const influences = object?.morphTargetInfluences;
		const basePosition = geometry.attributes?.position;
		if ( ! object?.isMesh || ! targets?.length || ! influences?.length ||
			targets.some( ( target ) => ! target?.array ) || ! basePosition?.array ) return;
		const positionView = record.attributes.get( 'position' );
		if ( ! positionView?.resource || positionView.attribute.isInterleavedBufferAttribute ) return;
		const targetCount = Math.min( targets.length, influences.length );
		const position = new Float32Array( basePosition.count * 3 );
		const normalTargets = geometry.morphAttributes?.normal?.filter( ( target ) =>
			target?.array && target.count === basePosition.count );
		const baseNormal = geometry.attributes?.normal;
		const normalView = record.attributes.get( 'normal' );
		const normals = normalTargets?.length && baseNormal?.array && normalView?.resource
			? new Float32Array( basePosition.count * 3 ) : null;
		record.morph = { object, geometry, influences, targetCount, targets, position, normals,
			positionBytes: new Uint8Array( position.buffer ), normalBytes: normals ? new Uint8Array( normals.buffer ) : null,
			lastWeights: new Float32Array( targetCount ).fill( Number.NaN ), relative: geometry.morphTargetsRelative === true,
			basePosition: basePosition.array, baseNormal: baseNormal?.array || null, positionView, normalView };
		this.update( object, record, true );

	}

	update( object, record, force = false ) {

		const morph = record.morph;
		if ( ! morph || object !== morph.object ) return false;
		const influences = object.morphTargetInfluences;
		if ( ! influences || influences.length < morph.targetCount ) return false;
		let changed = force;
		for ( let i = 0; i < morph.targetCount; i ++ ) {

			const value = Number( influences[ i ] ) || 0;
			if ( ! Object.is( value, morph.lastWeights[ i ] ) ) {

				changed = true; morph.lastWeights[ i ] = value;

			}

		}

		if ( ! changed ) return false;
		const count = morph.basePosition.length / 3;
		if ( morph.relative ) morph.position.set( morph.basePosition );
		else {

			let weightSum = 0;
			for ( let i = 0; i < morph.targetCount; i ++ ) weightSum += Number( influences[ i ] ) || 0;
			for ( let i = 0; i < morph.position.length; i ++ ) morph.position[ i ] = morph.basePosition[ i ] * ( 1 - weightSum );

		}

		for ( let targetIndex = 0; targetIndex < morph.targetCount; targetIndex ++ ) {

			const weight = Number( influences[ targetIndex ] ) || 0;
			if ( weight === 0 ) continue;
			const delta = morph.targets[ targetIndex ].array;
			for ( let vertex = 0; vertex < count; vertex ++ ) {

				const offset = vertex * 3;
				morph.position[ offset ] += delta[ offset ] * weight;
				morph.position[ offset + 1 ] += delta[ offset + 1 ] * weight;
				morph.position[ offset + 2 ] += delta[ offset + 2 ] * weight;

			}

		}

		if ( morph.normals ) {

			if ( morph.relative ) morph.normals.set( morph.baseNormal );
			else morph.normals.fill( 0 );
			for ( let targetIndex = 0; targetIndex < morph.targetCount; targetIndex ++ ) {

				const weight = Number( influences[ targetIndex ] ) || 0;
				const delta = morph.geometry.morphAttributes.normal?.[ targetIndex ]?.array;
				if ( weight === 0 || ! delta ) continue;
				for ( let vertex = 0; vertex < count; vertex ++ ) {

					const offset = vertex * 3;
					morph.normals[ offset ] += delta[ offset ] * weight;
					morph.normals[ offset + 1 ] += delta[ offset + 1 ] * weight;
					morph.normals[ offset + 2 ] += delta[ offset + 2 ] * weight;

				}

			}

			for ( let vertex = 0; vertex < count; vertex ++ ) {

				const offset = vertex * 3;
				const x = morph.normals[ offset ], y = morph.normals[ offset + 1 ], z = morph.normals[ offset + 2 ];
				const length = Math.hypot( x, y, z ) || 1;
				morph.normals[ offset ] = x / length; morph.normals[ offset + 1 ] = y / length;
				morph.normals[ offset + 2 ] = z / length;

			}

		}

		if ( ! this.device.writeBuffer( morph.positionView.resource, 0, morph.positionBytes ) ) {

			throw new Error( 'GpuResourceCache failed to upload morphed positions' );

		}

		if ( morph.normals && ! this.device.writeBuffer( morph.normalView.resource, 0, morph.normalBytes ) ) {

			throw new Error( 'GpuResourceCache failed to upload morphed normals' );

		}

		record.morphUploads = ( record.morphUploads || 0 ) + 1;
		return true;

	}

}
