import { PostPassBase, constantFloat } from './PostPassBase.mjs';
import { DOF_SOURCE } from './PostShaders.mjs';

/** @typedef {{ focusDistance?: number; focalLength?: number; aperture?: number; maxBlur?: number; enabled?: boolean; id?: string; name?: string }} DepthOfFieldPassParameters */

/** Depth-of-field post pass with camera focus distance, focal length, aperture, and blur limits. */
export class DepthOfFieldPass extends PostPassBase {

	/**
		* Creates a depth-of-field pass.
		* @param {DepthOfFieldPassParameters} [options] - Focus, lens, and blur settings.
		*/
	constructor( options = {} ) {

		super( { ...options, needsGBuffer: true }, 'DepthOfFieldPass', DOF_SOURCE );
		this.focusDistance = Number( options.focusDistance ?? 10 );
		this.focalLength = Number( options.focalLength ?? 50 ) / 1000;
		this.fStop = Number( options.fStop ?? 2.8 );
		this.maxBlur = Number( options.maxBlur ?? 12 );

	}
	/**
		* Adds depth and camera lens constants.
		* @param {Uint32Array} constants - Destination constant words.
		* @param {import('@casimir-gpu/three').PassRecordContext} context - Frame context containing depth and camera data.
		* @returns {Uint32Array} Updated constants.
		* @throws {Error} When depth is missing.
		*/
	pack( constants, context ) {

		const g = context.gBuffer || context.renderState?.gBuffer;
		if ( ! g?.depth?.handle ) throw new Error( 'DepthOfFieldPass requires gBuffer.depth' );
		constants[ 6 ] = this.device.getDescriptorIndex( g.depth, 'srv' );
		constants[ 16 ] = constantFloat( this.focusDistance );
		constants[ 17 ] = constantFloat( this.focalLength );
		constants[ 18 ] = constantFloat( this.fStop );
		constants[ 19 ] = constantFloat( this.maxBlur );
		constants[ 20 ] = constantFloat( Number( context.camera?.near ?? 0.1 ) );
		constants[ 21 ] = constantFloat( Number( context.camera?.far ?? 1000 ) );
		return constants;

	}

}
