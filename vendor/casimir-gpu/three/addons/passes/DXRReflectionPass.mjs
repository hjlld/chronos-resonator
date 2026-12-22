import { RTPassBase } from './RTPassBase.mjs';
class ReflectionPass extends RTPassBase {

	constructor( options = {} ) {

		super( options, 'reflection' );
		this.type = 'DXRReflectionPass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.samplesPerPixel = Math.max( 1, Math.min( 4, Math.trunc( options.samplesPerPixel || 1 ) ) );

	}

}
export { ReflectionPass as DXRReflectionPass };
