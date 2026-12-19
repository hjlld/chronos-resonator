import { BufferUsage, TextureUsage, resolveAssetUrl } from '@casimir-gpu/gpu';

function normalizeCompression( options ) {

	const compression = String( options.compression || options.codec || 'none' ).toLowerCase();
	if ( compression !== 'none' && compression !== 'gdeflate' ) {

		throw new TypeError( `Unsupported direct asset compression: ${compression}` );

	}

	return compression;

}

function transferOptions( options = {} ) {

	const compression = normalizeCompression( options );
	const fileOffset = Math.max( 0, Math.trunc( Number(
		options.fileOffset ?? options.offset ?? 0,
	) || 0 ) );
	const byteSize = Math.max( 0, Math.trunc( Number(
		options.byteSize ?? options.size ?? 0,
	) || 0 ) );
	const uncompressedSize = Math.max( 0, Math.trunc( Number(
		options.uncompressedSize ?? options.uncompressedByteSize ?? 0,
	) || 0 ) );
	if ( compression === 'gdeflate' && uncompressedSize === 0 ) {

		throw new TypeError( 'gdeflate transfers require uncompressedSize' );

	}

	return {
		compression, fileOffset, byteSize, uncompressedSize,
		bufferOffset: Math.max( 0, Math.trunc( Number( options.bufferOffset ?? 0 ) || 0 ) ),
	};

}

/** Standard relative or HTTP(S) asset loader using the native direct-transfer path. */
export class DirectAssetLoader {

	/**
		* Creates a direct asset loader.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader>[0]} device - Native graphics device with asset-transfer methods.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader>[1]} [options] - Default transfer and compression options.
		* @throws {TypeError} When the device lacks direct asset loading.
		*/
	constructor( device, options = {} ) {

		if ( ! device?.isNative || typeof device.loadAssetToBuffer !== 'function' ||
			typeof device.loadAssetToTexture !== 'function' ) {

			throw new TypeError( 'DirectAssetLoader requires a native GPU device' );

		}

		this.device = device;
		this.options = { ...options };
		this.isDirectAssetLoader = true;

	}

	/**
		* Loads a relative or HTTP(S) asset into an existing GPU buffer.
		* @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// asset URI.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadAssetToBuffer"]>[1]} destination - Native buffer resource.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadAssetToBuffer"]>[2]} [options] - Offset, size, compression, and buffer-offset settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadAssetToBuffer"]>} Destination buffer.
		* @throws {TypeError} When the destination or compression settings are invalid.
		* @throws {Error} When transfer fails.
		*/
	loadAssetToBuffer( uri, destination, options = {} ) {

		if ( ! destination?.handle ) throw new TypeError( 'loadAssetToBuffer requires a GPU buffer' );
		const resolvedUri = resolveAssetUrl( uri );
		const merged = { ...this.options, ...options };
		const transfer = transferOptions( merged );
		const accepted = this.device.loadAssetToBuffer( resolvedUri, destination, {
			...merged, ...transfer,
		} );
		if ( ! accepted ) throw new Error( `DirectAssetLoader failed to load ${uri} into a buffer` );
		return destination;

	}

