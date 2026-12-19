import { UnsupportedBackendError } from './errors.mjs';

/** MetalFX upscaler for Apple graphics backends that expose the MetalFX capability. */
export class MetalFX {

	/**
		* Creates a MetalFX pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/vendor/MetalFX').MetalFX>[0]} [options] - Identifier, name, device, and enabled state.
		*/
	constructor( options = {} ) {

		this.type = 'MetalFX'; this.id = options.id || 'MetalFX'; this.name = options.name || this.id;
		this.enabled = options.enabled !== false; this.device = options.device || null;
		this.renderer = null; this.needsGBuffer = false;

	}
	/**
		* Tests whether a device exposes MetalFX.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/MetalFX').MetalFX.isSupported>[0]} device - Graphics device.
		* @returns {boolean} Whether the Metal backend supports MetalFX.
		*/
	static isSupported( device ) {

		return device?.backend === 'metal' && device?.getAdapterInfo?.()?.features?.metalFX === true;

	}
	_assert( device = this.device || this.renderer?.device ) {

		if ( ! MetalFX.isSupported( device ) ) {

			throw new UnsupportedBackendError( 'MetalFX', device?.backend || 'unknown', 'metal' );

		}

	}
	/**
		* Attaches the pass to a renderer.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/MetalFX').MetalFX["attach"]>[0]} renderer - Active renderer.
		* @returns {this} This pass.
		*/
	attach( renderer ) {

		this.renderer = renderer; this.device = renderer?.device || this.device; return this;

	}
	/**
		* Validates MetalFX support.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/MetalFX').MetalFX["compile"]>[0]} [device] - Graphics device.
		* @throws {Error} When MetalFX is unavailable.
		*/
	compile( device = this.device ) {

		this._assert( device );

	}
	/**
		* Records MetalFX through the active render context.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/MetalFX').MetalFX["record"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/MetalFX').MetalFX["record"]>[1]} context - Render context with an optional native execution callback.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/vendor/MetalFX').MetalFX["record"]>} Result from the MetalFX execution callback.
		* @throws {Error} When the backend or binding is unavailable.
		*/
	record( encoder, context ) {

		this.renderer = context.renderer || this.renderer;
		this._assert( this.renderer?.device || this.device );
		if ( typeof context.runMetalFX === 'function' ) return context.runMetalFX( encoder );
		throw new UnsupportedBackendError( 'MetalFX', 'metal without a native MetalFX execution binding', 'metal' );

	}
	/** Disables the pass and clears renderer state. */
	dispose() {

		this.enabled = false; this.renderer = null;

	}

}
