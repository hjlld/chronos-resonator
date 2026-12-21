function numberOr( value, fallback = 0 ) {

	const number = Number( value );
	return Number.isFinite( number ) ? number : fallback;

}

function safeCall( owner, name, fallback ) {

	try {

		return typeof owner?.[ name ] === 'function' ? owner[ name ]() : fallback;

	} catch {

		return fallback;

	}

}


export function jsonSnapshot( value, seen = new WeakSet() ) {

	if ( value === null || typeof value === 'string' || typeof value === 'boolean' ) {

		return value;

	}

	if ( typeof value === 'number' ) return Number.isFinite( value ) ? value : null;
	if ( typeof value === 'bigint' ) return String( value );
	if ( typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol' ) {

		return null;

	}

	if ( typeof value !== 'object' ) return String( value );
	if ( seen.has( value ) ) return '[Circular]';
	seen.add( value );
	if ( ArrayBuffer.isView( value ) ) return Array.from( value, ( entry ) => jsonSnapshot( entry, seen ) );
	if ( Array.isArray( value ) ) return value.map( ( entry ) => jsonSnapshot( entry, seen ) );
	const output = {};
	for ( const key of Object.keys( value ) ) {

		const entry = value[ key ];
		if ( typeof entry !== 'function' && typeof entry !== 'symbol' ) {

			output[ key ] = jsonSnapshot( entry, seen );

		}

	}

	return output;

}

function deepFreeze( value ) {

	if ( ! value || typeof value !== 'object' || Object.isFrozen( value ) ) return value;
	for ( const key of Object.keys( value ) ) deepFreeze( value[ key ] );
	return Object.freeze( value );

}

function normalizedPasses( graph ) {

	const inspection = safeCall( graph, 'inspect', null ) || {};
	return ( inspection.passes || [] ).map( ( pass ) => {

		const executed = pass.executed === true;
		const enabled = pass.enabled !== false;
		const skippedReason = pass.skippedReason ??
		( enabled ? ( executed ? null : 'not-executed' ) : 'disabled' );
		return {
			id: String( pass.id ?? pass.name ?? '' ),
			name: String( pass.name ?? pass.id ?? '' ),
			kind: String( pass.kind ?? 'Raster' ),
			enabled,
			executed,
			asyncCompute: pass.asyncCompute === true,
			fenceValue: Number.isSafeInteger( pass.fenceValue ) ? pass.fenceValue : null,
			inputs: jsonSnapshot( pass.inputs || [] ),
			outputs: jsonSnapshot( pass.outputs || [] ),
			dependencies: ( pass.dependencies || [] ).map( String ),
			gpuTimeMs: Number.isFinite( pass.gpuTimeMs ) ? pass.gpuTimeMs : null,
			timing: jsonSnapshot( pass.timing ?? null ),
			degradedReason: pass.degradedReason == null ? null : String( pass.degradedReason ),
			skippedReason: skippedReason == null ? null : String( skippedReason ),
		};

	} );

}

function normalizedTransients( graph ) {

	const inspection = safeCall( graph, 'inspect', null ) || {};
	return ( inspection.transients || [] ).map( ( entry ) => ( {
		key: String( entry.key ?? '' ),
		handle: numberOr( entry.handle ),
		width: numberOr( entry.width ),
		height: numberOr( entry.height ),
		format: String( entry.format ?? '' ),
		firstPass: entry.firstPass == null ? null : String( entry.firstPass ),
		lastPass: entry.lastPass == null ? null : String( entry.lastPass ),
	} ) );

}

function descriptorSnapshot( renderer, adapter ) {

	const limits = adapter?.limits || {};
	const cacheInfo = renderer.cache?.info || {};
	return {
		activeResourceCount: numberOr( adapter?.activeResourceCount ),
		maxSrvDescriptors: numberOr( limits.maxSrvDescriptors ),
		maxUavDescriptors: numberOr( limits.maxUavDescriptors ),
		cachedTextures: numberOr( cacheInfo.textures ),
		cachedGeometries: numberOr( cacheInfo.geometries ),
	};

}


export function inspectRenderGraph( renderer ) {

	const device = renderer.device;
	const adapter = safeCall( device, 'getAdapterInfo', {} ) || {};
	const vendorInfo = adapter.vendor || {};
	const physical = Array.isArray( renderer._physicalSize )
		? renderer._physicalSize : [ renderer.viewport?.width || 0, renderer.viewport?.height || 0 ];
	const passScopedEntry = renderer._shadingRate ? null :
		( renderer.renderGraph?.passes || [] ).find( ( entry ) =>
			entry.enabled !== false && entry.pass?.enabled !== false && entry.vrs );
	const shadingRate = renderer._shadingRate || passScopedEntry?.vrs || null;
	const snapshot = {
		schemaVersion: '2.0.0',
		frame: numberOr( renderer.renderGraph?.frame ),
		renderSize: [
			numberOr( renderer.renderWidth, numberOr( renderer.viewport?.width ) ),
			numberOr( renderer.renderHeight, numberOr( renderer.viewport?.height ) ),
		],
		displaySize: [ numberOr( physical[ 0 ] ), numberOr( physical[ 1 ] ) ],
		renderScale: numberOr( renderer.renderScale, 1 ),
		gBufferActive: Boolean( renderer._needsGBuffer?.() ),
		vrs: {
			enabled: Boolean( shadingRate ),
			baseRate: shadingRate?.baseRate == null ? null : String( shadingRate.baseRate ),
			combiner: shadingRate?.combiner == null ? null : String( shadingRate.combiner ),
			tileSize: numberOr( adapter?.limits?.shadingRateImageTileSize ),
			passScoped: ! renderer._shadingRate && Boolean( passScopedEntry ),
		},
		descriptors: descriptorSnapshot( renderer, adapter ),
		memory: jsonSnapshot( safeCall( device, 'getMemoryStats', {} ) || {} ),
		vendor: {
			dlssSrEvaluated: vendorInfo.dlssSrEvaluated === true,
			dlssRrEvaluated: vendorInfo.dlssRrEvaluated === true,
			fsr3Evaluated: vendorInfo.fsr3Evaluated === true,
			fsr3FgEvaluated: vendorInfo.fsr3FgEvaluated === true,
			dlssgEvaluated: vendorInfo.dlssgEvaluated === true,
			reflexMode: numberOr( vendorInfo.reflexMode ),
		},
		passes: normalizedPasses( renderer.renderGraph ),
		transients: normalizedTransients( renderer.renderGraph ),
		lastError: jsonSnapshot( safeCall( device, 'getLastError', {} ) || {} ),
	};
	return deepFreeze( jsonSnapshot( snapshot ) );

}
