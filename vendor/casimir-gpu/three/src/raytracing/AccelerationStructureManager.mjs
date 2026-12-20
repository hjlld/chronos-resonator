import { BufferUsage } from '@casimir-gpu/gpu';

const IDENTITY = Object.freeze( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 ] );
const sourceIds = new WeakMap();
let nextSourceId = 1;

function isRayTracingObject( object ) {

	return object?.isMesh === true || object?.isMeshletMesh === true;

}

function multiplyMatrices( a, b ) {

	const out = new Float32Array( 16 );
	for ( let column = 0; column < 4; column ++ ) {

		for ( let row = 0; row < 4; row ++ ) {

			let value = 0;
			for ( let k = 0; k < 4; k ++ ) value += a[ k * 4 + row ] * b[ column * 4 + k ];
			out[ column * 4 + row ] = value;

		}

	}

	return out;

}

function transform3x4( matrix ) {

	return [
		matrix[ 0 ], matrix[ 4 ], matrix[ 8 ], matrix[ 12 ],
		matrix[ 1 ], matrix[ 5 ], matrix[ 9 ], matrix[ 13 ],
		matrix[ 2 ], matrix[ 6 ], matrix[ 10 ], matrix[ 14 ],
	];

}

const HASH_FLOAT = new Float32Array( 1 );
const HASH_WORD = new Uint32Array( HASH_FLOAT.buffer );

function signature( parts ) {

	let hash = 2166136261;
	const mix = ( value ) => {

		const number = Number( value ) || 0;
		HASH_FLOAT[ 0 ] = number;
		hash ^= HASH_WORD[ 0 ]; hash = Math.imul( hash, 16777619 ) >>> 0;

	};

	for ( const part of parts ) {

		if ( ArrayBuffer.isView( part ) || Array.isArray( part ) ) {

			mix( part.length );
			for ( let index = 0; index < part.length; index ++ ) mix( part[ index ] );

		} else if ( typeof part === 'string' ) {

			mix( part.length );
			for ( let index = 0; index < part.length; index ++ ) mix( part.charCodeAt( index ) );

		} else {

			mix( part );

		}

	}

	return hash;

}

/** Manages DXR 1.1 bottom-level geometry and top-level scene acceleration structures. */
export class AccelerationStructureManager {

	/**
		* Creates a manager.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').AccelerationStructureManager>[0]} device - Native graphics device.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').AccelerationStructureManager>[1]} cache - Geometry resource cache.
		*/
	constructor( device, cache ) {

		this.device = device;
		this.cache = cache;
		this.scenes = new WeakMap();
		this._liveScenes = new Set();
		this.stats = {
			createBLAS: 0, updateBLAS: 0, createTLAS: 0, updateTLAS: 0,
			blasResources: 0, tlasResources: 0,
		};
		this._disposed = false;

	}

	_geometryDescriptor( object ) {

		if ( object.isMeshletMesh ) {

			const asset = object.asset ?? object.geometry?.meshletAsset;
			if ( ! asset?.gpuBuffers?.vertexData || ! asset?.gpuBuffers?.triangleIndices ) {

				throw new Error( 'MeshletMesh must upload its MeshletAsset before ray tracing' );

			}

			const vertices = asset.gpuBuffers.vertexData;
			const indices = asset.gpuBuffers.triangleIndices;
			return {
				source: asset,
				vertexBuffer: vertices,
				vertexCount: asset.vertexCount,
				vertexStride: 48,
				vertexByteOffset: 0,
				indexBuffer: indices,
				indexCount: asset.triangleCount * 3,
				indexByteOffset: 0,
				indexFormat: 'uint32',
				allowUpdate: asset.options?.allowUpdate === true,
				signature: signature( [
					asset.version ?? 0, asset.vertexCount, asset.triangleCount,
					asset.topologyVersion ?? asset.version ?? 0,
				] ),
			};

		}

		const record = this.cache.getGeometry( object );
		const position = record.attributes.get( 'position' );
		if ( ! position ) throw new Error( 'Ray tracing geometry requires a position attribute' );
		const index = record.index;
		const indexBuffer = index?.resource;
		const indexCount = index?.count ?? position.count;
		const indexByteOffset = index?.offset ?? 0;
		const topology = object.geometry.userData?.allowUpdate === true ||
		position.attribute?.gpuBuffer?.isStorageBuffer === true;
		return {
			source: object.geometry,
			vertexBuffer: position.resource,
			vertexCount: position.count,
			vertexStride: position.stride,
			vertexByteOffset: position.offset,
			indexBuffer,
			indexCount,
			indexByteOffset,
			indexFormat: index?.format ?? 'generated',
			allowUpdate: topology,
			signature: signature( [
				position.attribute?.version ?? 0,
				position.attribute?.gpuBuffer?.version ?? 0,
				object.geometry.index?.attribute?.version ?? 0,
				object.geometry.userData?.topologyVersion ?? 0,
				position.count, indexCount,
			] ),
		};

	}

