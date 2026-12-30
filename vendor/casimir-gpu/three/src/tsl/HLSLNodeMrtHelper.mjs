import { normalWorld } from '../upstream/nodes/accessors/Normal.mjs';
import { positionLocal, positionWorld } from '../upstream/nodes/accessors/Position.mjs';
import { diffuseColor, metalness, roughness } from '../upstream/nodes/core/PropertyNode.mjs';
import { float, vec4 } from '../upstream/nodes/tsl/TSLBase.mjs';

export const MRT_SPLIT_UNIFORM_MATRICES = Object.freeze( [
	'casimirCurrUnjitteredVP',
	'casimirPrevUnjitteredVP',
	'casimirPrevModelMatrix',
] );

/**
 * Reports whether a NodeMaterial explicitly opted into 4-RT MRT Split-Lighting deferred GI
 * and uses an opaque triangle rasterization state compatible with the 4-RT G-Buffer pass.
 * @param {import('../upstream/materials/nodes/NodeMaterial.mjs').default | null | undefined} material - Candidate material.
 * @returns {boolean} True when eligible for 4-RT MRT Split-Lighting compilation.
 */
export function canNodeMaterialMrtSplit( material ) {

	return Boolean(
		material?.isNodeMaterial === true &&
		material.splitLighting === true &&
		material.transparent !== true &&
		( material.blending ?? 1 ) <= 1 &&
		material.isSpriteNodeMaterial !== true &&
		material.isPointsNodeMaterial !== true &&
		material.isLineBasicNodeMaterial !== true &&
		material.isLineDashedNodeMaterial !== true,
	);

}

/**
 * Appends world/local vertex motion flows and G-Buffer (`normalRoughness`, `albedoMetallic`)
 * fragment flows onto an HLSLNodeBuilder prior to TSL setup/analyze/generate stages.
 * @param {import('./HLSLNodeBuilder.mjs').HLSLNodeBuilder} builder - Active HLSL node builder.
 * @returns {void}
 */
export function attachSplitLightingFlows( builder ) {

	const material = builder.material;
	if ( ! material ) return;

	builder.addFlow( 'vertex', positionWorld );
	builder.addFlow( 'vertex', positionLocal );

	const isLitPbrFamily = material.isMeshStandardNodeMaterial === true ||
		material.isMeshLambertNodeMaterial === true ||
		material.isMeshPhongNodeMaterial === true;
	const isPbr = isLitPbrFamily && material.lights !== false &&
		material.outputNode === null && material.fragmentNode === null;
	let roughnessNode;
	let metalnessNode;
	if ( ! isPbr ) {

		roughnessNode = float( - 1.0 );
		metalnessNode = float( 0.0 );

	} else if ( material.isMeshStandardNodeMaterial === true ) {

		roughnessNode = roughness.clamp( 0.04, 1.0 );
		metalnessNode = metalness.clamp( 0.0, 1.0 );

	} else {

		const fallbackRough = material.isMeshPhongNodeMaterial === true
			? Math.min( 1, Math.max( 0.04, 2 / Math.sqrt( ( Number( material.shininess ) || 30 ) + 1 ) ) )
			: 0.92;
		roughnessNode = float( fallbackRough );
		metalnessNode = float( 0.0 );

	}

	builder.addFlow( 'fragment', vec4( normalWorld.normalize().mul( 0.5 ).add( 0.5 ), roughnessNode ) );
	builder.addFlow( 'fragment', vec4( diffuseColor.rgb.clamp( 0.0, 1.0 ), metalnessNode ) );

}

/**
 * Emits 4-RT MRT Split-Lighting HLSL SM 6.6 vertex and fragment shaders (`SV_Target0..3`)
 * matching BuiltinPipelineShaders STANDARD_MRT_PS and RadianceResolvePass contracts.
 * @param {import('./HLSLNodeBuilder.mjs').HLSLNodeBuilder} builder - Active HLSL node builder.
 * @param {Record<string, unknown>} parts - Lowered stage fragments, varyings, and resources.
 * @returns {void}
 */
