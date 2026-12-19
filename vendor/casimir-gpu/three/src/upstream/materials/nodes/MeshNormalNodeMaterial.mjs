import NodeMaterial from './NodeMaterial.mjs';
import { diffuseColor } from '../../nodes/core/PropertyNode.mjs';
import { packNormalToRGB } from '../../nodes/utils/Packing.mjs';
import { materialOpacity } from '../../nodes/accessors/MaterialNode.mjs';
import { normalView } from '../../nodes/accessors/Normal.mjs';
import { colorSpaceToWorking } from '../../nodes/display/ColorSpaceNode.mjs';
import { float, vec4 } from '../../nodes/tsl/TSLBase.mjs';
import { SRGBColorSpace } from '../../constants.mjs';

import { MeshNormalMaterial } from '../MeshNormalMaterial.mjs';

const _defaultValues = /*@__PURE__*/ new MeshNormalMaterial();

/**
 * Node material version of {@link MeshNormalMaterial}.
 *
 * @augments NodeMaterial
 */
class MeshNormalNodeMaterial extends NodeMaterial {

	static get type() {

		return 'MeshNormalNodeMaterial';

	}

	/**
	 * Constructs a new mesh normal node material.
	 *
	 * @param {Object} [parameters] - The configuration parameter.
	 */
	constructor( parameters ) {

		super();

		/**
		 * This flag can be used for type testing.
		 *
		 * @type {boolean}
		 * @readonly
		 * @default true
		 */
		this.isMeshNormalNodeMaterial = true;

		this.setDefaultValues( _defaultValues );

		this.setValues( parameters );

	}

	/**
	 * Overwrites the default implementation by computing the diffuse color
	 * based on the normal data.
	 */
	setupDiffuseColor() {

		const opacityNode = this.opacityNode ? float( this.opacityNode ) : materialOpacity;

		// By convention, a normal packed to RGB is in sRGB color space. Convert it to working color space.

		diffuseColor.assign( colorSpaceToWorking( vec4( packNormalToRGB( normalView ), opacityNode ), SRGBColorSpace ) );

	}

}

export default MeshNormalNodeMaterial;