	/**
		* Loads a relative or HTTP(S) asset into an existing GPU texture.
		* @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// texture URI.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadAssetToTexture"]>[1]} destination - Native texture resource.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadAssetToTexture"]>[2]} [options] - Transfer range and texture-subresource settings.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadAssetToTexture"]>[3]} [textureDescriptor] - Native texture metadata.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadAssetToTexture"]>} Destination texture.
		* @throws {TypeError} When the destination or compression settings are invalid.
		* @throws {Error} When transfer fails.
		*/
	loadAssetToTexture( uri, destination, options = {}, textureDescriptor = {} ) {

		if ( ! destination?.handle ) throw new TypeError( 'loadAssetToTexture requires a GPU texture' );
		const resolvedUri = resolveAssetUrl( uri );
		const merged = { ...this.options, ...options };
		const transfer = transferOptions( merged );
		const accepted = this.device.loadAssetToTexture( resolvedUri, destination, {
			...merged, ...transfer,
			mipLevel: Math.max( 0, Math.trunc( Number( merged.mipLevel ?? 0 ) || 0 ) ),
			arrayLayer: Math.max( 0, Math.trunc( Number( merged.arrayLayer ?? 0 ) || 0 ) ),
			originX: Math.max( 0, Math.trunc( Number( merged.originX ?? 0 ) || 0 ) ),
			originY: Math.max( 0, Math.trunc( Number( merged.originY ?? 0 ) || 0 ) ),
			width: Math.max( 0, Math.trunc( Number( merged.width ?? 0 ) || 0 ) ),
			height: Math.max( 0, Math.trunc( Number( merged.height ?? 0 ) || 0 ) ),
			bytesPerRow: Math.max( 0, Math.trunc( Number( merged.bytesPerRow ?? 0 ) || 0 ) ),
		}, textureDescriptor );
		if ( ! accepted ) throw new Error( `DirectAssetLoader failed to load ${uri} into a texture` );
		return destination;

	}

	/**
		* Allocates a buffer and loads an asset into it.
		* @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// storage URI.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadToStorageBuffer"]>[1]} [options] - Buffer descriptor and transfer settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadToStorageBuffer"]>} Loaded buffer.
		* @throws {Error} When allocation or transfer fails.
		*/
	loadToStorageBuffer( uri, options = {} ) {

		const merged = { ...this.options, ...options };
		const transfer = transferOptions( merged );
		const sizeBytes = Math.max( 1, Math.trunc( Number(
			merged.sizeBytes ?? merged.destinationBytes ??
		( transfer.compression === 'gdeflate' ? transfer.uncompressedSize : transfer.byteSize ),
		) || 0 ) );
		const buffer = this.device.createBuffer( {
			sizeBytes,
			usage: merged.usage ?? ( BufferUsage.STORAGE | BufferUsage.COPY_DST ),
			structureStride: merged.structureStride || undefined,
			bindless: merged.bindless !== false,
			label: merged.label || `Direct asset ${uri}`,
		} );
		if ( ! buffer?.handle ) throw new Error( 'DirectAssetLoader failed to allocate a storage buffer' );
		try {

			return this.loadAssetToBuffer( uri, buffer, merged );

		} catch ( error ) {

			this.device.destroy( buffer );
			throw error;

		}

	}

	/**
		* Allocates a texture and loads an asset into it.
		* @param {string} uri - Relative, HTTP(S), or canonical casimir-asset:// texture URI.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadToTexture"]>[1]} [descriptor] - Texture descriptor.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadToTexture"]>[2]} [options] - Transfer settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/loaders/DirectAssetLoader').DirectAssetLoader["loadToTexture"]>} Loaded texture.
		* @throws {Error} When allocation or transfer fails.
		*/
	loadToTexture( uri, descriptor = {}, options = {} ) {

		const merged = { ...this.options, ...options };
		const width = Math.max( 1, Math.trunc( Number( descriptor.width ) || 0 ) );
		const height = Math.max( 1, Math.trunc( Number( descriptor.height ) || 0 ) );
		const texture = this.device.createTexture( {
			...descriptor, width, height,
			usage: descriptor.usage ?? ( TextureUsage.SAMPLED | TextureUsage.COPY_DST ),
			bindless: descriptor.bindless !== false,
			label: descriptor.label || `Direct asset ${uri}`,
		} );
		if ( ! texture?.handle ) throw new Error( 'DirectAssetLoader failed to allocate a texture' );
		try {

			return this.loadAssetToTexture( uri, texture, {
				...merged, width: merged.width || width, height: merged.height || height,
			}, descriptor );

		} catch ( error ) {

			this.device.destroy( texture );
			throw error;

		}

	}

}

export default DirectAssetLoader;
