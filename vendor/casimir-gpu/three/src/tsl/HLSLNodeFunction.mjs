import NodeFunction from '../upstream/nodes/core/NodeFunction.mjs';
import NodeFunctionInput from '../upstream/nodes/core/NodeFunctionInput.mjs';

const hlslTypes = {
	float: 'float', int: 'int', uint: 'uint', bool: 'bool',
	float2: 'vec2', float3: 'vec3', float4: 'vec4',
	int2: 'ivec2', int3: 'ivec3', int4: 'ivec4',
	uint2: 'uvec2', uint3: 'uvec3', uint4: 'uvec4',
	bool2: 'bvec2', bool3: 'bvec3', bool4: 'bvec4',
	float2x2: 'mat2', float3x3: 'mat3', float4x4: 'mat4',
	Texture2D: 'texture', TextureCube: 'cubeTexture', Texture2DArray: 'texture',
	Texture3D: 'texture3D', RWTexture2D: 'storageTexture',
	SamplerState: 'sampler', SamplerComparisonState: 'sampler',
};

function splitInputs( source ) {

	const inputs = []; let start = 0, depth = 0;
	for ( let index = 0; index <= source.length; index ++ ) {

		const character = source[ index ];
		if ( character === '<' || character === '(' || character === '[' ) depth ++;
		else if ( character === '>' || character === ')' || character === ']' ) depth --;
		if ( ( character === ',' && depth === 0 ) || index === source.length ) {

			const input = source.slice( start, index ).trim(); if ( input ) inputs.push( input );
			start = index + 1;

		}

	}

	return inputs;

}

/** Native HLSL function description consumed by upstream FunctionNode. */
class HLSLNodeFunction extends NodeFunction {

	constructor( source ) {

		const declaration = source.match( /^\s*([A-Za-z_]\w*(?:\d(?:x\d)?)?)\s+([A-Za-z_]\w*)\s*\(([\s\S]*?)\)\s*\{/ );
		if ( ! declaration ) {

			if ( /^\s*(?:@\w+[\s\S]*?)?\bfn\s+[A-Za-z_]\w*\s*\(/.test( source ) ) {

				throw new Error( 'HLSLNodeFunction: WGSL function syntax (`wgslFn`) is not supported by NativeRenderer; port custom shader functions to HLSL SM 6.6 using `hlslFn`.' );

			}

			if ( /\b(?:vec[234]|ivec[234]|uvec[234]|mat[234]|sampler2D|layout\s*\()/.test( source ) ) {

				throw new Error( 'HLSLNodeFunction: GLSL function syntax (`glslFn`) is not supported by NativeRenderer; port custom shader functions to HLSL SM 6.6 using `hlslFn`.' );

			}

			throw new Error( 'HLSLNodeFunction: Function is not an HLSL code declaration.' );

		}
		const inputsCode = declaration[ 3 ];
		const inputs = splitInputs( inputsCode ).map( ( value ) => {

			const match = value.match( /^(?:(in|out|inout)\s+)?([A-Za-z_]\w*)(?:<[^>]+>)?\s+([A-Za-z_]\w*)(?:\[\s*(\d+)\s*\])?$/ );
			if ( ! match ) throw new Error( `HLSLNodeFunction: Unsupported input "${value}".` );
			const hlslType = match[ 2 ], type = hlslTypes[ hlslType ];
			if ( ! type ) throw new Error( `HLSLNodeFunction: Unsupported input type "${hlslType}".` );
			return new NodeFunctionInput( type, match[ 3 ], match[ 4 ] ? Number( match[ 4 ] ) : null, match[ 1 ] || '' );

		} );
		const outputType = declaration[ 1 ];
		const type = outputType === 'void' ? 'void' : hlslTypes[ outputType ];
		if ( type === undefined ) throw new Error( `HLSLNodeFunction: Unsupported output type "${outputType}".` );
		super( type, inputs, declaration[ 2 ] );
		this.source = source.trim();
		this.originalName = declaration[ 2 ];
		this.outputType = outputType;
		this.inputsCode = inputsCode;

	}

	getCode( name = this.name ) {

		return this.source.replace( new RegExp( `(\\b[A-Za-z_]\\w*(?:\\d(?:x\\d)?)?\\s+)${ this.originalName }(\\s*\\()` ), `$1${ name }$2` );

	}

}

export default HLSLNodeFunction;
