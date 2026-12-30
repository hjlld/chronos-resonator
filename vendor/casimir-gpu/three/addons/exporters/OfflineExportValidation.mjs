import { resolveAssetUrl } from '@casimir-gpu/gpu';

/**
		* Default recording frame rate.
		* @type {number}
		*/
export const DEFAULT_FPS = 60;
/**
		* Default number of frames rendered before recording.
		* @type {number}
		*/
export const DEFAULT_WARMUP_FRAMES = 12;
/**
		* Default recording codec.
		* @type {string}
		*/
export const DEFAULT_CODEC = 'hevc-10bit';
/**
		* Maximum audio tracks accepted by one export.
		* @type {number}
		*/
export const MAX_AUDIO_TRACKS = 8;
/**
		* Maximum native-operation wait in milliseconds.
		* @type {number}
		*/
export const MAX_WAIT_MS = 30000;
const CODECS = new Map( [
	[ 'h264', 'h264' ], [ 'hevc', 'hevc' ],
	[ 'hevc10', 'hevc-10bit' ], [ 'hevc-10bit', 'hevc-10bit' ],
	[ 'hdr10', 'hevc-10bit' ],
	[ 'av1', 'av1' ], [ 'av1-10', 'av1-10' ],
] );

/**
		* Returns a monotonic timestamp in milliseconds.
		* @returns {number} Current high-resolution time.
		*/
export function nowMs() {

	return globalThis.performance?.now?.() ??
		Number( globalThis.process?.hrtime?.bigint?.() / 1000000n );

}

/**
		* Waits for a duration.
		* @param {number} milliseconds - Delay in milliseconds.
		* @returns {Promise<void>} Promise resolved after the delay.
		*/
export function delay( milliseconds ) {

	return new Promise( ( resolve ) => setTimeout( resolve, milliseconds ) );

}


export function positiveInteger( value, fallback, label ) {

	const number = Number( value ?? fallback );
	if ( ! Number.isSafeInteger( number ) || number <= 0 ) {

		throw new TypeError( `${label} must be a positive integer` );

	}

	return number;

}


export function nonNegativeInteger( value, fallback, label ) {

	const number = Number( value ?? fallback );
	if ( ! Number.isSafeInteger( number ) || number < 0 ) {

		throw new TypeError( `${label} must be a non-negative integer` );

	}

	return number;

}


export function positiveNumber( value, fallback, label ) {

	const number = Number( value ?? fallback );
	if ( ! Number.isFinite( number ) || number <= 0 ) {

		throw new TypeError( `${label} must be a positive finite number` );

	}

	return number;

}

/**
		* Resolves a supported recording codec.
		* @param {string} [value] - Requested codec name.
		* @returns {string} Canonical codec name.
		* @throws {TypeError} When the codec is unsupported.
		*/
export function normalizeCodec( value ) {

	const codec = CODECS.get( String( value ?? DEFAULT_CODEC ).toLowerCase() );
	if ( ! codec ) throw new TypeError( `Unsupported codec: ${value}` );
	return codec;

}

/**
		* Validates a single-segment recording filename.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/exporters/OfflineExportValidation').normalizeExportFileName>[0]} options - Export options containing a filename.
		* @returns {string} Safe MP4 or MKV filename.
		* @throws {TypeError} When the filename contains a path or an unsafe suffix.
		*/
export function normalizeExportFileName( options = {} ) {

	const fileName = String( options.fileName ?? options.outputPath ?? '' );
	if ( ! /^[A-Za-z0-9._-]+\.(?:mp4|mkv)$/i.test( fileName ) || fileName.includes( '..' ) ) {

		throw new TypeError( 'fileName must be one safe .mp4 or .mkv filename without a path' );

	}

	return fileName;

}

/**
		* Compatibility alias for `normalizeExportFileName`.
		* @param {string} value - Safe single-segment recording filename.
		* @returns {string} Safe MP4 or MKV filename.
		* @throws {TypeError} When the value contains a path or an unsupported suffix.
		*/
export function normalizeOutputUri( value ) {

	return normalizeExportFileName( { fileName: value } );

}

