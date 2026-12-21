/** @typedef {{ id?: string, mode?: 'off'|'fsr31'|'dlssg', autoReflex?: boolean, client?: FrameGenerationClient }} FrameGenerationOptions */
/** @typedef {{ graphics: { get: () => Readonly<Record<string, string|number|boolean|null>>|null, set: (settings: Readonly<Record<string, string|number|boolean|null>>) => boolean }, telemetry: { getStats: () => Readonly<Record<string, string|number|boolean|null>>|null } }} FrameGenerationClient */
/** @typedef {{ reflex?: 'on'|'boost', manageReflex?: boolean }} FrameGenerationApplyOptions */
/**
 * Decoupled native frame-generation controller.
 *
 * Frame generation is presented by the Casimir host swap-chain hook, so it can
 * be combined with DLSS, FSR, TAA, or native rendering. This controller never
 * renders a synthetic duplicate: it only changes host settings and reports
 * counters published by the hardware implementation.
 */
export class FrameGeneration {

	/**
	 * Creates a decoupled hardware frame-generation controller.
	 * @param {FrameGenerationOptions} [options] - Controller identity and host SDK access.
	 */
	constructor( options = {} ) {

		this.id = String( options.id || 'FrameGeneration' );
		this.client = options.client || null;
		this.renderer = null;
		this.mode = options.mode === 'dlssg' ? 'dlssg' : ( options.mode === 'fsr31' ? 'fsr31' : 'off' );
		this.previousMode = this.mode === 'off' ? 'fsr31' : this.mode;
		this.autoReflex = options.autoReflex !== false;
		this.previousReflex = 'off';

	}

	/**
	 * Lists the hardware-backed frame-generation modes available on an adapter.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native graphics device.
	 * @returns {Array<'fsr31'|'dlssg'>} Supported host backends.
	 */
	static supportedModes( device ) {

		const features = device?.getAdapterInfo?.()?.features || {};
		const modes = [];
		if ( features.fsr3FrameGen === true ) modes.push( 'fsr31' );
		if ( features.dlssFrameGen === true ) modes.push( 'dlssg' );
		return modes;

	}

	/**
	 * Detects whether the active presentation path can deliver generated visuals.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native graphics device.
	 * @param {FrameGenerationClient} [client] - Public SDK client with host telemetry.
	 * @returns {{ fsr31: boolean, dlssg: boolean }} Hardware and presentation availability.
	 */
	static getAvailability( device, client = null ) {

		const features = device?.getAdapterInfo?.()?.features || {};
		const stats = client?.telemetry?.getStats?.() || {};
		const beforeFirstPresent = device?.isNative === true &&
			Number( stats.framesObserved || 0 ) === 0 &&
			typeof navigator !== 'undefined' && !! navigator.gpu;
		const presentationSupported = ( beforeFirstPresent || Number( stats.isWebGPU || 0 ) === 1 ) &&
			String( stats.fallbackReason || '' ) !== 'fg_disabled_canvas_level';
		return {
			fsr31: features.fsr3FrameGen === true && presentationSupported,
			dlssg: features.dlssFrameGen === true && presentationSupported,
			presentationSupported,
		};

	}

	/**
	 * Reports whether the active canvas can present hardware frame generation.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native graphics device.
	 * @param {FrameGenerationClient} [client] - Public SDK client with host telemetry.
	 * @returns {boolean} True only when the host uses a compatible swap-chain presentation path.
	 */
	static isPresentationSupported( device, client = null ) {

		return FrameGeneration.getAvailability( device, client ).presentationSupported;

	}

	/**
	 * Binds the controller to a renderer and public SDK client.
	 * @param {import('@casimir-gpu/three').NativeRenderer|null} renderer - Active native renderer.
	 * @param {FrameGenerationClient} [client] - Public SDK client.
	 * @returns {FrameGeneration} This controller.
	 */
	attach( renderer, client = null ) {

		this.renderer = renderer || null;
		if ( client ) this.client = client;
		return this;

	}

	/**
	 * Applies a validated host swap-chain frame-generation mode.
	 * @param {'off'|'fsr31'|'dlssg'} mode - Requested backend.
	 * @param {FrameGenerationApplyOptions} [options] - Latency-control policy.
	 * @returns {boolean} Whether the native host accepted the patch.
	 */
	setMode( mode, options = {} ) {

		if ( ! [ 'off', 'fsr31', 'dlssg' ].includes( mode ) ) {

			throw new RangeError( 'Frame generation mode must be off, fsr31, or dlssg' );

		}

		if ( ! this.client?.graphics?.set ) return false;
		const current = this.client.graphics.get?.() || {};
		const patch = { frameGen: mode };
		if ( mode !== 'off' && this.autoReflex && options.manageReflex !== false ) {

			this.previousReflex = current.reflex || 'off';
			patch.reflex = options.reflex || 'boost';

		} else if ( mode === 'off' && this.mode !== 'off' && this.autoReflex &&
			options.manageReflex !== false ) {

			patch.reflex = this.previousReflex || 'off';

		}

		const applied = this.client.graphics.set( patch ) === true;
		if ( applied ) {

			if ( mode !== 'off' ) this.previousMode = mode;
			this.mode = mode;

		}

		return applied;

	}

	/**
	 * Enables the previous backend or disables frame generation.
	 * @param {boolean} enabled - Desired enabled state.
	 * @param {FrameGenerationApplyOptions} [options] - Latency-control policy.
	 * @returns {boolean} Whether the native host accepted the patch.
	 */
	setEnabled( enabled, options = {} ) {

		return this.setMode( enabled === false ? 'off' : this.previousMode, options );

	}

	/**
	 * Reads hardware presentation and frame-generation counters.
	 * @returns {{ mode: 'off'|'fsr31'|'dlssg', active: boolean, fsr3FgEvaluated: boolean,
	 * dlssgEvaluated: boolean, renderFps: number, outputFps: number,
	 * interpolatedFramesPresented: number }} Current measured counters.
	 */
	getStats() {

		const stats = this.client?.telemetry?.getStats?.() || {};
		const realGpuFrames = Number( stats.frameGenGeneratedFrameCount || 0 ) > 0 &&
			Number( stats.frameGenStatsHresult || 0 ) === 0;
		const presented = Number( stats.frameGenVisualAcquireCount || 0 ) > 0 && realGpuFrames;
		const active = this.mode !== 'off';
		return {
			mode: this.mode,
			active: active && presented,
			fsr3FgEvaluated: this.mode === 'fsr31' && presented,
			dlssgEvaluated: this.mode === 'dlssg' && presented,
			renderFps: Number( stats.frameGenInputFps || stats.inputFps || 0 ),
			outputFps: Number( stats.outputFps || 0 ),
			interpolatedFramesPresented: Number( stats.frameGenGeneratedFrameCount || 0 ),
		};

	}

	/**
	 * Restores host settings and releases controller references.
	 * @returns {void} Completes after disabling frame generation.
	 */
	dispose() {

		if ( this.mode !== 'off' ) this.setEnabled( false );
		this.renderer = null;
		this.client = null;

	}

}
