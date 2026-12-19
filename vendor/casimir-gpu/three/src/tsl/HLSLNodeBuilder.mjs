import NodeBuilder from '../upstream/nodes/core/NodeBuilder.mjs';
import { context } from '../upstream/nodes/core/ContextNode.mjs';
import { WebGPUCoordinateSystem } from '../upstream/constants.mjs';
import HLSLNodeParser from './HLSLNodeParser.mjs';

const types = {
	float: 'float', int: 'int', uint: 'uint', bool: 'bool', color: 'float3',
	vec2: 'float2', vec3: 'float3', vec4: 'float4',
	ivec2: 'int2', ivec3: 'int3', ivec4: 'int4',
	uvec2: 'uint2', uvec3: 'uint3', uvec4: 'uint4',
	bvec2: 'bool2', bvec3: 'bool3', bvec4: 'bool4',
	mat2: 'float2x2', mat3: 'float3x3', mat4: 'float4x4',
};

const methods = {
	mix: 'lerp', fract: 'frac', inversesqrt: 'rsqrt', dFdx: 'ddx', dFdy: 'ddy',
	dpdx: 'ddx', dpdy: 'ddy', fwidth: 'fwidth', atan: 'atan2',
	equal: 'CasimirEqual', notEqual: 'CasimirNotEqual', lessThan: 'CasimirLessThan',
	greaterThan: 'CasimirGreaterThan', lessThanEqual: 'CasimirLessThanEqual',
	greaterThanEqual: 'CasimirGreaterThanEqual', mod_float: 'CasimirMod',
	mod_vec2: 'CasimirMod', mod_vec3: 'CasimirMod', mod_vec4: 'CasimirMod',
	bitcast: 'asfloat', floatpack_snorm_2x16: 'CasimirPackSnorm2x16',
	floatpack_unorm_2x16: 'CasimirPackUnorm2x16',
	floatunpack_snorm_2x16: 'CasimirUnpackSnorm2x16',
	floatunpack_unorm_2x16: 'CasimirUnpackUnorm2x16',
};

const attributeSemantics = {
	position: [ 0, 'POSITION' ], normal: [ 0, 'NORMAL' ], uv: [ 0, 'TEXCOORD', 0 ],
	uv1: [ 0, 'TEXCOORD', 1 ], color: [ 0, 'COLOR', 0 ], tangent: [ 0, 'TANGENT' ],
	skinIndex: [ 0, 'BLENDINDICES', 0 ], skinWeight: [ 0, 'BLENDWEIGHTS', 0 ],
};

const samplerState = `
SamplerState CasimirLinearSampler : register( s0 );
SamplerState CasimirPointSampler : register( s1 );
`;

const numericHelpers = `
float CasimirMod( float x, float y ) { return x - y * floor( x / y ); }
float2 CasimirMod( float2 x, float2 y ) { return x - y * floor( x / y ); }
float3 CasimirMod( float3 x, float3 y ) { return x - y * floor( x / y ); }
float4 CasimirMod( float4 x, float4 y ) { return x - y * floor( x / y ); }
float CasimirMul( float a, float b ) { return a * b; }
float2 CasimirMul( float2 a, float2 b ) { return a * b; }
float3 CasimirMul( float3 a, float3 b ) { return a * b; }
float4 CasimirMul( float4 a, float4 b ) { return a * b; }
float2 CasimirMul( float a, float2 b ) { return a * b; }
float3 CasimirMul( float a, float3 b ) { return a * b; }
float4 CasimirMul( float a, float4 b ) { return a * b; }
float2 CasimirMul( float2 a, float b ) { return a * b; }
float3 CasimirMul( float3 a, float b ) { return a * b; }
float4 CasimirMul( float4 a, float b ) { return a * b; }
float2 CasimirMul( float2x2 a, float2 b ) { return mul( a, b ); }
float3 CasimirMul( float3x3 a, float3 b ) { return mul( a, b ); }
float4 CasimirMul( float4x4 a, float4 b ) { return mul( a, b ); }
float4 CasimirMul( float4x4 a, float3 b ) { return mul( a, float4( b, 0.0 ) ); }
float2 CasimirMul( float2 a, float2x2 b ) { return mul( a, b ); }
float3 CasimirMul( float3 a, float3x3 b ) { return mul( a, b ); }
float4 CasimirMul( float4 a, float4x4 b ) { return mul( a, b ); }
float2x2 CasimirMul( float2x2 a, float2x2 b ) { return mul( a, b ); }
float3x3 CasimirMul( float3x3 a, float3x3 b ) { return mul( a, b ); }
float4x4 CasimirMul( float4x4 a, float4x4 b ) { return mul( a, b ); }
`;

