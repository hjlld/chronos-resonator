import {
	BufferUsage, TextureUsage, UnsignedByteType, FloatType, RGBAFormat, RGBFormat,
	DataTexture,
} from './cache-dependencies.mjs';

function textureFormat( texture ) {

	if ( texture.colorSpace === 'srgb' ) return 'rgba8unorm-srgb';
	if ( texture.type === FloatType ) return 'rgba32float';
	if ( texture.type === 1016 ) return texture.format === 1030 ? 'rg16float' : 'rgba16float';
	if ( texture.format === RGBFormat ) return 'rgba8unorm';
	return 'rgba8unorm';

}

function bytesOf( data ) {

	if ( data instanceof ArrayBuffer ) return new Uint8Array( data );
	if ( ArrayBuffer.isView( data ) ) return new Uint8Array( data.buffer, data.byteOffset, data.byteLength );
	return Uint8Array.from( data || [] );

}

function strideOf( attribute ) {

	if ( attribute.isInterleavedBufferAttribute ) return attribute.data.stride * ( attribute.data.array.BYTES_PER_ELEMENT || 4 );
	if ( attribute.byteStride ) return attribute.byteStride;
	return attribute.itemSize * ( attribute.array.BYTES_PER_ELEMENT || 4 );

}

function rawBytes( attribute ) {

	if ( attribute.isInterleavedBufferAttribute ) return bytesOf( attribute.data.array );
	return bytesOf( attribute.array );

}

const spritePositions = new Float32Array( [ - 0.5, - 0.5, 0, 0.5, - 0.5, 0, 0.5, 0.5, 0, - 0.5, 0.5, 0 ] );
const spriteUVs = new Float32Array( [ 0, 0, 1, 0, 1, 1, 0, 1 ] );
const spriteIndices = new Uint16Array( [ 0, 1, 2, 0, 2, 3 ] );

function geometrySignature( owner, geometry ) {

	if ( owner?.isSprite ) return 'sprite';
	const positionVersion = geometry.attributes?.position?.version ?? 0;
	const indexVersion = geometry.index?.version ?? 0;
	const drawRange = geometry.drawRange, range = drawRange ? `${drawRange.start ?? 0}:${drawRange.count ?? Infinity}` : '';
	const pointSize = owner?.isPoints ? Number( owner.material?.size ) || 1 : '';
	const kind = owner?.isPoints ? 'points' : owner?.isLineSegments ? 'line-segments' :
		owner?.isLineLoop ? 'line-loop' : owner?.isLine ? 'line' : 'mesh';
	const instance = owner?.isInstancedMesh
		? `:m:${Boolean( owner.instanceMatrix )}:${owner.instanceMatrix?.array?.byteLength ?? 0}` +
			`:c:${Boolean( owner.instanceColor )}:${owner.instanceColor?.array?.byteLength ?? 0}`
		: '';
	return `${kind}:${positionVersion}:${indexVersion}:${range}:${pointSize}${instance}`;

}

function geometryFamily( owner ) {

	if ( owner?.isSprite ) return 'sprite';
	if ( owner?.isPoints ) return 'points';
	const kind = owner?.isPoints ? 'points' : owner?.isLineSegments ? 'line-segments' :
		owner?.isLineLoop ? 'line-loop' : owner?.isLine ? 'line' : 'mesh';
	return `${kind}:${owner?.isInstancedMesh ? 'instanced' : 'static'}`;

}

/** Cache of uploaded geometry, textures, pipelines, and descriptor indices for one device. */
export class GpuResourceCache {

