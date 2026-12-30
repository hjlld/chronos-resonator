function halfToFloat( bits ) {

	const sign = ( bits & 0x8000 ) ? - 1 : 1;
	const exponent = ( bits >>> 10 ) & 0x1f, fraction = bits & 0x3ff;
	if ( exponent === 0 ) return sign * 2 ** - 14 * ( fraction / 1024 );
	if ( exponent === 31 ) return fraction ? Number.NaN : sign * Infinity;
	return sign * 2 ** ( exponent - 15 ) * ( 1 + fraction / 1024 );

}

function srgbToLinear( value ) {

	return value <= 0.04045 ? value / 12.92 : ( ( value + 0.055 ) / 1.055 ) ** 2.4;

}

function bytesView( source ) {

	if ( source instanceof ArrayBuffer ) return new Uint8Array( source );
	if ( ArrayBuffer.isView( source ) ) return new Uint8Array( source.buffer, source.byteOffset, source.byteLength );
	return null;

}

function createCanvas( width, height ) {

	if ( typeof globalThis.OffscreenCanvas === 'function' ) return new globalThis.OffscreenCanvas( width, height );
	if ( ! globalThis.document?.createElement ) return null;
	const canvas = globalThis.document.createElement( 'canvas' );
	canvas.width = width; canvas.height = height;
	return canvas;

}

function domBytes( source, width, height ) {

	if ( source?.data && ArrayBuffer.isView( source.data ) && typeof source.data.length === 'number' ) {

		const bytes = bytesView( source.data );
		if ( bytes?.byteLength >= width * height * 4 ) return bytes.subarray( 0, width * height * 4 );

	}

	try {

		if ( typeof source?.getContext === 'function' ) {

			const context = source.getContext( '2d' );
			if ( context?.getImageData ) return new Uint8Array(
				context.getImageData( 0, 0, width, height ).data );

		}

		const canvas = createCanvas( width, height );
		const context = canvas?.getContext?.( '2d' );
		if ( context?.drawImage && source ) {

			context.drawImage( source, 0, 0, width, height );
			return new Uint8Array( context.getImageData( 0, 0, width, height ).data );

		}

	} catch {

		return null;

	}

	return null;

}

function flipRowsVertically( bytes, width, height, bytesPerPixel ) {

	const rowBytes = width * bytesPerPixel;
	if ( height <= 1 || rowBytes <= 0 || bytes.byteLength < rowBytes * height ) return bytes;
	const flipped = new Uint8Array( rowBytes * height );
	for ( let y = 0; y < height; y ++ ) {

		const srcOff = y * rowBytes;
		const dstOff = ( height - 1 - y ) * rowBytes;
		flipped.set( bytes.subarray( srcOff, srcOff + rowBytes ), dstOff );

	}

	return flipped;

}

/** Extracts CPU-visible RGBA pixels from data arrays and browser image objects, honoring texture.flipY. */
export function extractTextureBytes( texture, width, height, options = {} ) {

	const image = texture?.image;
	const raw = image?.data ?? image;
	const extracted = bytesView( raw ) || domBytes( raw, width, height );
	if ( ! extracted ) return null;
	if ( options.ignoreFlipY !== true && texture?.flipY === true && height > 1 && width > 0 ) {

		const bpp = options.bytesPerPixel || Math.floor( extracted.byteLength / ( width * height ) );
		if ( bpp > 0 && extracted.byteLength >= width * height * bpp ) {

			texture._casimirUploadedFlipY = true;
			return flipRowsVertically( extracted, width, height, bpp );

		}

	}

	if ( texture ) texture._casimirUploadedFlipY = false;
	return extracted;

}

/** Decodes RGBA8, half-float, or float texture bytes to linear floating values. */
export function decodeTexturePixels( texture, width, height, format, options = {} ) {

	const channelBytes = { rgba8unorm: 1, 'rgba8unorm-srgb': 1, rgba16float: 2, rgba32float: 4 }[ format ];
	const bytes = extractTextureBytes( texture, width, height, {
		...options,
		bytesPerPixel: channelBytes ? channelBytes * 4 : undefined,
	} );
	if ( ! bytes || ! channelBytes || bytes.byteLength < width * height * 4 * channelBytes ) return null;
	const count = width * height * 4;
	const values = new Float32Array( count );
	if ( format === 'rgba32float' && bytes.byteOffset % 4 === 0 ) {

		values.set( new Float32Array( bytes.buffer, bytes.byteOffset, count ) );
		return { values, alpha: 'linear' };

	}

	if ( format === 'rgba16float' && bytes.byteOffset % 2 === 0 ) {

		const source = new Uint16Array( bytes.buffer, bytes.byteOffset, count );
		for ( let index = 0; index < count; index ++ ) values[ index ] = halfToFloat( source[ index ] );
		return { values, alpha: 'linear' };

	}

	const srgb = format === 'rgba8unorm-srgb';
	for ( let index = 0; index < count; index ++ ) {

		const channel = index & 3, value = bytes[ index ] / 255;
		values[ index ] = srgb && channel < 3 ? srgbToLinear( value ) : value;

	}

	return { values, alpha: 'stored' };

}
