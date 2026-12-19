import { PostPassBase, constantFloat } from './PostPassBase.mjs';
import { FXAA_SOURCE } from './PostShaders.mjs';

/** Spatial FXAA post pass with configurable edge, contrast, and subpixel filtering. */
export class FXAAPass extends PostPassBase {

	/**
		* Creates an FXAA pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/FXAAPass').FXAAPass>[0]} [options] - Filtering thresholds and inherited pass options.
		*/
	constructor( options = {} ) {

		super( { ...options, needsGBuffer: options.needsGBuffer === true }, 'FXAAPass', FXAA_SOURCE );
		this.contrastThreshold = Number( options.contrastThreshold ?? 0.12 );
		this.relativeThreshold = Number( options.relativeThreshold ?? 0.18 );
		this.subpixelBlend = Number( options.subpixelBlend ?? 0.25 );
		this.edgeThreshold = Number( options.edgeThreshold ?? 0.25 );

	}
	/**
		* Adds FXAA filtering thresholds.
		* @param {Uint32Array} constants - Destination constant words.
		* @returns {Uint32Array} Updated constants.
		*/
	pack( constants ) {

		constants[ 16 ] = constantFloat( this.contrastThreshold );
		constants[ 17 ] = constantFloat( this.relativeThreshold );
		constants[ 18 ] = constantFloat( this.subpixelBlend );
		constants[ 19 ] = constantFloat( this.edgeThreshold );
		return constants;

	}

}
