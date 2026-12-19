import { PostPassBase, constantFloat } from './PostPassBase.mjs';
import { MOTION_BLUR_SOURCE } from './PostShaders.mjs';

/** @typedef {{ velocityScale?: number; samples?: number; maxVelocity?: number; enabled?: boolean; id?: string; name?: string }} MotionBlurPassParameters */

/** Motion-blur post pass using camera-relative motion vectors and depth. */
export class MotionBlurPass extends PostPassBase {

	/**
		* Creates a motion-blur pass.
		* @param {MotionBlurPassParameters} [options] - Velocity scale, sample count, and maximum velocity.
		*/
	constructor( options = {} ) {

		super( { ...options, needsGBuffer: true }, 'MotionBlurPass', MOTION_BLUR_SOURCE );
		this.velocityScale = Number( options.velocityScale ?? 1 );
		this.sampleCount = Math.max( 1, Math.min( 32, Math.trunc( options.sampleCount ?? 20 ) ) );
		this.maxVelocity = Number( options.maxVelocity ?? 0.05 );

	}
	/**
		* Adds motion-vector, depth, and blur constants.
		* @param {Uint32Array} constants - Destination constant words.
		* @param {import('@casimir-gpu/three').PassRecordContext} context - Frame context with guides.
		* @returns {Uint32Array} Updated constants.
		* @throws {Error} When motion vectors or depth are missing.
		*/
	pack( constants, context ) {

		const g = context.gBuffer || context.renderState?.gBuffer;
		if ( ! g?.motionVectors?.handle || ! g?.depth?.handle ) {

			throw new Error( 'MotionBlurPass requires gBuffer.motionVectors and gBuffer.depth' );

		}

		constants[ 6 ] = this.device.getDescriptorIndex( g.motionVectors, 'srv' );
		constants[ 7 ] = this.device.getDescriptorIndex( g.depth, 'srv' );
		constants[ 16 ] = constantFloat( this.velocityScale );
		constants[ 17 ] = constantFloat( this.maxVelocity );
		constants[ 18 ] = constantFloat( this.sampleCount );
		return constants;

	}

}
