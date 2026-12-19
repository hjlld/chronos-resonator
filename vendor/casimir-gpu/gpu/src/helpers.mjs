import { resolveAssetUrl } from './asset-contract.mjs';

/**
		* Reserved handle for the fallback canvas color target.
		* @type {number}
		*/
export const CANVAS_COLOR_FALLBACK = 0xFFFFFF01;
/**
		* Reserved handle for the fallback canvas depth target.
		* @type {number}
		*/
export const CANVAS_DEPTH_FALLBACK = 0xFFFFFF02;


export function getRawGpu() {

	if ( typeof globalThis === 'undefined' ) return null;
	const c = globalThis.casimir || globalThis.chromeUnlimited;
	return c && c.gpu ? c.gpu : null;

}


export function unwrap( res ) {

	if ( res && typeof res === 'object' && typeof res.handle === 'number' ) {

		return res.handle;

	}

	return typeof res === 'number' ? res : 0;

}

/**
		* Normalizes common depth and floating-point format aliases.
		* @param {string} value - Texture format name.
		* @returns {string} Canonical format name.
		*/
export function normalizeTextureFormat( value ) {

	const format = String( value ?? '' ).toLowerCase().replace( /[_\s-]/g, '' );
	if ( format === 'd32float' || format === 'depth32float' ) return 'depth32float';
	if ( format === 'd32floats8uint' || format === 'depth32floatstencil8' ) return 'depth32float-stencil8';
	if ( format === 'rgba32float' ) return 'rgba32float';
	if ( format === 'rg32float' ) return 'rg32float';
	return value;

}

/**
		* Converts stencil comparison names or numeric aliases to the API enum.
		* @param {string|number} value - Comparison value.
		* @param {string} [fallback='always'] - Value used when input is absent.
		* @returns {number} Stencil comparison value from 1 to 8.
		*/
export function normalizeStencilCompare( value, fallback = 'always' ) {

	if ( typeof value === 'number' && Number.isFinite( value ) ) {

		const numeric = Math.trunc( value );
		if ( numeric >= 1 && numeric <= 8 ) return numeric;
		if ( numeric >= 512 && numeric <= 519 ) return numeric - 511;

	}

	const names = {
		never: 1,
		less: 2,
		equal: 3,
		'less-equal': 4,
		lessequal: 4,
		greater: 5,
		'not-equal': 6,
		notequal: 6,
		'greater-equal': 7,
		greaterequal: 7,
		always: 8,
	};
	return names[ String( value ?? fallback ).toLowerCase() ] ?? 8;

}

/**
		* Converts stencil operation names or numeric aliases to the API enum.
		* @param {string|number} value - Operation value.
		* @param {string} [fallback='keep'] - Value used when input is absent.
		* @returns {number} Stencil operation value from 1 to 8.
		*/
export function normalizeStencilOp( value, fallback = 'keep' ) {

	if ( typeof value === 'number' && Number.isFinite( value ) ) {

		const numeric = Math.trunc( value );
		if ( numeric >= 1 && numeric <= 8 ) return numeric;
		const threeOps = {
			0: 2,
			7680: 1,
			7681: 3,
			7682: 4,
			7683: 5,
			5386: 6,
			34055: 7,
			34056: 8,
		};
		if ( threeOps[ numeric ] !== undefined ) return threeOps[ numeric ];

	}

	const names = {
		keep: 1,
		zero: 2,
		replace: 3,
		increment: 4,
		'increment-clamp': 4,
		decrement: 5,
		'decrement-clamp': 5,
		invert: 6,
		'increment-wrap': 7,
		'decrement-wrap': 8,
	};
	return names[ String( value ?? fallback ).toLowerCase() ] ?? 1;

}


export function makeResource( raw, kind, handle ) {

	let destroyed = false;
	return {
		get handle() {

			return handle;

		},
		get kind() {

			return kind;

		},
		destroy() {

			if ( destroyed || ! handle ) return false;
			destroyed = true;
			return raw ? !! raw.destroy( handle ) : false;

		},
	};

}


export function makeHardwareRecorder( raw, handle, fileName = '' ) {

	const resource = makeResource( raw, 'recorder', handle );
	let audioTrackCount = 0;
	return {
		...resource,
		get fileName() {

			return fileName;

		},
		get audioTrackCount() {

			return audioTrackCount;

		},
		addAudioTrack( desc = {} ) {

			if ( ! raw || typeof raw.addRecorderAudioTrack !== 'function' ||
			! resource.handle ) {

				return false;

			}

			const accepted = !! raw.addRecorderAudioTrack( resource.handle, {
				assetUri: resolveAssetUrl( desc.assetUri ?? desc.uri ),
				startSec: Number( desc.startSec ?? 0 ),
				volume: Number( desc.volume ?? 1 ),
				loop: desc.loop === true,
			} );
			if ( accepted ) audioTrackCount ++;
			return accepted;

		},
		recordTexture( texture, frameIndex = 0 ) {

			if ( ! raw || typeof raw.recordTexture !== 'function' || ! resource.handle ) {

				return false;

			}

			return !! raw.recordTexture(
				resource.handle, unwrap( texture ), frameIndex || 0,
			);

		},
		finish() {

			if ( ! raw || typeof raw.finishHardwareRecorder !== 'function' ||
			! resource.handle ) {

				return false;

			}

			return !! raw.finishHardwareRecorder( resource.handle );

		},
		getStats() {

			if ( ! raw || typeof raw.getRecorderStats !== 'function' ||
			! resource.handle ) {

				return {
					backend: 'unavailable',
					zeroCopyInput: false,
					cpuPixelReadback: false,
					encodedFrames: 0,
					droppedFrames: 0,
					avgEncodeMs: 0,
					codec: '',
					hdr10Bit: false,
				};

			}

			return raw.getRecorderStats( resource.handle );

		},
	};

}

