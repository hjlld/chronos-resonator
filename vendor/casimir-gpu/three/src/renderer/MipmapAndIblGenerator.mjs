import { decodeTexturePixels } from './TexturePixelExtractor.mjs';

const HALF_ONE = 15360;
const ENVIRONMENT_MAPPING = 303;
const ENVIRONMENT_SIZE = [ 256, 128 ];
const GGX_SAMPLES = 48;
const DIFFUSE_SAMPLES = 48;
const MIPMAP_FILTERS = new Set( [ 1004, 1005, 1007, 1008 ] );

function clamp( value, low, high ) {

	return Math.min( high, Math.max( low, value ) );

}

function floatToHalf( value ) {

	if ( ! Number.isFinite( value ) ) return value < 0 ? 0xfc00 : 0x7c00;
	const sign = value < 0 ? 0x8000 : 0;
	const magnitude = Math.abs( value );
	if ( magnitude === 0 ) return sign;
	if ( magnitude >= 65504 ) return sign | 0x7bff;
	if ( magnitude < 2 ** - 14 ) return sign | Math.round( magnitude * 2 ** 24 );
	let exponent = Math.floor( Math.log2( magnitude ) );
	let mantissa = Math.round( ( magnitude / 2 ** exponent - 1 ) * 1024 );
	if ( mantissa === 1024 ) {

		mantissa = 0; exponent ++;

	}

	return sign | clamp( exponent + 15, 0, 30 ) << 10 | mantissa;

}

function linearToSrgb( value ) {

	const clamped = clamp( value, 0, 1 );
	return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** ( 1 / 2.4 ) - 0.055;

}

function encodeBytes( values, format ) {

	if ( format === 'rgba32float' ) return Float32Array.from( values );
	if ( format === 'rgba16float' ) return Uint16Array.from( values, floatToHalf );
	const srgb = format === 'rgba8unorm-srgb';
	return Uint8Array.from( values, ( value, index ) => {

		const channel = index & 3;
		const encoded = srgb && channel < 3 ? linearToSrgb( value ) : value;
		return Math.round( clamp( encoded, 0, 1 ) * 255 );

	} );

}

function downsample( source, width, height ) {

	const nextWidth = Math.max( 1, width >> 1 ), nextHeight = Math.max( 1, height >> 1 );
	const output = new Float32Array( nextWidth * nextHeight * 4 );
	for ( let y = 0; y < nextHeight; y ++ ) for ( let x = 0; x < nextWidth; x ++ ) {

		const x0 = x * 2, x1 = Math.min( width - 1, x0 + 1 );
		const y0 = y * 2, y1 = Math.min( height - 1, y0 + 1 );
		const dst = ( y * nextWidth + x ) * 4;
		const taps = [
			( y0 * width + x0 ) * 4, ( y0 * width + x1 ) * 4,
			( y1 * width + x0 ) * 4, ( y1 * width + x1 ) * 4,
		];
		for ( let channel = 0; channel < 4; channel ++ ) {

			let sum = 0;
			for ( const tap of taps ) sum += source[ tap + channel ];
			output[ dst + channel ] = sum * 0.25;

		}

	}

	return { values: output, width: nextWidth, height: nextHeight };

}

/** Returns whether Three.js upload state requests generated mipmaps. */
export function shouldGenerateMipmaps( texture ) {

	const requested = texture?.generateMipmaps === true || MIPMAP_FILTERS.has( Number( texture?.minFilter ) );
	return requested && texture?.isCompressedTexture !== true &&
		texture?.isCompressedArrayTexture !== true && ! ( texture?.mipmaps?.length > 0 );

}

/** Builds a complete power-of-two-tail mip upload chain without GPU readbacks. */
export function buildMipUploadChain( texture, width, height, format ) {

	if ( ! shouldGenerateMipmaps( texture ) || width <= 1 || height <= 1 ) return null;
	const decoded = decodeTexturePixels( texture, width, height, format );
	if ( ! decoded ) return null;
	const levels = [];
	let values = decoded.values, levelWidth = width, levelHeight = height;
	for ( ;; ) {

		const data = encodeBytes( values, format );
		levels.push( { mipLevel: levels.length, width: levelWidth, height: levelHeight, data } );
		if ( levelWidth === 1 && levelHeight === 1 ) break;
		const next = downsample( values, levelWidth, levelHeight );
		values = next.values; levelWidth = next.width; levelHeight = next.height;

	}

	return { mipLevelCount: levels.length, levels };

}