	_ensureIndices( descriptor, record ) {

		if ( descriptor.indexBuffer && descriptor.indexFormat === 'uint32' ) return descriptor.indexBuffer;
		if ( ! record.generatedIndex ) {

			const data = new Uint32Array( descriptor.indexCount );
			const source = descriptor.indexBuffer
				? descriptor.source?.index?.array : null;
			if ( source ) {

				data.set( source.subarray
					? source.subarray( 0, data.length ) : Array.from( source ).slice( 0, data.length ) );

			} else {

				for ( let index = 0; index < data.length; index ++ ) data[ index ] = index;

			}

			const buffer = this.device.createBuffer( {
				sizeBytes: data.byteLength,
				usage: BufferUsage.INDEX | BufferUsage.COPY_DST,
				bindless: true,
				label: 'Ray tracing generated indices',
			} );
			if ( ! buffer?.handle || ! this.device.writeBuffer( buffer, 0, data ) ) {

				if ( buffer ) this.device.destroy( buffer );
				throw new Error( 'Failed to create ray tracing index buffer' );

			}

			record.generatedIndex = buffer;

		}

		return record.generatedIndex;

	}

	_ensureBlas( object, sceneRecord ) {

		const descriptor = this._geometryDescriptor( object );
		const alphaCutout = Number( object.material?.alphaTest ) > 0 ||
		object.userData?.opaque === false;
		descriptor.opaque = ! alphaCutout;
		if ( ! sourceIds.has( descriptor.source ) ) sourceIds.set( descriptor.source, nextSourceId ++ );
		const cacheKey = `${sourceIds.get( descriptor.source )}|${alphaCutout ? 0 : 1}`;
		let record = sceneRecord.blas.get( cacheKey );
		if ( ! record ) {

			record = { blas: null, descriptor: null, signature: 0, generatedIndex: null };
			sceneRecord.blas.set( cacheKey, record );

		}

		if ( record.blas && record.signature === descriptor.signature ) return record;
		const indexBuffer = this._ensureIndices( descriptor, record );
		const build = {
			vertexBuffer: descriptor.vertexBuffer,
			vertexCount: descriptor.vertexCount,
			vertexStride: descriptor.vertexStride,
			vertexByteOffset: descriptor.vertexByteOffset,
			indexBuffer,
			indexByteOffset: descriptor.indexByteOffset,
			indexCount: descriptor.indexCount,
			allowUpdate: descriptor.allowUpdate,
			opaque: ! alphaCutout,
			geometryFlags: alphaCutout ? 1 : 0,
		};
		if ( ! record.blas ) {

			record.blas = this.device.createBLAS( build );
			if ( ! record.blas?.handle ) throw new Error( 'Native GPU failed to create a BLAS' );
			this.stats.createBLAS ++;
			this.stats.blasResources ++;

		} else if ( descriptor.allowUpdate ) {

			let updated = false;
			if ( sceneRecord.pendingEncoder ) {

				sceneRecord.pendingEncoder.updateBLAS( record.blas, build );
				updated = true;

			} else {

				updated = this.device.updateBLAS( record.blas, build );

			}

			if ( ! updated ) throw new Error( 'Native GPU failed to refit a BLAS' );
			this.stats.updateBLAS ++;

		} else {

			this.device.destroy( record.blas );
			record.blas = this.device.createBLAS( build );
			if ( ! record.blas?.handle ) throw new Error( 'Native GPU failed to rebuild a BLAS' );
			this.stats.createBLAS ++;
			this.stats.blasResources --;

		}

		record.descriptor = descriptor;
		record.signature = descriptor.signature;
		return record;

	}

	_instancesForObject( object, blas, blasRecord = null ) {

		const matrices = [];
		if ( object.isInstancedMesh ) {

			const count = Math.max( 0, Math.min( object.count ?? 0, object.geometry?.instanceCount ?? Infinity ) );
			for ( let index = 0; index < count; index ++ ) {

				const local = object.instanceMatrix?.array?.slice( index * 16, index * 16 + 16 );
				if ( ! local || local.length !== 16 ) break;
				const world = multiplyMatrices( object.matrixWorld.elements, local );
				matrices.push( { object, instanceIndex: index, transform: transform3x4( world ) } );

			}

		} else {

			matrices.push( {
				object,
				instanceIndex: object.isMeshletMesh ? 0 : - 1,
				transform: transform3x4( object.matrixWorld.elements ),
			} );

		}

		return matrices.map( ( entry ) => ( {
			blas,
			instanceId: 0,
			mask: Math.max( 1, Number( object.userData?.instanceMask ??
			( object.userData?.rayTracingShadow === false || object.castShadow === false ? 0xfd : 0xff ) ) ) & 0xff,
			flags: ( Number( object.material?.alphaTest ) > 0 ||
			object.userData?.opaque === false || blasRecord?.descriptor?.opaque === false )
				? 0x01 : 0,
			transform: entry.transform,
			object: entry.object,
			instanceIndex: entry.instanceIndex,
			blasRecord,
		} ) );

	}

