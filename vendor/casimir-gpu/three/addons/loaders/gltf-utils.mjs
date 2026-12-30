import {
	Float32BufferAttribute, Int8BufferAttribute, Int16BufferAttribute, Int32BufferAttribute,
	Uint8BufferAttribute, Uint16BufferAttribute, Uint32BufferAttribute,
} from '@casimir-gpu/three';

const COMPONENTS = Object.freeze( {
	SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16,
} );
const COMPONENT_TYPES = Object.freeze( {
	5120: Int8Array, 5121: Uint8Array, 5122: Int16Array,
	5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array,
} );

/**
		* Views binary input as bytes without copying.
		* @param {ArrayBuffer|ArrayBufferView} input - Binary data.
		* @returns {Uint8Array} Byte view.
		* @throws {TypeError} When input is not binary data.
		*/
export function bytesOf( input ) {

	if ( input instanceof ArrayBuffer ) return new Uint8Array( input );
	if ( ArrayBuffer.isView( input ) ) return new Uint8Array( input.buffer, input.byteOffset, input.byteLength );
	throw new TypeError( 'glTF input must be an ArrayBuffer or ArrayBuffer view' );

}

/**
		* Decodes a data URI payload.
		* @param {string} uri - Data URI.
		* @returns {Uint8Array} Decoded bytes.
		* @throws {Error} When the URI is invalid.
		*/
export function decodeDataUri( uri ) {

	const comma = uri.indexOf( ',' );
	if ( comma < 0 ) throw new Error( 'Invalid glTF data URI' );
	const header = uri.slice( 0, comma ).toLowerCase(), payload = uri.slice( comma + 1 );
	if ( ! header.endsWith( ';base64' ) ) return new TextEncoder().encode( decodeURIComponent( payload ) );
	if ( typeof atob === 'function' ) {

		const binary = atob( payload );
		const bytes = new Uint8Array( binary.length );
		for ( let i = 0; i < binary.length; i ++ ) bytes[ i ] = binary.charCodeAt( i );
		return bytes;

	}

	return new Uint8Array( Buffer.from( payload, 'base64' ) );

}

/**
		* Parses a binary glTF 2.0 container.
		* @param {ArrayBuffer|ArrayBufferView} input - GLB bytes.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').parseGlb>} Parsed JSON and optional binary chunk.
		* @throws {Error} When the GLB header or chunks are invalid.
		*/
export function parseGlb( input ) {

	const bytes = bytesOf( input ), view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	if ( bytes.byteLength < 20 || view.getUint32( 0, true ) !== 0x46546c67 || view.getUint32( 4, true ) !== 2 ) {

		throw new Error( 'GLTFLoader expected a binary glTF 2.0 header' );

	}

	const declared = view.getUint32( 8, true );
	if ( declared > bytes.byteLength ) throw new Error( 'GLB length exceeds available input' );
	let offset = 12, json = null, binary = null;
	while ( offset + 8 <= declared ) {

		const length = view.getUint32( offset, true ), type = view.getUint32( offset + 4, true );
		const start = offset + 8;
		if ( start + length > declared ) throw new Error( 'GLB chunk exceeds declared length' );
		const chunk = bytes.subarray( start, start + length );
		if ( type === 0x4e4f534a ) {

			json = JSON.parse( new TextDecoder().decode( chunk ).replace( /\0+$/g, '' ).trim() );

		} else if ( type === 0x004e4942 && binary === null ) {

			binary = chunk;

		}

		offset = start + length;

	}

	if ( ! json ) throw new Error( 'GLB does not contain a JSON chunk' );
	return { json, binary };

}

/**
		* Parses binary GLB or UTF-8 glTF JSON.
		* @param {ArrayBuffer|ArrayBufferView} input - Source bytes.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').parseGltf>} Parsed JSON and optional binary chunk.
		* @throws {Error} When the source is invalid.
		*/
export function parseGltf( input ) {

	const bytes = bytesOf( input ), view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	if ( bytes.byteLength >= 4 && view.getUint32( 0, true ) === 0x46546c67 ) return parseGlb( bytes );
	let text;
	try {

		text = new TextDecoder().decode( bytes ).replace( /^\uFEFF/, '' );

	} catch {

		throw new Error( 'glTF JSON is not UTF-8' );

	}

	return { json: JSON.parse( text ), binary: null };

}

/**
		* Resolves one glTF buffer from a binary chunk, data URI, or URL.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').resolveBuffer>[0]} json - glTF document.
		* @param {number} index - Buffer index.
		* @param {string|null} baseUrl - Base URL for external resources.
		* @param {Uint8Array|null} binary - Binary container chunk.
		* @returns {Promise<Uint8Array>} Buffer bytes.
		* @throws {Error} When the buffer is missing or cannot be loaded.
		*/
