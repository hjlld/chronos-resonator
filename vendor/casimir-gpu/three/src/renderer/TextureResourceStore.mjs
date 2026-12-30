import { TextureUsage, FloatType, RGBFormat } from './cache-dependencies.mjs';
import { EnvironmentMapCache, buildMipUploadChain, shouldGenerateMipmaps } from './MipmapAndIblGenerator.mjs';
import { GpuIblCompute } from './GpuIblCompute.mjs';
import { GpuMipmapCompute } from './GpuMipmapCompute.mjs';
import { extractTextureBytes } from './TexturePixelExtractor.mjs';
import { recordUploadBytes, writeWithUploadRetry } from '../internal/renderer/ResourceUploadBackpressure.mjs';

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

function textureSize( texture ) {

	const image = texture.image;
	return {
		width: Number( texture.width ?? image?.naturalWidth ?? image?.videoWidth ?? image?.width ) || 0,
		height: Number( texture.height ?? image?.naturalHeight ?? image?.videoHeight ?? image?.height ) || 0,
	};

}

const MIP_FORMATS = new Set( [ 'rgba8unorm', 'rgba8unorm-srgb', 'rgba16float', 'rgba32float' ] );

function bytesPerPixel( format ) {

	return { 'rgba32float': 16, 'rgba16float': 8, 'rg32float': 8,
		'rg16float': 4, 'r32float': 4, 'r32uint': 4, 'r8uint': 1 }[ format ] ?? 4;

}

/** Owns uploaded texture resources and versioned prefiltered environments. */
export class TextureResourceStore {

	constructor( device, owner ) {

		this.device = device; this.owner = owner;
		const nativeCompute = device?.isNative === true && typeof device.createShaderModule === 'function' &&
			typeof device.createComputePipeline === 'function' && typeof device.createCommandEncoder === 'function';
		this.gpuIbl = nativeCompute ? new GpuIblCompute( device ) : null;
		this.gpuMips = nativeCompute ? new GpuMipmapCompute( device ) : null;
		this.mipmapReady = new Set();
		this.environmentSourceVersions = new WeakMap();
		this.environments = new EnvironmentMapCache( device,
			TextureUsage.SAMPLED | TextureUsage.COPY_DST | TextureUsage.STORAGE, this.gpuIbl, this );

	}

	_writeTexture( resource, description, bytes ) {

		const MAX_STRIP_BYTES = 16 * 1024 * 1024;
		const bpr = Number( description.bytesPerRow ) || 0;
		const h = Number( description.height ) || 0;
		if ( bpr > 0 && h > 1 && bytes.byteLength > MAX_STRIP_BYTES ) {

			const rowsPerStrip = Math.max( 1, Math.floor( MAX_STRIP_BYTES / bpr ) );
			for ( let y = 0; y < h; y += rowsPerStrip ) {

				const stripH = Math.min( rowsPerStrip, h - y );
				const slice = bytes.subarray( y * bpr, ( y + stripH ) * bpr );
				const stripDesc = { ...description, originY: ( description.originY || 0 ) + y, height: stripH };
				const written = writeWithUploadRetry( this.device,
					() => this.device.writeTexture( resource, stripDesc, slice ) );
				if ( ! written ) return false;
				recordUploadBytes( this.owner, slice.byteLength );

			}

			return true;

		}

		const written = writeWithUploadRetry( this.device,
			() => this.device.writeTexture( resource, description, bytes ) );
		if ( written ) recordUploadBytes( this.owner, bytes.byteLength );
		return written;

	}

	_uploadError( baseMessage, byteLength ) {

		const stats = this.device?.getUploadQueueStats?.();
		const detail = stats?.valid
			? ` (uploadQueue used=${stats.usedBytes}/${stats.capacityBytes}, requested=${byteLength}; call await device.flushUploadQueue() between large uploads)`
			: '';
		return new Error( `${baseMessage}${detail}` );

	}

	ensureTexture( texture, options = {} ) {

		const owner = this.owner, device = this.device;
		if ( owner._disposed ) throw new Error( 'GpuResourceCache is disposed' );
		if ( texture?.isTexture !== true ) throw new TypeError( 'ensureTexture requires a Texture' );
		if ( owner._textures.has( texture ) ) return owner._textures.get( texture );
		if ( texture.gpuResource ) {

			owner._textures.set( texture, texture.gpuResource );
			return texture.gpuResource;

		}

		const { width, height } = textureSize( texture );
		if ( ! width || ! height ) throw new Error( 'Texture upload requires numeric width and height' );
		const format = textureFormat( texture );
		const extraUsage = texture.isStorageTexture === true ? TextureUsage.STORAGE : 0;
		if ( options.mipmapped !== false && shouldGenerateMipmaps( texture ) &&
			width > 1 && height > 1 && MIP_FORMATS.has( format ) && this.gpuMips?.isPrepared( format ) ) {

			return this._ensureGpuMipmapped( texture, format, width, height );

		}

		const mipChain = options.mipmapped === false ? null : buildMipUploadChain( texture, width, height, format );
		const resource = device.createTexture( { width, height, format, mipLevelCount: mipChain?.mipLevelCount ?? 1,
			usage: TextureUsage.SAMPLED | TextureUsage.COPY_DST | extraUsage, bindless: true, label: texture.name || 'Texture' } );
		if ( ! resource?.handle ) throw new Error( 'Native GPU failed to create a texture' );
		const bpp = bytesPerPixel( format );
		const uploads = mipChain?.levels;
		if ( ! uploads ) {

			const extracted = extractTextureBytes( texture, width, height, {
				bytesPerPixel: bpp, ignoreFlipY: options.ignoreFlipY === true,
			} );
			const data = extracted ?? ( texture.image?.data ?? texture.image );
			const bytes = data ? bytesOf( data ) : new Uint8Array();
			if ( bytes.byteLength ) return this._upload( texture, resource, format, bpp,
				[ { mipLevel: 0, width, height, data: bytes } ] );

		} else {

			return this._upload( texture, resource, format, bpp, uploads );

		}

		return this._store( texture, resource );

	}

