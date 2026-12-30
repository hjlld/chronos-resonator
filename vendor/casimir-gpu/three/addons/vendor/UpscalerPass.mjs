import { UnsupportedCapabilityError } from './errors.mjs';

/**
		* Resolution scales and vendor modes for each upscaler quality preset.
		* @type {typeof import('@casimir-gpu/three/addons/vendor/UpscalerPass').UPSCALER_MODES}
		*/
export const UPSCALER_MODES = Object.freeze( {
	dlaa: Object.freeze( { scale: 1, dlssMode: 1 } ),
	quality: Object.freeze( { scale: 0.67, dlssMode: 2 } ),
	balanced: Object.freeze( { scale: 0.58, dlssMode: 3 } ),
	performance: Object.freeze( { scale: 0.5, dlssMode: 4 } ),
	'native-aa': Object.freeze( { scale: 1, dlssMode: 1 } ),
} );

/**
		* Returns a centered Halton sequence sample in the range -0.5 to 0.5.
		* @param {number} index - Positive sample index.
		* @param {number} base - Prime number base.
		* @returns {number} Centered sample value.
		*/
export function halton( index, base ) {

	let value = 0, fraction = 1 / base, i = Math.max( 1, Math.trunc( index ) );
	while ( i > 0 ) {

		value += fraction * ( i % base ); i = Math.floor( i / base ); fraction /= base;

	}

	return value - 0.5;

}

/**
		* Reads adapter identity, features, and vendor from a graphics device.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/UpscalerPass').adapterFeatures>[0]} device - Graphics device.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/vendor/UpscalerPass').adapterFeatures>} Normalized adapter information.
		*/
export function adapterFeatures( device ) {

	const info = device?.getAdapterInfo?.() || {};
	return { info, features: info.features || {}, vendor: info.vendor || {} };

}

/** Base render-graph pass for temporal or vendor image upscalers. */
export class UpscalerPass {

