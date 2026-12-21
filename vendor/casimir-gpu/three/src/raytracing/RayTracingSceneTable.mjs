import { BufferUsage } from '@casimir-gpu/gpu';

// 20 uint metadata + 3 float4 material words + 24 world-matrix words
// + 4 uint vertex-layout words = 60 uint32 (240 bytes).
const WORDS = 60;
const IDENTITY_WORLD = new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );

function setFloat( floats, offset, value ) {

	floats[ offset ] = Number( value ) || 0;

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

/** GPU-resident scene records for ray-tracing instance transforms, geometry, and materials. */
export class RayTracingSceneTable {

	constructor( device, renderer ) {

		this.device = device;
		this.renderer = renderer;
		this.buffer = null;
		this.signature = 0;
		this.instances = [];
		this.srvIndex = 0;
		this._headers = new WeakMap();
		this._slots = new WeakMap();
		this._current = new Float32Array( 0 );
		this._history = new Float32Array( 0 );
		this._activeSlots = [];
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

	_headerInvalid( header, object, descriptor, mapped, entry ) {

		if ( ! header || header.geometry !== object.geometry ) return true;
		const geometry = object.geometry, position = geometry?.getAttribute?.( 'position' );
		const normal = geometry?.getAttribute?.( 'normal' );
		const uv = geometry?.getAttribute?.( 'uv' ), index = geometry?.getIndex?.( );
		for ( const [ cached, attribute ] of [
			[ header.position, position ], [ header.normal, normal ], [ header.uv, uv ], [ header.index, index ],
		] ) {

			if ( cached.attribute !== attribute ||
				cached.version !== ( Number( attribute?.version ) || 0 ) ||
				cached.gpuVersion !== ( Number( attribute?.gpuBuffer?.version ) || 0 ) ) return true;

		}

		const material = object.material || {};
		if ( header.material !== material || header.map !== material.map ||
			header.emissiveMap !== material.emissiveMap ||
			header.descriptor !== descriptor || header.mappedIndex !== mapped?.generatedIndex ||
			header.entryIndex !== entry.generatedIndex ) return true;
		for ( const [ cached, value ] of [
			[ header.colorR, material.color?.r ], [ header.colorG, material.color?.g ],
			[ header.colorB, material.color?.b ], [ header.colorA, material.color?.a ],
			[ header.emissiveR, material.emissive?.r ], [ header.emissiveG, material.emissive?.g ],
			[ header.emissiveB, material.emissive?.b ],
			[ header.emissiveIntensity, material.emissiveIntensity ],
			[ header.roughness, material.roughness ], [ header.metalness, material.metalness ],
			[ header.opacity, material.opacity ], [ header.alphaTest, material.alphaTest ],
		] ) {

			if ( cached !== value ) return true;

		}

		return false;

	}

	_header( entry, mapped, descriptor ) {

		const object = entry.object;
		let header = this._headers.get( object );
		if ( ! this._headerInvalid( header, object, descriptor, mapped, entry ) ) return header;
		const geometry = object.geometry, index = geometry?.getIndex?.( );
		const version = ( attribute ) => ( { attribute,
			version: Number( attribute?.version ) || 0,
			gpuVersion: Number( attribute?.gpuBuffer?.version ) || 0 } );
		header = { geometry, position: version( geometry?.getAttribute?.( 'position' ) ),
			normal: version( geometry?.getAttribute?.( 'normal' ) ),
			uv: version( geometry?.getAttribute?.( 'uv' ) ),
			index: { attribute: index, version: Number( index?.version ) || 0,
				gpuVersion: Number( index?.gpuBuffer?.version ) || 0 },
			material: object.material || {}, map: object.material?.map,
			emissiveMap: object.material?.emissiveMap, descriptor,
			mappedIndex: mapped?.generatedIndex, entryIndex: entry.generatedIndex,
			words: new Uint32Array( 32 ), floats: new Float32Array( 32 ) };
		const material = object.material || {};
		Object.assign( header, { colorR: material.color?.r, colorG: material.color?.g,
			colorB: material.color?.b, colorA: material.color?.a,
			emissiveR: material.emissive?.r, emissiveG: material.emissive?.g,
			emissiveB: material.emissive?.b, emissiveIntensity: material.emissiveIntensity,
			roughness: material.roughness, metalness: material.metalness,
			opacity: material.opacity, alphaTest: material.alphaTest } );
		const packed = object.isMeshletMesh === true;
		const record = packed ? null : this.renderer.cache.getGeometry( object );
		const position = record?.attributes.get( 'position' );
		const normal = record?.attributes.get( 'normal' );
		const uv = record?.attributes.get( 'uv' );
		header.tail = [ packed ? 48 : ( position?.attribute?.gpuBuffer?.stride || 0 ),
			packed ? 48 : ( normal?.attribute?.gpuBuffer?.stride || 0 ),
			packed ? 48 : ( uv?.attribute?.gpuBuffer?.stride || 0 ) ];
		const words = header.words, floats = header.floats;
		const put = ( slot, value ) => {

			words[ slot ] = Number( value ) >>> 0;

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
		const emissionIntensity = Number( material.emissiveIntensity ?? 1 );
		setFloat( floats, 20, material.color?.r ?? 1 ); setFloat( floats, 21, material.color?.g ?? 1 );
		setFloat( floats, 22, material.color?.b ?? 1 ); setFloat( floats, 23, material.color?.a ?? 1 );
		setFloat( floats, 24, Number( material.emissive?.r ?? 0 ) * emissionIntensity );
		setFloat( floats, 25, Number( material.emissive?.g ?? 0 ) * emissionIntensity );
		setFloat( floats, 26, Number( material.emissive?.b ?? 0 ) * emissionIntensity );
		setFloat( floats, 27, material.opacity ?? 1 ); setFloat( floats, 28, material.roughness ?? 0.5 );
		setFloat( floats, 29, material.metalness ?? 0 ); setFloat( floats, 30, material.alphaTest ?? 0 );
		this._headers.set( object, header );
		return header;

	}

	_slot( object, instanceIndex, current ) {

		let slots = this._slots.get( object );
		if ( ! slots ) {

			slots = new Map(); this._slots.set( object, slots );

		}

		let slot = slots.get( instanceIndex );
		if ( slot === undefined ) {

			slot = this._nextSlot ++; slots.set( instanceIndex, slot );
			if ( ( slot + 1 ) * 12 > this._current.length ) {

				const capacity = Math.max( 64, ( slot + 1 ) * 12 * 2 );
				const nextCurrent = new Float32Array( capacity ).fill( 0 );
				const nextHistory = new Float32Array( capacity ).fill( 0 );
				nextCurrent.set( this._current ); nextHistory.set( this._history );
				this._current = nextCurrent; this._history = nextHistory;

			}

			for ( let i = 0; i < 12; i ++ ) {

				this._current[ slot * 12 + i ] = current[ i ];
				this._history[ slot * 12 + i ] = current[ i ];

			}

		}

		return slot;

	}

	_packInstance( entry, index, words, floats ) {

		const object = entry.object, mapped = this._mapping?.get( entry.instanceId );
		const descriptor = mapped?.descriptor || entry.descriptor || {};
		const header = this._header( entry, mapped, descriptor );
		const mapBase = index * WORDS;
		words.set( header.words, mapBase );
		for ( let slot = 20; slot < 31; slot ++ ) floats[ mapBase + slot ] = header.floats[ slot ];
		if ( object.isInstancedMesh && object.instanceColor?.array && entry.instanceIndex >= 0 ) {

			const stride = object.instanceColor.itemSize || 3, offset = entry.instanceIndex * stride;
			for ( let channel = 0; channel < 3; channel ++ ) {

				floats[ mapBase + 20 + channel ] *=
					Number( object.instanceColor.array[ offset + channel ] ?? 1 );

			}

		}

		words[ mapBase + 14 ] = Number( entry.mask ) >>> 0;
		words[ mapBase + 31 ] = Number( entry.flags || 0 ) >>> 0;
		let world = this._world;
		if ( entry.transform?.length >= 12 ) world = entry.transform;
		else world = instanceWorldMatrix( object, entry.instanceIndex, this._world );
		for ( let i = 0; i < 12; i ++ ) floats[ mapBase + 32 + i ] = Number( world[ i ] ) || 0;
		const slot = this._slot( object, entry.instanceIndex, world );
		const historyOffset = slot * 12;
		for ( let i = 0; i < 12; i ++ ) floats[ mapBase + 44 + i ] = this._history[ historyOffset + i ];
		this._activeSlots[ index ] = slot;
		const currentOffset = slot * 12;
		for ( let i = 0; i < 12; i ++ ) this._current[ currentOffset + i ] = Number( world[ i ] ) || 0;
		setFloat( floats, mapBase + 56, object.userData?.motionScale ?? 1 );
		words[ mapBase + 57 ] = header.tail[ 0 ];
		words[ mapBase + 58 ] = header.tail[ 1 ];
		words[ mapBase + 59 ] = header.tail[ 2 ];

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
			for ( let index = 0; index < 12; index ++ ) mixValue( entry.transform?.[ index ] );
			const geometry = object.geometry;
			for ( const name of [ 'position', 'normal', 'uv' ] ) {

				const attribute = geometry?.getAttribute?.( name );
				mixValue( attribute?.version ); mixValue( attribute?.gpuBuffer?.version );

			}

			mixValue( geometry?.getIndex?.( )?.version );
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
			mixValue( material.map?.id ?? 0 ); mixValue( material.emissiveMap?.id ?? 0 );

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
		if ( this._activeSlots.length !== acceleration.instances.length ) {

			this._activeSlots.length = acceleration.instances.length;

		}

		this.signature = signature;
		return this;

	}

	// Call only after the table has been consumed by the current frame. Keeping
	// the prior transform until then makes motion vectors reference the actual
	// previous presented camera/object state.
	/** Saves current transforms as history after the frame consumes the table. */
	commitHistory() {

		for ( const slot of this._activeSlots ) {

			const offset = slot * 12;
			for ( let i = 0; i < 12; i ++ ) this._history[ offset + i ] = this._current[ offset + i ];

		}

	}

	/** Destroys the packed instance buffer and clears history state. */
	dispose() {

		if ( this.buffer ) this.device.destroy( this.buffer );
		this.buffer = null;
		this.instances = [];
		this.signature = 0;
		this._activeSlots = []; this._headers = new WeakMap(); this._slots = new WeakMap();
		this._current = new Float32Array( 0 ); this._history = new Float32Array( 0 );

	}

}