function direction( x, y, width, height ) {

	const phi = ( ( x + 0.5 ) / width - 0.5 ) * Math.PI * 2;
	const theta = ( y + 0.5 ) / height * Math.PI;
	const sinTheta = Math.sin( theta );
	return [ sinTheta * Math.cos( phi ), Math.cos( theta ), sinTheta * Math.sin( phi ) ];

}

function sampleEquirectangular( source, width, height, d, target = [ 0, 0, 0 ] ) {

	const u = Math.atan2( d[ 2 ], d[ 0 ] ) / ( Math.PI * 2 ) + 0.5;
	const v = Math.acos( clamp( d[ 1 ], - 1, 1 ) ) / Math.PI;
	const sourceX = u * width - 0.5, sourceY = v * height - 0.5;
	const x0 = Math.floor( sourceX ), y0 = Math.floor( sourceY );
	const tx = sourceX - x0, ty = sourceY - y0;
	const wrapX = ( value ) => ( value + width ) % width;
	const clampY = ( value ) => clamp( value, 0, height - 1 );
	const xa = wrapX( x0 ), xb = wrapX( x0 + 1 ), ya = clampY( y0 ), yb = clampY( y0 + 1 );
	for ( let channel = 0; channel < 3; channel ++ ) {

		const a = source[ ( ya * width + xa ) * 4 + channel ];
		const b = source[ ( ya * width + xb ) * 4 + channel ];
		const c = source[ ( yb * width + xa ) * 4 + channel ];
		const dValue = source[ ( yb * width + xb ) * 4 + channel ];
		target[ channel ] = ( a + ( b - a ) * tx ) * ( 1 - ty ) + ( c + ( dValue - c ) * tx ) * ty;

	}

	return target;

}

function radicalInverse( value ) {

	let bits = value, inverse = 0;
	for ( let i = 0; i < 32; i ++ ) {

		inverse = inverse * 2 + ( bits & 1 ); bits >>>= 1;

	}

	return inverse * 2 ** - 32;

}

function basis( normal ) {

	const up = Math.abs( normal[ 1 ] ) < 0.999 ? [ 0, 1, 0 ] : [ 1, 0, 0 ];
	let tangent = [
		up[ 1 ] * normal[ 2 ] - up[ 2 ] * normal[ 1 ],
		up[ 2 ] * normal[ 0 ] - up[ 0 ] * normal[ 2 ],
		up[ 0 ] * normal[ 1 ] - up[ 1 ] * normal[ 0 ],
	];
	const length = Math.hypot( ...tangent ) || 1;
	tangent = tangent.map( ( value ) => value / length );
	return { tangent, bitangent: [
		normal[ 1 ] * tangent[ 2 ] - normal[ 2 ] * tangent[ 1 ],
		normal[ 2 ] * tangent[ 0 ] - normal[ 0 ] * tangent[ 2 ],
		normal[ 0 ] * tangent[ 1 ] - normal[ 1 ] * tangent[ 0 ],
	] };

}

function dominantAxisDirection( sample, { tangent, bitangent }, normal ) {

	const x = tangent[ 0 ] * sample[ 0 ] + bitangent[ 0 ] * sample[ 1 ] + normal[ 0 ] * sample[ 2 ];
	const y = tangent[ 1 ] * sample[ 0 ] + bitangent[ 1 ] * sample[ 1 ] + normal[ 1 ] * sample[ 2 ];
	const z = tangent[ 2 ] * sample[ 0 ] + bitangent[ 2 ] * sample[ 1 ] + normal[ 2 ] * sample[ 2 ];
	return [ x, y, z ];

}

function convolve( source, width, height, normal, roughness, samples, rgb ) {

	if ( roughness <= 0 ) return sampleEquirectangular( source, width, height, normal, rgb );
	const frame = basis( normal ), alpha = Math.max( roughness * roughness, 0.0025 ), alpha2 = alpha * alpha;
	let weight = 0, sum = [ 0, 0, 0 ], color = [ 0, 0, 0 ];
	for ( let i = 0; i < samples; i ++ ) {

		const xi = ( i + 0.5 ) / samples, yi = radicalInverse( i );
		const phi = Math.PI * 2 * yi;
		const cosTheta = Math.sqrt( ( 1 - xi ) / ( 1 + ( alpha2 - 1 ) * xi ) );
		const sinTheta = Math.sqrt( Math.max( 0, 1 - cosTheta * cosTheta ) );
		const halfVector = [ Math.cos( phi ) * sinTheta, Math.sin( phi ) * sinTheta, cosTheta ];
		const light = dominantAxisDirection( [
			2 * halfVector[ 2 ] * halfVector[ 0 ],
			2 * halfVector[ 2 ] * halfVector[ 1 ],
			2 * halfVector[ 2 ] * halfVector[ 2 ] - 1,
		], frame, normal );
		const noL = clamp( light[ 0 ] * normal[ 0 ] + light[ 1 ] * normal[ 1 ] + light[ 2 ] * normal[ 2 ], 0, 1 );
		const denominator = Math.max( halfVector[ 2 ] * halfVector[ 2 ], 1e-5 );
		const contribution = noL / denominator;
		if ( contribution > 1e6 ) continue;
		sampleEquirectangular( source, width, height, light, color );
		for ( let channel = 0; channel < 3; channel ++ ) sum[ channel ] += color[ channel ] * contribution;
		weight += contribution;

	}

	for ( let channel = 0; channel < 3; channel ++ ) rgb[ channel ] = sum[ channel ] / Math.max( weight, 1e-5 );
	return rgb;

}