	/**
		* Creates an upscaler pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/vendor/UpscalerPass').UpscalerPass>[0]} [options] - Identifier, name, mode, sharpness, and enabled state.
		* @param {string} [type='UpscalerPass'] - Pass type name.
		*/
	constructor( options = {}, type = 'UpscalerPass' ) {

		this.type = type; this.id = options.id || type; this.name = options.name || this.id;
		this.mode = options.mode || 'quality'; this.sharpness = Number( options.sharpness ?? 0 );
		this.renderer = null; this.needsGBuffer = true; this.dependencies = [ 'TransparentForwardPass' ];
		this.isUpscalerPass = true; this.isTemporalUpscaler = true;
		this.enabled = options.enabled !== false; this._registered = false; this._frame = 0;
		this._resetHistory = true; this._applied = false;

	}
	/**
		* Resolution scale and mode settings for the selected quality mode.
		* @type {{ readonly scale: number; readonly dlssMode?: number; readonly fsrMode?: number; readonly mfxMode?: number }}
		*/
	get settings() {

		const settings = UPSCALER_MODES[ this.mode ];
		if ( ! settings ) throw new RangeError( `Unknown ${this.type} mode: ${this.mode}` );
		return settings;

	}
	/**
		* Registers the pass with a renderer and applies its resolution scale.
		* @param {import('@casimir-gpu/three').NativeRenderer} renderer - NativeRenderer instance.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/UpscalerPass').UpscalerPass['attach']>[1]} [options] - Insertion target within the render graph.
		* @returns {this} This pass.
		* @throws {TypeError} When the renderer is invalid.
		* @throws {Error} When the required adapter feature is unavailable.
		*/
	attach( renderer, options = {} ) {

		if ( ! renderer?.renderGraph || ! renderer.device ) throw new TypeError( 'attach requires a NativeRenderer' );
		if ( this.renderer && this.renderer !== renderer ) this._restore();
		this.renderer = renderer;
		if ( ! this._registered ) {

			const targetRef = options?.before || 'CompositePass';
			const allPasses = renderer.renderGraph.passes || [];
			const targetIndex = allPasses.findIndex( ( entry ) =>
				entry.id === targetRef || entry.name === targetRef );
			const upstreamPasses = targetIndex >= 0
				? allPasses.slice( 0, targetIndex ) : allPasses;
			const dependencies = new Set( this.dependencies );
			for ( const declaration of upstreamPasses ) {

				const pass = declaration.pass;
				if ( pass === this || declaration.id === this.id ) continue;
				if ( pass?.isRayTracingPass || pass?.needsGBuffer ||
					pass?.type === 'PathTracingPass' || pass?.type === 'ATrousDenoisePass' ||
					pass?.isTemporalDenoiser ) {

					dependencies.add( declaration.id || pass.id || pass.name || pass.type );

				}

			}

			this.dependencies = [ ...dependencies ];
			try {

				renderer.renderGraph.insertPassBefore( targetRef, { id: this.id, name: this.name,
					pass: this, dependencies: this.dependencies } );

			} catch ( error ) {

				if ( ! String( error?.message ).includes( 'Unknown RenderGraph pass' ) ) throw error;
				renderer.renderGraph.addPass( { id: this.id, name: this.name, pass: this,
					dependencies: this.dependencies } );

			}

			this._registered = true;

		}

		this._apply();
		return this;

	}
	_apply() {

		if ( ! this.renderer || ! this.enabled ) return;
		if ( ! this.isSupported() ) throw new UnsupportedCapabilityError( this.type, this.unsupportedReason() );
		this.renderer.setRenderScale( this.settings.scale );
		this._applied = true; this._resetHistory = true; this._frame = 0;

	}
	_restore() {

		if ( ! this.renderer || ! this._applied ) return;
		this.renderer.setRenderScale( 1 );
		this.renderer.clearJitter();
		this._applied = false; this._resetHistory = true;

	}
	/**
		* Enables or disables upscaling and restores resolution when disabled.
		* @param {boolean} value - Desired enabled state.
		* @returns {this} This pass.
		* @throws {Error} When enabling an unsupported upscaler.
		*/
	setEnabled( value ) {

		const next = value !== false;
		if ( next === this.enabled ) return this;
		this.enabled = next;
		if ( next ) this._apply(); else this._restore();
		return this;

	}
	/**
		* Sets temporal jitter before rendering.
		* @param {import('@casimir-gpu/three').RenderGraphContext} context - Render context containing the active renderer.
		*/
	beforeRender( { renderer } ) {

		if ( ! this.enabled || ! this.isSupported() ) return;
		if ( renderer !== this.renderer ) this.attach( renderer );
		const dx = halton( this._frame + 1, 2 ), dy = halton( this._frame + 1, 3 );
		this.lastJitter = [ dx, dy ];
		renderer.setJitter( dx, dy );
		this._frame ++;

	}
	/**
		* Reports whether the adapter supports this upscaler.
		* @returns {boolean} Whether the upscaler is available.
		*/
	isSupported() {

		return false;

	}
	/**
		* Explains why the upscaler is unavailable.
		* @returns {string} Unsupported-capability reason.
		*/
	unsupportedReason() {

		return 'adapter capability was not reported';

	}
	/**
		* Validates support before the pass is compiled.
		* @throws {Error} When the required adapter feature is unavailable.
		*/
	compile() {

		if ( ! this.enabled ) return;
		if ( ! this.isSupported() ) throw new UnsupportedCapabilityError( this.type, this.unsupportedReason() );

	}
	/**
		* Records guide preparation and temporal upscaling.
		* @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
		* @param {import('@casimir-gpu/three').PassRecordContext} context - Frame targets, camera, history, and graph resources.
		* @throws {Error} When the required feature is unavailable.
		*/
	record( encoder, context ) {

