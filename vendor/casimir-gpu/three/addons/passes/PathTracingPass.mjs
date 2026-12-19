import { RTPassBase } from './RTPassBase.mjs';
import { buildPathTracingShader } from './PathTracingShader.mjs';

/** Progressive path-tracing pass using DXR 1.1 ray generation and accumulated samples. */
export class PathTracingPass extends RTPassBase {

	/**
		* Creates a path-tracing pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/PathTracingPass').PathTracingPass>[0]} [options] - Samples per frame, takeover, output target, dependencies, and inherited tracing options.
		*/
	constructor( options = {} ) {

		super( { ...options, needsGBuffer: true }, 'path' );
		this.type = 'PathTracingPass'; this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.samplesPerFrame = Math.max( 1, Math.trunc( options.samplesPerFrame || 1 ) );
		this.takeover = options.takeover !== false;
		this.outputTarget = options.outputTarget || null;
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'TransparentForwardPass' ];

	}
	_shaderSource() {

		return buildPathTracingShader();

	}

	/**
		* Records progressive path-tracing samples.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/PathTracingPass').PathTracingPass["record"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/PathTracingPass').PathTracingPass["record"]>[1]} [context] - Scene, camera, lights, and G-buffer resources.
		* @returns {this} This pass.
		*/
	record( encoder, context = {} ) {

		super.record( encoder, context );
		return this;

	}

}
