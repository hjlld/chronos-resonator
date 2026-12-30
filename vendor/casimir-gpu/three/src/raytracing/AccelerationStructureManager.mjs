import { BufferUsage, VertexFormat } from '@casimir-gpu/gpu';

const IDENTITY = Object.freeze( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 ] );
const sourceIds = new WeakMap();
let nextSourceId = 1;

function isRayTracingObject( object ) {

	return object?.isMesh === true || object?.isMeshletMesh === true ||
		typeof object?.getRayTracingGeometry === 'function';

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

function mixHash( hash, value ) {

	HASH_FLOAT[ 0 ] = Number( value ) || 0;
	hash ^= HASH_WORD[ 0 ];
	return Math.imul( hash, 16777619 ) >>> 0;

}

function writeWorldTransform( target, parent, local = null, localOffset = 0 ) {

	if ( ! local ) {

		target[ 0 ] = parent[ 0 ]; target[ 1 ] = parent[ 4 ]; target[ 2 ] = parent[ 8 ]; target[ 3 ] = parent[ 12 ];
		target[ 4 ] = parent[ 1 ]; target[ 5 ] = parent[ 5 ]; target[ 6 ] = parent[ 9 ]; target[ 7 ] = parent[ 13 ];
		target[ 8 ] = parent[ 2 ]; target[ 9 ] = parent[ 6 ]; target[ 10 ] = parent[ 10 ]; target[ 11 ] = parent[ 14 ];
		return;

	}

	for ( let row = 0; row < 3; row ++ ) {

		for ( let column = 0; column < 4; column ++ ) {

			target[ row * 4 + column ] =
				parent[ row ] * local[ localOffset + column * 4 ] +
				parent[ 4 + row ] * local[ localOffset + column * 4 + 1 ] +
				parent[ 8 + row ] * local[ localOffset + column * 4 + 2 ] +
				parent[ 12 + row ] * local[ localOffset + column * 4 + 3 ];

		}

	}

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
		this._blasBindings = new WeakMap();
		this._updateMode = 'auto';
		this._asyncBuild = false;
		this._dirtyObjects = new WeakSet();
		this.stats = {
			createBLAS: 0, updateBLAS: 0, createTLAS: 0, updateTLAS: 0,
			blasResources: 0, tlasResources: 0,
		};
		this._disposed = false;

	}

	/**
	 * Configures automatic full-scene traversal ('auto') or explicit dirty-only updates ('manual').
	 * @param {'auto' | 'manual'} mode - Update scheduling mode.
	 * @returns {this} This manager.
	 */
	setUpdateMode( mode ) {

		this._updateMode = mode === 'manual' ? 'manual' : 'auto';
		return this;

	}

	/**
	 * Enables or disables routing dynamic BLAS/TLAS updates onto the Async Compute Queue when an encoder is provided.
	 * @param {boolean} enabled - Whether ensure() routes updates to the Async Compute Queue by default.
	 * @returns {this} This manager.
	 */
	setAsyncBuild( enabled ) {

		this._asyncBuild = enabled === true;
		return this;

	}

	/**
	 * Marks one ray-traced object dirty so its BLAS and transform refresh on the next frame.
	 * @param {import('@casimir-gpu/three').Object3D} object - Scene object to refresh.
	 * @returns {this} This manager.
	 */
	markDirty( object ) {

		if ( object ) this._dirtyObjects.add( object );
		return this;

	}

	/**
	 * Marks scene object membership dirty so the next ensure() re-traverses visible meshes.
	 * @param {import('@casimir-gpu/three').Scene | null} [scene=null] - Optional target scene, or null for all tracked scenes.
	 * @returns {this} This manager.
	 */
	markStructureDirty( scene = null ) {

		if ( scene ) {

			const rec = this.scenes.get( scene );
			if ( rec ) rec._structureDirty = true;

		} else {

			for ( const s of this._liveScenes ) {

				const rec = this.scenes.get( s );
				if ( rec ) rec._structureDirty = true;

			}

		}

		return this;

	}

	_geometryDescriptor( object ) {

		if ( typeof object.getRayTracingGeometry === 'function' ) {

			const provided = object.getRayTracingGeometry();
			if ( provided == null ) return null;
			if ( ! provided.vertexBuffer || ! provided.vertexCount ) {

				throw new Error( 'getRayTracingGeometry() must return a vertexBuffer and vertexCount' );

			}

			const indexBuffer = provided.indexBuffer ?? null;
			const indexCount = Math.max( 0, Math.trunc( Number( provided.indexCount ?? provided.vertexCount ) || 0 ) );
			return {
				source: provided.source ?? object,
				vertexBuffer: provided.vertexBuffer,
				vertexCount: Math.max( 0, Math.trunc( Number( provided.vertexCount ) || 0 ) ),
				vertexStride: Math.max( 12, Math.trunc( Number( provided.vertexStride ) || 12 ) ),
				vertexByteOffset: Math.max( 0, Math.trunc( Number( provided.vertexByteOffset ) || 0 ) ),
				indexBuffer,
				indexCount,
				indexByteOffset: Math.max( 0, Math.trunc( Number( provided.indexByteOffset ) || 0 ) ),
				indexFormat: provided.indexFormat ?? ( indexBuffer ? 'uint32' : 'generated' ),
				allowUpdate: provided.allowUpdate === true,
				signature: provided.signature ?? signature( [
					provided.version ?? 0, provided.vertexCount, indexCount,
					provided.topologyVersion ?? 0,
				] ),
			};

		}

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
		const posAttr = position.attribute;
		const posArray = posAttr?.isInterleavedBufferAttribute ? posAttr.data?.array : posAttr?.array;
		let vertexFormat = VertexFormat.FLOAT3;
		let needsFloat32Unpack = false;
		if ( posArray && ! ( posArray instanceof Float32Array ) ) {

			if ( posArray instanceof Int16Array && posAttr.normalized === true && position.stride === 8 && ( position.offset & 1 ) === 0 ) {

				vertexFormat = VertexFormat.SHORT4_SNORM;

			} else if ( typeof Float16Array !== 'undefined' && posArray instanceof Float16Array && position.stride === 8 && ( position.offset & 1 ) === 0 ) {

				vertexFormat = VertexFormat.HALF4;

			} else {

				needsFloat32Unpack = true;

			}

		} else if ( position.stride < 12 || ( position.stride & 3 ) !== 0 || ( position.offset & 3 ) !== 0 ) {

			needsFloat32Unpack = true;

		}

		return {
			source: object.geometry,
			vertexBuffer: position.resource,
			vertexAttribute: posAttr,
			vertexFormat,
			needsFloat32Unpack,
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

	_ensureBlasVertices( descriptor, record ) {

		if ( ! descriptor.needsFloat32Unpack ) {

			return {
				vertexBuffer: descriptor.vertexBuffer,
				vertexStride: descriptor.vertexStride,
				vertexByteOffset: descriptor.vertexByteOffset,
				vertexFormat: descriptor.vertexFormat ?? VertexFormat.FLOAT3,
			};

		}

		const attr = descriptor.vertexAttribute;
		const count = descriptor.vertexCount;
		const unpacked = new Float32Array( count * 3 );
		for ( let i = 0; i < count; i ++ ) {

			unpacked[ i * 3 ] = attr.getX( i );
			unpacked[ i * 3 + 1 ] = attr.getY( i );
			unpacked[ i * 3 + 2 ] = attr.getZ( i );

		}

		if ( ! record.generatedVertex || record.generatedVertex.sizeBytes < unpacked.byteLength ) {

			if ( record.generatedVertex ) this.device.destroy( record.generatedVertex );
			record.generatedVertex = this.device.createBuffer( {
				sizeBytes: Math.max( unpacked.byteLength, 12 ),
				usage: BufferUsage.VERTEX | BufferUsage.COPY_DST,
				bindless: true,
				label: 'Ray tracing unpacked positions',
			} );

		}

		if ( ! record.generatedVertex?.handle || ! this.device.writeBuffer( record.generatedVertex, 0, unpacked ) ) {

			throw new Error( 'Failed to upload unpacked ray tracing vertex buffer' );

		}

		return {
			vertexBuffer: record.generatedVertex,
			vertexStride: 12,
			vertexByteOffset: 0,
			vertexFormat: VertexFormat.FLOAT3,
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

		const hasCustomGeometry = typeof object.getRayTracingGeometry === 'function';
		const geometry = object.geometry, attributes = geometry?.attributes;
		const position = attributes?.position ?? attributes?.get?.( 'position' );
		const indexAttribute = geometry?.index?.attribute;
		const asset = object.isMeshletMesh ? ( object.asset ?? geometry?.meshletAsset ) : null;
		const alphaCutout = Number( object.material?.alphaTest ) > 0 || object.userData?.opaque === false;
		const vertexVersion = object.isMeshletMesh ? asset?.version : position?.attribute?.version ?? 0;
		const bufferVersion = object.isMeshletMesh ? asset?.topologyVersion : position?.gpuBuffer?.version ?? 0;
		const indexVersion = object.isMeshletMesh ? asset?.triangleCount : indexAttribute?.version ?? 0;
		const topologyVersion = geometry?.userData?.topologyVersion ?? 0;
		const binding = ! hasCustomGeometry ? this._blasBindings.get( object ) : null;
		if ( binding?.record.blas && binding.alphaCutout === alphaCutout && binding.geometry === geometry &&
			binding.vertexVersion === vertexVersion && binding.bufferVersion === bufferVersion &&
			binding.indexVersion === indexVersion && binding.topologyVersion === topologyVersion &&
			binding.vertexBuffer === ( asset?.gpuBuffers?.vertexData ?? position?.resource ) &&
			binding.indexBuffer === ( asset?.gpuBuffers?.triangleIndices ?? geometry?.index?.resource ) ) {

			return binding.record;

		}

		const descriptor = this._geometryDescriptor( object );
		if ( ! descriptor ) return null;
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
		const vertexData = this._ensureBlasVertices( descriptor, record );
		const build = { vertexBuffer: vertexData.vertexBuffer, vertexCount: descriptor.vertexCount, vertexStride: vertexData.vertexStride,
			vertexByteOffset: vertexData.vertexByteOffset, vertexFormat: vertexData.vertexFormat, indexBuffer, indexByteOffset: descriptor.indexByteOffset,
			indexCount: descriptor.indexCount, allowUpdate: descriptor.allowUpdate, opaque: ! alphaCutout,
			geometryFlags: alphaCutout ? 1 : 0 };
		if ( ! record.blas ) {

			record.blas = this.device.createBLAS( build );
			if ( ! record.blas?.handle ) throw new Error( 'Native GPU failed to create a BLAS' );
			this.stats.createBLAS ++;
			this.stats.blasResources ++;

		} else if ( descriptor.allowUpdate ) {

			let updated = false;
			if ( sceneRecord.pendingEncoder ) {

				const updateDesc = sceneRecord.pendingQueue === 'compute'
					? { ...build, queue: 'compute' } : build;
				sceneRecord.pendingEncoder.updateBLAS( record.blas, updateDesc );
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
		this._blasBindings.set( object, { record, alphaCutout, geometry, vertexVersion, bufferVersion, indexVersion, topologyVersion,
			vertexBuffer: descriptor.vertexBuffer, indexBuffer: descriptor.indexBuffer } );
		return record;

	}

	_instancesForObject( object, blas, blasRecord, pool, start ) {

		const parent = object.matrixWorld?.elements;
		if ( ! parent ) return 0;
		const source = object.isInstancedMesh ? object.instanceMatrix?.array : null;
		const count = object.isInstancedMesh
			? Math.max( 0, Math.min( object.count ?? 0, object.geometry?.instanceCount ?? Infinity,
				Math.floor( ( source?.length ?? 0 ) / 16 ) ) ) : 1;
		const mask = Math.max( 1, Number( object.userData?.instanceMask ??
			( object.userData?.rayTracingShadow === false || object.castShadow === false ? 0xfd : 0xff ) ) ) & 0xff;
		const flags = Number( object.material?.alphaTest ) > 0 ||
			object.userData?.opaque === false || blasRecord?.descriptor?.opaque === false ? 0x01 : 0;
		for ( let index = 0; index < count; index ++ ) {

			const slot = start + index;
			let entry = pool[ slot ];
			if ( ! entry ) entry = pool[ slot ] = { blas, instanceId: slot, mask, flags,
				transform: new Float32Array( 12 ), object, instanceIndex: 0, blasRecord };
			entry.blas = blas; entry.instanceId = slot; entry.mask = mask; entry.flags = flags;
			entry.object = object; entry.instanceIndex = object.isInstancedMesh ? index : ( object.isMeshletMesh ? 0 : - 1 );
			entry.blasRecord = blasRecord;
			writeWorldTransform( entry.transform, parent,
				object.isInstancedMesh ? source : null, index * 16 );

		}

		return count;

	}

	_collect( scene, encoder, queue = null ) {

		const existing = this.scenes.get( scene );
		const record = existing ?? {
			blas: new Map(), tlas: null, instances: [], mapping: new Map(),
			signature: 0, pendingEncoder: null, pendingQueue: 'direct', _instanceCount: 0,
			_collectVisible: null, _visibleObjects: [], _slots: new WeakMap(),
			_initialized: false, _structureDirty: true,
		};
		this.scenes.set( scene, record );
		this._liveScenes.add( scene );
		record.pendingEncoder = encoder ?? null;
		record.pendingQueue = queue ?? ( this._asyncBuild ? 'compute' : 'direct' );

		if ( this._updateMode === 'manual' && record._initialized && ! record._structureDirty ) {

			for ( const object of record._visibleObjects ) {

				const isStatic = object.userData?.rtStatic === true;
				const dirty = this._dirtyObjects.has( object );
				if ( isStatic && ! dirty ) continue;
				if ( dirty ) this._dirtyObjects.delete( object );
				object.updateWorldMatrix?.( false, false );
				const slot = record._slots.get( object );
				if ( ! slot ) continue;
				const blasRecord = this._ensureBlas( object, record );
				if ( blasRecord ) this._instancesForObject( object, blasRecord.blas, blasRecord, record.instances, slot.start );

			}

			record.pendingEncoder = null;
			return record;

		}

		scene.updateMatrixWorld?.();
		record._collectVisible ??= ( object ) => {

			if ( isRayTracingObject( object ) ) record._visibleObjects.push( object );

		};

		record._visibleObjects.length = 0;
		scene.traverseVisible?.( record._collectVisible );
		const objects = record._visibleObjects;
		let instanceCount = 0;
		for ( const object of objects ) {

			const prevSlot = record._slots.get( object );
			const isStatic = object.userData?.rtStatic === true;
			const dirty = this._dirtyObjects.has( object );
			if ( isStatic && ! dirty && prevSlot && prevSlot.start === instanceCount &&
				record.instances[ instanceCount ]?.object === object && prevSlot.blasRecord?.blas ) {

				instanceCount += prevSlot.count;
				continue;

			}

			if ( dirty ) this._dirtyObjects.delete( object );
			const blasRecord = this._ensureBlas( object, record );
			if ( ! blasRecord ) continue;
			const added = this._instancesForObject( object, blasRecord.blas, blasRecord,
				record.instances, instanceCount );
			record._slots.set( object, { start: instanceCount, count: added, blasRecord } );
			instanceCount += added;

		}

		record.instances.length = instanceCount;
		record._instanceCount = instanceCount;
		record._initialized = true;
		record._structureDirty = false;
		record.pendingEncoder = null;
		record.objects = objects;
		return record;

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
		const queue = options?.queue === 'compute' ? 'compute'
			: ( options?.queue === 'direct' ? 'direct' : ( this._asyncBuild ? 'compute' : 'direct' ) );
		const record = this._collect( scene, encoder, queue ), instances = record.instances;
		if ( ! instances.length ) return null;
		let tlasSignature = 2166136261;
		for ( let index = 0; index < instances.length; index ++ ) {

			const entry = instances[ index ];
			tlasSignature = mixHash( tlasSignature, entry.blas.handle );
			tlasSignature = mixHash( tlasSignature, entry.mask );
			tlasSignature = mixHash( tlasSignature, entry.flags );
			tlasSignature = mixHash( tlasSignature, entry.object.userData?.instanceVersion ?? 0 );
			for ( let component = 0; component < 12; component ++ ) {

				tlasSignature = mixHash( tlasSignature, entry.transform[ component ] );

			}

		}

		if ( ! record.tlas ) {

			record.tlas = this.device.createTLAS( { instances } );
			if ( ! record.tlas?.handle ) throw new Error( 'Native GPU failed to create a TLAS' );
			this.stats.createTLAS ++;
			this.stats.tlasResources ++;

		} else if ( record.signature !== tlasSignature ) {

			const updated = encoder
				? ( encoder.updateTLAS( record.tlas, instances, queue === 'compute' ? { queue: 'compute' } : undefined ), true )
				: this.device.updateTLAS( record.tlas, instances );
			if ( ! updated ) throw new Error( 'Native GPU failed to update a TLAS' );
			this.stats.updateTLAS ++;

		}

		record.signature = tlasSignature;
		record.instances = instances;
		for ( let index = 0; index < instances.length; index ++ ) {

			const entry = instances[ index ], descriptor = entry.blasRecord?.descriptor ?? null;
			const generatedIndex = entry.blasRecord?.generatedIndex ?? null;
			let mapping = record.mapping.get( index );
			if ( ! mapping ) {

				mapping = { object: entry.object, instanceIndex: entry.instanceIndex, blas: entry.blas,
					descriptor, generatedIndex };
				record.mapping.set( index, mapping );

			} else if ( mapping.object !== entry.object || mapping.instanceIndex !== entry.instanceIndex ||
				mapping.blas !== entry.blas || mapping.descriptor !== descriptor ||
				mapping.generatedIndex !== generatedIndex ) {

				mapping.object = entry.object; mapping.instanceIndex = entry.instanceIndex;
				mapping.blas = entry.blas; mapping.descriptor = descriptor; mapping.generatedIndex = generatedIndex;

			}

		}

		for ( const key of record.mapping.keys() ) if ( key >= instances.length ) record.mapping.delete( key );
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

				if ( blas.generatedVertex ) this.device.destroy( blas.generatedVertex );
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