export function emitMrtSplitShaders( builder, parts ) {

	const {
		common, inputMembers, varyingMembers, attributeCopies, varyingVariables,
		varyingCopies, vertexResources, vertex, fragment, interpolated, rawClipPosition, clipZRemap,
	} = parts;

	const baseSem = interpolated.length;
	const motionVaryings = `\tfloat4 casimirStableClip : TEXCOORD${ baseSem };\n` +
		`\tfloat4 casimirPrevStableClip : TEXCOORD${ baseSem + 1 };`;
	const allVaryingMembers = varyingMembers ? `${ varyingMembers }\n${ motionVaryings }` : motionVaryings;

	const vNodes = builder.flowNodes.vertex;
	const clipExpr = builder.format( vertex.results[ 0 ], vNodes[ 0 ].getNodeType( builder ), 'vec4' );
	const worldExpr = vNodes[ 1 ]
		? builder.format( vertex.results[ 1 ], vNodes[ 1 ].getNodeType( builder ), 'vec3' )
		: 'float3( 0.0f, 0.0f, 0.0f )';
	const localExpr = vNodes[ 2 ]
		? builder.format( vertex.results[ 2 ], vNodes[ 2 ].getNodeType( builder ), 'vec3' )
		: 'float3( 0.0f, 0.0f, 0.0f )';

	const fNodes = builder.flowNodes.fragment;
	const colorExpr = builder.format( fragment.results[ 0 ], fNodes[ 0 ].getNodeType( builder ), 'vec4' );
	const nrExpr = fNodes[ 1 ]
		? builder.format( fragment.results[ 1 ], fNodes[ 1 ].getNodeType( builder ), 'vec4' )
		: 'float4( 0.5f, 0.5f, 1.0f, -1.0f )';
	const amExpr = fNodes[ 2 ]
		? builder.format( fragment.results[ 2 ], fNodes[ 2 ].getNodeType( builder ), 'vec4' )
		: 'float4( 0.0f, 0.0f, 0.0f, 0.0f )';

	const fragmentResources = ( builder.uniforms.fragment || [] ).filter( ( uniform ) =>
		uniform.type === 'buffer' || uniform.type === 'storageBuffer' || uniform.type === 'indirectStorageBuffer' )
		.map( ( uniform ) => `${ builder._storageDescriptor( uniform.name )?.resource || 'RWByteAddressBuffer' } ${
			uniform.name } = ResourceDescriptorHeap[ NonUniformResourceIndex( ${ uniform.name }_srvIndex ) ];` ).join( '\n' );

	builder.vertexShader = `${ common }\nstruct CasimirVSInput {\n${ inputMembers }\n\tuint casimVertexIndex : SV_VertexID;\n\tuint casimInstanceIndex : SV_InstanceID;\n};\n` +
		`struct CasimirVSOutput {\n\tfloat4 position : SV_Position;\n${ allVaryingMembers }\n};\n` +
		`${ builder.getStructs( 'vertex' ) }\n${ vertexResources }\n${ builder.getCodes( 'vertex' ) }\n` +
		`CasimirVSOutput VSMain( CasimirVSInput input ) {\n` +
		`\tuint casimirVertexIndex = input.casimVertexIndex;\n\tuint casimirInstanceIndex = input.casimInstanceIndex;\n` +
		`${ attributeCopies }\n${ varyingVariables }\n${ builder.getVars( 'vertex', true ) }\n${ vertex.code }\n` +
		`\tCasimirVSOutput output;\n\toutput.position = ${ clipExpr };\n` +
		`${ clipZRemap !== undefined ? clipZRemap : ( rawClipPosition ? '' : '\toutput.position.z = 0.5f * ( output.position.w - output.position.z );\n' ) }` +
		`\toutput.casimirStableClip = mul( casimirCurrUnjitteredVP, float4( ${ worldExpr }, 1.0f ) );\n` +
		`\toutput.casimirPrevStableClip = mul( casimirPrevUnjitteredVP, mul( casimirPrevModelMatrix, float4( ${ localExpr }, 1.0f ) ) );\n` +
		`${ varyingCopies }\n\treturn output;\n}\n`;

	builder.fragmentShader = `${ common }\nstruct CasimirPSInput {\n\tfloat4 position : SV_Position;\n${ allVaryingMembers }\n\tbool casimirFrontFacing : SV_IsFrontFace;\n};\n` +
		`struct CasimirPSOutput {\n\tfloat4 color : SV_Target0;\n\tfloat4 normalRoughness : SV_Target1;\n\tfloat4 albedoMetallic : SV_Target2;\n\tfloat2 motion : SV_Target3;\n};\n` +
		`${ builder.getStructs( 'fragment' ) }\n${ fragmentResources }\n${ builder.getCodes( 'fragment' ) }\n` +
		`CasimirPSOutput PSMain( CasimirPSInput input ) {\n` +
		`\tfloat2 casimirFragCoord = input.position.xy;\n\tbool casimirFrontFacing = input.casimirFrontFacing;\n` +
		`${ varyingVariables }\n${ builder.getVars( 'fragment', true ) }\n${ fragment.code }\n` +
		`\tfloat2 casimirCurrUv = input.casimirStableClip.xy / max( input.casimirStableClip.w, 1.0e-6f ) * float2( 0.5f, -0.5f ) + 0.5f;\n` +
		`\tfloat2 casimirPrevUv = input.casimirPrevStableClip.xy / max( input.casimirPrevStableClip.w, 1.0e-6f ) * float2( 0.5f, -0.5f ) + 0.5f;\n` +
		`\tCasimirPSOutput output;\n` +
		`\toutput.color = ${ colorExpr };\n` +
		`\toutput.normalRoughness = ${ nrExpr };\n` +
		`\toutput.albedoMetallic = ${ amExpr };\n` +
		`\toutput.motion = casimirPrevUv - casimirCurrUv;\n` +
		`\treturn output;\n}\n`;

}
