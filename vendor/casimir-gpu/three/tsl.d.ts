export * from './r187-types/src/nodes/TSL.js';
export {
	NodeMaterial, MeshBasicNodeMaterial, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial,
	MeshLambertNodeMaterial, MeshPhongNodeMaterial, MeshNormalNodeMaterial, MeshToonNodeMaterial,
	MeshMatcapNodeMaterial, PointsNodeMaterial, LineBasicNodeMaterial, LineDashedNodeMaterial,
	SpriteNodeMaterial,
} from './r187-types/src/materials/nodes/NodeMaterials.js';
import type NodeBuilder from './r187-types/src/nodes/core/NodeBuilder.js';
import type NodeFunction from './r187-types/src/nodes/core/NodeFunction.js';
import type Node from './r187-types/src/nodes/core/Node.js';

/** Native HLSL function declaration wrapper for TSL. */
export function hlslFn( code: string, includes?: readonly unknown[] ): {
	( parameters?: Record<string, Node | number | readonly number[]> | readonly ( Node | number | readonly number[] )[] ): Node<"vec3">;
};

/** Parser and runtime description for an inline HLSL function. */
export class HLSLNodeFunction extends NodeFunction {
	/** Parses one native HLSL function declaration. */
	constructor( source: string );
	/** Returns HLSL source with the declaration renamed to the requested identifier. */
	getCode( name?: string ): string;
}

/** Upstream NodeBuilder parser adapter for native HLSL functions. */
export class HLSLNodeParser {
	/** Parses a native HLSL function declaration into a callable description. */
	parseFunction( source: string ): HLSLNodeFunction;
}

/** Deterministic HLSL Shader Model 6.6 lowering backend for upstream r187 TSL. */
export class HLSLNodeBuilder extends NodeBuilder {
	/** Creates a lowering builder for one render object and renderer. */
	constructor( object: unknown, renderer: unknown );
	/** Native renderer used for graphics capability queries. */
	readonly nativeRenderer: unknown;
	/** Generated Shader Model 6.6 vertex source. */
	vertexShader: string | null;
	/** Generated Shader Model 6.6 pixel source. */
	fragmentShader: string | null;
	/** Generated Shader Model 6.6 compute source. */
	computeShader: string | null;
}
