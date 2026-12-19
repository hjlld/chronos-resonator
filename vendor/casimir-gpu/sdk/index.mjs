globalThis.__casimirOpenSdkActive = true;

import { GRAPHICS_SETTINGS_KEYS } from './src/graphics-settings.mjs';
import {
	getRuntimeHealth as readRuntimeHealth,
	publishRuntimeHealth as writeRuntimeHealth,
} from './src/runtime-health.mjs';

function hostObject() {

	return globalThis.casimir && (
		globalThis.casimir.isNative === true ||
		globalThis.casimir.gpu?.isNative === true
	) ? globalThis.casimir : null;

}

/**
		* Reports whether the current JavaScript context exposes the native Casimir host.
		* @returns {boolean} True when the host identifies itself as Casimir.
		*/
export function isCasimirRuntime() {

	return hostObject() !== null;

}

export { GRAPHICS_SETTINGS_KEYS };

/**
		* Publishes renderer and graphics health to the Casimir host when it is available.
		* @param {import('@casimir-gpu/sdk').RuntimeHealthInput} [input] - Health fields to publish. Native host data is a safe no-op.
		* @returns {import('@casimir-gpu/sdk').RuntimeHealth} The published health object, or null outside Casimir.
		*/
export function publishRuntimeHealth( input = {} ) {

	return writeRuntimeHealth( input, hostObject() );

}

/**
		* Reads the latest runtime health published by the native host integration.
		* @returns {import('@casimir-gpu/sdk').RuntimeHealth} A health snapshot, or null when no native host is present.
		*/
export function getRuntimeHealth() {

	return readRuntimeHealth( hostObject() );

}

/**
		* Creates a frozen capability facade that is safe to use in standard browsers.
		* @returns {ReturnType<typeof import('@casimir-gpu/sdk').createClient>} A client exposing graphics settings, mounts, telemetry, and renderer binding.
		* @throws {TypeError} When bindRenderer receives an object without inspectRenderGraph().
		*/
export function createClient() {

	const host = hostObject();
	const native = host !== null;
	const graphics = Object.freeze( {
		get() {

			if ( ! native || typeof host.getGraphicsSettings !== 'function' ) return null;
			return host.getGraphicsSettings();

		},
		set( settings ) {

			if ( ! native || typeof host.setGraphicsSettings !== 'function' ) return false;
			if ( ! settings || typeof settings !== 'object' || Array.isArray( settings ) ) {

				throw new TypeError( 'Graphics settings must be an object' );

			}

			return !! host.setGraphicsSettings( settings );

		},
	} );
	const mounts = Object.freeze( {
		async list() {

			if ( ! native || typeof host.mounts?.list !== 'function' ) return [];
			return host.mounts.list();

		},
		async requestMount( mountId ) {

			if ( ! native || typeof host.mounts?.requestMount !== 'function' ) {

				return { ok: false, authorized: false };

			}

			return host.mounts.requestMount( String( mountId ) );

		},
	} );
	const telemetry = Object.freeze( {
		getStats() {

			if ( ! native || typeof host.getStats !== 'function' ) return null;
			return host.getStats();

		},
	} );
	const client = Object.freeze( {
		isNative: native,
		version: native && host.version ? String( host.version ) : null,
		capabilities: native && typeof host.getCapabilities === 'function'
			? host.getCapabilities()
			: native ? host.capabilities ?? null : null,
		graphics,
		mounts,
		telemetry,
		getStats: telemetry.getStats,
		bindRenderer( renderer ) {

			if ( ! renderer || typeof renderer.inspectRenderGraph !== 'function' ) {

				throw new TypeError( 'bindRenderer requires a renderer with inspectRenderGraph()' );

			}

			publishRuntimeHealth( { renderer } );
			return client;

		},
	} );
	return client;

}

export default createClient;
