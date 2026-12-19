import { PostPassBase, constantFloat } from './PostPassBase.mjs';
import { TONE_MAPPING_SOURCE } from './PostShaders.mjs';

const MODES = Object.freeze( { aces: 0, agx: 1, neutral: 2, reinhard: 3, linear: 4 } );
/** HDR tone-mapping pass supporting ACES, AgX, neutral, Reinhard, and linear transforms. */
export class ToneMappingPass extends PostPassBase {

	/**
		* Creates a tone-mapping pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/ToneMappingPass').ToneMappingPass>[0]} [options] - Mode, exposure, saturation, and gamma.
		*/
	constructor( options = {} ) {

		super( { ...options }, 'ToneMappingPass', TONE_MAPPING_SOURCE );
		this.mode = options.mode || 'aces'; this.exposure = options.exposure ?? 1;
		this.saturation = Number( options.saturation ?? 1 ); this.gamma = Number( options.gamma ?? 2.2 );
		this.isToneMappingPass = true;

	}
	/**
	 * Marks the renderer so its final composite does not encode the HDR result twice.
	 * @param {Record<string, unknown>} context - Render pass callback context.
	 */
	afterDispatch( context ) {

		if ( context?.renderer ) context.renderer._toneMappingActive = true;

	}
	/**
		* Selects a tone-mapping curve.
		* @param {string} mode - Curve name.
		* @returns {this} This pass.
		* @throws {RangeError} When the mode is unknown.
		*/
	setMode( mode ) {

		if ( MODES[ mode ] === undefined ) throw new RangeError( `Unknown tone mapping mode: ${mode}` );
		this.mode = mode; return this;

	}
	/**
		* Sets a scalar, buffer, or auto-exposure source.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/ToneMappingPass').ToneMappingPass["setExposure"]>[0]} value - Exposure source.
		* @returns {this} This pass.
		*/
	setExposure( value ) {

		this.exposure = value; return this;

	}
	/**
		* Adds mode, exposure, saturation, and gamma constants.
		* @param {Uint32Array} constants - Destination constant words.
		* @returns {Uint32Array} Updated constants.
		* @throws {RangeError} When the current mode is unknown.
		*/
	pack( constants ) {

		const mode = MODES[ this.mode ];
		if ( mode === undefined ) throw new RangeError( `Unknown tone mapping mode: ${this.mode}` );
		let exposure = 1, bufferIndex = 0;
		if ( typeof this.exposure === 'number' ) exposure = this.exposure;
		else if ( this.exposure?.isAutoExposurePass ) {

			exposure = Number( this.exposure.exposure ?? 1 );
			const buffer = this.exposure.getExposureBuffer?.( this.device );
			if ( buffer?.handle ) bufferIndex = this.device.getDescriptorIndex( buffer, 'srv' );

		} else if ( this.exposure?.handle ) bufferIndex = this.device.getDescriptorIndex( this.exposure, 'srv' );
		constants[ 8 ] = bufferIndex; constants[ 9 ] = mode;
		constants[ 16 ] = constantFloat( exposure ); constants[ 17 ] = mode;
		constants[ 18 ] = constantFloat( this.saturation ); constants[ 19 ] = constantFloat( this.gamma );
		return constants;

	}

}