	_ensureGpuMipmapped( texture, format, width, height ) {

		const bpp = bytesPerPixel( format );
		const source = extractTextureBytes( texture, width, height, { bytesPerPixel: bpp } )?.subarray( 0, width * height * bpp );
		if ( ! source || source.byteLength < width * height * bpp ) return this.ensureTexture( texture, { mipmapped: false } );
		const mipLevelCount = Math.floor( Math.log2( Math.max( width, height ) ) ) + 1;
		const resource = this.device.createTexture( { width, height, format, mipLevelCount,
			usage: TextureUsage.SAMPLED | TextureUsage.COPY_DST | TextureUsage.STORAGE, bindless: true,
			label: texture.name || 'Texture' } );
		if ( ! resource?.handle ) throw new Error( 'Native GPU failed to create a texture' );
		if ( ! this._writeTexture( resource, { mipLevel: 0, width, height,
			bytesPerRow: width * bpp }, source ) ) {

			this.device.destroy( resource );
			throw this._uploadError( 'Native GPU failed to upload texture mip zero', source.byteLength );

		}

		try {

			this.gpuMips.generate( resource, format, width, height );

		} catch ( error ) {

			this.device.destroy( resource );
			throw error;

		}

		this.mipmapReady.add( texture );
		return this._store( texture, resource );

	}

	_upload( texture, resource, format, bpp, uploads ) {

		for ( const upload of uploads ) {

			const payload = bytesOf( upload.data );
			if ( ! this._writeTexture( resource, {
				mipLevel: upload.mipLevel, width: upload.width, height: upload.height, bytesPerRow: upload.width * bpp,
			}, payload ) ) {

				this.device.destroy( resource );
				throw this._uploadError( 'Native GPU failed to upload texture data', payload.byteLength );

			}

		}

		return this._store( texture, resource );

	}

	_store( texture, resource ) {

		texture.gpuResource = resource; this.owner._textures.set( texture, resource );
		this.owner.info.textures = this.owner._textures.size;
		return resource;

	}

	async prepareTexture( texture ) {

		if ( ! this.gpuMips || texture?.isTexture !== true || texture.gpuResource ||
			! shouldGenerateMipmaps( texture ) ) return this.ensureTexture( texture );
		const { width, height } = textureSize( texture );
		if ( width <= 1 || height <= 1 ) return this.ensureTexture( texture );
		const format = textureFormat( texture );
		if ( ! MIP_FORMATS.has( format ) ) {

			return this.ensureTexture( texture );

		}

		if ( this.owner._textures.has( texture ) ) return this.owner._textures.get( texture );
		await this.gpuMips._prepareFormat( format );

		return this.ensureTexture( texture );

	}

	ensureEnvironmentMap( texture ) {

		return this.owner._disposed ? null : this.environments.ensure( texture );

	}

	async prepareEnvironmentMap( texture ) {

		if ( this.owner._disposed ) return null;
		if ( this.gpuIbl ) await this.gpuIbl.prepare();
		return this.environments.prepare( texture );

	}

	ensureEnvironmentSource( texture ) {

		const resource = this.ensureTexture( texture, { mipmapped: false, ignoreFlipY: true } );
		const version = texture.version ?? 0;
		if ( this.environmentSourceVersions.get( texture ) !== version ) {

			const { width, height } = textureSize( texture );
			const format = textureFormat( texture );
			const bpp = format === 'rgba32float' ? 16 : format === 'rgba16float' ? 8 : 4;
			const bytes = extractTextureBytes( texture, width, height, { bytesPerPixel: bpp, ignoreFlipY: true } )?.subarray( 0, width * height * bpp );
			if ( bytes && ! this._writeTexture( resource, { mipLevel: 0, width, height,
				bytesPerRow: width * bpp }, bytes ) ) throw new Error( 'Environment source upload failed' );
			this.environmentSourceVersions.set( texture, version );

		}

		return resource;

	}

	release( texture ) {

		this.environments.release( texture );
		const resource = this.owner._textures.get( texture );
		if ( ! resource ) return;
		if ( ! texture.gpuResource || texture.gpuResource === resource ) this.device.destroy( resource );
		this.owner._textures.delete( texture ); this.owner.info.textures = this.owner._textures.size;

	}

	dispose() {

		this.environments.dispose();
		this.gpuMips?.dispose();
		this.mipmapReady.clear();

	}

}