function diffuseConvolution( source, width, height, normal, rgb ) {

	const frame = basis( normal );
	let sum = [ 0, 0, 0 ], color = [ 0, 0, 0 ];
	for ( let i = 0; i < DIFFUSE_SAMPLES; i ++ ) {

		const xi = ( i + 0.5 ) / DIFFUSE_SAMPLES, yi = radicalInverse( i );
		const phi = Math.PI * 2 * yi, radius = Math.sqrt( xi ), z = Math.sqrt( Math.max( 0, 1 - xi ) );
		const light = dominantAxisDirection( [ Math.cos( phi ) * radius, Math.sin( phi ) * radius, z ], frame, normal );
		sampleEquirectangular( source, width, height, light, color );
		for ( let channel = 0; channel < 3; channel ++ ) sum[ channel ] += color[ channel ];

	}

	// Cosine-weighted averaging already evaluates irradiance / PI.
	for ( let channel = 0; channel < 3; channel ++ ) rgb[ channel ] = sum[ channel ] / DIFFUSE_SAMPLES;
	return rgb;

}

/** Builds six RGBA16F equirectangular levels: GGX roughness 0..1, then diffuse / PI. */
export function buildPrefilteredEnvironment( texture ) {

	if ( texture?.mapping !== ENVIRONMENT_MAPPING ) return null;
	const width = Number( texture.width ?? texture.image?.width ) || 0;
	const height = Number( texture.height ?? texture.image?.height ) || 0;
	if ( width < 2 || height < 2 ) return null;
	const format = texture.colorSpace === 'srgb' ? 'rgba8unorm-srgb' :
		texture.type === 1015 ? 'rgba32float' : texture.type === 1016 ? 'rgba16float' : 'rgba8unorm';
	const decoded = decodeTexturePixels( texture, width, height, format, { ignoreFlipY: true } );
	if ( ! decoded ) return null;
	let outputWidth = ENVIRONMENT_SIZE[ 0 ], outputHeight = ENVIRONMENT_SIZE[ 1 ];
	const levels = [], rgb = [ 0, 0, 0 ];
	for ( let level = 0; level < 6; level ++, outputWidth >>= 1, outputHeight >>= 1 ) {

		const values = new Uint16Array( outputWidth * outputHeight * 4 );
		const roughness = level / 4;
		for ( let y = 0; y < outputHeight; y ++ ) for ( let x = 0; x < outputWidth; x ++ ) {

			const normal = direction( x, y, outputWidth, outputHeight );
			if ( level < 5 ) convolve( decoded.values, width, height, normal, roughness, GGX_SAMPLES, rgb );
			else diffuseConvolution( decoded.values, width, height, normal, rgb );
			const offset = ( y * outputWidth + x ) * 4;
			for ( let channel = 0; channel < 3; channel ++ ) values[ offset + channel ] = floatToHalf( rgb[ channel ] );
			values[ offset + 3 ] = HALF_ONE;

		}

		levels.push( { mipLevel: level, width: outputWidth, height: outputHeight, data: values } );

	}

	return { mipLevelCount: levels.length, levels, format: 'rgba16float' };

}

function dataBytes( data ) {

	if ( data instanceof ArrayBuffer ) return new Uint8Array( data );
	const view = new Uint8Array( data.buffer, data.byteOffset, data.byteLength );
	return view;

}

/** Owns versioned prefiltered environment textures and source pixel cache. */
export class EnvironmentMapCache {

