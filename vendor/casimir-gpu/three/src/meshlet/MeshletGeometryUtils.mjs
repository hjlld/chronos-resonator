export const MESHLET_STRIDE = 48;
export const VERTEX_STRIDE = 48;

export function isGpuResource( value ) {

	return !! value && typeof value === 'object' && Number.isFinite( Number( value.handle ) );

}

export function readVector( attribute, index ) {

	const offset = index * attribute.itemSize;
	return [
		Number( attribute.array[ offset ] ?? 0 ),
		Number( attribute.array[ offset + 1 ] ?? 0 ),
		Number( attribute.array[ offset + 2 ] ?? 0 ),
	];

}

export function normalized( v ) {

	const length = Math.hypot( v[ 0 ], v[ 1 ], v[ 2 ] );
	return length > 1e-12 ? [ v[ 0 ] / length, v[ 1 ] / length, v[ 2 ] / length ] : [ 0, 0, 0 ];

}

/**
	* Computes the scalar dot product of two 3D vectors.
	* @param {ArrayLike<number>} a - Left vector.
	* @param {ArrayLike<number>} b - Right vector.
	* @returns {number} Dot product.
	*/
export function dot( a, b ) {

	return a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ];

}

/**
 * Conservative CPU mirror of the mesh-shader backface-cone rejection. The
 * cluster is rejected only when its complete bounding sphere is behind the
 * cone's backed-off plane, which prevents close-perspective false culling.
 * @param {number[]} coneAxis - Unit mean outward normal.
 * @param {number} coneCutoff - Minimum dot(axis, faceNormal).
 * @param {number[]} center - World-space bounding-sphere center.
 * @param {number} radius - World-space bounding-sphere radius.
 * @param {number[]} cameraPosition - World-space camera position.
 * @returns {boolean} Whether the cluster can be culled safely.
 */
export function isMeshletConeCulled( coneAxis, coneCutoff, center, radius, cameraPosition ) {

	if ( ! ( coneCutoff > - 1 && coneCutoff < 0.999 ) || radius < 0 ) return false;
	const away = [ center[ 0 ] - cameraPosition[ 0 ], center[ 1 ] - cameraPosition[ 1 ], center[ 2 ] - cameraPosition[ 2 ] ];
	const distance = Math.hypot( ...away );
	if ( distance <= 1e-4 ) return false;
	const axis = normalized( coneAxis );
	return dot( axis, away ) > coneCutoff * distance + radius;

}

export function bytesFor( array ) {

	return new Uint8Array( array.buffer, array.byteOffset, array.byteLength );

}

export function writeDescriptor( view, offset, descriptor ) {

	view.setUint32( offset, descriptor.vertexOffset, true );
	view.setUint32( offset + 4, descriptor.triangleOffset, true );
	view.setUint32( offset + 8, descriptor.vertexCount, true );
	view.setUint32( offset + 12, descriptor.triangleCount, true );
	view.setFloat32( offset + 16, descriptor.center[ 0 ], true );
	view.setFloat32( offset + 20, descriptor.center[ 1 ], true );
	view.setFloat32( offset + 24, descriptor.center[ 2 ], true );
	view.setFloat32( offset + 28, descriptor.radius, true );
	view.setFloat32( offset + 32, descriptor.coneAxis[ 0 ], true );
	view.setFloat32( offset + 36, descriptor.coneAxis[ 1 ], true );
	view.setFloat32( offset + 40, descriptor.coneAxis[ 2 ], true );
	view.setFloat32( offset + 44, descriptor.coneCutoff, true );

}

export function readDescriptor( bytes, index ) {

	const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	const offset = index * MESHLET_STRIDE;
	return {
		vertexOffset: view.getUint32( offset, true ),
		triangleOffset: view.getUint32( offset + 4, true ),
		vertexCount: view.getUint32( offset + 8, true ),
		triangleCount: view.getUint32( offset + 12, true ),
	};

}

export function expandTriangleIndices( meshlets, vertexIndices, triangles, triangleCount ) {

	const expanded = new Uint32Array( triangleCount * 3 );
	const meshletCount = Math.floor( meshlets.byteLength / MESHLET_STRIDE );
	for ( let cluster = 0; cluster < meshletCount; cluster ++ ) {

		const descriptor = readDescriptor( meshlets, cluster );
		for ( let localTriangle = 0; localTriangle < descriptor.triangleCount; localTriangle ++ ) {

			const packed = triangles[ descriptor.triangleOffset + localTriangle ];
			const outputTriangle = descriptor.triangleOffset + localTriangle;
			expanded[ outputTriangle * 3 ] = vertexIndices[ descriptor.vertexOffset + ( packed & 0xff ) ];
			expanded[ outputTriangle * 3 + 1 ] = vertexIndices[ descriptor.vertexOffset + ( ( packed >> 8 ) & 0xff ) ];
			expanded[ outputTriangle * 3 + 2 ] = vertexIndices[ descriptor.vertexOffset + ( ( packed >> 16 ) & 0xff ) ];

		}

	}

	return expanded;

}