		if ( ! this.enabled ) return;
		if ( ! this.renderer || context.renderer !== this.renderer ) this.attach( context.renderer );
		const state = context.renderState;
		if ( ! state?.colorTarget ) return;
		const dimensions = [
			Number( this.renderer.renderWidth || this.renderer.width || 0 ),
			Number( this.renderer.renderHeight || this.renderer.height || 0 ),
			Number( state.displayTarget?.width || 0 ),
			Number( state.displayTarget?.height || 0 ),
		];
		if ( dimensions[ 0 ] > 0 && dimensions[ 0 ] < 32 ||
			dimensions[ 1 ] > 0 && dimensions[ 1 ] < 32 ||
			dimensions[ 2 ] > 0 && dimensions[ 2 ] < 64 ||
			dimensions[ 3 ] > 0 && dimensions[ 3 ] < 64 ) {

			this._resetHistory = true; return;

		}

		if ( ! this.isSupported() ) {

			if ( this._applied ) {

				this._resetHistory = true; return;

			}

			throw new UnsupportedCapabilityError( this.type, this.unsupportedReason() );

		}

		if ( this._lastDimensions?.some( ( value, index ) => value !== dimensions[ index ] ) ) {

			this._resetHistory = true;

		}

		this._lastDimensions = dimensions;
		const guides = this.guides( context, state );
		const mvec = guides.mvec || guides.motion;
		if ( ! state.displayTarget || ! guides.depth || ! mvec ) return;
		const camera = context.camera;
		const previous = context.previousCamera;
		encoder.runDenoiserPass( {
			backend: this.backend, colorIn: state.colorTarget, colorOut: state.displayTarget,
			...guides, mvec, jitterX: this.lastJitter?.[ 0 ] || 0, jitterY: this.lastJitter?.[ 1 ] || 0,
			frameTimeDeltaMs: Number( context.deltaSeconds || 1 / 60 ) * 1000,
			dlssMode: this.settings.dlssMode, sharpness: this.sharpness,
			viewMatrix: camera?.matrixWorldInverse?.elements, projMatrix: camera?.projectionMatrix?.elements,
			prevViewMatrix: previous?.view?.elements || camera?.matrixWorldInverse?.elements,
			prevProjMatrix: previous?.projection?.elements || camera?.projectionMatrix?.elements,
			cameraPos: camera?.position ? [ camera.position.x, camera.position.y, camera.position.z, 1 ] :
				[ 0, 0, 0, 1 ], resetHistory: this._resetHistory,
			depthInverted: ( context.renderer || this.renderer )?.reversedDepthBuffer !== false,
		} );
		this._resetHistory = false;
		state.colorTarget = state.displayTarget;

	}
	/**
		* Extracts depth, motion, normal, and albedo guides.
		* @param {import('@casimir-gpu/three').PassRecordContext} context - Frame context.
		* @returns {{ readonly color: import('@casimir-gpu/gpu').TextureResource; readonly depth: import('@casimir-gpu/gpu').TextureResource; readonly motion: import('@casimir-gpu/gpu').TextureResource; readonly normalRoughness: import('@casimir-gpu/gpu').TextureResource; readonly albedoMetallic: import('@casimir-gpu/gpu').TextureResource }} Guide textures.
		*/
	guides( context ) {

		const g = context.gBuffer || context.renderState?.gBuffer || {};
		return {
			depth: g.depth, mvec: g.motionVectors, normalRoughness: g.normalRoughness,
			albedoMetallic: g.albedoMetallic,
			diffAlbedo: g.diffuseAlbedo || g.albedoMetallic,
			specAlbedo: g.specularAlbedo || g.albedoMetallic,
			normalRough: g.normalRoughness,
			...( g.specularHitDistance ? { specHitDist: g.specularHitDistance } : {} ),
		};

	}
	/** Restores renderer state and removes the pass from its graph. */
	dispose() {

		this._restore();
		if ( this._registered && this.renderer?.renderGraph ) {

			try {

				this.renderer.renderGraph.removePass( this.id );

			} catch {}

		}

		this._registered = false; this.renderer = null;

	}
	/**
		* Selects a quality mode and reapplies resolution settings.
		* @param {string} mode - Upscaler quality mode.
		* @returns {this} This pass.
		* @throws {RangeError} When the mode is unknown.
		* @throws {Error} When the selected mode is unsupported.
		*/
	setMode( mode ) {

		this.mode = mode; if ( this._applied ) {

			this._restore(); this._apply();

		}

		return this;

	}

}
