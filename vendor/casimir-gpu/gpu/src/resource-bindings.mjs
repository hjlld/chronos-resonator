import { makeHardwareRecorder, makeResource, textureFormatName, unwrap } from './helpers.mjs';
import { normalizeExportFileName, resolveAssetUrl } from './asset-contract.mjs';

function textureResource( raw, handle, descriptor ) {

	const resource = makeResource( raw, 'texture', handle );
	const metadata = {
		width: Math.max( 0, Math.trunc( Number( descriptor.width ) || 0 ) ),
		height: Math.max( 0, Math.trunc( Number( descriptor.height ) || 0 ) ),
		depthOrArrayLayers: Math.max( 1, Math.trunc(
			Number( descriptor.depthOrArrayLayers ?? descriptor.arrayLayers ?? 1 ) || 1,
		) ),
		mipLevelCount: Math.max( 1, Math.trunc(
			Number( descriptor.mipLevelCount ?? descriptor.mipLevels ?? 1 ) || 1,
		) ),
		format: descriptor.format,
		isCube: descriptor.isCube === true,
	};
	for ( const [ key, value ] of Object.entries( metadata ) ) {

		Object.defineProperty( resource, key, {
			get: () => value,
			enumerable: true,
			configurable: false,
		} );

	}

	return Object.freeze( resource );

}