export async function resolveBuffer( json, index, baseUrl, binary ) {

	const buffer = json.buffers?.[ index ];
	if ( ! buffer ) throw new Error( `glTF buffer ${index} is missing` );
	if ( buffer.uri === undefined ) {

		if ( ! binary ) throw new Error( `glTF buffer ${index} has no URI or GLB BIN chunk` );
		return bytesOf( binary );

	}

	if ( buffer.uri.startsWith( 'data:' ) ) return decodeDataUri( buffer.uri );
	if ( ! baseUrl || typeof fetch !== 'function' ) throw new Error( `Cannot resolve external glTF buffer ${buffer.uri}` );
	const response = await fetch( new URL( buffer.uri, baseUrl ) );
	if ( ! response.ok ) throw new Error( `glTF buffer fetch failed (${response.status}): ${buffer.uri}` );
	return new Uint8Array( await response.arrayBuffer() );

}

/**
 * Decompresses any EXT_meshopt_compression bufferViews in-place using a caller-supplied
 * MeshoptDecoder (`decodeGltfBuffer`), keeping @casimir-gpu/three free of bundled WASM.
 * @param {Record<string, any>} json - Parsed glTF JSON document.
 * @param {Uint8Array[]} buffers - Resolved raw buffer byte arrays.
 * @param {Record<string, any> | null} [meshoptDecoder=null] - Caller-supplied Meshopt decoder.
 * @returns {Promise<void>} Completes when all compressed bufferViews are decoded.
 */
export async function decompressMeshoptBufferViews( json, buffers, meshoptDecoder = null ) {

	const views = json?.bufferViews;
	if ( ! Array.isArray( views ) ) return;
	let waitedReady = false;
	for ( const view of views ) {

		const ext = view?.extensions?.EXT_meshopt_compression;
		if ( ! ext ) continue;
		if ( ! meshoptDecoder || typeof meshoptDecoder.decodeGltfBuffer !== 'function' ) {

			throw new Error( 'glTF uses EXT_meshopt_compression; configure loader.setMeshoptDecoder(MeshoptDecoder)' );

		}

		if ( ! waitedReady && meshoptDecoder.ready ) {

			await meshoptDecoder.ready;
			waitedReady = true;

		}

		const sourceBuf = buffers[ ext.buffer ];
		if ( ! sourceBuf ) throw new Error( `EXT_meshopt_compression references missing buffer ${ext.buffer}` );
		const srcOffset = ext.byteOffset || 0;
		const srcSlice = sourceBuf.subarray( srcOffset, srcOffset + ext.byteLength );
		const target = new Uint8Array( ext.count * ext.byteStride );
		meshoptDecoder.decodeGltfBuffer( target, ext.count, ext.byteStride, srcSlice, ext.mode, ext.filter );
		const newBufferIndex = buffers.length;
		buffers.push( target );
		view.buffer = newBufferIndex;
		view.byteOffset = 0;
		view.byteLength = target.byteLength;

	}

}

/**
		* Resolves an image or resource URI.
		* @param {string} uri - Data URI or relative URL.
		* @param {string|null} baseUrl - Base URL for relative resources.
		* @returns {Promise<Uint8Array>} Resource bytes.
		* @throws {Error} When the resource cannot be loaded.
		*/
export async function resolveResourceUri( uri, baseUrl ) {

	if ( uri.startsWith( 'data:' ) ) return decodeDataUri( uri );
	if ( ! baseUrl || typeof fetch !== 'function' ) throw new Error( `Cannot resolve external glTF resource ${uri}` );
	const response = await fetch( new URL( uri, baseUrl ) );
	if ( ! response.ok ) throw new Error( `glTF resource fetch failed (${response.status}): ${uri}` );
	return new Uint8Array( await response.arrayBuffer() );

}

function normalizeValue( value, array ) {

	if ( array instanceof Float32Array || array instanceof Int16Array || array instanceof Int32Array ) return value;
	const max = array instanceof Uint8Array ? 255 : array instanceof Uint16Array ? 65535 : 0;
	return max ? value / max : value;

}

/**
		* Reads an accessor, including sparse overrides.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').readAccessor>[0]} json - glTF document.
		* @param {Uint8Array[]} buffers - Resolved buffer bytes.
		* @param {number} index - Accessor index.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').readAccessor>} Typed array, layout, bounds, and normalization helper.
		* @throws {Error} When the accessor or buffer view is invalid.
		*/