function normalizeAudioUri( value, label ) {

	const requested = String( value ?? '' );
	if ( ! requested || requested.includes( '\0' ) || requested.includes( '\\' ) ) {

		throw new TypeError( `${label} must be a relative or HTTP(S) audio URL` );

	}

	if ( requested.startsWith( 'casimir-asset://' ) ) {

		let resolved;
		try {

			resolved = resolveAssetUrl( requested );

		} catch {

			throw new TypeError( `${label} must be a canonical casimir-asset:// WAV or MP3 URI` );

		}

		if ( ! /\.(?:wav|mp3)$/i.test( resolved ) ) {

			throw new TypeError( `${label} must end in .wav or .mp3` );

		}

		return resolved;

	}

	const pathOnly = requested.split( /[?#]/, 1 )[ 0 ];
	let segments;
	try {

		segments = pathOnly.split( '/' ).map( ( segment ) => decodeURIComponent( segment ) );

	} catch {

		throw new TypeError( `${label} contains invalid percent encoding` );

	}

	if ( segments.includes( '..' ) || segments.some( ( segment ) => segment.includes( '\0' ) ) ) {

		throw new TypeError( `${label} must not traverse parent directories` );

	}

	const isAbsolute = /^[A-Za-z][A-Za-z0-9+.-]*:/.test( requested );
	const base = globalThis.document?.baseURI;
	let parsed;
	try {

		parsed = new URL( requested, base || ( isAbsolute ? undefined : 'https://casimir.invalid/' ) );

	} catch {

		throw new TypeError( `${label} must be a relative or HTTP(S) audio URL` );

	}

	if ( parsed.protocol !== 'http:' && parsed.protocol !== 'https:' ) {

		throw new TypeError( `${label} must use HTTP or HTTPS` );

	}

	if ( ! /\.(?:wav|mp3)$/i.test( parsed.pathname ) ) {

		throw new TypeError( `${label} must end in .wav or .mp3` );

	}

	return base || isAbsolute ? parsed.href : requested;

}

function encodePcmWavDataUri( pcm, sampleRate ) {

	let channels;
	let rate = Number( sampleRate ) || 48000;
	if ( pcm && typeof pcm.getChannelData === 'function' && Number( pcm.numberOfChannels ) > 0 ) {

		rate = Number( pcm.sampleRate ) || rate;
		channels = Array.from( { length: Math.min( 2, Math.trunc( pcm.numberOfChannels ) ) }, ( _, ch ) => pcm.getChannelData( ch ) );

	} else if ( Array.isArray( pcm ) && pcm.length > 0 && pcm[ 0 ] instanceof Float32Array ) {

		channels = pcm.slice( 0, 2 );

	} else if ( pcm instanceof Float32Array ) {

		channels = [ pcm ];

	} else {

		throw new TypeError( 'audio track pcm must be a Float32Array, Float32Array[], or AudioBuffer' );

	}

	const numChannels = channels.length;
	const frameCount = channels[ 0 ].length;
	const sr = Math.max( 8000, Math.min( 192000, Math.trunc( rate ) ) );
	const dataBytes = frameCount * numChannels * 2;
	const wav = new Uint8Array( 44 + dataBytes );
	const dv = new DataView( wav.buffer );
	const str = ( o, s ) => { for ( let i = 0; i < s.length; i ++ ) wav[ o + i ] = s.charCodeAt( i ); };
	str( 0, 'RIFF' ); dv.setUint32( 4, 36 + dataBytes, true );
	str( 8, 'WAVE' ); str( 12, 'fmt ' ); dv.setUint32( 16, 16, true );
	dv.setUint16( 20, 1, true ); dv.setUint16( 22, numChannels, true );
	dv.setUint32( 24, sr, true ); dv.setUint32( 28, sr * numChannels * 2, true );
	dv.setUint16( 32, numChannels * 2, true ); dv.setUint16( 34, 16, true );
	str( 36, 'data' ); dv.setUint32( 40, dataBytes, true );
	let pos = 44;
	for ( let i = 0; i < frameCount; i ++ ) {

		for ( let c = 0; c < numChannels; c ++ ) {

			const sample = Math.max( - 1, Math.min( 1, channels[ c ][ i ] || 0 ) );
			dv.setInt16( pos, sample < 0 ? Math.round( sample * 32768 ) : Math.round( sample * 32767 ), true );
			pos += 2;

		}

	}

	let b64;
	if ( typeof Buffer === 'function' ) {

		b64 = Buffer.from( wav.buffer, wav.byteOffset, wav.byteLength ).toString( 'base64' );

	} else {

		let bin = '';
		for ( let i = 0; i < wav.byteLength; i ++ ) bin += String.fromCharCode( wav[ i ] );
		b64 = btoa( bin );

	}

	return `data:audio/wav;base64,${b64}`;

}

/**
		* Normalizes recorder audio-track descriptions.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/exporters/OfflineExportValidation').normalizeAudioTracks>[0]} [value] - Audio track inputs.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/exporters/OfflineExportValidation').normalizeAudioTracks>} Validated track descriptions.
		* @throws {TypeError} When a track is malformed.
		*/
export function normalizeAudioTracks( value ) {

	if ( value == null ) return Object.freeze( [] );
	if ( ! Array.isArray( value ) || value.length > MAX_AUDIO_TRACKS ) {

		throw new TypeError( `audioTracks must be an array of at most ${
			MAX_AUDIO_TRACKS} tracks` );

	}

	return Object.freeze( value.map( ( track, index ) => {

		if ( ! track || typeof track !== 'object' ) {

			throw new TypeError( `audioTracks[${index}] must be an object` );

		}

		const assetUri = track.pcm !== undefined
			? encodePcmWavDataUri( track.pcm, track.sampleRate )
			: normalizeAudioUri( track.assetUri ?? track.uri, `audioTracks[${index}].uri` );
		const startSec = Number( track.startSec ?? 0 );
		const volume = Number( track.volume ?? 1 );
		if ( ! Number.isFinite( startSec ) || startSec < 0 ) {

			throw new TypeError( `audioTracks[${index}].startSec must be non-negative` );

		}

		if ( ! Number.isFinite( volume ) || volume < 0 || volume > 4 ) {

			throw new TypeError( `audioTracks[${index}].volume must be in [0, 4]` );

		}

		return Object.freeze( {
			assetUri, startSec, volume, loop: track.loop === true,
		} );

	} ) );

}


export function emptyStats() {

	return Object.freeze( {
		backend: 'unavailable', zeroCopyInput: false, cpuPixelReadback: false,
		encodedFrames: 0, droppedFrames: 0, audioTrackCount: 0,
		avgEncodeMs: 0, codec: '', hdr10Bit: false,
	} );

}

/**
		* Copies the projection matrices needed for deterministic recording.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/exporters/OfflineExportValidation').copyProjection>[0]} camera - Source camera.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/exporters/OfflineExportValidation').copyProjection>} Projection snapshot.
		*/
export function copyProjection( camera ) {

	const elements = camera?.projectionMatrix?.elements;
	if ( ! elements || typeof elements.length !== 'number' ) return null;
	return Array.from( elements, ( value ) => Number( value ) );

}


export function pumpDevice( device ) {

	try {

		device?.pumpFrame?.();

	} catch {
		// A later poll of framesExecuted/getLastError reports the real failure.
	}

}


export function framesExecuted( device ) {

	const value = Number( device?.getAdapterInfo?.()?.framesExecuted );
	if ( ! Number.isFinite( value ) ) {

		throw new Error( 'Native adapter info does not expose framesExecuted' );

	}

	return value;

}


export async function waitForNativeFrame( device, previous, label,
	timeoutMs = MAX_WAIT_MS ) {

	const deadline = nowMs() + timeoutMs;
	await delay( 16 );
	while ( nowMs() < deadline ) {

		const executed = Number( device?.getAdapterInfo?.()?.framesExecuted );
		if ( Number.isFinite( executed ) && executed > previous ) return executed;
		await delay( 1 );

	}

	throw new Error( `${label} did not advance the native GPU frame sequence` );

}


export function gpuErrorSequence( device ) {

	return Number( device?.getLastError?.()?.seq ) || 0;

}


export function throwOnNewGpuError( device, previousSequence, label ) {

	const error = device?.getLastError?.() ?? {};
	if ( Number( error.seq || 0 ) > Number( previousSequence || 0 ) ) {

		throw Object.assign( new Error( `${label}: ${error.message || error.code ||
		`GPU error sequence ${error.seq}`}` ), { fatal: true } );

	}

	return error;

}


export async function pollExporter( exporter, check, label, timeoutMs = MAX_WAIT_MS ) {

	const deadline = nowMs() + timeoutMs;
	let lastError = null;
	while ( nowMs() < deadline ) {

		try {

			const result = await check();
			if ( result ) return result;

		} catch ( error ) {

			if ( error?.fatal === true ) throw error;
			lastError = error;

		}

		if ( typeof exporter._pumpHardwareFrame === 'function' ) exporter._pumpHardwareFrame();
		else pumpDevice( exporter._gpu );
		await delay( 1 );

	}

	throw lastError ?? new Error( `${label} timed out` );

}


export async function refreshRecorderStats( exporter ) {

	if ( exporter._recorder ) {

		const stats = exporter._recorder.getStats?.();
		if ( stats && typeof stats === 'object' ) {

			exporter._recorderStats = Object.freeze( { ...stats } );

		}

	}

	return exporter._recorderStats;

}


export function recorderReady( stats ) {

	return !! stats && stats.valid !== false && Boolean( stats.backend ) &&
		stats.backend !== 'unavailable';

}


export function audioLeasesReady( exporter, stats ) {

	const reported = stats.valid === undefined
		? exporter._recorder?.audioTrackCount
		: stats.audioTrackCount;
	return Number( reported ?? 0 ) >= exporter.audioTrackCount;

}


export function ensureRecordResolution( renderer ) {

	if ( ! ( Number( renderer.renderScale ) < 1 ) ) return false;
	const upscaler = ( renderer.renderGraph?.passes ?? [] ).some( ( entry ) => {

		const pass = entry.pass ?? entry;
		return entry.enabled !== false && pass.enabled !== false &&
		( pass.isUpscalerPass === true ||
		pass.type === 'DLSS' || pass.type === 'FSR3' || pass.type === 'MetalFX' );

	} );
	if ( upscaler ) return false;
	renderer.setRenderScale?.( 1 );
	return true;

}
