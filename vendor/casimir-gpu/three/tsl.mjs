import FunctionNode from './src/upstream/nodes/code/FunctionNode.mjs';
import { nodeProxyConstructor } from './src/upstream/nodes/tsl/TSLCore.mjs';

export * from './src/upstream/nodes/TSL.mjs';
export { default as NodeMaterial } from './src/upstream/materials/nodes/NodeMaterial.mjs';
export { default as MeshBasicNodeMaterial } from './src/upstream/materials/nodes/MeshBasicNodeMaterial.mjs';
export { default as MeshStandardNodeMaterial } from './src/upstream/materials/nodes/MeshStandardNodeMaterial.mjs';
export { default as MeshPhysicalNodeMaterial } from './src/upstream/materials/nodes/MeshPhysicalNodeMaterial.mjs';
export { default as MeshLambertNodeMaterial } from './src/upstream/materials/nodes/MeshLambertNodeMaterial.mjs';
export { default as MeshPhongNodeMaterial } from './src/upstream/materials/nodes/MeshPhongNodeMaterial.mjs';
export { default as MeshNormalNodeMaterial } from './src/upstream/materials/nodes/MeshNormalNodeMaterial.mjs';
export { default as MeshToonNodeMaterial } from './src/upstream/materials/nodes/MeshToonNodeMaterial.mjs';
export { default as MeshMatcapNodeMaterial } from './src/upstream/materials/nodes/MeshMatcapNodeMaterial.mjs';
export { default as PointsNodeMaterial } from './src/upstream/materials/nodes/PointsNodeMaterial.mjs';
export { default as LineBasicNodeMaterial } from './src/upstream/materials/nodes/LineBasicNodeMaterial.mjs';
export { default as LineDashedNodeMaterial } from './src/upstream/materials/nodes/LineDashedNodeMaterial.mjs';
export { default as SpriteNodeMaterial } from './src/upstream/materials/nodes/SpriteNodeMaterial.mjs';
export { default as HLSLNodeBuilder } from './src/tsl/HLSLNodeBuilder.mjs';
export { default as HLSLNodeFunction } from './src/tsl/HLSLNodeFunction.mjs';
export { default as HLSLNodeParser } from './src/tsl/HLSLNodeParser.mjs';

/**
	* Wraps a native HLSL Shader Model 6.6 function as a TSL callable.
	* @param {string} code - A complete HLSL function declaration.
	* @param {ReadonlyArray<import('./src/upstream/nodes/code/FunctionNode.mjs').default>} [includes] - Included native functions.
	* @returns {import('./src/upstream/nodes/code/FunctionNode.mjs').default} A callable TSL function node.
	*/
export function hlslFn( code, includes = [] ) {

	const functionNode = new FunctionNode( code, includes, 'hlsl' );
	return nodeProxyConstructor( ( ...parameters ) => functionNode.call( ...parameters ), functionNode );

}
