import { RTPassBase } from './RTPassBase.mjs';
import { buildRestirDiShader } from './ReSTIRDIShader.mjs';
/** ReSTIR direct-illumination pass for many-light reservoir resampling with temporal reuse. */
export class ReSTIRDIPass extends RTPassBase {

	/**
		* Creates a direct-illumination pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/ReSTIRDIPass').ReSTIRDIPass>[0]} [options] - Identifier, sampling, and inherited ray-tracing settings.
		*/
	constructor( options = {} ) {

		super( options, 'di' );
		this.type = 'ReSTIRDIPass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.excludeLightIndex = Number.isInteger( options.excludeLightIndex ) ? options.excludeLightIndex : - 1;

	}
	_shaderSource() {

		return buildRestirDiShader();

	}
	/**
		* Compiles the direct-light shader and allocates reservoir storage.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/ReSTIRDIPass').ReSTIRDIPass["compile"]>[0]} device - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/ReSTIRDIPass').ReSTIRDIPass["compile"]>[1]} renderer - Active renderer.
		* @returns {Promise<this>} Compiled pass.
		*/
	async compile( device, renderer ) {

		await super.compile( device, renderer );
		this._ensureReservoirs( 32 );
		return this;

	}

}