	_collect( scene, encoder ) {

		scene.updateMatrixWorld?.();
		const record = this.scenes.get( scene ) ?? {
			blas: new Map(), tlas: null, instances: [], mapping: new Map(),
			signature: 0, pendingEncoder: null,
		};
		this.scenes.set( scene, record );
		this._liveScenes.add( scene );
		record.pendingEncoder = encoder ?? null;
		const objects = [];
		scene.traverseVisible?.( ( object ) => {

			if ( isRayTracingObject( object ) ) objects.push( object );

		} );
		const instances = [];
		for ( const object of objects ) {

			const blasRecord = this._ensureBlas( object, record );
			instances.push( ...this._instancesForObject( object, blasRecord.blas, blasRecord ) );

		}

		instances.forEach( ( instance, index ) => {

			instance.instanceId = index;

		} );
		record.pendingEncoder = null;
		return { record, objects, instances };

	}

	/**
		* Creates or updates acceleration structures for visible ray-tracing objects.
		* @param {Parameters<import('@casimir-gpu/three').AccelerationStructureManager["ensure"]>[0]} scene - Scene or object hierarchy.
		* @param {Parameters<import('@casimir-gpu/three').AccelerationStructureManager["ensure"]>[1]} [options] - Optional command encoder or update callbacks.
		* @returns {ReturnType<import('@casimir-gpu/three').AccelerationStructureManager["ensure"]>} Scene acceleration record or null when no geometry is eligible.
		* @throws {Error} When disposed or structure creation fails.
		* @throws {TypeError} When scene traversal is unavailable.
		*/
	ensure( scene, options = {} ) {

		if ( this._disposed ) throw new Error( 'AccelerationStructureManager is disposed' );
		if ( ! scene?.traverseVisible ) throw new TypeError( 'ensure requires a Scene or Object3D' );
		const encoder = typeof options.updateBLAS === 'function' || typeof options.updateTLAS === 'function'
			? options : options.encoder;
		const { record, objects, instances } = this._collect( scene, encoder );
		if ( ! instances.length ) return null;
		const tlasSignature = signature( [
			instances.map( ( entry ) => `${entry.blas.handle}:${entry.mask}:${entry.flags}` ).join( ';' ),
			instances.map( ( entry ) => entry.transform ).join( ';' ),
			instances.map( ( entry ) => entry.object.userData?.instanceVersion ?? 0 ).join( ';' ),
		] );
		if ( ! record.tlas ) {

			record.tlas = this.device.createTLAS( { instances } );
			if ( ! record.tlas?.handle ) throw new Error( 'Native GPU failed to create a TLAS' );
			this.stats.createTLAS ++;
			this.stats.tlasResources ++;

		} else if ( record.signature !== tlasSignature ) {

			const updated = encoder
				? ( encoder.updateTLAS( record.tlas, instances ), true )
				: this.device.updateTLAS( record.tlas, instances );
			if ( ! updated ) throw new Error( 'Native GPU failed to update a TLAS' );
			this.stats.updateTLAS ++;

		}

		record.signature = tlasSignature;
		record.instances = instances;
		record.objects = objects;
		record.mapping = new Map( instances.map( ( entry ) => [ entry.instanceId, {
			object: entry.object,
			instanceIndex: entry.instanceIndex,
			blas: entry.blas,
			descriptor: entry.blasRecord?.descriptor ?? null,
			generatedIndex: entry.blasRecord?.generatedIndex ?? null,
		} ] ) );
		record.srvIndex = this.device.getDescriptorIndex( record.tlas, 'srv' );
		return record;

	}

	/**
		* Resolves a ray-hit instance identifier to its object and source geometry.
		* @param {Parameters<import('@casimir-gpu/three').AccelerationStructureManager["resolveInstance"]>[0]} scene - Queried scene.
		* @param {number} instanceId - GPU instance identifier.
		* @returns {ReturnType<import('@casimir-gpu/three').AccelerationStructureManager["resolveInstance"]>} Instance mapping or null.
		*/
	resolveInstance( scene, instanceId ) {

		const record = this.scenes.get( scene );
		return record?.mapping.get( Number( instanceId ) & 0xffffffff ) ?? null;

	}

	/**
		* Returns cached acceleration data for a scene.
		* @param {Parameters<import('@casimir-gpu/three').AccelerationStructureManager["get"]>[0]} scene - Scene key.
		* @returns {ReturnType<import('@casimir-gpu/three').AccelerationStructureManager["get"]>} Acceleration record or null.
		*/
	get( scene ) {

		return this.scenes.get( scene ) ?? null;

	}

	/** Destroys all acceleration structures and generated index buffers. */
	dispose() {

		if ( this._disposed ) return;
		this._disposed = true;
		for ( const scene of this._liveScenes ) {

			const record = this.scenes.get( scene );
			if ( ! record ) continue;
			for ( const blas of record.blas.values() ) {

				if ( blas.generatedIndex ) this.device.destroy( blas.generatedIndex );
				if ( blas.blas ) this.device.destroy( blas.blas );

			}

			if ( record.tlas ) this.device.destroy( record.tlas );

		}

		this._liveScenes.clear();

	}

}

/**
		* Identity transform for top-level instances.
		* @type {ReadonlyArray<number>}
		*/
export { IDENTITY as IDENTITY_TLAS_TRANSFORM };