export function readAccessor( json, buffers, index ) {

	const accessor = json.accessors?.[ index ];
	if ( ! accessor ) throw new Error( `glTF accessor ${index} is missing` );
	const itemSize = COMPONENTS[ accessor.type ];
	const Constructor = COMPONENT_TYPES[ accessor.componentType ];
	if ( ! itemSize || ! Constructor ) throw new Error( `Unsupported glTF accessor ${index}` );
	const count = Number( accessor.count ) || 0, out = new Constructor( count * itemSize );
	if ( accessor.bufferView !== undefined ) {

		const view = json.bufferViews?.[ accessor.bufferView ], source = buffers[ view.buffer ];
		if ( ! view || ! source ) throw new Error( `glTF bufferView for accessor ${index} is missing` );
		const sourceView = new DataView( source.buffer, source.byteOffset, source.byteLength );
		const elementBytes = Constructor.BYTES_PER_ELEMENT;
		const stride = view.byteStride || itemSize * elementBytes;
		const start = ( view.byteOffset || 0 ) + ( accessor.byteOffset || 0 );
		const reader = `get${Constructor.name.replace( 'Array', '' )}`;
		for ( let row = 0; row < count; row ++ ) for ( let column = 0; column < itemSize; column ++ ) {

			out[ row * itemSize + column ] = sourceView[ reader ]( start + row * stride + column * elementBytes, true );

		}

	}

	if ( accessor.sparse ) {

		const { count: sparseCount, indices, values } = accessor.sparse;
		const indexView = json.bufferViews[ indices.bufferView ], valueView = json.bufferViews[ values.bufferView ];
		const indexBytes = COMPONENT_TYPES[ indices.componentType ];
		const indexData = new DataView( buffers[ indexView.buffer ].buffer,
			buffers[ indexView.buffer ].byteOffset + ( indexView.byteOffset || 0 ) + ( indices.byteOffset || 0 ) );
		const valueData = new DataView( buffers[ valueView.buffer ].buffer,
			buffers[ valueView.buffer ].byteOffset + ( valueView.byteOffset || 0 ) + ( values.byteOffset || 0 ) );
		const indexReader = `get${indexBytes.name.replace( 'Array', '' )}`;
		const valueReader = `get${Constructor.name.replace( 'Array', '' )}`;
		for ( let i = 0; i < sparseCount; i ++ ) {

			const target = Number( indexData[ indexReader ]( i * indexBytes.BYTES_PER_ELEMENT, true ) );
			for ( let c = 0; c < itemSize; c ++ ) out[ target * itemSize + c ] =
			valueData[ valueReader ]( ( i * itemSize + c ) * Constructor.BYTES_PER_ELEMENT, true );

		}

	}

	return { array: out, itemSize, count, componentType: accessor.componentType,
		normalized: accessor.normalized === true, normalize: ( value ) => normalizeValue( value, out ),
		min: accessor.min, max: accessor.max };

}

function attributeConstructor( array ) {

	if ( array instanceof Float32Array ) return Float32BufferAttribute;
	if ( array instanceof Uint32Array ) return Uint32BufferAttribute;
	if ( array instanceof Uint16Array ) return Uint16BufferAttribute;
	if ( array instanceof Int16Array ) return Int16BufferAttribute;
	if ( array instanceof Int32Array ) return Int32BufferAttribute;
	if ( array instanceof Int8Array ) return Int8BufferAttribute;
	return Uint8BufferAttribute;

}

/**
		* Reads an accessor as a typed buffer attribute.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').readAttribute>[0]} json - glTF document.
		* @param {Uint8Array[]} buffers - Resolved buffer bytes.
		* @param {number} index - Accessor index.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').readAttribute>} Typed buffer attribute.
		* @throws {Error} When the accessor is invalid.
		*/
export function readAttribute( json, buffers, index ) {

	const result = readAccessor( json, buffers, index );
	const Attribute = attributeConstructor( result.array );
	return new Attribute( result.array, result.itemSize, result.normalized );

}

/**
		* Reads an optional index accessor.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').readIndices>[0]} json - glTF document.
		* @param {Uint8Array[]} buffers - Resolved buffer bytes.
		* @param {number|null|undefined} index - Accessor index.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/loaders/gltf-utils').readIndices>} Index attribute or null.
		* @throws {Error} When the accessor is invalid.
		*/
export function readIndices( json, buffers, index ) {

	if ( index === undefined || index === null ) return null;
	const result = readAccessor( json, buffers, index );
	const Attribute = attributeConstructor( result.array );
	return new Attribute( result.array, 1 );

}
