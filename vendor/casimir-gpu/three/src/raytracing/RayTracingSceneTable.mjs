import { BufferUsage } from '@casimir-gpu/gpu';

// 20 uint metadata + 3 float4 material words + 24 world-matrix words
// + 4 uint vertex-layout words = 60 uint32 (240 bytes).
const WORDS = 60;
const IDENTITY_WORLD = new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );

function setFloat( floats, offset, value ) {

	floats[ offset ] = Number( value ) || 0;

}

function writeMatrix( floats, offset, matrix ) {

	for ( let row = 0; row < 3; row ++ ) {

		for ( let column = 0; column < 4; column ++ ) {

			setFloat( floats, offset + row * 4 + column,
				matrix[ row + column * 4 ] );

		}

	}

}

function instanceWorldMatrix( object, index, out ) {

	const parent = object.matrixWorld?.elements || IDENTITY_WORLD;
	const local = object.instanceMatrix?.array, start = index * 16;
	if ( ! object.isInstancedMesh || ! local || start < 0 || start + 16 > local.length ) {

		out.set( parent ); return out;

	}

	for ( let column = 0; column < 4; column ++ ) for ( let row = 0; row < 4; row ++ ) {

		let value = 0;
		for ( let k = 0; k < 4; k ++ ) value += parent[ k * 4 + row ] * local[ start + column * 4 + k ];
		out[ column * 4 + row ] = value;

	}

	return out;

}

function textureIndex( renderer, texture ) {

	if ( ! texture ) return 0;
	const resource = renderer.cache.ensureTexture( texture );
	return resource?.handle ? renderer.cache.getDescriptorIndex( resource, 'srv' ) : 0;

}

function colour( value, fallback ) {

	return [ Number( value?.r ?? fallback ),
		Number( value?.g ?? fallback ), Number( value?.b ?? fallback ),
		Number( value?.a ?? 1 ) ];

}

/** GPU-resident scene records for ray-tracing instance transforms, geometry, and materials. */
export class RayTracingSceneTable {

	constructor( device, renderer ) {

		this.device = device;
		this.renderer = renderer;
		this.buffer = null;
		this.signature = 0;
		this.instances = [];
		this.srvIndex = 0;
		this._previous = new WeakMap();
		this._world = new Float32Array( 16 );
		this._worldHash = new Float32Array( 1 );
		this._worldBits = new Uint32Array( this._worldHash.buffer );
		this._packed = null;
		this._words = null;
		this._floats = null;

	}

	_mix( hash, value ) {

		this._worldHash[ 0 ] = Number( value ) || 0;
		hash ^= this._worldBits[ 0 ];
		return Math.imul( hash, 16777619 ) >>> 0;

	}

	_packInstance( entry, index, words, floats ) {

		const object = entry.object;
		const mapped = this._mapping?.get( entry.instanceId );
		const descriptor = mapped?.descriptor || entry.descriptor || {};
		const packed = object.isMeshletMesh === true;
		const record = packed ? null : this.renderer.cache.getGeometry( object );
		const position = record?.attributes.get( 'position' );
		const normal = record?.attributes.get( 'normal' );
		const uv = record?.attributes.get( 'uv' );
		const material = object.material || {};
		const base = colour( material.color, 1 );
		if ( object.isInstancedMesh && object.instanceColor?.array && entry.instanceIndex >= 0 ) {

			const stride = object.instanceColor.itemSize || 3, offset = entry.instanceIndex * stride;
			base[ 0 ] *= Number( object.instanceColor.array[ offset ] ?? 1 );
			base[ 1 ] *= Number( object.instanceColor.array[ offset + 1 ] ?? 1 );
			base[ 2 ] *= Number( object.instanceColor.array[ offset + 2 ] ?? 1 );

		}

		const emission = colour( material.emissive, 0 );
		const emissionIntensity = Number( material.emissiveIntensity ?? 1 );
		const mapBase = index * WORDS;
		const put = ( slot, value ) => {

			words[ mapBase + slot ] = Number( value ) >>> 0;

		};

		put( 0, this.device.getDescriptorIndex( descriptor.vertexBuffer, 'srv' ) );
		put( 1, this.device.getDescriptorIndex(
			mapped?.generatedIndex || entry.generatedIndex || descriptor.indexBuffer, 'srv' ) );
		put( 2, descriptor.vertexStride || ( packed ? 48 : 12 ) );
		put( 3, descriptor.indexByteOffset || 0 );
		put( 4, descriptor.vertexByteOffset || 0 );
		put( 5, packed ? 0 : ( position?.offset || 0 ) );
		put( 6, normal?.resource
			? this.device.getDescriptorIndex( normal.resource, 'srv' ) : 0 );
		put( 7, normal?.offset || 0 );
		put( 8, packed ? 16 :
			( normal?.stride || descriptor.vertexStride || 12 ) );
		put( 9, uv?.resource
			? this.device.getDescriptorIndex( uv.resource, 'srv' ) : 0 );
		put( 10, uv?.offset || 0 );
		put( 11, packed ? 32 : ( uv?.stride || 8 ) );
		put( 12, packed ? 1 : 0 );
		put( 13, object.userData?.opaque === false ||
		Number( material.alphaTest ) > 0 ? 0 : 1 );
		put( 14, entry.mask );
		put( 15, object.castShadow === false ? 0 : 1 );
		put( 16, textureIndex( this.renderer, material.map ) );
		put( 17, textureIndex( this.renderer, material.emissiveMap ) );
		put( 18, textureIndex( this.renderer, material.map ) );
		put( 19, material.isMeshStandardMaterial ? 1 : 0 );
		for ( let i = 0; i < 4; i ++ ) setFloat( floats, mapBase + 20 + i, base[ i ] );
		for ( let i = 0; i < 3; i ++ ) setFloat( floats, mapBase + 24 + i, emission[ i ] * emissionIntensity );
		setFloat( floats, mapBase + 27, material.opacity ?? 1 );
		setFloat( floats, mapBase + 28, material.roughness ?? 0.5 );
		setFloat( floats, mapBase + 29, material.metalness ?? 0 );
		setFloat( floats, mapBase + 30, material.alphaTest ?? 0 );
		put( 31, entry.flags || 0 );
		const world = instanceWorldMatrix( object, entry.instanceIndex, this._world );
		writeMatrix( floats, mapBase + 32, world );
		let previous = this._previous.get( object )?.get( entry.instanceIndex );
		if ( ! previous ) {

			previous = Float32Array.from( world );
			if ( ! this._previous.has( object ) ) this._previous.set( object, new Map() );
			this._previous.get( object ).set( entry.instanceIndex, previous );

		}

		writeMatrix( floats, mapBase + 44, previous );
		setFloat( floats, mapBase + 56, object.userData?.motionScale ?? 1 );
		put( 57, packed ? 48 :
			( position?.attribute?.gpuBuffer?.stride || 0 ) );
		put( 58, packed ? 48 :
			( normal?.attribute?.gpuBuffer?.stride || 0 ) );
		put( 59, packed ? 48 :
			( uv?.attribute?.gpuBuffer?.stride || 0 ) );

	}

