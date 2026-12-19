/** Error raised when a feature requires a different graphics backend. */
export class UnsupportedBackendError extends Error {

	/**
		* Creates the error.
		* @param {string} feature - Unavailable feature.
		* @param {string} backend - Active backend.
		* @param {string} [expected='metal'] - Required backend.
		*/
	constructor( feature, backend, expected = 'metal' ) {

		super( `${feature} is unavailable on the ${backend || 'unknown'} backend; ${expected} hardware support is required` );
		this.name = 'UnsupportedBackendError';
		this.code = 'UNSUPPORTED_BACKEND';
		this.feature = feature;
		this.backend = backend || 'unknown';

	}

}

/** Error raised when the active adapter lacks a required capability. */
export class UnsupportedCapabilityError extends Error {

	/**
		* Creates the error.
		* @param {string} feature - Unavailable feature.
		* @param {string} [reason] - Capability diagnostic.
		*/
	constructor( feature, reason = 'The GPU did not report this capability' ) {

		super( `${feature} is not supported: ${reason}` );
		this.name = 'UnsupportedCapabilityError';
		this.code = 'UNSUPPORTED_CAPABILITY';
		this.feature = feature;
		this.reason = reason;

	}

}

/** Error raised when an effect lacks required G-buffer guides. */
export class MissingGuideBufferError extends Error {

	/**
		* Creates the error.
		* @param {string} feature - Effect name.
		* @param {string[]} [missing] - Missing guide names.
		*/
	constructor( feature, missing = [] ) {

		super( `${feature} requires G-Buffer guides: ${missing.join( ', ' ) || 'unavailable'}` );
		this.name = 'MissingGuideBufferError';
		this.code = 'MISSING_GBUFFER_GUIDE';
		this.feature = feature;
		this.missing = [ ...missing ];

	}

}