const textureHelpers = `
float4 CasimirTextureSample( uint srvIndex, float2 uv ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return texture.Sample( CasimirLinearSampler, uv );
}
float4 CasimirTextureSampleLevel( uint srvIndex, float2 uv, float level ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return texture.SampleLevel( CasimirLinearSampler, uv, level );
}
float4 CasimirTextureSampleGrad( uint srvIndex, float2 uv, float2 dx, float2 dy ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return texture.SampleGrad( CasimirLinearSampler, uv, dx, dy );
}
float4 CasimirTextureLoad( uint srvIndex, uint2 coordinate, uint level ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return texture.Load( int3( coordinate, level ) );
}
uint2 CasimirTextureSize( uint srvIndex, uint level ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	uint width, height, levels;
	texture.GetDimensions( level, width, height, levels );
	return uint2( width, height );
}
`;

function createFacade( renderer ) {

	const backend = {};
	return new Proxy( renderer || {}, {
		get( target, property ) {

			if ( property === 'contextNode' ) return target.contextNode?.isContextNode ? target.contextNode : context( {} );
			if ( property === 'backend' ) return backend;
			if ( property === 'library' ) return target.library || { fromMaterial: ( material ) => material?.isNodeMaterial ? material : null };
			if ( property === 'lighting' ) return target.lighting || { enabled: false };
			if ( property === 'coordinateSystem' ) return WebGPUCoordinateSystem;
			if ( property === 'debug' ) return { ...( target.debug || {} ),
				diagnostics: { keywords: false, ...( target.debug?.diagnostics || {} ) } };
			if ( property === 'isRenderer' ) return target.isRenderer ?? true;
			if ( property === 'getRenderTarget' ) return typeof target.getRenderTarget === 'function' ? target.getRenderTarget.bind( target ) : () => null;
			if ( property === 'getMRT' ) return typeof target.getMRT === 'function' ? target.getMRT.bind( target ) : () => null;
			if ( property === 'hasCompatibility' ) return typeof target.hasCompatibility === 'function' ? target.hasCompatibility.bind( target ) : () => false;
			if ( property === 'shadowMap' ) return target.shadowMap || { enabled: false };
			if ( property === 'reversedDepthBuffer' ) return target.reversedDepthBuffer ?? false;
			if ( property === 'logarithmicDepthBuffer' ) return target.logarithmicDepthBuffer ?? false;
			if ( property === 'outputColorSpace' ) return target.outputColorSpace || 'srgb';
			if ( property === 'currentSamples' ) return target.currentSamples ?? 0;
			const value = Reflect.get( target, property ); return typeof value === 'function' ? value.bind( target ) : value;

		},
	} );

}