	/**
		* Creates an empty cache.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').GpuResourceCache>[0]} device - Native graphics device.
		*/
	constructor( device ) {

		this.device = device; this._geometries = new Map(); this._textures = new Map(); this._derived = new Map();
		this._retired = [];
		this._pipelines = new Map(); this._descriptors = new Map(); this._disposed = false;
		this.info = { geometries: 0, textures: 0, buffers: 0, pipelines: 0 };

	}
	_buffer( desc, data ) {

		const requestedBytes = Math.max( 1, Math.trunc( Number( desc.sizeBytes ) || 0 ) );
		const uploadBytes = Math.ceil( requestedBytes / 4 ) * 4;
		const resource = this.device.createBuffer( { ...desc, sizeBytes: uploadBytes } );
		if ( ! resource?.handle ) throw new Error( `GpuResourceCache failed to create ${desc.label || 'buffer'}` );
		this.info.buffers ++;
		if ( data ) {

			const bytes = data instanceof Uint8Array ? data : bytesOf( data );
			const padded = bytes.byteLength % 4 ? new Uint8Array( Math.ceil( bytes.byteLength / 4 ) * 4 ) : bytes;
			if ( padded !== bytes ) padded.set( bytes );
			if ( ! this.device.writeBuffer( resource, 0, padded ) ) {

				this.device.destroy( resource ); this.info.buffers --;
				throw new Error( `GpuResourceCache failed to upload ${desc.label || 'buffer'}` );

			}

		}

		return resource;

	}
	/**
		* Uploads or reuses geometry buffers and instance data.
		* @param {Parameters<import('@casimir-gpu/three').GpuResourceCache["getGeometry"]>[0]} owner - BufferGeometry or render object that owns it.
		* @returns {ReturnType<import('@casimir-gpu/three').GpuResourceCache["getGeometry"]>} Cached attribute, index, and instance resource views.
		* @throws {Error} When disposed or allocation fails.
		* @throws {TypeError} When owner has no BufferGeometry.
		*/
	getGeometry( owner ) {

		if ( this._disposed ) throw new Error( 'GpuResourceCache is disposed' );
		const object = owner?.isMesh || owner?.isPoints || owner?.isLine || owner?.isLineSegments ||
			owner?.isLineLoop || owner?.isSprite ? owner : null;
		const quad = object?.isSprite ? {
			isBufferGeometry: true, attributes: {
				position: { count: 4, itemSize: 3, array: spritePositions },
				uv: { count: 4, itemSize: 2, array: spriteUVs },
			}, index: { count: 6, itemSize: 1, array: spriteIndices },
			drawRange: { start: 0, count: Infinity }, userData: {},
		} : null;
		const sourceGeometry = object?.geometry ?? quad ?? owner;
		if ( sourceGeometry?.isBufferGeometry !== true ) throw new TypeError( 'getGeometry requires a BufferGeometry' );
		const key = object?.isInstancedMesh || object?.isSprite || object?.isPoints ? object : sourceGeometry;
		const signature = geometrySignature( object, sourceGeometry );
		const family = geometryFamily( object );
		let variants = this._geometries.get( key );
		const cached = variants?.get( family );
		if ( cached ) {

			if ( cached.signature === signature ) {

				this._updateInstanceData( object, cached );
				this._updateMorphGeometry( object, cached );
				return cached;

			}

			for ( const resource of cached.resources ) this._retired.push( resource );
			variants.delete( family );

		}

		let geometry = sourceGeometry;
		if ( object?.isPoints && geometry.attributes?.position &&
			geometry.attributes.position.gpuBuffer?.isStorageBuffer !== true ) {

			const source = geometry.attributes.position, size = Math.max( Number( object.material?.size ) || 1, 0.1 ) * 0.025;
			const positions = new Float32Array( source.count * 12 ), indices = new ( source.count * 4 > 65535 ? Uint32Array : Uint16Array )( source.count * 6 );
			const sourceColor = geometry.attributes.color, colors = sourceColor ? new Float32Array( source.count * 12 ) : null;
			for ( let index = 0; index < source.count; index ++ ) {

				const x = source.array[ index * 3 ], y = source.array[ index * 3 + 1 ], z = source.array[ index * 3 + 2 ];
				positions.set( [ x - size, y - size, z, x + size, y - size, z, x + size, y + size, z, x - size, y + size, z ], index * 12 );
				indices.set( [ index * 4, index * 4 + 1, index * 4 + 2, index * 4, index * 4 + 2, index * 4 + 3 ], index * 6 );
				if ( colors ) for ( let corner = 0; corner < 4; corner ++ ) colors.set( [
					sourceColor.array[ index * sourceColor.itemSize ], sourceColor.array[ index * sourceColor.itemSize + 1 ],
					sourceColor.array[ index * sourceColor.itemSize + 2 ] ], index * 12 + corner * 3 );

			}

			const attributes = { position: { count: source.count * 4, itemSize: 3, array: positions } };
			if ( colors ) attributes.color = { count: source.count * 4, itemSize: 3, array: colors };
			geometry = { isBufferGeometry: true, attributes, index: { count: source.count * 6, itemSize: 1, array: indices },
				drawRange: { start: 0, count: Infinity }, userData: geometry.userData || {} };

		} else if ( ( object?.isLine || object?.isLineSegments || object?.isLineLoop ) &&
			! object?.isMesh && geometry.attributes?.position ) {

			const source = geometry.attributes.position, indexed = geometry.index;
			const sourceIndices = indexed ? indexed.array : Array.from( { length: source.count }, ( _, index ) => index );
			const segments = object.isLineSegments ? Math.floor( sourceIndices.length / 2 ) :
				object.isLineLoop ? sourceIndices.length : Math.max( 0, sourceIndices.length - 1 );
			const positions = new Float32Array( segments * 12 );
			const indices = new ( segments * 4 > 65535 ? Uint32Array : Uint16Array )( segments * 6 );
			const sourceColor = geometry.attributes.color, colors = sourceColor ? new Float32Array( segments * 12 ) : null;
			for ( let segment = 0; segment < segments; segment ++ ) {

				const firstIndex = sourceIndices[ object.isLineSegments ? segment * 2 : segment ];
				const secondIndex = sourceIndices[ object.isLineSegments ? segment * 2 + 1 : ( segment + 1 ) % sourceIndices.length ];
				const a = [ ...source.array.slice( firstIndex * 3, firstIndex * 3 + 3 ) ];
				const b = [ ...source.array.slice( secondIndex * 3, secondIndex * 3 + 3 ) ];
				const d = [ b[ 0 ] - a[ 0 ], b[ 1 ] - a[ 1 ], b[ 2 ] - a[ 2 ] ];
				const length = Math.hypot( ...d ) || 1, reference = Math.abs( d[ 2 ] / length ) < 0.9 ? [ 0, 0, 1 ] : [ 0, 1, 0 ];
				const side = [ d[ 1 ] * reference[ 2 ] - d[ 2 ] * reference[ 1 ],
					d[ 2 ] * reference[ 0 ] - d[ 0 ] * reference[ 2 ], d[ 0 ] * reference[ 1 ] - d[ 1 ] * reference[ 0 ] ];
				const sideLength = Math.hypot( ...side ) || 1, width = 0.018;
				const offset = side.map( ( value ) => value / sideLength * width );
				positions.set( [ a[ 0 ] - offset[ 0 ], a[ 1 ] - offset[ 1 ], a[ 2 ] - offset[ 2 ],
					b[ 0 ] - offset[ 0 ], b[ 1 ] - offset[ 1 ], b[ 2 ] - offset[ 2 ],
					b[ 0 ] + offset[ 0 ], b[ 1 ] + offset[ 1 ], b[ 2 ] + offset[ 2 ],
					a[ 0 ] + offset[ 0 ], a[ 1 ] + offset[ 1 ], a[ 2 ] + offset[ 2 ] ], segment * 12 );
				indices.set( [ segment * 4, segment * 4 + 1, segment * 4 + 2,
					segment * 4, segment * 4 + 2, segment * 4 + 3 ], segment * 6 );
				if ( colors ) for ( const [ corner, vertex ] of [ firstIndex, secondIndex, secondIndex, firstIndex ].entries() ) {

					colors.set( [ sourceColor.array[ vertex * sourceColor.itemSize ], sourceColor.array[ vertex * sourceColor.itemSize + 1 ],
						sourceColor.array[ vertex * sourceColor.itemSize + 2 ] ], segment * 12 + corner * 3 );

				}

			}

			const attributes = { position: { count: segments * 4, itemSize: 3, array: positions } };
			if ( colors ) attributes.color = { count: segments * 4, itemSize: 3, array: colors };
			geometry = { isBufferGeometry: true, attributes, index: { count: segments * 6, itemSize: 1, array: indices },
				drawRange: { start: 0, count: Infinity }, userData: geometry.userData || {} };

		}

		const record = { geometry, signature, attributes: new Map(), views: [], index: null, instanceMatrix: null, instanceColor: null,
			instanceMatrixVersion: object?.instanceMatrix?.version ?? - 1, instanceColorVersion: object?.instanceColor?.version ?? - 1, resources: [] };
		const interleaved = new Map();
		for ( const [ name, attribute ] of Object.entries( geometry.attributes || {} ) ) {

			let resource, offset = attribute.byteOffset ?? attribute.offset ?? 0, stride = strideOf( attribute );
			if ( attribute.gpuBuffer?.isStorageBuffer ) {

				resource = attribute.gpuBuffer.ensure( this.device ); offset = attribute.byteOffset ?? 0; stride = attribute.byteStride ?? attribute.gpuBuffer.stride ?? stride;

			} else if ( attribute.isInterleavedBufferAttribute ) {

				if ( ! interleaved.has( attribute.data ) ) {

					const shared = this._buffer( { sizeBytes: attribute.data.array.byteLength, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, bindless: true, label: `${name} interleaved` }, rawBytes( attribute ) );
					interleaved.set( attribute.data, shared ); record.resources.push( shared );

				}

				resource = interleaved.get( attribute.data ); offset += attribute.offset * ( attribute.data.array.BYTES_PER_ELEMENT || 4 );

			} else {

				resource = this._buffer( { sizeBytes: rawBytes( attribute ).byteLength, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, bindless: true, label: `${name} vertices` }, rawBytes( attribute ) );
				record.resources.push( resource );

			}

			const view = { attribute, name, resource, offset, stride, itemSize: attribute.itemSize, count: attribute.count, instance: !! attribute.isInstancedBufferAttribute };
			record.attributes.set( name, view ); record.views.push( view );

		}

		this._initMorphGeometry( object, geometry, record );

		if ( geometry.index ) {

			const attribute = geometry.index; const data = rawBytes( attribute );
			const range = geometry.drawRange || { start: 0, count: Infinity };
			const start = Math.max( 0, Math.min( attribute.count, Math.floor( range.start || 0 ) ) );
			const available = Math.max( 0, attribute.count - start );
			const count = Math.min( available, Math.max( 0, Math.floor( range.count ?? Infinity ) ) );
			const bytesPerIndex = attribute.array.BYTES_PER_ELEMENT || 2;
			record.index = { attribute: geometry.index, resource: this._buffer( { sizeBytes: data.byteLength, usage: BufferUsage.INDEX | BufferUsage.COPY_DST, bindless: true, label: 'indices' }, data ),
				format: attribute.array instanceof Uint32Array ? 'uint32' : 'uint16',
				offset: ( attribute.byteOffset ?? 0 ) + start * bytesPerIndex, count };
			record.resources.push( record.index.resource );

		} else {

			const positions = geometry.attributes.position || geometry.attributes.get?.( 'position' );
			if ( positions?.count > 0 ) {

				const linear = object?.isLine && ! object?.isLineSegments;
				const indices = [];
				if ( linear ) {

					const segments = object.isLineLoop ? positions.count : positions.count - 1;
					for ( let segment = 0; segment < segments; segment ++ ) indices.push( segment, ( segment + 1 ) % positions.count );

				} else for ( let index = 0; index < positions.count; index ++ ) indices.push( index );
				const width = positions.count > 65535 ? 4 : 2;
				const bytes = width === 4 ? new Uint32Array( indices ) : new Uint16Array( indices );
				const range = geometry.drawRange || { start: 0, count: Infinity };
				const rangeStart = Math.max( 0, Math.floor( range.start || 0 ) );
				const start = Math.max( 0, Math.min( bytes.length, linear ? rangeStart * 2 : rangeStart ) );
				const count = Math.min( bytes.length - start, Math.max( 0, Math.floor( range.count ?? Infinity ) ) );
				const resource = this._buffer( { sizeBytes: bytes.byteLength, usage: BufferUsage.INDEX | BufferUsage.COPY_DST, bindless: true, label: 'synthesized indices' }, bytes );
				record.index = { attribute: null, resource, format: width === 4 ? 'uint32' : 'uint16', offset: start * width, count, synthesized: true };
				record.resources.push( resource );

			}

		}

		if ( object?.isInstancedMesh ) {

			if ( object.instanceMatrix?.array?.byteLength ) {

				record.instanceMatrix = this._buffer( { sizeBytes: object.instanceMatrix.array.byteLength, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
					structureStride: 64, bindless: true, label: 'instance matrices' }, bytesOf( object.instanceMatrix.array ) );
				record.resources.push( record.instanceMatrix );

			}

			if ( object.instanceColor?.array?.byteLength ) {

				record.instanceColor = this._buffer( { sizeBytes: object.instanceColor.array.byteLength, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
					bindless: true, label: 'instance colors' }, bytesOf( object.instanceColor.array ) );
				record.resources.push( record.instanceColor );

			}

		}

		if ( ! variants ) {

			variants = new Map(); this._geometries.set( key, variants );

		}

		variants.set( family, record );
		this.info.geometries = [ ...this._geometries.values() ].reduce( ( total, entries ) => total + entries.size, 0 );
		return record;

	}
	_updateInstanceData( object, record ) {

		if ( ! object?.isInstancedMesh ) return;
		const upload = ( source, resource, versionKey ) => {

			if ( ! resource || ! source?.array || source.version === record[ versionKey ] ) return;
			if ( ! this.device.writeBuffer( resource, 0, bytesOf( source.array ) ) ) {

				throw new Error( `GpuResourceCache failed to update ${versionKey === 'instanceMatrixVersion' ? 'instance matrices' : 'instance colors'}` );

			}

			record[ versionKey ] = source.version;

		};

		upload( object.instanceMatrix, record.instanceMatrix, 'instanceMatrixVersion' );
		upload( object.instanceColor, record.instanceColor, 'instanceColorVersion' );

	}
	/**
	 * Uploads a skeleton's current bone matrices and returns their bindless SRV index.
	 * @param {import('@casimir-gpu/three').Skeleton} skeleton - Upstream Three.js skeleton.
	 * @returns {number} Structured-buffer descriptor index, or zero when unavailable.
	 */
	ensureSkeletonMatrices( skeleton ) {

		const bytes = bytesOf( skeleton?.boneMatrices );
		if ( ! bytes.byteLength ) return 0;
		let entry = this._derived.get( skeleton );
		if ( ! entry || entry.resource.sizeBytes !== bytes.byteLength ) {

			if ( entry?.resource ) this._retired.push( entry.resource );
			const resource = this._buffer( { sizeBytes: bytes.byteLength, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				structureStride: 64, bindless: true, label: 'skeleton matrices' } );
			entry = { resource }; this._derived.set( skeleton, entry );

		}

		if ( ! this.device.writeBuffer( entry.resource, 0, bytes ) ) throw new Error( 'GpuResourceCache failed to update skeleton matrices' );
		return this.getDescriptorIndex( entry.resource, 'srv' );

	}
	_initMorphGeometry( object, geometry, record ) {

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
		this._updateMorphGeometry( object, record, true );

	}
	_updateMorphGeometry( object, record, force = false ) {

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
	/** Releases retired geometry resources after the renderer has submitted its current frame. */
	releaseRetired() {

		for ( const resource of this._retired ) {

			this.device.destroy( resource ); this.info.buffers = Math.max( 0, this.info.buffers - 1 );

		}

		this._retired.length = 0;

	}
	/**
		* Uploads or reuses a texture resource.
		* @param {Parameters<import('@casimir-gpu/three').GpuResourceCache["ensureTexture"]>[0]} texture - Texture definition or a texture with a native resource.
		* @returns {ReturnType<import('@casimir-gpu/three').GpuResourceCache["ensureTexture"]>} Native texture resource.
		* @throws {Error} When disposed, dimensions are missing, or upload fails.
		* @throws {TypeError} When input is not a Texture.
		*/
	ensureTexture( texture ) {

		if ( this._disposed ) throw new Error( 'GpuResourceCache is disposed' );
		if ( texture?.isTexture !== true ) throw new TypeError( 'ensureTexture requires a Texture' );
		if ( this._textures.has( texture ) ) return this._textures.get( texture );
		if ( texture.gpuResource ) {

			this._textures.set( texture, texture.gpuResource ); return texture.gpuResource;

		}

		const width = texture.width ?? texture.image?.width ?? texture.image?.[ 0 ]?.width ?? 0;
		const height = texture.height ?? texture.image?.height ?? texture.image?.[ 0 ]?.height ?? 0;
		if ( ! width || ! height ) throw new Error( 'Texture upload requires numeric width and height' );
		const format = textureFormat( texture );
		const resource = this.device.createTexture( { width, height, format, usage: TextureUsage.SAMPLED | TextureUsage.COPY_DST, bindless: true, label: texture.name || 'Texture' } );
		if ( ! resource?.handle ) throw new Error( 'Native GPU failed to create a texture' );
		const data = texture.image?.data ?? texture.image;
		const bpp = {
			'rgba32float': 16, 'rgba16float': 8, 'rg32float': 8, 'rg16float': 4,
			'r32float': 4, 'r32uint': 4, 'r8uint': 1,
		}[ format ] ?? 4;
		if ( data && ! this.device.writeTexture( resource, { width, height, bytesPerRow: width * bpp }, bytesOf( data ) ) ) {

			this.device.destroy( resource ); throw new Error( 'Native GPU failed to upload texture data' );

		}

		texture.gpuResource = resource; this._textures.set( texture, resource ); this.info.textures = this._textures.size; return resource;

	}
	/**
		* Returns and caches a bindless descriptor index.
		* @param {Parameters<import('@casimir-gpu/three').GpuResourceCache["getDescriptorIndex"]>[0]} resource - GPU resource.
		* @param {string} [viewType='srv'] - Descriptor view type.
		* @returns {number} Descriptor index.
		*/
	getDescriptorIndex( resource, viewType = 'srv' ) {

		const key = `${resource?.handle}:${viewType}`; if ( ! this._descriptors.has( key ) ) this._descriptors.set( key, this.device.getDescriptorIndex( resource, viewType ) ); return this._descriptors.get( key );

	}
	/**
		* Finds a cached pipeline.
		* @param {string} key - Pipeline cache key.
		* @returns {ReturnType<import('@casimir-gpu/three').GpuResourceCache["getPipeline"]>} Pipeline resource or null.
		*/
	getPipeline( key ) {

		return this._pipelines.get( key ) ?? null;

	}
	/**
		* Stores a pipeline when its key is new.
		* @param {string} key - Pipeline cache key.
		* @param {Parameters<import('@casimir-gpu/three').GpuResourceCache["setPipeline"]>[1]} pipeline - Pipeline resource.
		* @returns {ReturnType<import('@casimir-gpu/three').GpuResourceCache["setPipeline"]>} Stored pipeline.
		*/
	setPipeline( key, pipeline ) {

		if ( this._pipelines.has( key ) ) return this._pipelines.get( key );
		this._pipelines.set( key, pipeline ); this.info.pipelines = this._pipelines.size; return pipeline;

	}
	/**
		* Destroys all native buffers owned by a geometry cache entry.
		* @param {Parameters<import('@casimir-gpu/three').GpuResourceCache["releaseGeometry"]>[0]} geometry - Error message says geometry or owner.
		*/
	releaseGeometry( geometry ) {

		const key = geometry; const variants = this._geometries.get( key );
		if ( ! variants ) return;
		for ( const record of variants.values() ) for ( const resource of record.resources ) {

			this.device.destroy( resource ); this.info.buffers --;

		}

		this._geometries.delete( key );
		this.info.geometries = [ ...this._geometries.values() ].reduce( ( total, entries ) => total + entries.size, 0 );

	}
	/**
		* Destroys the native texture owned by a cache entry.
		* @param {Parameters<import('@casimir-gpu/three').GpuResourceCache["releaseTexture"]>[0]} texture - Texture to release.
		*/
	releaseTexture( texture ) {

		const resource = this._textures.get( texture ); if ( ! resource ) return;
		if ( ! texture.gpuResource || texture.gpuResource === resource ) this.device.destroy( resource );
		this._textures.delete( texture ); this.info.textures = this._textures.size;

	}
	/** Releases all cached resources and descriptor indices. */
	dispose() {

		if ( this._disposed ) return; this._disposed = true;
		for ( const geometry of [ ...this._geometries.keys() ] ) this.releaseGeometry( geometry );
		this.releaseRetired();
		for ( const texture of [ ...this._textures.keys() ] ) this.releaseTexture( texture );
		for ( const pipeline of this._pipelines.values() ) this.device.destroy( pipeline );
		for ( const entry of this._derived.values() ) {

			this.device.destroy( entry.resource ); this.info.buffers = Math.max( 0, this.info.buffers - 1 );

		}

		this._derived.clear(); this._pipelines.clear(); this._descriptors.clear(); this.info.pipelines = 0;

	}

}
