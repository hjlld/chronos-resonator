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

const textureFormatNames = Object.freeze( [
	'rgba8unorm',
	'rgba16float',
	'r32float',
	'rg16float',
	'bgra8unorm',
	'r32uint',
	'rg32uint',
	'r8uint',
	'depth32float',
	'bc6h-uf16',
	'bc7-unorm',
	'bc1-unorm',
	'bc1-unorm-srgb',
	'bc3-unorm',
	'bc3-unorm-srgb',
	'bc4-unorm',
	'bc5-unorm',
	'bc7-unorm-srgb',
	'bc2-unorm',
	'bc2-unorm-srgb',
	'bc6h-sf16',
	'rgba8unorm-srgb',
	'depth32float-stencil8',
	'rgba32float',
	'rg32float',
] );

const textureFormatAliases = Object.freeze( {
	rgba8unorm: 'rgba8unorm',
	rgba8unormsrgb: 'rgba8unorm-srgb',
	rgba16float: 'rgba16float',
	rgba32float: 'rgba32float',
	rg32float: 'rg32float',
	r32float: 'r32float',
	rg16float: 'rg16float',
	bgra8unorm: 'bgra8unorm',
	r32uint: 'r32uint',
	rg32uint: 'rg32uint',
	r8uint: 'r8uint',
	d32float: 'depth32float',
	depth32float: 'depth32float',
	depth32floatstencil8: 'depth32float-stencil8',
	d32floats8uint: 'depth32float-stencil8',
	d32floats8x24uint: 'depth32float-stencil8',
	bc1unorm: 'bc1-unorm',
	bc1unormsrgb: 'bc1-unorm-srgb',
	bc2unorm: 'bc2-unorm',
	bc2unormsrgb: 'bc2-unorm-srgb',
	bc3unorm: 'bc3-unorm',
	bc3unormsrgb: 'bc3-unorm-srgb',
	bc4unorm: 'bc4-unorm',
	bc5unorm: 'bc5-unorm',
	bc6huf16: 'bc6h-uf16',
	bc6hsf16: 'bc6h-sf16',
	bc7unorm: 'bc7-unorm',
	bc7unormsrgb: 'bc7-unorm-srgb',
	none: 'none',
	invalid: 'invalid',
} );

const textureFormatKeys = Object.freeze(
	textureFormatNames.map( ( name ) => name.replace( /[_\s-]/g, '' ) ),
);

function textureFormatKey( value ) {

	return String( value ?? '' ).toLowerCase().replace( /[_\s-]/g, '' );

}

/**
	* Normalizes texture format aliases without changing numeric enum values.
	* The canonical names are shared by device, resource, and transient APIs.
	* @param {string|number} value - Texture format name or numeric enum.
	* @returns {string|number} Canonical format name or the original enum.
	*/
export function normalizeTextureFormat( value ) {

	if ( typeof value === 'number' && Number.isFinite( value ) ) return value;
	const format = textureFormatKey( value );
	if ( textureFormatAliases[ format ] !== undefined ) return textureFormatAliases[ format ];
	return value;

}

/**
	* Converts a texture format enum or string alias to its canonical native name.
	* @param {string|number} value - Texture format name or numeric enum.
	* @returns {string} Canonical format name, or `invalid` when unrecognized.
	*/
export function textureFormatName( value ) {

	if ( typeof value === 'number' ) {

		if ( Number.isInteger( value ) && value >= 0 && value < textureFormatNames.length ) {

			return textureFormatNames[ value ];

		}

		return 'invalid';

	}

	const alias = textureFormatAliases[ textureFormatKey( value ) ];
	return alias === 'none' ? 'invalid' : alias ?? 'invalid';

}

/**
	* Converts a texture format name, alias, or numeric enum to GpuTextureFormat.
	* @param {string|number} value - Texture format name or numeric enum.
	* @returns {number} GpuTextureFormat value, or 0xffffffff when unrecognized.
	*/
export function textureFormatEnum( value ) {

	if ( typeof value === 'number' ) {

		if ( Number.isInteger( value ) &&
			( ( value >= 0 && value < textureFormatNames.length ) || value === 0xFFFFFFFF ) ) {

			return value;

		}

		return 0xFFFFFFFF;

	}

	const name = textureFormatName( value );
	const index = textureFormatKeys.indexOf( textureFormatKey( name ) );
	return index >= 0 ? index : 0xFFFFFFFF;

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

