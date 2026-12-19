import { warn } from '../../utils.mjs';

// Non-PURE exports list, side-effects are required here.
// TSL Base Syntax

export * from './TSLCore.mjs'; // float(), vec2(), vec3(), vec4(), mat3(), mat4(), Fn(), If(), element(), nodeObject(), nodeProxy(), ...
export * from '../core/ArrayNode.mjs'; // array(), .toArray()
export * from '../core/UniformNode.mjs'; // uniform()
export * from '../core/PropertyNode.mjs'; // property()  <-> TODO: Separate Material Properties in other file
export * from '../core/AssignNode.mjs'; // .assign()
export * from '../code/FunctionCallNode.mjs'; // .call()
export * from '../math/OperatorNode.mjs'; // .add(), .sub(), ...
export * from '../math/MathNode.mjs'; // abs(), floor(), ...
export * from '../math/ConditionalNode.mjs'; // select(), ...
export * from '../core/ContextNode.mjs'; // .context()
export * from '../core/VarNode.mjs'; // .var() -> TODO: Maybe rename .toVar() -> .var()
export * from '../core/VaryingNode.mjs'; // varying(), vertexStage()
export * from '../display/ColorSpaceNode.mjs'; // .toColorSpace()
export * from '../display/ToneMappingNode.mjs'; // .toToneMapping()
export * from '../accessors/BufferAttributeNode.mjs'; // .toAttribute()
export * from '../gpgpu/ComputeNode.mjs'; // .compute()
export * from '../core/IsolateNode.mjs'; // .isolate()
export * from '../core/BypassNode.mjs'; // .bypass()
export * from '../utils/Remap.mjs'; // .remap(), .remapClamp()
export * from '../code/ExpressionNode.mjs'; // expression()
export * from '../utils/Discard.mjs'; // Discard(), Return()
export * from '../display/RenderOutputNode.mjs'; // .renderOutput()
export * from '../utils/DebugNode.mjs'; // debug()
export * from '../core/SubBuildNode.mjs'; // subBuild()
export * from '../core/InspectorNode.mjs'; // inspector(), .toInspector()

export function addNodeElement( name/*, nodeElement*/ ) {

	warn( 'TSL: AddNodeElement has been removed in favor of tree-shaking. Trying add', name );

}