	_signature( acceleration ) {

		let hash = 2166136261;
		const mixValue = ( value ) => {

			this._worldHash[ 0 ] = Number( value ) || 0;
			hash ^= this._worldBits[ 0 ]; hash = Math.imul( hash, 16777619 ) >>> 0;

		};

		for ( const entry of acceleration.instances ) {

			const object = entry.object;
			const material = object.material || {};
			mixValue( entry.blas?.handle ); mixValue( entry.mask ); mixValue( entry.flags );
			const world = object.matrixWorld?.elements || IDENTITY_WORLD;
			for ( let index = 0; index < 16; index ++ ) mixValue( world[ index ] );
			if ( object.isInstancedMesh ) {

				const start = entry.instanceIndex * 16, local = object.instanceMatrix?.array;
				for ( let index = 0; index < 16; index ++ ) mixValue( local?.[ start + index ] );
				const colorStart = entry.instanceIndex * ( object.instanceColor?.itemSize || 3 );
				for ( let index = 0; index < 3; index ++ ) mixValue( object.instanceColor?.array?.[ colorStart + index ] );

			}

			mixValue( material.id ); mixValue( material.alphaTest ); mixValue( material.roughness );
			mixValue( material.metalness ); mixValue( material.opacity );
			mixValue( material.color?.r ?? 1 ); mixValue( material.color?.g ?? 1 ); mixValue( material.color?.b ?? 1 );
			mixValue( material.emissive?.r ?? 0 ); mixValue( material.emissive?.g ?? 0 );
			mixValue( material.emissive?.b ?? 0 ); mixValue( material.emissiveIntensity ?? 1 );

		}

		return hash;

	}


	update( acceleration, encoder = null ) {

		if ( ! acceleration?.instances?.length ) {

			this.instances = [];
			this.signature = 0;
			return this;

		}

		const signature = this._signature( acceleration );
		if ( this.buffer && signature === this.signature ) return this;
		this._mapping = acceleration.mapping || null;
		const byteLength = acceleration.instances.length * WORDS * 4;
		if ( ! this._packed || this._packed.byteLength < byteLength ) {

			this._packed = new ArrayBuffer( byteLength );
			this._words = new Uint32Array( this._packed );
			this._floats = new Float32Array( this._packed );

		}

		const data = this._words.subarray( 0, acceleration.instances.length * WORDS );
		acceleration.instances.forEach( ( entry, index ) =>
			this._packInstance( entry, index, data, this._floats ) );
		const bytes = data.byteLength;
		if ( ! this.buffer || this.buffer.sizeBytes < bytes ) {

			if ( this.buffer ) this.device.destroy( this.buffer );
			this.buffer = this.device.createBuffer( {
				sizeBytes: bytes,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				structureStride: WORDS * 4,
				bindless: true,
				label: 'RayTracingSceneTable',
			} );
			if ( ! this.buffer?.handle ) throw new Error( 'Scene table allocation failed' );
			this.srvIndex = this.device.getDescriptorIndex( this.buffer, 'srv' );

		}

		if ( ! this.device.writeBuffer( this.buffer, 0, data ) ) {

			throw new Error( 'Scene table upload failed' );

		}

		this.instances = acceleration.instances.slice();
		this.signature = signature;
		return this;

	}

	// Call only after the table has been consumed by the current frame. Keeping
	// the prior transform until then makes motion vectors reference the actual
	// previous presented camera/object state.
	/** Saves current transforms as history after the frame consumes the table. */
	commitHistory() {

		for ( const entry of this.instances ) {

			const object = entry.object;
			if ( ! this._previous.has( object ) ) this._previous.set( object, new Map() );
			let previous = this._previous.get( object ).get( entry.instanceIndex );
			if ( ! previous ) {

				previous = new Float32Array( 16 );
				this._previous.get( object ).set( entry.instanceIndex, previous );

			}

			previous.set( instanceWorldMatrix( object, entry.instanceIndex, this._world ) );

		}

	}

	/** Destroys the packed instance buffer and clears history state. */
	dispose() {

		if ( this.buffer ) this.device.destroy( this.buffer );
		this.buffer = null;
		this.instances = [];
		this.signature = 0;

	}

}
