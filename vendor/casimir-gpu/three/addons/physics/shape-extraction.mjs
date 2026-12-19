import { ShapeType } from '@casimir-gpu/jolt-physics';

function component( attribute, index, axis ) {

	if ( axis === 0 ) return attribute.getX( index );
	if ( axis === 1 ) return attribute.getY( index );
	return attribute.getZ( index );

}

function scaledPosition( attribute, index, scale ) {

	return [
		component( attribute, index, 0 ) * scale.x,
		component( attribute, index, 1 ) * scale.y,
		component( attribute, index, 2 ) * scale.z,
	];

}

function readVertices( attribute, scale ) {

	const count = Math.max( 0, Math.trunc( attribute?.count || 0 ) );
	const vertices = new Float32Array( count * 3 );
	for ( let i = 0; i < count; i ++ ) {

		const p = scaledPosition( attribute, i, scale );
		vertices[ i * 3 ] = p[ 0 ];
		vertices[ i * 3 + 1 ] = p[ 1 ];
		vertices[ i * 3 + 2 ] = p[ 2 ];

	}

	return vertices;

}

function readIndices( geometry, vertexCount ) {

	if ( geometry.index ) {

		const source = geometry.index;
		const indices = new Uint32Array( source.count );
		for ( let i = 0; i < source.count; i ++ ) {

			const value = Math.trunc( source.getX( i ) );
			if ( value < 0 || value >= vertexCount ) {

				throw new RangeError( `geometry index ${value} is outside vertex count ${vertexCount}` );

			}

			indices[ i ] = value;

		}

		return indices;

	}

	return new Uint32Array( vertexCount );

}

function localBounds( attribute, scale ) {

	const min = [ Infinity, Infinity, Infinity ];
	const max = [ - Infinity, - Infinity, - Infinity ];
	for ( let i = 0; i < attribute.count; i ++ ) {

		const p = scaledPosition( attribute, i, scale );
		for ( let axis = 0; axis < 3; axis ++ ) {

			min[ axis ] = Math.min( min[ axis ], p[ axis ] );
			max[ axis ] = Math.max( max[ axis ], p[ axis ] );

		}

	}

	if ( ! Number.isFinite( min[ 0 ] ) ) throw new RangeError( 'geometry has no position vertices' );
	return { min, max };

}

function normalizedShapeName( value ) {

	if ( value == null ) return '';
	if ( typeof value === 'number' ) {

		const key = Object.keys( ShapeType ).find( ( name ) => ShapeType[ name ] === value ) || '';
		return key.replace( /[\s_-]/g, '' ).toLowerCase();

	}

	return String( value ).replace( /[\s_-]/g, '' ).toLowerCase();

}

function resolveRequestedShape( options, motionName, geometry ) {

	const requested = normalizedShapeName(
		options.shape ?? options.shapeType ?? options.collisionShape ?? options.collisionType,
	);
	if ( requested ) return requested;
	if ( geometry?.type === 'BoxGeometry' ) return 'box';
	if ( geometry?.type === 'SphereGeometry' ) return 'sphere';
	return motionName === 'static' ? 'staticmesh' : 'convexhull';

}

function boxShape( bounds ) {

	const halfExtents = bounds.max.map(
		( value, axis ) => Math.max( 1e-5, ( value - bounds.min[ axis ] ) * 0.5 ),
	);
	return { shapeType: 'box', halfExtents };

}

function sphereShape( bounds ) {

	const radius = Math.max( ...bounds.max.map(
		( value, axis ) => Math.max( 1e-5, ( value - bounds.min[ axis ] ) * 0.5 ),
	) );
	return { shapeType: 'sphere', radius };

}

function convexShape( vertices ) {

	if ( vertices.length < 12 ) {

		throw new RangeError( 'convex hull geometry requires at least four vertices' );

	}

	return { shapeType: 'convex_hull', vertices };

}

function meshShape( vertices, indices ) {

	if ( indices.length < 3 || indices.length % 3 !== 0 ) {

		throw new RangeError( 'static mesh geometry requires triangle indices' );

	}

	return { shapeType: 'static_mesh', vertices, indices };

}

/**
		* Selects a collision shape from explicit options or geometry data.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/physics/shape-extraction').extractCollisionShape>[0]} source - Geometry or object with geometry.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/physics/shape-extraction').extractCollisionShape>[1]} [options] - Explicit shape type and dimensions.
		* @param {string} [motionName='dynamic'] - Motion type used for defaults.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/physics/shape-extraction').extractCollisionShape>} Native collision-shape descriptor.
		* @throws {TypeError} When geometry is invalid.
		* @throws {Error} When no supported shape can be created.
		*/
export function extractCollisionShape( source, options = {}, motionName = 'dynamic' ) {

	const geometry = source?.isBufferGeometry ? source : source?.geometry;
	const attribute = geometry?.attributes?.position ?? geometry?.getAttribute?.( 'position' );
	if ( ! attribute || attribute.itemSize < 3 || attribute.count < 1 ) {

		throw new TypeError( 'PhysicsWorld.addBody requires an object/geometry with position data' );

	}

	const objectScale = source?.scale;
	const scale = {
		x: Math.abs( Number( objectScale?.x ?? 1 ) ),
		y: Math.abs( Number( objectScale?.y ?? 1 ) ),
		z: Math.abs( Number( objectScale?.z ?? 1 ) ),
	};
	if ( ! [ scale.x, scale.y, scale.z ].every( Number.isFinite ) ||
		scale.x <= 0 || scale.y <= 0 || scale.z <= 0 ) {

		throw new RangeError( 'object scale must contain finite non-zero values' );

	}

	const requested = resolveRequestedShape( options, motionName, geometry );
	const bounds = localBounds( attribute, scale );
	if ( requested === 'box' ) return boxShape( bounds );
	if ( requested === 'sphere' || requested === 'capsule' ) return sphereShape( bounds );
	const vertices = readVertices( attribute, scale );
	if ( requested === 'staticmesh' || requested === 'mesh' || requested === 'trianglemesh' ) {

		return meshShape( vertices, readIndices( geometry, attribute.count ) );

	}

	if ( requested === 'convexhull' || requested === 'convex' ) return convexShape( vertices );
	throw new TypeError( `unsupported collision shape: ${requested}` );

}