	constructor( device, usage, gpu = null, sources = null ) {

		this.device = device; this.usage = usage;
		this.gpu = gpu; this.sources = sources;
		this._maps = new Map(); this._sources = new Map(); this._disposed = false;

	}
	ensure( texture ) {

		if ( this._disposed || texture?.isTexture !== true ) return null;
		if ( texture.gpuEnvironmentResource?.handle ) return texture.gpuEnvironmentResource;
		const version = texture.version ?? 0, cached = this._maps.get( texture );
		if ( cached?.version === version ) return cached.resource;
		if ( cached?.resource ) this.device.destroy( cached.resource );
		const prepared = this._sources.get( texture );
		if ( this.gpu?.compiled && this.sources ) {

			const source = this.sources.ensureEnvironmentSource(
				prepared?.version === version ? prepared.texture : texture );
			if ( source ) {

				const resource = this.device.createTexture( { width: 128, height: 128, format: 'rgba16float',
					mipLevelCount: 6, arrayLayers: 6, isCube: true, usage: this.usage, bindless: true,
					label: texture.name || 'GPU Environment Cube IBL' } );
				if ( resource?.handle ) {

					this.gpu.generate( source, resource );
					this._maps.set( texture, { version, resource } );
					return resource;

				}

			}

		}

		const pyramid = buildPrefilteredEnvironment( prepared?.version === version ? prepared.texture : texture );
		if ( ! pyramid ) {

			this._maps.set( texture, { version, resource: null } ); return null;

		}

		const resource = this.device.createTexture( {
			width: 256, height: 128, format: pyramid.format, mipLevelCount: pyramid.mipLevelCount,
			usage: this.usage, bindless: true, label: texture.name || 'Environment IBL',
		} );
		if ( ! resource?.handle ) throw new Error( 'Native GPU failed to create the environment pyramid' );
		for ( const level of pyramid.levels ) if ( ! this.device.writeTexture( resource, {
			mipLevel: level.mipLevel, width: level.width, height: level.height, bytesPerRow: level.width * 8,
		}, dataBytes( level.data ) ) ) {

			this.device.destroy( resource ); throw new Error( 'Native GPU failed to upload the environment pyramid' );

		}

		this._maps.set( texture, { version, resource } );
		return resource;

	}
	isArray( resource ) {

		void resource;
		return false;

	}
	async prepare( texture ) {

		if ( this._disposed || texture?.isTexture !== true ) return null;
		if ( this.gpu ) await this.gpu.prepare();
		const version = texture.version ?? 0, prepared = this._sources.get( texture );
		if ( prepared?.version === version || this._maps.get( texture )?.version === version ) return this.ensure( texture );
		const image = texture.image, source = image?.data ?? image;
		if ( source instanceof ArrayBuffer || ArrayBuffer.isView( source ) ) return this.ensure( texture );
		const width = Number( image?.naturalWidth ?? image?.videoWidth ?? image?.width ) || 0;
		const height = Number( image?.naturalHeight ?? image?.videoHeight ?? image?.height ) || 0;
		if ( ! width || ! height ) return this.ensure( texture );
		try {

			const scale = Math.min( 1, 1024 / width, 512 / height );
			const canvasWidth = Math.max( 2, Math.round( width * scale ) );
			const canvasHeight = Math.max( 2, Math.round( height * scale ) );
			let canvas = null;
			if ( typeof globalThis.OffscreenCanvas === 'function' ) canvas = new globalThis.OffscreenCanvas( canvasWidth, canvasHeight );
			else if ( globalThis.document?.createElement ) {

				canvas = globalThis.document.createElement( 'canvas' );
				canvas.width = canvasWidth; canvas.height = canvasHeight;

			}

			if ( ! canvas ) return this.ensure( texture );
			const context = typeof canvas.getContext === 'function' ? canvas.getContext( '2d' ) : null;
			if ( ! context ) return this.ensure( texture );
			context.drawImage( image, 0, 0, canvasWidth, canvasHeight );
			const pixels = context.getImageData( 0, 0, canvasWidth, canvasHeight ).data;
			this._sources.set( texture, { version, texture: {
				isTexture: true, mapping: ENVIRONMENT_MAPPING, width: canvasWidth, height: canvasHeight, type: 1009,
				colorSpace: texture.colorSpace, image: { data: pixels },
			} } );

		} catch {

			return this.ensure( texture );

		}

		return this.ensure( texture );

	}
	release( texture ) {

		const cached = this._maps.get( texture );
		if ( cached?.resource ) this.device.destroy( cached.resource );
		const prepared = this._sources.get( texture );
		if ( prepared?.texture?.isTexture && prepared.texture.gpuResource &&
			this.sources?.release ) this.sources.release( prepared.texture );
		this._maps.delete( texture ); this._sources.delete( texture );

	}
	dispose() {

		if ( this._disposed ) return;
		this._disposed = true;
		for ( const texture of this._maps.keys() ) this.release( texture );
		this._sources.clear();
		this.gpu?.dispose();

	}

}
