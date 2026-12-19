function align( value, boundary ) {

	return Math.ceil( value / boundary ) * boundary;

}

function selectedCBuffer( reflection, options ) {

	const source = reflection?.reflection || reflection;
	if ( ! source?.ok || ! Array.isArray( source.cbuffers ) ) {

		throw new TypeError( 'CBufferPacker requires a successful shader reflection' );

	}

	const requested = options.cbuffer ?? options.name;
	const match = source.cbuffers.find( ( entry ) => (
		( requested !== undefined && entry.name === requested ) ||
		( options.bindPoint !== undefined && Number( entry.bindPoint ) === Number( options.bindPoint ) )
	) );
	if ( ! match ) throw new RangeError( 'Requested cbuffer is not present in shader reflection' );
	return match;

}

function reflectedType( variable ) {

	const type = String( variable.varType ?? 'float' ).toLowerCase();
	if ( ! [ 'float', 'int', 'uint', 'bool', 'struct' ].includes( type ) ) {

		throw new TypeError( `Unsupported reflected cbuffer variable type: ${type}` );

	}

	const sizeBytes = Number( variable.sizeBytes ) || 0;
	const inferredColumns = variable.columns == null && type === 'float' && Number.isInteger( sizeBytes / 4 )
		? Math.max( 1, Math.min( 4, sizeBytes / 4 ) ) : 1;
	const inferredRows = variable.rows == null && sizeBytes === 64 ? 4
		: variable.rows == null && sizeBytes === 48 ? 3 : 1;
	return {
		type,
		rows: Math.max( 1, Number( variable.rows ) || inferredRows ),
		columns: Math.max( 1, Number( variable.columns ) || inferredColumns ),
		elements: Math.max( 1, Number( variable.elements ) || 1 ),
	};

}

function component( value, index ) {

	if ( value == null ) return 0;
	if ( value.elements && typeof value.elements.length === 'number' ) return value.elements[ index ] ?? 0;
	if ( typeof value.toArray === 'function' ) return value.toArray()[ index ] ?? 0;
	if ( Array.isArray( value ) || ArrayBuffer.isView( value ) ) return value[ index ] ?? 0;
	if ( typeof value === 'object' && ! ArrayBuffer.isView( value ) ) {

		return value[ [ 'r', 'g', 'b', 'a' ][ index ] ]
		?? value[ [ 'x', 'y', 'z', 'w' ][ index ] ] ?? 0;

	}

	return index === 0 ? value : 0;

}

function writeScalar( view, offset, type, value ) {

	if ( type === 'int' ) view.setInt32( offset, Number( value ) | 0, true );
	else if ( type === 'uint' ) view.setUint32( offset, Number( value ) >>> 0, true );
	else if ( type === 'bool' ) view.setUint32( offset, value === true || Number( value ) !== 0 ? 1 : 0, true );
	else view.setFloat32( offset, Number( value ), true );

}

function encodeTyped( bytes, variable, value ) {

	const type = reflectedType( variable );
	if ( type.type === 'struct' ) {

		if ( value instanceof ArrayBuffer ) return new Uint8Array( value ).slice( 0, bytes.byteLength );
		if ( ArrayBuffer.isView( value ) ) {

			return new Uint8Array( value.buffer, value.byteOffset, value.byteLength ).slice( 0, bytes.byteLength );

		}

		throw new TypeError( 'Reflected struct values must be an ArrayBuffer or typed array' );

	}

	if ( value instanceof ArrayBuffer || value instanceof DataView ) {

		const source = value instanceof ArrayBuffer ? new Uint8Array( value ) : new Uint8Array(
			value.buffer, value.byteOffset, value.byteLength,
		);
		return source.slice( 0, bytes.byteLength );

	}

	const view = new DataView( bytes.buffer );
	const isVector = type.rows === 1 && type.columns > 1;
	const isMatrix = type.rows > 1 && type.columns > 1;
	const components = type.rows * type.columns;
	const columns = type.columns;
	const columnBytes = Math.ceil( type.rows * 4 / 16 ) * 16;
	const scalarBytes = isVector ? type.columns * 4 : isMatrix
		? columns * columnBytes : 4;
	const elementStride = type.elements > 1 ? Math.max( 16, Math.ceil( scalarBytes / 16 ) * 16 ) : scalarBytes;

	const writeElement = ( element, elementIndex ) => {

		const base = elementIndex * elementStride;
		if ( type.type === 'struct' ) throw new TypeError( 'Nested struct arrays require raw bytes' );
		if ( ! isVector && ! isMatrix ) {

			const valueAt = type.elements > 1 && ! Array.isArray( value ) ? element : element;
			writeScalar( view, base, type.type, valueAt );
			return;

		}

		for ( let column = 0; column < columns; column ++ ) {

			for ( let row = 0; row < type.rows; row ++ ) {

				const index = column * type.rows + row;
				writeScalar( view, base + ( isMatrix ? column * columnBytes : index * 4 ) + ( isMatrix ? row * 4 : 0 ),
					type.type, component( element, index ) );

			}

		}

	};

	if ( type.elements > 1 ) {

		const array = Array.isArray( value ) || ArrayBuffer.isView( value ) ? value : [ value ];
		const nested = components > 1 && Array.isArray( array[ 0 ] );
		const limit = Math.min( type.elements, nested ? array.length : Math.floor( array.length / components ) );
		for ( let elementIndex = 0; elementIndex < limit; elementIndex ++ ) {

			const element = nested ? array[ elementIndex ]
				: components > 1 ? array.slice( elementIndex * components, ( elementIndex + 1 ) * components )
					: array[ elementIndex ];
			writeElement( element, elementIndex );

		}

	} else if ( components === 1 ) {

		writeElement( component( value, 0 ), 0 );

	} else {

		writeElement( value, 0 );

	}

	return bytes.slice( 0, Math.max( 0, Math.min( bytes.byteLength, Math.max( scalarBytes,
		scalarBytes + Math.max( 0, type.elements - 1 ) * elementStride ) ) ) );

}

