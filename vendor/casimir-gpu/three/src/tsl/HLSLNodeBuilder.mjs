import NodeBuilder from '../upstream/nodes/core/NodeBuilder.mjs';
import { WebGPUCoordinateSystem } from '../upstream/constants.mjs';
import HLSLNodeParser from './HLSLNodeParser.mjs';
import {
	attributeSemantics, createFacade, expandScalarSplats, methods, numericHelpers, samplerState, textureHelpers, types,
} from './HLSLNodeBuilderUtilities.mjs';
import {
	MRT_SPLIT_UNIFORM_MATRICES, attachSplitLightingFlows, emitMrtSplitShaders,
} from './HLSLNodeMrtHelper.mjs';

export { expandScalarSplats } from './HLSLNodeBuilderUtilities.mjs';

/** Lowers upstream r187 TSL nodes directly to deterministic HLSL Shader Model 6.6 source. */
class HLSLNodeBuilderImplementation extends NodeBuilder {

	constructor( object, renderer ) {

		super( object, createFacade( renderer ), new HLSLNodeParser() );
		this.nativeRenderer = renderer;
		this.coordinateSystem = WebGPUCoordinateSystem;
		this.allowEarlyReturns = true;
		this.includeHelpers = new Set();
		this.includeModels = false;
		this.mrtSplitLighting = false;
		this.builtinNames = [ 'modelMatrix', 'viewMatrix', 'projectionMatrix', 'modelViewMatrix',
			'normalMatrix', 'cameraPosition', 'time', 'deltaTime', 'lightsIndex', 'lightCount', 'ambientColor' ];

	}

	prebuild() {

		super.prebuild();
		if ( this.mrtSplitLighting === true && this.material !== null ) {

			attachSplitLightingFlows( this );

		}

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

		return /^(?:AppendStructuredBuffer|asm|bool|bool[234]|break|Buffer|ByteAddressBuffer|case|cbuffer|centroid|char|class|column_major|compile|const|ConsumeStructuredBuffer|continue|default|delete|discard|do|double|double[234]|else|enum|export|extern|false|float|float[234]|float[234]x[234]|for|function|goto|groupshared|half|half[234]|if|in|inline|inout|InputPatch|int|int[234]|interface|line|lineadj|linear|LineStream|long|matrix|min10float|min12int|min16float|min16int|min16uint|namespace|new|nointerpolation|noperspective|operator|out|OutputPatch|packoffset|pass|pixelfragment|point|PointStream|precise|register|return|row_major|RWBuffer|RWByteAddressBuffer|RWStructuredBuffer|RWTexture1D|RWTexture2D|RWTexture3D|sample|sampler|SamplerComparisonState|SamplerState|shared|short|signed|sizeof|snorm|stateblock|static|StaticSampler|string|struct|StructuredBuffer|switch|tbuffer|technique|template|texture|Texture1D|Texture2D|Texture2DArray|Texture3D|TextureCube|triangle|triangleadj|TriangleStream|true|try|typedef|typename|uint|uint[234]|uniform|union|unorm|unsigned|using|vector|vertexfragment|virtual|void|volatile|while)$/.test( name );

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

		const existing = this.attributes.find( ( entry ) => ( entry.sourceName ?? entry.name ) === name );
		if ( existing ) return existing;
		let semantic = attributeSemantics[ name ];
		if ( ! semantic ) {

			const used = new Set( this.attributes.map( ( entry ) => `${ entry.semanticName || 'TEXCOORD' }${ entry.semanticIndex ?? 0 }` ) );
			let index = 2;
			while ( used.has( `TEXCOORD${ index }` ) ) index ++;
			semantic = [ 0, 'TEXCOORD', index ];

		}

		const attribute = super.getAttribute( name, type );
		attribute.sourceName = name;
		attribute.semanticName = semantic[ 1 ]; attribute.semanticIndex = semantic[ 2 ] ?? 0;
		attribute.inputSlot = semantic[ 0 ]; attribute.binding = this.attributes.length;
		return attribute;

	}

	_ensureBufferAttributeSemantics() {

		if ( ! this.bufferAttributes?.length ) return;
		const used = new Set( this.attributes.map( ( entry ) => `${ entry.semanticName || 'TEXCOORD' }${ entry.semanticIndex ?? 0 }` ) );
		for ( const entry of this.bufferAttributes ) {

			if ( entry.semanticName && entry.semanticIndex !== undefined ) {

				used.add( `${ entry.semanticName }${ entry.semanticIndex }` );
				continue;

			}

			let index = 2;
			while ( used.has( `TEXCOORD${ index }` ) ) index ++;
			entry.semanticName = 'TEXCOORD';
			entry.semanticIndex = index;
			used.add( `TEXCOORD${ index }` );

		}

	}

	getAttributes( shaderStage ) {

		if ( shaderStage !== 'vertex' ) return '';
		this._ensureBufferAttributeSemantics();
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

		if ( this.mrtSplitLighting === true && this.material !== null ) {

			for ( const name of MRT_SPLIT_UNIFORM_MATRICES ) {

				if ( ! uniforms.some( ( uniform ) => uniform.name === name ) ) {

					declaration.push( `\tfloat4x4 ${ name };` );

				}

			}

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
		const results = [];
		const nodes = this.flowNodes[ shaderStage ];
		for ( const node of nodes ) {

			const data = this.getFlowData( node ); code += `\n${ data.code }`; result = data.result || result;
			results.push( data.result || '0.0' );

		}

		return { code, result, results };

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
		this._ensureBufferAttributeSemantics();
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
		const reversedZ = this.nativeRenderer?.reversedDepthBuffer !== false;
		const clipZRemap = rawClipPosition ? ''
			: ( reversedZ
				? '\toutput.position.z = 0.5f * ( output.position.w - output.position.z );\n'
				: '\toutput.position.z = 0.5f * ( output.position.z + output.position.w );\n' );
		if ( this.mrtSplitLighting === true ) {

			emitMrtSplitShaders( this, {
				common, inputMembers, varyingMembers, attributeCopies, varyingVariables,
				varyingCopies, vertexResources, vertex, fragment, interpolated, rawClipPosition, clipZRemap,
			} );
			return;

		}

		this.vertexShader = `${ common }\nstruct CasimirVSInput {\n${ inputMembers }\n\tuint casimVertexIndex : SV_VertexID;\n\tuint casimInstanceIndex : SV_InstanceID;\n};\nstruct CasimirVSOutput {\n\tfloat4 position : SV_Position;\n${ varyingMembers }\n};\n${ this.getStructs( 'vertex' ) }\n${ vertexResources }\n${ this.getCodes( 'vertex' ) }\nCasimirVSOutput VSMain( CasimirVSInput input ) {\n\tuint casimirVertexIndex = input.casimVertexIndex;\n\tuint casimirInstanceIndex = input.casimInstanceIndex;\n${ attributeCopies }\n${ varyingVariables }\n${ this.getVars( 'vertex', true ) }\n${ vertex.code }\n\tCasimirVSOutput output;\n\toutput.position = ${ this.format( vertex.result, this.flowNodes.vertex.at( - 1 ).getNodeType( this ), 'vec4' ) };\n${ clipZRemap }${ varyingCopies }\n\treturn output;\n}\n`;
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
