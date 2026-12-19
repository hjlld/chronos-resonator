let boundRenderer = null;
let published = {};
let revision = 0;

/** @typedef {{ getGraphicsSettings?: () => import('@casimir-gpu/sdk').RuntimeHealth['settings'] }} RuntimeHost */

function snapshot( value, seen = new WeakSet() ) {

	if ( value === null || [ 'string', 'boolean' ].includes( typeof value ) ) return value;
	if ( typeof value === 'number' ) return Number.isFinite( value ) ? value : null;
	if ( typeof value !== 'object' ) return null;
	if ( seen.has( value ) ) return '[Circular]';
	seen.add( value );
	if ( Array.isArray( value ) ) return value.map( ( entry ) => snapshot( entry, seen ) );
	const result = {};
	for ( const [ key, entry ] of Object.entries( value ) ) {

		if ( typeof entry !== 'function' && typeof entry !== 'symbol' ) {

			result[ key ] = snapshot( entry, seen );

		}

	}

	return result;

}

function freeze( value ) {

	if ( ! value || typeof value !== 'object' || Object.isFrozen( value ) ) return value;
	for ( const entry of Object.values( value ) ) freeze( entry );
	return Object.freeze( value );

}

function inspectRenderer( renderer ) {

	try {

		return typeof renderer?.inspectRenderGraph === 'function'
			? snapshot( renderer.inspectRenderGraph() ) : null;

	} catch ( error ) {

		return { error: String( error?.message || error ) };

	}

}

function hostSnapshot( host ) {

	let settings = null;
	try {

		if ( typeof host?.getGraphicsSettings === 'function' ) {

			settings = snapshot( host.getGraphicsSettings() );

		}

	} catch {

		settings = null;

	}

	return settings;

}

function build( host ) {

	const renderGraph = inspectRenderer( boundRenderer );
	const health = {
		schemaVersion: '2.0.0',
		version: '0.20261219.1',
		native: host !== null,
		revision,
		renderGraph,
		settings: published.settings === undefined ? hostSnapshot( host ) : snapshot( published.settings ),
		activePasses: renderGraph?.passes?.filter( ( pass ) => pass.executed ).map( ( pass ) => pass.id ) || [],
		vendorStatus: renderGraph?.vendor || null,
	};
	for ( const [ key, value ] of Object.entries( published ) ) {

		if ( key !== 'settings' && key !== 'renderGraph' ) health[ key ] = snapshot( value );

	}

	return freeze( snapshot( health ) );

}

function publishGlobal( health ) {

	globalThis.__casimirRuntimeHealth = health;
	return health;

}

/**
		* Publishes immutable runtime health metadata and an optional bound renderer.
		* @param {import('@casimir-gpu/sdk').RuntimeHealthInput} [input] - Health fields and optional renderer.
		* @param {RuntimeHost | null} [host=null] - Native host bridge.
		* @returns {import('@casimir-gpu/sdk').RuntimeHealth} Frozen runtime-health snapshot.
		* @throws {TypeError} When input is not an object.
		*/
export function publishRuntimeHealth( input = {}, host = null ) {

	if ( ! input || typeof input !== 'object' || Array.isArray( input ) ) {

		throw new TypeError( 'publishRuntimeHealth requires a descriptor object' );

	}

	if ( Object.prototype.hasOwnProperty.call( input, 'renderer' ) ) {

		boundRenderer = input.renderer || null;

	}

	const metadata = { ...input };
	delete metadata.renderer;
	published = { ...published, ...metadata };
	revision ++;
	return publishGlobal( build( host ) );

}

/**
		* Builds and publishes a fresh runtime-health snapshot.
		* @param {RuntimeHost | null} [host=null] - Native host bridge.
		* @returns {import('@casimir-gpu/sdk').RuntimeHealth} Frozen runtime-health snapshot.
		*/
export function getRuntimeHealth( host = null ) {

	return publishGlobal( build( host ) );

}
