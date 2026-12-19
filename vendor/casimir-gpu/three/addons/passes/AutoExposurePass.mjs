import { BufferUsage } from '@casimir-gpu/gpu';
import { ComputePass } from '../../src/renderer/ComputePass.mjs';
import { waitNextFrame } from '../../src/renderer/UniformPacker.mjs';
import { PostPassBase, constantFloat } from './PostPassBase.mjs';
import { AUTO_EXPOSURE_SOURCE } from './PostShaders.mjs';

/** HDR auto-exposure pass using scene luminance histograms and temporal adaptation. */
export class AutoExposurePass extends PostPassBase {

	/**
     * Creates an auto-exposure pass.
     * @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/AutoExposurePass').AutoExposurePass>[0]} [options] - Exposure range, adaptation speed, luminance limits, key value, and color-application settings.
     */
	constructor( options = {} ) {

		super( { ...options }, 'AutoExposurePass', AUTO_EXPOSURE_SOURCE );
		this.minExposure = Number( options.minExposure ?? 0.25 );
		this.maxExposure = Number( options.maxExposure ?? 8 );
		this.adaptationSpeed = Number( options.adaptationSpeed ?? 2 );
		this.keyValue = Number( options.keyValue ?? 0.18 );
		this.minLogLuminance = Number( options.minLogLuminance ?? - 12 );
		this.maxLogLuminance = Number( options.maxLogLuminance ?? 8 );
		this.applyToColor = options.applyToColor === true;
		this.exposure = 1; this.exposureBuffer = null;
		this._previousBuffer = null; this._histogram = null;
		this._histogramPipeline = null; this._finalize = null; this._apply = null; this._resetExposure = true;

	}
	/**
     * Identifies this object as an auto-exposure pass.
     * @type {boolean}
     */
	get isAutoExposurePass() {

		return true;

	}
	/**
     * Returns the current exposure storage buffer.
     * @returns {ReturnType<import('@casimir-gpu/three/addons/passes/AutoExposurePass').AutoExposurePass["getExposureBuffer"]>} Exposure buffer or null before compilation.
     */
	getExposureBuffer() {

		return this.exposureBuffer;

	}
	/**
     * Resets adapted exposure to one.
     * @returns {this} This pass.
     */
	reset() {

		this._resetExposure = true; this.exposure = 1;
		if ( this.exposureBuffer ) this.device?.writeBuffer( this.exposureBuffer, 0, new Float32Array( [ 1 ] ) );
		if ( this._previousBuffer ) this.device?.writeBuffer( this._previousBuffer, 0, new Float32Array( [ 1 ] ) );
		return this;

	}
	/**
     * Compiles histogram, reset, finalize, and optional color-application shaders.
     * @param {Parameters<import('@casimir-gpu/three/addons/passes/AutoExposurePass').AutoExposurePass["compile"]>[0]} device - Native graphics device.
     * @param {Parameters<import('@casimir-gpu/three/addons/passes/AutoExposurePass').AutoExposurePass["compile"]>[1]} [renderer=null] - Active renderer.
     * @returns {Promise<void>} Promise resolved when ready.
     */
	async compile( device, renderer = null ) {

		if ( this._histogramPipeline && this.device === device ) return;
		this.device = device; this.renderer = renderer || this.renderer;
		this._histogramPipeline = new ComputePass( { hlslSource: AUTO_EXPOSURE_SOURCE,
			entryPoint: 'CSMain', bindless: true } );
		this._finalize = new ComputePass( { hlslSource: AUTO_EXPOSURE_SOURCE,
			entryPoint: 'FinalizeExposure', bindless: true } );
		this._clearPipeline = new ComputePass( { hlslSource: AUTO_EXPOSURE_SOURCE,
			entryPoint: 'ClearHistogram', bindless: true } );
		this._apply = new ComputePass( { hlslSource: AUTO_EXPOSURE_SOURCE,
			entryPoint: 'ApplyExposure', bindless: true } );
		await this._histogramPipeline.compile( device );
		await this._clearPipeline.compile( device );
		await this._finalize.compile( device );
		await this._apply.compile( device );
		await waitNextFrame( device );
		if ( ! this._histogram ) {

			const buffer = ( sizeBytes, label ) => device.createBuffer( { sizeBytes,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, structureStride: 4, label } );
			this._histogram = buffer( 256 * 4, 'AutoExposure histogram' );
			this.exposureBuffer = buffer( 4, 'AutoExposure current' );
			this._previousBuffer = buffer( 4, 'AutoExposure previous' );
			device.writeBuffer( this._histogram, 0, new Uint32Array( 256 ) );
			device.writeBuffer( this.exposureBuffer, 0, new Float32Array( [ 1 ] ) );
			device.writeBuffer( this._previousBuffer, 0, new Float32Array( [ 1 ] ) );

		}

	}
	/**
     * Adds exposure parameters and resource indices to constants.
     * @param {Uint32Array} constants - Destination constant words.
     * @returns {Uint32Array} Updated constants.
     */
	pack( constants ) {

		constants[ 8 ] = this.device.getDescriptorIndex( this._histogram, 'uav' );
		constants[ 9 ] = this.device.getDescriptorIndex( this._previousBuffer, 'srv' );
		constants[ 10 ] = this.device.getDescriptorIndex( this.exposureBuffer, 'uav' );
		constants[ 16 ] = constantFloat( this.minLogLuminance );
		constants[ 17 ] = constantFloat( this.maxLogLuminance );
		constants[ 19 ] = constantFloat( this.keyValue );
		constants[ 20 ] = constantFloat( this.minExposure );
		constants[ 21 ] = constantFloat( this.maxExposure );
		return constants;

	}
	/**
     * Records histogram collection and exposure adaptation.
     * @param {Parameters<import('@casimir-gpu/three/addons/passes/AutoExposurePass').AutoExposurePass["record"]>[0]} encoder - Command encoder.
     * @param {Parameters<import('@casimir-gpu/three/addons/passes/AutoExposurePass').AutoExposurePass["record"]>[1]} context - Frame color target, viewport, and delta time.
     * @throws {Error} When the pass has not been compiled.
     */
	record( encoder, context ) {

