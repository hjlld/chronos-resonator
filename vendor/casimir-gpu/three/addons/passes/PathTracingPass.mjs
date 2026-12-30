import { RTPassBase } from './RTPassBase.mjs';
import { EmissiveLightTable } from '../../src/raytracing/EmissiveLightTable.mjs';
import { buildPathTracingShader } from './PathTracingShader.mjs';

/** Progressive and real-time DXR 1.1 path-tracing pass with Streaming RIS, emissive NEE+MIS, and composable atomic hooks. */
export class PathTracingPass extends RTPassBase {

	/**
		* Creates a path-tracing pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/PathTracingPass').PathTracingPass>[0]} [options] - Samples per frame, visibility mode, accumulation, light sampling, takeover, output target, dependencies, and inherited tracing options.
		*/
	constructor( options = {} ) {

		super( { ...options, needsGBuffer: true }, 'path' );
		this.type = 'PathTracingPass'; this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.samplesPerFrame = Math.max( 1, Math.trunc( options.samplesPerFrame || 1 ) );
		this.primaryVisibility = options.primaryVisibility === 'gbuffer' ? 'gbuffer' : 'ray';
		this.accumulation = options.accumulation === 'none' ? 'none' : 'progressive';
		this.lightCandidates = Math.max( 1, Math.min( 32, Math.trunc( Number( options.lightCandidates ?? 8 ) || 8 ) ) );
		this.sampleEmissiveLights = options.sampleEmissiveLights !== false;
		this.emissiveLightTable = options.emissiveLightTable || null;
		this.worldLightGrid = options.worldLightGrid || null;
		this.useWorldRadianceCache = options.useWorldRadianceCache === true;
		this.takeover = options.takeover !== false;
		this.outputTarget = options.outputTarget || null;
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'OpaqueForwardPass' ];
		this._ownedEmissiveTable = null;
		this._activeEmissiveSrv = 0;

	}
	_shaderSource() {

		return buildPathTracingShader();

	}

	/**
		* Records path-tracing samples with optional emissive alias table sync and composable light-grid / SHaRC bindings.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/PathTracingPass').PathTracingPass["record"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/PathTracingPass').PathTracingPass["record"]>[1]} [context] - Scene, camera, lights, and G-buffer resources.
		* @returns {this} This pass.
		*/
	record( encoder, context = {} ) {

		this._activeEmissiveSrv = 0;
		if ( this.enabled !== false && this._device && context.scene ) {

			let table = this.emissiveLightTable;
			if ( ! table && this.sampleEmissiveLights ) {

				this._ownedEmissiveTable ??= new EmissiveLightTable( this._device );
				table = this._ownedEmissiveTable;

			}

			if ( table && typeof table.sync === 'function' ) {

				const snap = table.sync( context.scene );
				this._activeEmissiveSrv = snap?.triangleCount > 0 ? ( snap.srvIndex || 0 ) : 0;

			} else if ( table?.triangleCount > 0 && table.srvIndex > 0 ) {

				this._activeEmissiveSrv = table.srvIndex;

			}

		}

		super.record( encoder, context );
		return this;

	}

	/**
		* Releases compiled shaders, textures, history, and any internally owned emissive alias table.
		* @returns {void}
		*/
	dispose() {

		this._ownedEmissiveTable?.dispose();
		this._ownedEmissiveTable = null;
		this._activeEmissiveSrv = 0;
		super.dispose();

	}

}
