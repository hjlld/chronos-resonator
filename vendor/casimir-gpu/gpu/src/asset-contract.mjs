function browserBaseUrl() {

	return globalThis.location?.href ?? globalThis.document?.baseURI ?? null;

}

function strictDecodeSegment( segment ) {

	const bytes = [];
	for ( let i = 0; i < segment.length; i ++ ) {

		const code = segment.charCodeAt( i );
		if ( segment[ i ] !== '%' ) {

			bytes.push( code );
			continue;

		}

		if ( i + 2 >= segment.length || ! /^[0-9A-Fa-f]{2}$/.test( segment.slice( i + 1, i + 3 ) ) ) {

			throw new TypeError( 'Asset URI contains invalid percent encoding' );

		}

		bytes.push( Number.parseInt( segment.slice( i + 1, i + 3 ), 16 ) );
		i += 2;

	}

	if ( bytes.includes( 0 ) ) throw new TypeError( 'Asset URI contains a null byte' );
	return String.fromCharCode( ...bytes );

}

/**
		* Validates and canonicalizes a public Casimir virtual-mount asset URI.
		* Mount IDs follow MountPermissionService's case-insensitive canonical form.
		* @param {string} value - casimir-asset:// URI.
		* @returns {string} Canonical virtual-mount URI.
		* @throws {TypeError} When the URI is not a safe virtual asset URI.
		*/
export function resolveVirtualAssetUrl( value ) {

	const requested = String( value ?? '' );
	const prefix = 'casimir-asset://';
	if ( ! requested.startsWith( prefix ) || requested.includes( '\0' ) ||
		requested.includes( '\\' ) || requested.includes( '?' ) || requested.includes( '#' ) ) {

		throw new TypeError( 'Asset URI must be a canonical casimir-asset:// URI' );

	}

	const rest = requested.slice( prefix.length );
	const slash = rest.indexOf( '/' );
	if ( slash <= 0 ) throw new TypeError( 'Asset URI must include a mount ID and relative path' );
	const rawMountId = rest.slice( 0, slash );
	if ( rawMountId.length > 48 || ! /^[A-Za-z0-9._-]+$/.test( rawMountId ) ) {

		throw new TypeError( 'Asset URI mount ID contains unsupported characters' );

	}

	const rawRelativePath = rest.slice( slash + 1 );
	if ( ! rawRelativePath || rawRelativePath.startsWith( '/' ) || rawRelativePath.endsWith( '/' ) ||
		rawRelativePath.includes( '//' ) || rawRelativePath.includes( ':' ) ) {

		throw new TypeError( 'Asset URI must include a safe relative path' );

	}

	const rawSegments = rawRelativePath.split( '/' );
	const decodedSegments = rawSegments.map( strictDecodeSegment );
	const decodedTwice = decodedSegments.map( strictDecodeSegment );
	if ( decodedSegments.some( ( segment ) => segment === '.' || segment === '..' ) ||
		decodedTwice.some( ( segment ) => segment === '.' || segment === '..' ) ) {

		throw new TypeError( 'Asset URI must not contain dot path segments' );

	}

	return `${prefix}${rawMountId.toLowerCase()}/${rawRelativePath}`;

}

/**
		* Resolves a relative or HTTP(S) asset URL against the current browser page.
		* @param {string} value - Relative or absolute asset URL.
		* @returns {string} Canonical HTTP(S) URL, or a validated relative URL outside a browser page.
		* @throws {TypeError} When the value is not a portable HTTP(S) asset URL.
		*/
export function resolveHttpAssetUrl( value ) {

	const requested = String( value ?? '' );
	if ( ! requested || requested.includes( '\0' ) || requested.includes( '\\' ) ) {

		throw new TypeError( 'Asset URI must be a relative or HTTP(S) URL' );

	}

	const rawPath = requested.split( /[?#]/, 1 )[ 0 ];
	let decodedPath = rawPath;
	try {

		decodedPath = rawPath.split( '/' ).map( ( segment ) => decodeURIComponent( segment ) ).join( '/' );

	} catch {

		throw new TypeError( 'Asset URI contains invalid percent encoding' );

	}

	if ( decodedPath.split( '/' ).includes( '..' ) || /\0/.test( decodedPath ) ) {

		throw new TypeError( 'Asset URI must not traverse parent directories' );

	}

	let resolved;
	const base = browserBaseUrl();
	if ( ! base && ! /^[A-Za-z][A-Za-z0-9+.-]*:/.test( requested ) ) return requested;
	try {

		resolved = base ? new URL( requested, base ) : new URL( requested );

	} catch {

		throw new TypeError( 'Asset URI must be relative to an HTTP(S) page or an absolute HTTP(S) URL' );

	}

	if ( resolved.protocol !== 'http:' && resolved.protocol !== 'https:' ) {

		throw new TypeError( 'Asset URI must use HTTP or HTTPS' );

	}

	return resolved.href;

}

/**
		* Resolves a relative, HTTP(S), or canonical casimir-asset:// URI.
		* @param {string} value - Relative, HTTP(S), or public virtual-mount asset URI.
		* @returns {string} Canonical URI safe for native GPU routing.
		* @throws {TypeError} When the URI uses an unsupported or unsafe contract.
		*/
export function resolveAssetUrl( value ) {

	const requested = String( value ?? '' );
	return requested.startsWith( 'casimir-asset://' ) ?
		resolveVirtualAssetUrl( requested ) : resolveHttpAssetUrl( requested );

}

/**
		* Validates a safe single-segment hardware recorder output filename.
		* @param {RecorderNameOptions} descriptor - Recorder options containing a fileName, outputPath, or outputUri filename.
		* @returns {string} Safe MP4 or MKV filename.
		* @throws {TypeError} When the value contains a path or an unsupported suffix.
		*/
export function normalizeExportFileName( descriptor ) {

	const fileName = String( descriptor.fileName ?? descriptor.outputPath ?? descriptor.outputUri ?? '' );
	if ( ! /^[A-Za-z0-9._-]+\.(?:mp4|mkv)$/i.test( fileName ) || fileName.includes( '..' ) ) {

		throw new TypeError( 'Hardware recorder fileName must be one safe .mp4 or .mkv filename' );

	}

	return fileName;

}
/**
		* Recorder output-name options accepted by the GPU facade.
		* @typedef {{ fileName?: string, outputPath?: string, outputUri?: string }} RecorderNameOptions
		*/

