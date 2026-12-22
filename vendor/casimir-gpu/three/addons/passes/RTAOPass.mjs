import { RTPassBase } from './RTPassBase.mjs';
/** Ray-traced ambient-occlusion pass with configurable samples per pixel. */
export class RTAOPass extends RTPassBase {

	/**
		* Creates an ambient-occlusion pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/RTAOPass').RTAOPass>[0]} [options] - Samples per pixel and inherited ray-tracing settings.
		*/
	constructor( options = {} ) {

		super( options, 'ao' ); this.type = 'RTAOPass'; this.id = options.id || this.type; this.name = options.name || this.id; this.samplesPerPixel = Math.max( 1, Math.min( 8, Math.trunc( options.samplesPerPixel || 2 ) ) );

	}

}
