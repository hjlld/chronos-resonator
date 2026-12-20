import { CBufferPacker } from '@casimir-gpu/gpu';
import { PostPassBase } from './PostPassBase.mjs';

const IDENTIFIER = /^[A-Za-z_]\w*$/;
function declaration( name, value ) {

	if ( ! IDENTIFIER.test( name ) ) throw new TypeError( `Invalid HLSLPostPass uniform name: ${name}` );
	if ( Array.isArray( value ) || ArrayBuffer.isView( value ) ) {

		const length = value.length;
		if ( length < 1 || length > 4 ) throw new RangeError( `${name}: only vectors up to float4 are supported` );
		return `float${length} ${name};`;

	}

	return `${typeof value === 'boolean' ? 'uint' : 'float'} ${name};`;

}

function shaderFor( uniforms, body ) {

	const fields = Object.entries( uniforms ).map( ( [ name, value ] ) => declaration( name, value ) ).join( '\n  ' );
	return `cbuffer PostUniforms : register(b0) {
		uint inputIndex; uint outputIndex; uint width; uint height;
		${fields}
};
float4 UserPost(uint2 pixel, float2 uv, float4 inputColor) {
		${body || 'return inputColor;'}
}
[numthreads(8,8,1)] void CSMain(uint3 id : SV_DispatchThreadID) {
		if (any(id.xy >= uint2(width,height))) return;
		Texture2D<float4> inputTexture = ResourceDescriptorHeap[inputIndex];
		RWTexture2D<float4> outputTexture = ResourceDescriptorHeap[outputIndex];
		float2 uv = (float2(id.xy) + 0.5) / float2(width,height);
		outputTexture[id.xy] = UserPost(id.xy, uv, inputTexture.Load(int3(id.xy,0)));
}`;

}

/** Full-screen post pass authored as an HLSL color transform with typed uniforms. */
export class HLSLPostPass extends PostPassBase {

	/**
		* Creates a custom post pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/HLSLPostPass').HLSLPostPass>[0]} [options] - Uniform values, HLSL body, and inherited pass options.
		* @throws {TypeError} When a uniform name is invalid.
		* @throws {RangeError} When a vector uniform exceeds four components.
		*/
	constructor( options = {} ) {

		const uniforms = { ...( options.uniforms || {} ) };
		const body = options.hlslSource || options.fragment || '';
		super( { ...options, hlslSource: shaderFor( uniforms, body ) },
			'HLSLPostPass', shaderFor( uniforms, body ) );
		this._body = body; this.uniforms = uniforms;
		this.entryPoint = 'CSMain'; this._reflection = null;

	}
	/**
		* Updates a declared uniform.
		* @param {string} name - Declared uniform name.
		* @param {number|boolean|Array} value - New value.
		* @returns {this} This pass.
		* @throws {RangeError} When the uniform is not declared.
		*/
	setUniform( name, value ) {

		if ( ! Object.hasOwn( this.uniforms, name ) ) {

			throw new RangeError( `Unknown HLSLPostPass uniform: ${name}` );

		}

		this.uniforms[ name ] = value; return this;

	}
	_rebuildSource() {

		const source = shaderFor( this.uniforms, this._body || '' );
		this._compute.hlslSource = source;
		this._compute._compiled = null;

	}
	/**
		* Compiles the generated shader and validates PostUniforms reflection.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/HLSLPostPass').HLSLPostPass["compile"]>[0]} device - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/HLSLPostPass').HLSLPostPass["compile"]>[1]} [renderer=null] - Active renderer.
		* @returns {Promise<void>} Promise resolved when compiled.
		* @throws {Error} When reflection is missing or compilation fails.
		*/
	async compile( device, renderer = null ) {

		await super.compile( device, renderer );
		this._reflection = this.device.getShaderReflection?.( this._compute._compiled.shader ) ||
		this._compute._compiled.reflection;
		const cbuffer = this._reflection?.cbuffers?.[ 0 ];
		if ( ! cbuffer ) throw new Error( 'HLSLPostPass shader reflection did not expose PostUniforms' );
		const packer = new CBufferPacker( this._reflection, { cbuffer: cbuffer.name, alignment: 256 } );
		for ( const variable of cbuffer.vars ) {

			if ( Object.hasOwn( this.uniforms, variable.name ) ) packer.set( variable.name, this.uniforms[ variable.name ] );

		}

		packer.toUint8Array();

	}
	/**
		* Packs resource indices and user uniforms.
		* @param {Uint32Array} baseConstants - Input, output, width, and height constants.
		* @returns {Uint32Array} Packed constant words.
		* @throws {Error} When reflection is missing.
		*/
	constants( baseConstants ) {

		const cbuffer = this._reflection.cbuffers.find( ( entry ) => entry.name === 'PostUniforms' );
		if ( ! cbuffer ) throw new Error( 'HLSLPostPass PostUniforms reflection is missing' );
		const bytes = new Uint8Array( 256 ), floats = new Float32Array( bytes.buffer ),
			uints = new Uint32Array( bytes.buffer );
		const set = ( name, value, width = 1 ) => {

			const variable = cbuffer.vars.find( ( entry ) => entry.name === name );
			if ( ! variable ) return;
			const offset = variable.startOffset >>> 2;
			if ( Array.isArray( value ) || ArrayBuffer.isView( value ) ) {

				for ( let i = 0; i < width; i ++ ) floats[ offset + i ] = Number( value[ i ] ) || 0;

			} else if ( width > 1 ) {

				for ( let i = 0; i < width; i ++ ) floats[ offset + i ] = i === 0 ? Number( value ) || 0 : 0;

			} else if ( typeof value === 'boolean' || variable.varType === 'uint' ) uints[ offset ] = Number( value ) || 0;
			else floats[ offset ] = Number( value ) || 0;

		};

		set( 'inputIndex', baseConstants[ 0 ] ); set( 'outputIndex', baseConstants[ 1 ] );
		set( 'width', baseConstants[ 2 ] ); set( 'height', baseConstants[ 3 ] );
		for ( const variable of cbuffer.vars ) {

			if ( Object.hasOwn( this.uniforms, variable.name ) ) {

				// DXC may omit columns for reflected vectors and expose only the
				// packed byte size. Four bytes always represent one 32-bit lane.
				const width = Number( variable.columns ) ||
					Math.max( 1, Math.floor( ( Number( variable.sizeBytes ) || 4 ) / 4 ) );
				set( variable.name, this.uniforms[ variable.name ], width );

			}

		}

		return uints;

	}

}