/** Packs named values according to HLSL constant-buffer reflection and alignment rules. */
export class CBufferPacker {

	/**
		* Creates a packer for one reflected constant buffer.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/gpu').CBufferPacker>[0]} reflection - Shader reflection data.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/gpu').CBufferPacker>[1]} [options] - Buffer name, bind point, and alignment.
		* @throws {TypeError} When reflection is unsuccessful or invalid.
		* @throws {RangeError} When the buffer or alignment is invalid.
		*/
	constructor( reflection, options = {} ) {

		this.cbuffer = selectedCBuffer( reflection, options );
		this.name = this.cbuffer.name;
		this.bindPoint = Number( this.cbuffer.bindPoint ) || 0;
		const reflectedSize = Number( this.cbuffer.sizeBytes ) || 0;
		const variableEnd = this.cbuffer.vars.reduce( ( maximum, variable ) => Math.max(
			maximum, Number( variable.startOffset ) + Number( variable.sizeBytes ),
		), 0 );
		this.logicalSizeBytes = align( Math.max( reflectedSize, variableEnd ), 16 );
		this.alignment = options.alignment ?? 256;
		if ( ! Number.isInteger( this.alignment ) || this.alignment < 16 ||
			( this.alignment & ( this.alignment - 1 ) ) !== 0 ) {

			throw new RangeError( 'CBufferPacker alignment must be a power of two >= 16' );

		}

		this.byteLength = align( this.logicalSizeBytes, this.alignment );
		this._bytes = new Uint8Array( this.byteLength );
		this._vars = new Map( this.cbuffer.vars.map( ( entry ) => [ entry.name, Object.freeze( { ...entry } ) ] ) );

	}

	/**
		* Reflected variable descriptions in declaration order.
		* @type {import('@casimir-gpu/gpu').CBufferPacker["variables"]}
		*/
	get variables() {

		return Object.freeze( [ ...this._vars.values() ] );

	}

	/**
		* Encodes one reflected variable.
		* @param {string} name - Variable name.
		* @param {Parameters<import('@casimir-gpu/gpu').CBufferPacker["set"]>[1]} value - Value to encode.
		* @returns {this} This packer.
		* @throws {RangeError} When the variable is unknown or the value is too large.
		*/
	set( name, value ) {

		const variable = this._vars.get( String( name ) );
		if ( ! variable ) throw new RangeError( `Unknown cbuffer variable: ${name}` );
		const offset = Number( variable.startOffset );
		const size = Number( variable.sizeBytes );
		const bytes = encodeTyped( new Uint8Array( size ), variable, value );
		if ( bytes.byteLength > size ) {

			throw new RangeError( `${name} requires at most ${size} source bytes` );

		} else {

			this._bytes.fill( 0, offset, offset + size );
			this._bytes.set( bytes, offset );

		}

		return this;

	}

	/**
		* Returns a copy of the packed constant bytes.
		* @returns {Uint8Array} Packed bytes.
		*/
	toUint8Array() {

		return this._bytes.slice();

	}

	/**
		* Uploads packed bytes to a GPU buffer.
		* @param {Parameters<import('@casimir-gpu/gpu').CBufferPacker["writeToBuffer"]>[0]} device - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/gpu').CBufferPacker["writeToBuffer"]>[1]} gpuBuffer - Destination buffer or handle.
		* @param {number} [dstOffset=0] - Destination byte offset.
		* @returns {boolean} Whether the upload succeeded.
		* @throws {TypeError} When the device cannot write buffers.
		*/
	writeToBuffer( device, gpuBuffer, dstOffset = 0 ) {

		if ( ! device || typeof device.writeBuffer !== 'function' ) {

			throw new TypeError( 'writeToBuffer requires a native GPU device' );

		}

		return device.writeBuffer( gpuBuffer, Math.max( 0, Math.trunc( Number( dstOffset ) || 0 ) ), this.toUint8Array() );

	}

}
