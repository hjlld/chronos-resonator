import { BufferUsage } from '@casimir-gpu/gpu';

const MESHLET_STRIDE = 48;
const VERTEX_STRIDE = 48;

function isGpuResource( value ) {

	return !! value && typeof value === 'object' && Number.isFinite( Number( value.handle ) );

}

function readVector( attribute, index ) {

	const offset = index * attribute.itemSize;
	return [
		Number( attribute.array[ offset ] ?? 0 ),
		Number( attribute.array[ offset + 1 ] ?? 0 ),
		Number( attribute.array[ offset + 2 ] ?? 0 ),
	];

}

function normalized( v ) {

	const length = Math.hypot( v[ 0 ], v[ 1 ], v[ 2 ] );
	return length > 1e-12 ? [ v[ 0 ] / length, v[ 1 ] / length, v[ 2 ] / length ] : [ 0, 0, 0 ];

}

function dot( a, b ) {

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

function bytesFor( array ) {

	return new Uint8Array( array.buffer, array.byteOffset, array.byteLength );

}

function writeDescriptor( view, offset, descriptor ) {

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

function readDescriptor( bytes, index ) {

	const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	const offset = index * MESHLET_STRIDE;
	return {
		vertexOffset: view.getUint32( offset, true ),
		triangleOffset: view.getUint32( offset + 4, true ),
		vertexCount: view.getUint32( offset + 8, true ),
		triangleCount: view.getUint32( offset + 12, true ),
	};

}

function expandTriangleIndices( meshlets, vertexIndices, triangles, triangleCount ) {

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

/** CPU meshlet partition and native GPU buffers for mesh-shader rendering or ray tracing. */
export class MeshletAsset {

	/** Creates an empty meshlet asset. */
	constructor() {

		this.isMeshletAsset = true;
		this.type = 'MeshletAsset';
		this.version = 0;
		this.vertexCount = 0;
		this.triangleCount = 0;
		this.meshletCount = 0;
		this.vertexData = null;
		this.vertexIndices = null;
		this.triangles = null;
		this.triangleIndices = null;
		this.meshlets = null;
		this.cpuBuffers = {};
		this.gpuBuffers = {};
		this.srvIndices = {};
		this.options = {};
		this._owned = new Set();
		this._device = null;

	}

	/**
		* Partitions indexed triangle geometry into bounded meshlet clusters.
		* @param {import('@casimir-gpu/three').BufferGeometry} geometry - BufferGeometry with positions.
		* @param {import('@casimir-gpu/three').MeshletAssetOptions} [options] - Vertex, triangle, and update limits.
		* @returns {MeshletAsset} Packed meshlet asset.
		* @throws {Error} When geometry data is unsuitable.
		*/
	static fromGeometry( geometry, options = {} ) {

		if ( geometry?.isBufferGeometry !== true ) throw new TypeError( 'MeshletAsset.fromGeometry requires a BufferGeometry' );
		const maxVertices = Math.max( 3, Math.min( 64, Math.trunc( Number( options.maxVertices ) || 64 ) ) );
		const maxTriangles = Math.max( 1, Math.min( 124, Math.trunc( Number( options.maxTriangles ) || 124 ) ) );
		const position = geometry.attributes?.position;
		if ( ! position || position.itemSize < 3 ) throw new Error( 'MeshletAsset requires a position attribute' );
		const normal = geometry.attributes?.normal;
		const uv = geometry.attributes?.uv;
		const sourceIndices = geometry.index?.array;
		const triangleCount = Math.floor( ( sourceIndices ? sourceIndices.length : position.count ) / 3 );
		if ( ! triangleCount ) throw new Error( 'MeshletAsset requires at least one triangle' );

		const used = new Uint8Array( position.count );
		for ( let i = 0; i < triangleCount * 3; i ++ ) {

			const source = sourceIndices ? Number( sourceIndices[ i ] ) : i;
			if ( source < 0 || source >= position.count ) throw new RangeError( 'Meshlet index is outside the position attribute' );
			used[ source ] = 1;

		}

		const remap = new Uint32Array( position.count );
		remap.fill( 0xffffffff );
		const sourceVertices = [];
		for ( let i = 0; i < used.length; i ++ ) {

			if ( used[ i ] ) {

				remap[ i ] = sourceVertices.length; sourceVertices.push( i );

			}

		}

		const vertexCount = sourceVertices.length;
		const positions = new Float32Array( vertexCount * 3 );
		const normals = new Float32Array( vertexCount * 3 );
		for ( let i = 0; i < vertexCount; i ++ ) {

			const source = sourceVertices[ i ];
			positions[ i * 3 ] = Number( position.array[ source * position.itemSize ] ?? 0 );
			positions[ i * 3 + 1 ] = Number( position.array[ source * position.itemSize + 1 ] ?? 0 );
			positions[ i * 3 + 2 ] = Number( position.array[ source * position.itemSize + 2 ] ?? 0 );
			if ( normal && normal.itemSize >= 3 ) {

				const n = readVector( normal, source );
				normals.set( n, i * 3 );

			}

		}

		const triangles = new Uint32Array( triangleCount * 3 );
		for ( let i = 0; i < triangleCount * 3; i ++ ) {

			triangles[ i ] = remap[ sourceIndices ? Number( sourceIndices[ i ] ) : i ];

		}

		const faceNormals = new Float32Array( triangleCount * 3 );
		for ( let triangle = 0; triangle < triangleCount; triangle ++ ) {

			const a = triangles[ triangle * 3 ], b = triangles[ triangle * 3 + 1 ], c = triangles[ triangle * 3 + 2 ];
			const ax = positions[ a * 3 ], ay = positions[ a * 3 + 1 ], az = positions[ a * 3 + 2 ];
			const e1 = [ positions[ b * 3 ] - ax, positions[ b * 3 + 1 ] - ay, positions[ b * 3 + 2 ] - az ];
			const e2 = [ positions[ c * 3 ] - ax, positions[ c * 3 + 1 ] - ay, positions[ c * 3 + 2 ] - az ];
			const n = normalized( [ e1[ 1 ] * e2[ 2 ] - e1[ 2 ] * e2[ 1 ], e1[ 2 ] * e2[ 0 ] - e1[ 0 ] * e2[ 2 ], e1[ 0 ] * e2[ 1 ] - e1[ 1 ] * e2[ 0 ] ] );
			faceNormals.set( n, triangle * 3 );
			if ( ! normal ) for ( const vertex of [ a, b, c ] ) for ( let k = 0; k < 3; k ++ ) normals[ vertex * 3 + k ] += n[ k ];

		}

		if ( ! normal ) for ( let i = 0; i < vertexCount; i ++ ) normals.set( normalized( Array.from( normals.slice( i * 3, i * 3 + 3 ) ) ), i * 3 );

		const adjacency = Array.from( { length: vertexCount }, () => [] );
		for ( let triangle = 0; triangle < triangleCount; triangle ++ ) {

			for ( let k = 0; k < 3; k ++ ) adjacency[ triangles[ triangle * 3 + k ] ].push( triangle );

		}

		const assigned = new Uint8Array( triangleCount );
		const clusters = [];
		for ( let seed = 0; seed < triangleCount; seed ++ ) {

			if ( assigned[ seed ] ) continue;
			const local = new Map();
			const clusterTriangles = [ seed ];
			assigned[ seed ] = 1;
			for ( let k = 0; k < 3; k ++ ) local.set( triangles[ seed * 3 + k ], local.size );
			for ( let head = 0; head < clusterTriangles.length && clusterTriangles.length < maxTriangles; head ++ ) {

				const current = clusterTriangles[ head ];
				for ( let corner = 0; corner < 3 && clusterTriangles.length < maxTriangles; corner ++ ) {

					const vertex = triangles[ current * 3 + corner ];
					for ( const neighbor of adjacency[ vertex ] ) {

						if ( assigned[ neighbor ] ) continue;
						let additions = 0;
						for ( let i = 0; i < 3; i ++ ) if ( ! local.has( triangles[ neighbor * 3 + i ] ) ) additions ++;
						if ( local.size + additions > maxVertices ) continue;
						assigned[ neighbor ] = 1;
						clusterTriangles.push( neighbor );
						for ( let i = 0; i < 3; i ++ ) {

							const value = triangles[ neighbor * 3 + i ];
							if ( ! local.has( value ) ) local.set( value, local.size );

						}

						if ( clusterTriangles.length >= maxTriangles ) break;

					}

				}

			}

			clusters.push( { local, triangles: clusterTriangles } );

		}

		let packedVertexCount = 0, packedTriangleCount = 0;
		for ( const cluster of clusters ) {

			packedVertexCount += cluster.local.size;
			packedTriangleCount += cluster.triangles.length;

		}

		const packedVertexIndices = new Uint32Array( packedVertexCount );
		const packedTriangles = new Uint32Array( packedTriangleCount );
		const packedMeshlets = new Uint8Array( clusters.length * MESHLET_STRIDE );
		const descriptorView = new DataView( packedMeshlets.buffer );
		let vertexCursor = 0, triangleCursor = 0;
		clusters.forEach( ( cluster, clusterIndex ) => {

			const locals = new Map();
			for ( const [ globalVertex, localIndex ] of cluster.local ) {

				packedVertexIndices[ vertexCursor + localIndex ] = globalVertex;
				locals.set( globalVertex, localIndex );

			}

			for ( let i = 0; i < cluster.triangles.length; i ++ ) {

				const triangle = cluster.triangles[ i ];
				const a = locals.get( triangles[ triangle * 3 ] );
				const b = locals.get( triangles[ triangle * 3 + 1 ] );
				const c = locals.get( triangles[ triangle * 3 + 2 ] );
				packedTriangles[ triangleCursor + i ] = a | ( b << 8 ) | ( c << 16 );

			}

			const center = [ 0, 0, 0 ];
			for ( const [ globalVertex ] of cluster.local ) for ( let k = 0; k < 3; k ++ ) center[ k ] += positions[ globalVertex * 3 + k ];
			for ( let k = 0; k < 3; k ++ ) center[ k ] /= cluster.local.size;
			let radius = 0;
			for ( const [ globalVertex ] of cluster.local ) {

				radius = Math.max( radius, Math.hypot( positions[ globalVertex * 3 ] - center[ 0 ],
					positions[ globalVertex * 3 + 1 ] - center[ 1 ], positions[ globalVertex * 3 + 2 ] - center[ 2 ] ) );

			}

			const sum = [ 0, 0, 0 ];
			for ( const triangle of cluster.triangles ) for ( let k = 0; k < 3; k ++ ) sum[ k ] += faceNormals[ triangle * 3 + k ];
			const axis = normalized( sum );
			let cutoff = - 1;
			if ( axis[ 0 ] !== 0 || axis[ 1 ] !== 0 || axis[ 2 ] !== 0 ) {

				cutoff = 1;
				for ( const triangle of cluster.triangles ) {

					const face = [ faceNormals[ triangle * 3 ], faceNormals[ triangle * 3 + 1 ], faceNormals[ triangle * 3 + 2 ] ];
					cutoff = Math.min( cutoff, dot( axis, face ) );

				}

				cutoff = Math.max( - 1, cutoff - 1e-4 );

			}

			writeDescriptor( descriptorView, clusterIndex * MESHLET_STRIDE, {
				vertexOffset: vertexCursor, triangleOffset: triangleCursor,
				vertexCount: cluster.local.size, triangleCount: cluster.triangles.length,
				center, radius, coneAxis: axis, coneCutoff: cutoff,
			} );
			vertexCursor += cluster.local.size;
			triangleCursor += cluster.triangles.length;

		} );

		const vertexData = new Float32Array( vertexCount * 12 );
		for ( let compact = 0; compact < vertexCount; compact ++ ) {

			const source = sourceVertices[ compact ];
			const output = compact * 12;
			vertexData.set( [ positions[ compact * 3 ], positions[ compact * 3 + 1 ], positions[ compact * 3 + 2 ], 1 ], output );
			vertexData.set( [ normals[ compact * 3 ], normals[ compact * 3 + 1 ], normals[ compact * 3 + 2 ], 0 ], output + 4 );
			if ( uv && uv.itemSize >= 2 ) {

				vertexData.set( [ Number( uv.array[ source * uv.itemSize ] ?? 0 ), Number( uv.array[ source * uv.itemSize + 1 ] ?? 0 ), 0, 0 ], output + 8 );

			}

		}

		const asset = MeshletAsset.fromPacked( {
			vertexData, vertexIndices: packedVertexIndices, triangles: packedTriangles,
			triangleIndices: triangles, meshlets: packedMeshlets,
			vertexCount, triangleCount, meshletCount: clusters.length,
			options: { maxVertices, maxTriangles, ...options },
		} );
		asset._sourceGeometry = geometry;
		return asset;

	}

	/**
		* Creates an asset from CPU or GPU packed buffers.
		* @param {import('@casimir-gpu/three').PackedMeshletBuffers} [packed] - Packed arrays, counts, options, and resources.
		* @returns {MeshletAsset} Restored asset.
		*/
	static fromPacked( packed = {} ) {

		const asset = new MeshletAsset();
		const cpu = packed.cpuBuffers ?? packed;
		const gpu = packed.gpuBuffers ?? packed.buffers ?? packed;
		const take = ( name, aliases = [] ) => {

			for ( const key of [ name, ...aliases ] ) {

				const value = cpu[ key ];
				if ( ArrayBuffer.isView( value ) ) asset[ name ] = value;
				for ( const source of [ gpu, gpu.gpuBuffers, gpu.buffers ] ) {

					const resource = source?.[ key ];
					if ( isGpuResource( resource ) ) asset.gpuBuffers[ name ] = resource;

				}

			}

		};

		take( 'vertexData', [ 'vertices' ] ); take( 'vertexIndices' ); take( 'triangles' );
		take( 'triangleIndices', [ 'blasIndices' ] ); take( 'meshlets', [ 'meshletData' ] );
		asset.cpuBuffers = {
			vertexData: asset.vertexData, vertexIndices: asset.vertexIndices,
			triangles: asset.triangles, triangleIndices: asset.triangleIndices, meshlets: asset.meshlets,
		};
		asset.vertexCount = Math.trunc( Number( packed.vertexCount ?? packed.counts?.vertexCount ??
		( asset.vertexData ? asset.vertexData.length / 12 : 0 ) ) );
		asset.triangleCount = Math.trunc( Number( packed.triangleCount ?? packed.counts?.triangleCount ??
		( asset.triangleIndices ? asset.triangleIndices.length / 3 : asset.triangles?.length ?? 0 ) ) );
		asset.meshletCount = Math.trunc( Number( packed.meshletCount ?? packed.counts?.meshletCount ??
		( asset.meshlets ? asset.meshlets.byteLength / MESHLET_STRIDE : 0 ) ) );
		asset.options = { ...( packed.options ?? {} ) };
		if ( ! asset.triangleIndices && asset.meshlets && asset.vertexIndices && asset.triangles ) {

			asset.triangleIndices = expandTriangleIndices( asset.meshlets, asset.vertexIndices, asset.triangles, asset.triangleCount );
			asset.cpuBuffers.triangleIndices = asset.triangleIndices;

		}

		if ( packed.gpuBuffers ) {

			for ( const [ name, resource ] of Object.entries( packed.gpuBuffers ) ) {

				if ( isGpuResource( resource ) && asset.gpuBuffers[ name ] === undefined ) asset.gpuBuffers[ name ] = resource;

			}

		}

		return asset;

	}

	/**
		* Uploads packed arrays to native storage and index buffers.
		* @param {Parameters<import('@casimir-gpu/three').MeshletAsset["upload"]>[0]} device - Native graphics device.
		* @returns {this} This asset.
		* @throws {TypeError} When no device is supplied.
		* @throws {Error} When required data is missing or upload fails.
		*/
	upload( device ) {

		if ( ! device ) throw new TypeError( 'MeshletAsset.upload requires a native GPU device' );
		this._device = device;
		const ensure = ( name, stride, usage = BufferUsage.STORAGE | BufferUsage.COPY_DST ) => {

			if ( this.gpuBuffers[ name ] ) return;
			const data = this[ name ];
			if ( ! data ) throw new Error( `MeshletAsset is missing ${name}` );
			const resource = device.createBuffer( {
				sizeBytes: data.byteLength, usage, structureStride: stride, bindless: true,
				label: `MeshletAsset ${name}`,
			} );
			if ( ! resource?.handle || ! device.writeBuffer( resource, 0, data ) ) {

				if ( resource ) device.destroy( resource );
				throw new Error( `MeshletAsset failed to upload ${name}` );

			}

			this.gpuBuffers[ name ] = resource;
			this._owned.add( name );

		};

		ensure( 'vertexData', VERTEX_STRIDE );
		ensure( 'meshlets', MESHLET_STRIDE );
		ensure( 'vertexIndices', 4 );
		ensure( 'triangles', 4 );
		ensure( 'triangleIndices', 4, BufferUsage.INDEX | BufferUsage.STORAGE | BufferUsage.COPY_DST );
		for ( const name of [ 'vertexData', 'meshlets', 'vertexIndices', 'triangles', 'triangleIndices' ] ) {

			this.srvIndices[ name ] = device.getDescriptorIndex( this.gpuBuffers[ name ], 'srv' );

		}

		this.version ++;
		return this;

	}

	/** Destroys native buffers owned by this asset. */
	dispose() {

		for ( const name of this._owned ) {

			const resource = this.gpuBuffers[ name ];
			if ( resource && this._device?.destroy ) this._device.destroy( resource );
			delete this.gpuBuffers[ name ];
			delete this.srvIndices[ name ];

		}

		this._owned.clear();
		this._device = null;

	}

}

/**
		* Byte stride of one packed meshlet descriptor.
		* @type {number}
		*/
export const MESHLET_DESCRIPTOR_BYTES = MESHLET_STRIDE;