export function expandScalarSplats( source ) {

	const expression = /\b(float|int|uint|bool)([234])\(/g;
	let cursor = 0, output = '', match;
	while ( ( match = expression.exec( source ) ) !== null ) {

		const open = expression.lastIndex, start = match.index;
		let depth = 1, close = open;
		while ( ++ close < source.length && depth > 0 ) {

			if ( source[ close ] === '(' ) depth ++;
			else if ( source[ close ] === ')' ) depth --;

		}

		if ( depth !== 0 ) break;
		const body = source.slice( open, close - 1 ), argumentsList = [];
		let argumentStart = 0, argumentDepth = 0, commas = 0;
		for ( let index = 0; index < body.length; index ++ ) {

			if ( body[ index ] === '(' ) argumentDepth ++;
			else if ( body[ index ] === ')' ) argumentDepth --;
			else if ( body[ index ] === ',' && argumentDepth === 0 ) {

				argumentsList.push( body.slice( argumentStart, index ).trim() ); argumentStart = index + 1; commas ++;

			}

		}

		argumentsList.push( body.slice( argumentStart ).trim() );
		if ( commas === 0 ) {

			const value = expandScalarSplats( argumentsList[ 0 ] );
			output += source.slice( cursor, start ) + `${ match[ 1 ] }${ match[ 2 ] }( ${
				Array( Number( match[ 2 ] ) ).fill( value ).join( ', ' ) } )`;
			cursor = close; expression.lastIndex = cursor;

		} else {

			expression.lastIndex = open + 1;

		}

	}

	return output + source.slice( cursor );

}

/** Lowers upstream r187 TSL nodes directly to deterministic HLSL Shader Model 6.6 source. */
class HLSLNodeBuilderImplementation extends NodeBuilder {

	constructor( object, renderer ) {

		super( object, createFacade( renderer ), new HLSLNodeParser() );
		this.nativeRenderer = renderer;
		this.coordinateSystem = WebGPUCoordinateSystem;
		this.allowEarlyReturns = true;
		this.includeHelpers = new Set();
		this.includeModels = false;
		this.builtinNames = [ 'modelMatrix', 'viewMatrix', 'projectionMatrix', 'modelViewMatrix',
			'normalMatrix', 'cameraPosition', 'time', 'deltaTime', 'lightsIndex', 'lightCount', 'ambientColor' ];

	}

	getType( type ) {

		return types[ type ] || type;

	}

	format( snippet, fromType, toType ) {

		return expandScalarSplats( super.format( snippet, fromType, toType ) );

	}

	isAvailable( name ) {

		return name === 'instance' || name === 'storageBuffer' || name === 'indirectStorageBuffer' || name === 'swizzleAssign';

	}

	isFlipY() {

		return false;

	}

	isReservedKeyword( name ) {

		return /^(?:AppendStructuredBuffer|asm|bool|break|case|cbuffer|class|compile|const|continue|ConsumeStructuredBuffer|default|do|double|else|extern|false|float|for|function|goto|groupshared|half|if|in|inline|inout|int|interface|line|lineadj|linear|matrix|namespace|nointerpolation|out|packoffset|pass|pixelfragment|precise|return|register|row_major|RWByteAddressBuffer|RWStructuredBuffer|sample|sampler|SamplerState|shared|snorm|stateblock|StaticSampler|string|struct|switch|tbuffer|technique|texture|Texture2D|true|try|typedef|uint|uniform|unorm|unsigned|vector|vertexfragment|void|volatile|while|ByteAddressBuffer|RWTexture2D)$/.test( name );

	}

	getMethod( method ) {

		if ( methods[ method ] ) return methods[ method ];
		if ( method === 'atan' ) return 'atan2';
		return method;

	}

	getFunctionOperator( operator ) {

		return null;

	}

	getTypedFunctionOperator( operator, typeA, typeB ) {

		return operator === '*' && ( this.isMatrix( typeA ) || this.isMatrix( typeB ) ) ? 'CasimirMul' : null;

	}

	getTernary( condition, consequent, alternate ) {

		return `( ${ condition } ? ${ consequent } : ${ alternate } )`;

	}

	getVectorSelect( condition, consequent, alternate, type ) {

		const hlslType = this.getType( type );
		return `${ alternate } + ${ hlslType }( ${ condition } ) * ( ${ consequent } - ${ alternate } )`;

	}

	getVertexIndex() {

		return 'casimirVertexIndex';

	}

	getInstanceIndex() {

		return this.shaderStage === 'compute' ? 'casimirDispatchThreadId.x' : 'casimirInstanceIndex';

	}

	getFrontFacing() {

		return 'casimirFrontFacing';

	}

	getFragCoord() {

		return 'casimirFragCoord';

	}

	getOutputStructName() {

		return 'CasimirFragmentOutputs';

	}

	generateArrayDeclaration( type, count ) {

		return `${ this.getType( type ) }[ ${ count } ]`;

	}

	generateStorageAccess( resource, index, type ) {

		if ( this._storageDescriptor( resource )?.structured === true ) return `${ resource }[ ${ index } ]`;
		const component = this.getComponentType( type );
		const length = this.getTypeLength( type );
		const reader = component === 'float' ? 'asfloat' : component === 'int' ? 'asint' : '';
		const base = `${ component === 'float' || component === 'int' ? reader + '( ' : '' }${ resource }.Load${
			length === 1 ? '' : length }( ${ index } * ${ length * 4 } )${ component === 'float' || component === 'int' ? ' )' : '' }`;
		return length === 4 ? base : length === 1 ? base : `${ base }.${ 'xyzw'.slice( 0, length ) }`;

	}

	generateStorageStore( resource, index, source, type ) {

		if ( this._storageDescriptor( resource )?.structured === true ) return `${ resource }[ ${ index } ] = ${ source };`;
		const component = this.getComponentType( type );
		const length = this.getTypeLength( type );
		const writer = component === 'float' ? 'asuint' : component === 'int' ? 'asuint' : '';
		const value = component === 'bool' ? `uint${ length > 1 ? length : '' }( ${ source } )` :
			writer ? `${ writer }( ${ source } )` : source;
		const stored = length === 3 ? `${ resource }.Store4( ${ index } * 16, ${ value }, 0u );` :
			`${ resource }.Store${ length === 1 ? '' : length }( ${ index } * ${ length * 4 }, ${ value } );`;
		return stored;

	}

	_storageDescriptor( resource ) {

		const uniform = this._getAllUniforms().find( ( entry ) => entry.name === resource );
		if ( ! uniform || uniform.type !== 'storageBuffer' ) return null;
		const node = uniform.node, value = node.value;
		const elementType = node.nodeType || node.getNodeType?.( this );
		const structured = {
			float: 'float', int: 'int', uint: 'uint', vec2: 'float2', ivec2: 'int2', uvec2: 'uint2',
			vec4: 'float4', ivec4: 'int4', uvec4: 'uint4',
		};
		const element = structured[ elementType ];
		if ( ! element ) return { resource: 'RWByteAddressBuffer', structured: false };
		const stride = value?.gpuBuffer?.stride ?? value?.stride ?? value?.itemSize * 4;
		const itemSize = value?.gpuBuffer?.itemSize ?? value?.itemSize ?? this.getTypeLength( elementType );
		return stride === itemSize * 4 ? { resource: `RWStructuredBuffer<${ element }>`, structured: true } :
			{ resource: 'RWByteAddressBuffer', structured: false };

	}

	generateStruct( type, membersLayout, values = null ) {

		const members = membersLayout.map( ( member ) => {

			const value = values?.[ member.name ];
			const snippet = value?.isNode ? value.build( this, member.type ) : this.generateConst( member.type );
			return `${ this.getType( member.type ) } ${ member.name } = ${ snippet };`;

		} ).join( ' ' );
		const result = `CasimirStruct_${ this.uniforms.index ++ } result; ${ members } return result;`;
		return `( { ${ result } } )`;

	}

	buildFunctionCode( shaderNode ) {

		const layout = shaderNode.layout, flowData = this.flowShaderNode( shaderNode );
		const parameters = layout.inputs.map( ( input ) => `${ this.getType( input.type ) } ${ input.name }` );
		return `${ this.getType( layout.type ) } ${ layout.name }( ${ parameters.join( ', ' ) } ) {\n${ flowData.vars }\n${ flowData.code }\n\treturn ${ flowData.result };\n}`;

	}

	generateTexture( texture, property, uv, depth = null, offset = null ) {

		this.includeModels = true;
		const coordinate = offset ? `( ${ uv } + ${ offset } )` : uv;
		return `CasimirTextureSample( ${ property }_srvIndex, ${ coordinate } )`;

	}

	generateTextureLod( texture, property, uv, depth = null, offset = null, level = '0.0' ) {

		this.includeModels = true;
		const coordinate = offset ? `( ${ uv } + ${ offset } )` : uv;
		return `CasimirTextureSampleLevel( ${ property }_srvIndex, ${ coordinate }, ${ level } )`;

	}

	generateTextureGrad( texture, property, uv, grad, depth = null, offset = null ) {

		this.includeModels = true;
		const coordinate = offset ? `( ${ uv } + ${ offset } )` : uv;
		return `CasimirTextureSampleGrad( ${ property }_srvIndex, ${ coordinate }, ${ grad[ 0 ] }, ${ grad[ 1 ] } )`;

	}

	generateTextureLoad( texture, property, coordinate, level = '0u', depth = null, offset = null ) {

		this.includeModels = true;
		return `CasimirTextureLoad( ${ property }_srvIndex, ${ coordinate }, ${ level } )`;

	}

	generateTextureSize( texture, property, level = '0u' ) {

		this.includeModels = true;
		return `CasimirTextureSize( ${ property }_srvIndex, ${ level } )`;

	}

	generateTextureLevel( texture, property, uv, level, depth = null, offset = null ) {

		return this.generateTextureLod( texture, property, uv, depth, offset, level );

	}

	generateTextureBias( texture, property, uv, bias, depth = null, offset = null ) {

		return this.generateTexture( texture, property, uv, depth, offset );

	}

	getAttribute( name, type ) {

		let semantic = attributeSemantics[ name ];
		if ( ! semantic ) {

			const used = new Set( this.attributes.map( ( attribute ) => attribute.semanticName ) );
			let index = 0; while ( used.has( `TEXCOORD${ index }` ) ) index ++;
			semantic = [ 0, 'TEXCOORD', index ];

		}

		const attribute = super.getAttribute( name, type );
		attribute.semanticName = semantic[ 1 ]; attribute.semanticIndex = semantic[ 2 ] ?? 0;
		attribute.inputSlot = semantic[ 0 ]; attribute.binding = this.attributes.length;
		return attribute;

	}

	getAttributes( shaderStage ) {

		if ( shaderStage !== 'vertex' ) return '';
		const attributes = this.getAttributesArray();
		return attributes.map( ( attribute, index ) => {

			const semantic = attribute.semanticName || 'TEXCOORD';
			const semanticIndex = attribute.semanticIndex ?? ( semantic === 'TEXCOORD' ? index : 0 );
			return `${ this.getType( attribute.type ) } ${ attribute.name } : ${ semantic }${ semanticIndex }`;

		} ).join( '; ' );

	}

	getVaryings( shaderStage ) {

		if ( shaderStage !== 'vertex' && shaderStage !== 'fragment' ) return '';
		const names = new Set(), snippets = [];
		const vars = this.vars[ shaderStage ] || ( this.vars[ shaderStage ] = [] );
		for ( const varying of this.varyings ) {

			if ( names.has( varying.name ) || varying.needsInterpolation !== true ) {

				if ( shaderStage === 'vertex' && vars.includes( varying ) === false ) vars.push( varying );
				continue;

			}

			names.add( varying.name );
			const prefix = /^(?:int|uint|ivec|uvec)/.test( varying.type ) ? 'nointerpolation ' : '';
			snippets.push( `${ prefix }${ this.getType( varying.type ) } ${ varying.name } : TEXCOORD${ snippets.length }` );

		}

		return snippets.join( '; ' );

	}

	_getAllUniforms() {

		const found = new Map(), stageOrder = [ 'vertex', 'fragment', 'compute' ];
		for ( const stage of stageOrder ) {

			for ( const uniform of this.uniforms[ stage ] || [] ) {

				const key = uniform.name;
				if ( ! found.has( key ) ) found.set( key, uniform );

			}

		}

		return [ ...found.values() ];

	}

	getUniforms() {

		const uniforms = this._getAllUniforms();
		const declaration = [ 'cbuffer CasimirNodeUniforms : register( b0 ) {' ];
		for ( const name of this.material === null ? [] : this.builtinNames ) {

			if ( uniforms.some( ( uniform ) => uniform.name === name ) ) continue;
			const type = /Matrix$/.test( name ) ? 'float4x4' : /Position$/.test( name ) || /ambientColor$/.test( name ) ? 'float4' : 'float';
			declaration.push( `\t${ type } ${ name };` );

		}

		for ( const uniform of uniforms ) {

			if ( uniform.type === 'texture' || uniform.type === 'depthTexture' || uniform.type === 'cubeTexture' || uniform.type === 'texture3D' || uniform.type === 'storageTexture' || uniform.type === 'buffer' || uniform.type === 'storageBuffer' || uniform.type === 'indirectStorageBuffer' ) {

				declaration.push( `\tuint ${ uniform.name }_srvIndex;` );

			} else {

				const array = uniform.count > 0 ? `[ ${ uniform.count } ]` : '';
				declaration.push( `\t${ this.getType( uniform.type ) } ${ uniform.name }${ array };` );

			}

		}

		declaration.push( '};' );
		return declaration.join( '\n' );

	}

	getStructs( shaderStage ) {

		return ( this.structs[ shaderStage ] || [] ).map( ( struct ) =>
			`struct ${ struct.name } { ${ struct.members.map( ( member ) => `${ this.getType( member.type ) } ${ member.name };` ).join( ' ' ) } };`
		).join( '\n' );

	}

	_emitFlow( shaderStage ) {

		let code = this.flowCode[ shaderStage ] || '', result = '0.0';
		const nodes = this.flowNodes[ shaderStage ];
		for ( const node of nodes ) {

			const data = this.getFlowData( node ); code += `\n${ data.code }`; result = data.result || result;

		}

		return { code, result };

	}

	buildCode() {

		const isCompute = this.material === null;
		if ( isCompute ) {

			const flow = this._emitFlow( 'compute' );
			const buffers = this._getAllUniforms().filter( ( uniform ) => uniform.type === 'buffer' || uniform.type === 'storageBuffer' || uniform.type === 'indirectStorageBuffer' );
			const resources = buffers.map( ( uniform ) => `${
				this._storageDescriptor( uniform.name )?.resource || 'RWByteAddressBuffer' } ${ uniform.name } = ResourceDescriptorHeap[ NonUniformResourceIndex( ${ uniform.name }_srvIndex ) ];` ).join( '\n' );
			this.computeShader = `// Generated by Casimir HLSLNodeBuilder (cs_6_6)\n${ this.getUniforms() }\n${ samplerState }\n${ numericHelpers }\n${ textureHelpers }\n${ this.getStructs( 'compute' ) }\n${ this.getCodes( 'compute' ) }\n[ numthreads( 64, 1, 1 ) ]\nvoid CSMain( uint3 casimirDispatchThreadId : SV_DispatchThreadID ) {\n${ resources }\n${ this.getVars( 'compute', true ) }\n${ flow.code }\n}\n`;
			return;

		}

		const vertex = this._emitFlow( 'vertex' ), fragment = this._emitFlow( 'fragment' );
		const attributes = this.getAttributesArray();
		const inputMembers = attributes.map( ( attribute ) => {

			const semantic = attribute.semanticName || 'TEXCOORD';
			return `\t${ this.getType( attribute.type ) } ${ attribute.name } : ${ semantic }${ attribute.semanticIndex ?? 0 };`;

		} ).join( '\n' );
		const vertexVaryings = this.getVaryings( 'vertex' ), fragmentVaryings = this.getVaryings( 'fragment' );
		const varyingMembers = vertexVaryings.split( '; ' ).filter( Boolean ).map( ( value ) => `\t${ value };` ).join( '\n' );
		const attributeCopies = attributes.map( ( attribute ) => `${ this.getType( attribute.type ) } ${ attribute.name } = input.${ attribute.name };` ).join( '\n' );
		const interpolated = [ ...new Map( this.varyings.filter( ( varying ) => varying.needsInterpolation === true )
			.map( ( varying ) => [ varying.name, varying ] ) ).values() ];
		const vertexVaryingVariables = interpolated.map( ( varying ) =>
			`${ this.getType( varying.type ) } ${ varying.name } = ( ${ this.getType( varying.type ) } )0;` ).join( '\n' );
		const fragmentVaryingVariables = interpolated.map( ( varying ) =>
			`${ this.getType( varying.type ) } ${ varying.name } = input.${ varying.name };` ).join( '\n' );
		const varyingCopies = interpolated.map( ( varying ) => `\toutput.${ varying.name } = ${ varying.name };` ).join( '\n' );
		let varyingEmission = 0;
		const varyingVariables = { toString: () => varyingEmission ++ === 0 ? vertexVaryingVariables : fragmentVaryingVariables };
		const common = `// Generated by Casimir HLSLNodeBuilder\n${ this.getUniforms() }\n${ samplerState }\n${ numericHelpers }\n${ textureHelpers }`;
		const vertexResources = ( this.uniforms.vertex || [] ).filter( ( uniform ) =>
			uniform.type === 'buffer' || uniform.type === 'storageBuffer' || uniform.type === 'indirectStorageBuffer' )
			.map( ( uniform ) => `${ this._storageDescriptor( uniform.name )?.resource || 'RWByteAddressBuffer' } ${
				uniform.name } = ResourceDescriptorHeap[ NonUniformResourceIndex( ${ uniform.name }_srvIndex ) ];` ).join( '\n' );
		const rawClipPosition = this.material?.casimirRawClipPosition === true;
		this.vertexShader = `${ common }\nstruct CasimirVSInput {\n${ inputMembers }\n\tuint casimVertexIndex : SV_VertexID;\n\tuint casimInstanceIndex : SV_InstanceID;\n};\nstruct CasimirVSOutput {\n\tfloat4 position : SV_Position;\n${ varyingMembers }\n};\n${ this.getStructs( 'vertex' ) }\n${ vertexResources }\n${ this.getCodes( 'vertex' ) }\nCasimirVSOutput VSMain( CasimirVSInput input ) {\n\tuint casimirVertexIndex = input.casimVertexIndex;\n\tuint casimirInstanceIndex = input.casimInstanceIndex;\n${ attributeCopies }\n${ varyingVariables }\n${ this.getVars( 'vertex', true ) }\n${ vertex.code }\n\tCasimirVSOutput output;\n\toutput.position = ${ this.format( vertex.result, this.flowNodes.vertex.at( - 1 ).getNodeType( this ), 'vec4' ) };\n${ rawClipPosition ? '' : '\toutput.position.z = 0.5f * ( output.position.z + output.position.w );\n' }${ varyingCopies }\n\treturn output;\n}\n`;
		this.fragmentShader = `${ common }\nstruct CasimirPSInput {\n\tfloat4 position : SV_Position;\n${ varyingMembers }\n\tbool casimirFrontFacing : SV_IsFrontFace;\n};\nstruct CasimirPSOutput {\n\tfloat4 color : SV_Target0;\n};\n${ this.getStructs( 'fragment' ) }\n${ this.getCodes( 'fragment' ) }\nCasimirPSOutput PSMain( CasimirPSInput input ) {\n\tfloat2 casimirFragCoord = input.position.xy;\n\tbool casimirFrontFacing = input.casimirFrontFacing;\n${ varyingVariables }\n${ this.getVars( 'fragment', true ) }\n${ fragment.code }\n\tCasimirPSOutput output;\n\toutput.color = ${ this.format( fragment.result, this.flowNodes.fragment.at( - 1 ).getNodeType( this ), 'vec4' ) };\n\treturn output;\n}\n`;

	}

}

/**
	* Lowers upstream r187 TSL nodes to native HLSL Shader Model 6.6 source.
	*/
export class HLSLNodeBuilder extends HLSLNodeBuilderImplementation {

	/**
		* Creates a lowering builder for one render object.
		* @param {import('../upstream/core/Object3D.mjs').Object3D} object - Render object containing a NodeMaterial and geometry.
		* @param {Record<string, unknown>} renderer - Native renderer or compatible graphics facade.
		*/
	constructor( object, renderer ) {

		super( object, renderer );

	}

}

export default HLSLNodeBuilder;
