import { RTPassBase } from './RTPassBase.mjs';
import { RT_SHADOW_SHADER as RTShadowShader } from './RTShadowShader.mjs';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';

class ShadowPass extends RTPassBase {

	constructor( options = {} ) {

		super( options, 'shadow' );
		this.type = 'DXRShadowPass'; this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.mode = options.mode === 'rtpso' ? 'rtpso' : 'rayquery';
		this.samplesPerPixel = Math.max( 1, Math.trunc( options.samplesPerPixel || 1 ) );
		this.lightIndex = Number.isInteger( options.lightIndex ) ? options.lightIndex : - 1;

	}

	async compile( device, renderer ) {

		if ( this.mode !== 'rtpso' ) return super.compile( device, renderer );
		if ( this._compiled?.device === device ) return this;
		this._device = device; this._renderer = renderer;
		this.width = this.width || renderer.renderWidth || renderer.viewport.width;
		this.height = this.height || renderer.renderHeight || renderer.viewport.height;
		const modules = [
			[ 'raygen', 'RayGen' ], [ 'miss', 'Miss' ],
			[ 'closesthit', 'ClosestHit' ], [ 'anyhit', 'AnyHit' ],
		];
		const shaders = {};
		for ( const [ stage, entry ] of modules ) {

			const shader = device.createShaderModule( {
				source: RTShadowShader, stage, entryPoint: entry, target: 'lib_6_6',
			} );
			await waitShaderDiagnostic( device, shader, `${this.name} ${entry}` );
			shaders[ entry ] = shader;

		}

		const pipeline = device.createRayTracingPipeline( {
			rayGenShader: shaders.RayGen, missShader: shaders.Miss,
			closestHitShader: shaders.ClosestHit, anyHitShader: shaders.AnyHit,
			anyHitExport: 'AnyHit', maxPayloadBytes: 16,
			maxAttributeBytes: 8, maxTraceRecursionDepth: 1,
		} );
		await waitNextFrame( device );
		if ( ! pipeline?.handle ) throw new Error( `${this.name} RTPSO creation failed` );
		this._compiled = { device, pipeline, shaders };
		this._ensureOutputs();
		return this;

	}

	record( encoder, context = {} ) {

		if ( this.enabled === false ) return this;
		if ( this.mode !== 'rtpso' ) return super.record( encoder, context );
		if ( ! this._compiled ) throw new Error( `${this.name} must be compiled first` );
		const renderer = this._renderer, g = renderer.gBuffer;
		const width = renderer.renderWidth || renderer.viewport.width;
		const height = renderer.renderHeight || renderer.viewport.height;
		const acceleration = renderer.accelerationStructures.get( context.scene );
		const table = renderer.gBufferPipeline.table;
		if ( ! g || ! acceleration?.tlas || ! table?.buffer ) {

			throw new Error( `${this.name} requires G-Buffer and TLAS` );

		}

		if ( this._autoSize && renderer?.viewport &&
			( this.width !== width || this.height !== height ) ) {

			this.width = width;
			this.height = height;
			if ( ! this.output?.handle ) {

				this._output?.handle && this._device.destroy( this._output );
				this._output = null;

			}

			this._history?.handle && this._device.destroy( this._history );
			this._history = null;
			this._historyValid = false;
			this.outputResource = null;

		}

		this._ensureOutputs();
		const signature = this._sceneSignature( context, acceleration, table );
		const changed = signature !== this._signature;
		this.sampleCount = changed ? 1 : this.sampleCount + 1;
		if ( changed ) this._signature = signature;
		const constants = new Uint32Array( 64 );
		const floats = new Float32Array( constants.buffer );
		const index = ( resource, view ) => resource?.handle ?
			this._device.getDescriptorIndex( resource, view ) : 0;
		constants[ 0 ] = acceleration.srvIndex; constants[ 1 ] = table.srvIndex;
		constants[ 2 ] = index( g.depth, 'srv' ); constants[ 3 ] = index( g.normalRoughness, 'srv' );
		constants[ 4 ] = index( g.albedoMetallic, 'srv' ); constants[ 5 ] = index( g.motionVectors, 'srv' );
		constants[ 6 ] = index( this._output, 'uav' ); constants[ 7 ] = context.lights?.srvIndex || 0;
		constants[ 10 ] = this.width; constants[ 11 ] = this.height;
		constants[ 12 ] = context.lights?.count || 0;
		constants[ 13 ] = this.samplesPerPixel;
		constants[ 14 ] = this.lightIndex >= 0 ? this.lightIndex : 0xffffffff;
		constants[ 15 ] = this.sampleCount;
		floats[ 16 ] = this.lightRadius; floats[ 17 ] = this.bias;
		floats.set( renderer.gBufferPipeline._viewProjectionInverse || new Float32Array( 16 ), 24 );
		floats.set( renderer.gBufferPipeline._previousViewProj || new Float32Array( 16 ), 40 );
		floats.set( renderer.gBufferPipeline._cameraPosition || [ 0, 0, 0, 1 ], 56 );
		encoder.dispatchRays( {
			pipeline: this._compiled.pipeline, width: this.width, height: this.height,
			depth: 1, constants, output: this._output,
		} );
		this.lastConstants = constants;
		this.outputResource = this._output;
		return this;

	}

}
export { ShadowPass as DXRShadowPass };