		if ( ! this.enabled ) return;
		this.device ||= context.device || context.renderer?.device;
		if ( ! this._histogram ) throw new Error( 'AutoExposurePass must be compiled before recording' );
		const state = context.renderState; if ( ! state?.colorTarget ) return;
		const input = state.colorTarget, width = input.width || context.viewport?.width;
		const height = input.height || context.viewport?.height;
		const output = this.applyToColor ? this._ensureOutput( width, height ) : input;
		[ this.exposureBuffer, this._previousBuffer ] = [ this._previousBuffer, this.exposureBuffer ];
		const constants = this._baseConstants( input, output, width, height );
		const dt = Math.max( 1e-4, Number( context.deltaSeconds ?? 1 / 60 ) );
		const speed = this._resetExposure ? 1e6 : this.adaptationSpeed * dt;
		constants[ 22 ] = constantFloat( speed );
		this.pack( constants );
		this._clearPipeline.record( encoder, { workgroups: [ 1, 1, 1 ], constants } );
		this._histogramPipeline.record( encoder, { workgroups: [ Math.ceil( width / 16 ), Math.ceil( height / 16 ), 1 ], constants } );
		this._finalize.record( encoder, { workgroups: [ 1, 1, 1 ], constants } );
		if ( this.applyToColor ) {

			this._apply.record( encoder, { workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ], constants } );
			state.colorTarget = output;

		}

		this._resetExposure = false; this.frame ++;

	}
	/** Destroys exposure buffers, pipelines, and inherited pass resources. */
	dispose() {

		for ( const buffer of [ this._histogram, this.exposureBuffer, this._previousBuffer ] ) {

			if ( buffer?.handle ) this.device?.destroy( buffer );

		}

		this._histogramPipeline?.dispose(); this._clearPipeline?.dispose();
		this._finalize?.dispose(); this._apply?.dispose();
		this._histogram = this.exposureBuffer = this._previousBuffer = null;
		super.dispose();

	}

}