export function installResourceBindings( device, context ) {

	Object.assign( device, {

		createBuffer( desc = {} ) {

			const h = context.raw ? context.raw.createBuffer( {
				...desc,
				size: desc.size ?? desc.sizeBytes ?? 0,
			} ) : 0;
			return makeResource( context.raw, 'buffer', h );

		},

		/**
			* Uploads bytes to a native buffer.
			* @param {BufferResource} buffer - GPU buffer.
			* @param {number} offsetBytes - Byte offset.
			* @param {ArrayBuffer|ArrayBufferView} data - Source binary data.
			* @function
			* @name writeBuffer
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {boolean} Whether the condition holds.
			*/
		writeBuffer( buffer, offsetBytes, data ) {

			if ( ! context.raw ) return false;
			const offset = Number( offsetBytes || 0 );
			const byteLength = data instanceof ArrayBuffer ? data.byteLength : Number( data?.byteLength ?? 0 );
			if ( ! Number.isFinite( offset ) || offset < 0 || ( offset % 4 ) !== 0 || ( byteLength % 4 ) !== 0 ) {

				throw new RangeError( `writeBuffer requires 4-byte aligned offset (${offset}) and byteLength (${byteLength})` );

			}

			const targetSize = Number( buffer?.sizeBytes ?? 0 );
			if ( targetSize > 0 && offset + byteLength > targetSize ) {

				throw new RangeError( `writeBuffer range [${offset}, ${offset + byteLength}) exceeds buffer size (${targetSize})` );

			}

			return !! context.raw.writeBuffer( unwrap( buffer ), offset, data );

		},


		loadAssetToBuffer( assetUri, dstBuffer, options = {} ) {

			if ( ! context.raw || typeof context.raw.loadAssetToBuffer !== 'function' ) return false;
			return !! context.raw.loadAssetToBuffer(
				resolveAssetUrl( assetUri ),
				unwrap( dstBuffer ),
				{
					bufferOffset: options.bufferOffset || 0,
					fileOffset: options.fileOffset || 0,
					byteSize: options.byteSize || 0,
					compression: options.compression || 'none',
					uncompressedSize: options.uncompressedSize || 0,
				},
			);

		},


		loadAssetToTexture( assetUri, dstTexture, options = {} ) {

			if ( ! context.raw || typeof context.raw.loadAssetToTexture !== 'function' ) return false;
			return !! context.raw.loadAssetToTexture(
				resolveAssetUrl( assetUri ),
				unwrap( dstTexture ),
				{
					mipLevel: options.mipLevel || 0,
					arrayLayer: options.arrayLayer || 0,
					originX: options.originX || 0,
					originY: options.originY || 0,
					width: options.width || 0,
					height: options.height || 0,
					bytesPerRow: options.bytesPerRow || 0,
					fileOffset: options.fileOffset || 0,
					byteSize: options.byteSize || 0,
					compression: options.compression || 'none',
					uncompressedSize: options.uncompressedSize || 0,
				},
			);

		},

		/**
			* Creates a timeline fence.
			* @param {number} initialValue - Initial timeline value.
			* @function
			* @name createFence
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {FenceResource} Created or resolved instance.
			*/
		createFence( initialValue = 0 ) {

			const h = context.raw && typeof context.raw.createFence === 'function'
				? context.raw.createFence( initialValue ) : 0;
			return makeResource( context.raw, 'fence', h );

		},


		createHardwareRecorder( desc = {} ) {

			const fileName = normalizeExportFileName( desc );
			const h = context.raw && typeof context.raw.createHardwareRecorder === 'function'
				? context.raw.createHardwareRecorder( {
					...desc, fileName, outputUri: fileName,
				} ) : 0;
			return makeHardwareRecorder( context.raw, h, fileName );

		},


		addRecorderAudioTrack( recorder, desc = {} ) {

			if ( recorder && typeof recorder.addAudioTrack === 'function' ) {

				return recorder.addAudioTrack( desc );

			}

			if ( ! context.raw || typeof context.raw.addRecorderAudioTrack !== 'function' ) return false;
			return !! context.raw.addRecorderAudioTrack( unwrap( recorder ), {
				assetUri: resolveAssetUrl( desc.assetUri ?? desc.uri ),
				startSec: Number( desc.startSec ?? 0 ),
				volume: Number( desc.volume ?? 1 ),
				loop: desc.loop === true,
			} );

		},

		/**
			* Submits a color texture to a hardware recorder.
			* @param {RecorderResource} recorder - Hardware recorder.
			* @param {TextureResource|Handle} texture - GPU texture.
			* @param {number} frameIndex - Target frame index.
			* @function
			* @name recordTexture
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {boolean} Whether the condition holds.
			*/
		recordTexture( recorder, texture, frameIndex = 0 ) {

			if ( ! context.raw || typeof context.raw.recordTexture !== 'function' ) return false;
			return !! context.raw.recordTexture(
				unwrap( recorder ), unwrap( texture ), frameIndex || 0,
			);

		},

		/**
			* Finalizes a hardware recorder.
			* @param {RecorderResource} recorder - Hardware recorder.
			* @function
			* @name finishHardwareRecorder
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {boolean} Whether the condition holds.
			*/
		finishHardwareRecorder( recorder ) {

			if ( ! context.raw || typeof context.raw.finishHardwareRecorder !== 'function' ) return false;
			return !! context.raw.finishHardwareRecorder( unwrap( recorder ) );

		},


		getRecorderStats( recorder ) {

			if ( ! context.raw || typeof context.raw.getRecorderStats !== 'function' ) {

				return {
					backend: 'unavailable',
					zeroCopyInput: false,
					cpuPixelReadback: false,
					encodedFrames: 0,
					droppedFrames: 0,
					avgEncodeMs: 0,
					codec: '',
					hdr10Bit: false,
				};

			}

			return context.raw.getRecorderStats( unwrap( recorder ) );

		},


		createVideoTexture( assetUri, desc = {} ) {

			const descriptor = {
				width: desc.width || 0,
				height: desc.height || 0,
				frameIndex: desc.frameIndex || 0,
			};
			if ( desc.loop !== undefined ) descriptor.loop = desc.loop === true;
			if ( desc.autoplay !== undefined ) {

				descriptor.autoplay = desc.autoplay === true;

			}

			if ( desc.muted !== undefined ) descriptor.muted = desc.muted === true;
			if ( desc.colorMetadata !== undefined ) {

				descriptor.colorMetadata = desc.colorMetadata;

			}

			const h = context.raw && typeof context.raw.createVideoTexture === 'function'
				? context.raw.createVideoTexture( resolveAssetUrl( assetUri ), descriptor )
				: 0;
			return {
				...makeResource( context.raw, 'texture', h ),
				width: desc.width || 0,
				height: desc.height || 0,
				colorMetadata: desc.colorMetadata,
			};

		},


		createRayTracingPipeline( desc = {} ) {

			const create = context.raw?.createRayTracingPipeline ?? context.raw?.createRtPipeline;
			const normalized = {
				...desc,
				rayGenShader: unwrap( desc.rayGenShader ),
				missShader: unwrap( desc.missShader ),
				closestHitShader: unwrap( desc.closestHitShader ),
				anyHitShader: unwrap( desc.anyHitShader ),
			};
			const h = typeof create === 'function' ? create.call( context.raw, normalized ) : 0;
			return makeResource( context.raw, 'pipeline', h );

		},


		createRtPipeline( desc = {} ) {

			return device.createRayTracingPipeline( desc );

		},


		updateBLAS( blas, desc = {} ) {

			const encoder = device.createCommandEncoder( { binary: true } );
			encoder.updateBLAS( blas, desc );
			return encoder.submit( true );

		},


		createTexture( desc = {} ) {

			const normalized = {
				...desc,
				format: desc.format === undefined ? desc.format : textureFormatName( desc.format ),
				mipLevels: desc.mipLevels ?? desc.mipLevelCount,
				arrayLayers: desc.arrayLayers ?? desc.depthOrArrayLayers,
			};
			const h = context.raw ? context.raw.createTexture( normalized ) : 0;
			return textureResource( context.raw, h, normalized );

		},


		createTransientTexture( desc = {} ) {

			const normalized = desc.format === undefined
				? desc
				: { ...desc, format: textureFormatName( desc.format ) };
			const h = context.raw && typeof context.raw.createTransientTexture === 'function'
				? context.raw.createTransientTexture( normalized ) : 0;
			return textureResource( context.raw, h, normalized );

		},

		/**
			* Transcodes and uploads compressed texture data.
			* @param {ArrayBuffer|ArrayBufferView} data - Source binary data.
			* @function
			* @name transcodeAndUploadCompressedTexture
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {TextureResource} Created or resolved instance.
			*/
		transcodeAndUploadCompressedTexture( data, options = undefined ) {

			const h = context.raw &&
			typeof context.raw.transcodeAndUploadCompressedTexture === 'function'
				? ( options !== undefined
					? context.raw.transcodeAndUploadCompressedTexture( data, options )
					: context.raw.transcodeAndUploadCompressedTexture( data ) )
				: 0;
			return makeResource( context.raw, 'texture', h );

		},


		decodeAndUploadCompressedTexture( descriptor = {} ) {

			const h = context.raw &&
			typeof context.raw.decodeAndUploadCompressedTexture === 'function'
				? context.raw.decodeAndUploadCompressedTexture( descriptor )
				: 0;
			return makeResource( context.raw, 'texture', h );

		},


		getCompressedTextureState( texture ) {

			if ( ! context.raw ||
			typeof context.raw.getCompressedTextureState !== 'function' ) {

				return {
					valid: false,
					ready: false,
					failed: true,
					error: 'native compressed transcoder unavailable',
				};

			}

			return context.raw.getCompressedTextureState( unwrap( texture ) );

		},

	} );

}
