import { RTPassBase } from './RTPassBase.mjs';
class ReflectionPass extends RTPassBase {

	constructor( options = {} ) {

		super( options, 'reflection' ); this.type = 'DXRReflectionPass'; this.id = options.id || this.type; this.name = options.name || this.id;

	}

}
export { ReflectionPass as DXRReflectionPass };
