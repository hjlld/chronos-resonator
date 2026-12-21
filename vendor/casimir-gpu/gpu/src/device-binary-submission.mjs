function binaryBytes( commands ) {

	const isArrayBuffer =
		typeof ArrayBuffer !== 'undefined' && commands instanceof ArrayBuffer;
	const isView =
		typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView( commands );
	if ( ! isArrayBuffer && ! isView ) return null;
	return isArrayBuffer ? new Uint8Array( commands ) :
		new Uint8Array( commands.buffer, commands.byteOffset, commands.byteLength );

}

function mergeBinaryCommands( entries ) {

	if ( entries.length === 1 ) return entries[ 0 ];
	const merged = new Uint8Array( entries.reduce(
		( total, entry ) => total + entry.byteLength, 0 ) );
	let offset = 0;
	for ( const entry of entries ) {

		merged.set( entry, offset ); offset += entry.byteLength;

	}

	return merged;

}

export function installBinarySubmissionBindings( device, context ) {

	Object.assign( device, {
		_flushPendingBinaryCommands() {

			const pending = device._pendingBinaryCommands;
			if ( ! pending?.length ) return true;
			if ( typeof context.raw?.submitBinaryCommands !== 'function' ) return false;
			const accepted = !! context.raw.submitBinaryCommands(
				mergeBinaryCommands( pending ), true );
			if ( accepted ) {

				device._pendingBinaryCommands = [];
				device._presentGeneration ++;

			}

			return accepted;

		},

		submitBinaryCommands( commands, active = true ) {

			if ( ! context.raw || typeof context.raw.submitBinaryCommands !== 'function' ) return false;
			const bytes = binaryBytes( commands );
			if ( ! bytes ) return false;
			const deferred = active === 'defer';
			if ( active === false ) {

				( device._pendingBinaryCommands ??= [] ).push( bytes.slice() );
				return true;

			}

			const pending = device._pendingBinaryCommands;
			const submitted = pending?.length
				? mergeBinaryCommands( [ ...pending, bytes ] ) : bytes;
			const accepted = !! context.raw.submitBinaryCommands( submitted, active !== false );
			if ( accepted && pending?.length ) device._pendingBinaryCommands = [];
			if ( accepted && active !== false ) {

				device._presentGeneration ++;
				if ( ! deferred ) context.state.pendingCanvasPresent = true;

			}

			// Inactive side-queue submissions (readback/picking) must not service
			// the canvas. The next active render frame drains them naturally.
			if ( accepted && ! deferred && active !== false &&
				context.state.pendingCanvasPresent === true ) {

				context.state.pendingCanvasPresent = false;
				device.pumpFrame();

			}
			return accepted;

		},
	} );

}
