const MODES = Object.freeze( { off: 0, on: 1, boost: 2 } );
/** Reflex latency-control pass for supported NVIDIA graphics adapters. */
export class Reflex {

	/**
		* Creates a Reflex controller.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/vendor/Reflex').Reflex>[0]} [options] - Identifier, name, mode, and enabled state.
		*/
	constructor( options = {} ) {

		this.type = 'Reflex'; this.id = options.id || 'Reflex'; this.name = options.name || this.id;
		this.mode = options.mode || 'off'; this.renderer = null; this.enabled = options.enabled !== false;
		this.needsGBuffer = false; this.dependencies = options.dependencies || [ 'TransparentForwardPass' ];

	}
	/**
		* Tests adapter support for Reflex.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/Reflex').Reflex.isSupported>[0]} device - Graphics device.
		* @returns {boolean} Whether Reflex is available.
		*/
	static isSupported( device ) {

		return device?.getAdapterInfo?.()?.features?.reflex === true;

	}
	/**
		* Converts a Reflex mode name or number to its command value.
		* @param {string|number} mode - Off, on, boost, or 0 through 2.
		* @returns {number} Numeric mode.
		* @throws {RangeError} When the mode is invalid.
		*/
	static modeValue( mode ) {

		if ( typeof mode === 'number' ) {

			if ( Number.isInteger( mode ) && mode >= 0 && mode <= 2 ) return mode;

		} else if ( MODES[ mode ] !== undefined ) return MODES[ mode ];
		throw new RangeError( 'Reflex mode must be off, on, boost, 0, 1, or 2' );

	}
	/**
		* Registers the Reflex pass with a renderer.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/Reflex').Reflex["attach"]>[0]} renderer - NativeRenderer instance.
		* @returns {this} This controller.
		* @throws {Error} When the adapter lacks Reflex support.
		*/
	attach( renderer ) {

		if ( ! Reflex.isSupported( renderer?.device ) ) throw new Error( 'Reflex is not supported by this adapter' );
		this.renderer = renderer;
		try {

			renderer.renderGraph.insertPassBefore( 'CompositePass', { id: this.id, name: this.name,
				pass: this, dependencies: this.dependencies } );

		} catch ( error ) {

			if ( ! String( error?.message ).includes( 'Unknown RenderGraph pass' ) ) throw error;
			renderer.renderGraph.addPass( { id: this.id, name: this.name, pass: this,
				dependencies: this.dependencies } );

		}

		this._registered = true; return this;

	}
	/**
		* Selects the Reflex mode.
		* @param {string|number} mode - Requested latency mode.
		* @returns {this} This controller.
		*/
	setMode( mode ) {

		this.mode = mode; return this;

	}
	/**
		* Enables or disables Reflex.
		* @param {boolean} enabled - Desired state.
		* @returns {this} This controller.
		*/
	setEnabled( enabled ) {

		const next = enabled !== false;
		if ( ! next && this.enabled ) this._send( 0 );
		this.enabled = next; return this;

	}
	/**
		* Records the selected Reflex mode.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/Reflex').Reflex["record"]>[0]} encoder - Command encoder.
		*/
	record( encoder ) {

		encoder.setReflexMode( this.enabled ? this.mode : 'off' );

	}
	_send( mode ) {

		if ( ! this.renderer?.device?.createCommandEncoder ) return;
		const encoder = this.renderer.device.createCommandEncoder();
		encoder.setReflexMode( mode );
		encoder.submit( true );

	}
	/** Disables Reflex and removes the pass from its render graph. */
	dispose() {

		if ( this.enabled ) this._send( 0 );
		this.enabled = false;
		if ( this._registered ) {

			try {

				this.renderer.renderGraph.removePass( this.id );

			} catch {}

		}

		this._registered = false; this.renderer = null;

	}

}
