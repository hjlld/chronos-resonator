import { DENOISERS, OP, count, fixedBytes, handle } from './binary-command-common.mjs';

/** Installs raytracing, query, and resource commands without expanding the encoder core. */
export function installBinaryCommandResourceMethods( BinaryCommandEncoder ) {

	class ResourceMethods {

		/**
		* Acquires a pooled transient texture for a pass.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["acquireTransientTexture"]>[0]} texture - Texture resource or handle.
		* @returns {this} This encoder.
		*/
		acquireTransientTexture( texture ) {

			return this._push( OP.ACQUIRE_TRANSIENT_TEXTURE,
				this._begin( OP.ACQUIRE_TRANSIENT_TEXTURE )._u32( handle( texture ) )._u32( 0 ) );

		}

		/**
		* Releases a transient texture back to its pool.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["releaseTransientTexture"]>[0]} texture - Texture resource or handle.
		* @returns {this} This encoder.
		*/
		releaseTransientTexture( texture ) {

			return this._push( OP.RELEASE_TRANSIENT_TEXTURE,
				this._begin( OP.RELEASE_TRANSIENT_TEXTURE )._u32( handle( texture ) )._u32( 0 ) );

		}

		/**
		* Adds a named GPU timestamp marker.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["timestampMarker"]>[0]} [desc] - Pass identifier, phase, and marker name.
		* @returns {this} This encoder.
		*/
		timestampMarker( desc = {} ) {

			return this._push( OP.TIMESTAMP_MARKER, this._begin( OP.TIMESTAMP_MARKER )
				._u32( desc.passId )._u32( desc.phase === 'end' ? 1 : 0 )._bytes( fixedBytes( desc.name, 32 ) ) );

		}

		/**
		* Encodes creation of a bottom-level acceleration structure.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["createBLAS"]>[0]} [desc] - Geometry buffers, counts, offsets, and flags.
		* @returns {this} This encoder.
		*/
		createBLAS( desc = {} ) {

			return this._push( OP.CREATE_BLAS, this._begin( OP.CREATE_BLAS )._u32( handle( desc.handle || desc.blas ) )
				._u32( handle( desc.vertexBuffer ) )._u32( count( desc.vertexCount ) )._u32( count( desc.vertexStride, 12 ) )
				._u32( handle( desc.indexBuffer ) )._u32( count( desc.indexCount ) )._u32( desc.flags ?? 0 )
				._u32( count( desc.vertexByteOffset ) )._u32( count( desc.indexByteOffset ) )._u32( count( desc.geometryFlags ) ) );

		}

		/**
		* Updates an existing bottom-level acceleration structure.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateBLAS"]>[0]} blas - Acceleration structure or handle.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateBLAS"]>[1]} [desc] - Replacement geometry data.
		* @returns {this} This encoder.
		*/
		updateBLAS( blas, desc = {} ) {

			const baseFlags = ( desc.geometryFlags ?? ( desc.opaque === false ? 1 : 0 ) ) & 0x7fffffff;
			const geometryFlags = ( desc.queue === 'compute' ? ( baseFlags | 0x80000000 ) : baseFlags ) >>> 0;
			return this._push( OP.UPDATE_BLAS, this._begin( OP.UPDATE_BLAS )._u32( handle( blas ) )
				._u32( handle( desc.vertexBuffer ) )._u32( count( desc.vertexCount ) )._u32( count( desc.vertexStride, 12 ) )
				._u32( handle( desc.indexBuffer ) )._u32( count( desc.indexCount ) )._u32( count( desc.vertexByteOffset ) )
				._u32( count( desc.indexByteOffset ) )._u32( geometryFlags ) );

		}

		/**
		* Updates top-level instances from bottom-level acceleration structures.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateTLAS"]>[0]} tlas - Top-level structure or handle.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateTLAS"]>[1]} [instances] - Instance transforms and descriptors.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateTLAS"]>[2]} [options] - Optional queue routing (`{ queue: 'direct' | 'compute' }`).
		* @returns {this} This encoder.
		*/
		updateTLAS( tlas, instances = [], options = {} ) {

			const queueToken = ( options?.queue === 'compute' ? 0x80000000 : 0 ) >>> 0;
			const payload = this._begin( OP.UPDATE_TLAS )._u32( handle( tlas ) )._u32( instances.length )._u32( queueToken );
			for ( const instance of instances ) {

				payload._u32( handle( instance.blas ) )._u32( instance.instanceId ?? 0 )._u32( instance.mask ?? 0xFF )
					._u32( instance.flags ?? 0 )._floats( instance.transform || [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 ], 12 );

			}

			return this._push( OP.UPDATE_TLAS );

		}

		/**
		* Requests a buffer readback.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["readbackBuffer"]>[0]} buffer - Source buffer.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["readbackBuffer"]>[1]} [desc] - Byte range and request identifier.
		* @returns {this} This encoder.
		*/
		readbackBuffer( buffer, desc = {} ) {

			return this._push( OP.READBACK_BUFFER, this._begin( OP.READBACK_BUFFER )._u32( handle( buffer ) )._u32( count( desc.offsetBytes ) )
				._u32( count( desc.dataBytes ) )._u32( desc.requestId ?? 0 ) );

		}

		/**
		* Copies tightly typed rows from a storage buffer into a texture subresource.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["copyBufferToTexture"]>[0]} buffer - Source buffer.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["copyBufferToTexture"]>[1]} texture - Destination texture.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["copyBufferToTexture"]>[2]} [desc] - Mip, rectangle, layer, and row pitch.
		* @returns {this} This encoder.
		*/
		copyBufferToTexture( buffer, texture, desc = {} ) {

			return this._push( OP.COPY_BUFFER_TO_TEXTURE,
				this._begin( OP.COPY_BUFFER_TO_TEXTURE )._u32( handle( buffer ) )._u32( handle( texture ) )
					._u32( count( desc.mipLevel ) )._u32( count( desc.originY ) )
					._u32( count( desc.width ) )._u32( count( desc.height ) )
					._u32( count( desc.bytesPerRow ) )._u32( count( desc.arrayLayer ) ) );

		}

		/**
		* Encodes a temporal or vendor denoising pass.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["runDenoiserPass"]>[0]} [desc] - Inputs, outputs, history reset, and camera state.
		* @returns {this} This encoder.
		*/
		runDenoiserPass( desc = {} ) {

			const p = this._begin( OP.RUN_DENOISER )._u32( DENOISERS[ desc.backend || 'temporal' ] ?? 0 )
				._u32( handle( desc.colorIn ) )._u32( handle( desc.depth ) )._u32( handle( desc.mvec ) )
				._u32( handle( desc.diffAlbedo ) )._u32( handle( desc.specAlbedo ) )._u32( handle( desc.normalRough ) )
				._u32( handle( desc.colorOut ) )._u32( desc.resetHistory ? 1 : 0 )
				._f32( desc.jitterX ?? 0 )._f32( desc.jitterY ?? 0 )._f32( desc.frameTimeDeltaMs ?? 16.67 )
				._u32( handle( desc.specHitDist ) )._u32( desc.depthInverted ? 1 : 0 )._u32( desc.dlssMode ?? 1 )
				._u32( desc.viewMatrix && desc.projMatrix ? 1 : 0 );
			p._floats( desc.viewMatrix, 16 )._floats( desc.projMatrix, 16 )
				._floats( desc.prevViewMatrix, 16 )._floats( desc.prevProjMatrix, 16 )
				._floats( desc.cameraPos, 4 )._f32( desc.sharpness ?? 0 );
			return this._push( OP.RUN_DENOISER );

		}

		/**
		* Encodes ReSTIR direct illumination.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["runRestirDiPass"]>[0]} [desc] - Scene, light, output, camera, and sampling settings.
		* @returns {this} This encoder.
		*/
		runRestirDiPass( desc = {} ) {

			this._begin( OP.RUN_RESTIR_DI )._u32( handle( desc.tlas ) )
				._u32( handle( desc.lightsBuffer ) )._u32( handle( desc.colorOut ) )
				._u32( count( desc.lightCount, 1 ) )._u32( ( desc.useCanvasDepth ? 1 : 0 ) | ( desc.resetHistory ? 2 : 0 ) |
			( desc.splitCompare ? 4 : 0 ) )._floats( desc.invViewProj, 16 )._floats( desc.cameraPos || [ 0, 2, 6 ], 3 )
				._f32( desc.ambient ?? 0.04 )._f32( desc.exposure ?? 1.15 )._f32( desc.bias ?? 0.03 )
				._f32( desc.splitRatio ?? 0.35 )._u32( 0 );
			return this._push( OP.RUN_RESTIR_DI );

		}

		/**
		* Encodes ReSTIR indirect illumination.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["runRestirGiPass"]>[0]} [desc] - Scene, output, camera, and sampling settings.
		* @returns {this} This encoder.
		*/
		runRestirGiPass( desc = {} ) {

			this._begin( OP.RUN_RESTIR_GI )._u32( handle( desc.tlas ) )._u32( handle( desc.colorOut ) )
				._u32( ( desc.useCanvasDepth ? 1 : 0 ) | ( desc.resetHistory ? 2 : 0 ) | ( desc.splitCompare ? 4 : 0 ) )._u32( 0 )
				._floats( desc.invViewProj, 16 )._floats( desc.cameraPos || [ 0, 2, 6 ], 3 )._f32( desc.skyIntensity ?? 0.4 )
				._floats( desc.sunDir || [ 0.35, 0.85, 0.35 ], 3 )._f32( desc.giStrength ?? 1.15 )
				._f32( desc.exposure ?? 1.05 )._f32( desc.bias ?? 0.025 )._f32( desc.splitRatio ?? 0.38 )._u32( 0 );
			return this._push( OP.RUN_RESTIR_GI );

		}

	}

	Object.defineProperties( BinaryCommandEncoder.prototype,
		Object.getOwnPropertyDescriptors( ResourceMethods.prototype ) );

}
