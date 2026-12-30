import { BarrierKind, BarrierResourceKind, GpuTextureFormat, ResourceState, TextureUsage } from '@casimir-gpu/gpu';
import { RTPassBase } from './RTPassBase.mjs';
import { ATROUS_COMPOSE_SHADER, ATROUS_COPY_SHADER } from './ATrousDenoiseShader.mjs';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';

/** Edge-aware à-trous denoiser for ray-traced shadows, reflections, ReSTIR, and path-traced signals. */
export class ATrousDenoisePass extends RTPassBase {

	/**
		* Creates a denoising pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/ATrousDenoisePass').ATrousDenoisePass>[0]} [options] - Iterations, input and guide passes, composition, and inherited options.
		*/
	constructor( options = {} ) {

		super( options, 'denoise' );
		this.type = 'ATrousDenoisePass'; this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.iterations = Math.max( 1, Math.min( 4, Math.trunc( options.iterations || 3 ) ) );
		this.shadowPass = options.shadowPass || null;
		this.aoPass = options.aoPass || null;
		this.reflectionPass = options.reflectionPass || null;
		this.restirDiPass = options.restirDiPass || null;
		this.restirGiPass = options.restirGiPass || null;
		this.inputPass = options.inputPass || null;
		this.guidePass = options.guidePass || null;
		this._ping = null; this._pong = null;
		this._frameSnapshot = null;
		this.compose = options.compose !== false;
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'TransparentForwardPass' ];
		const dependencies = new Set( this.dependencies );
		for ( const key of [ 'inputPass', 'shadowPass', 'aoPass', 'reflectionPass',
			'restirDiPass', 'restirGiPass' ] ) {

			const pass = this[ key ];
			if ( pass && ( pass.id || pass.name || pass.type ) ) {

				dependencies.add( pass.id || pass.name || pass.type );

			}

		}

		this.dependencies = [ ...dependencies ];
		this._auxiliary = null;

	}

	/**
		* Compiles filter, copy, and composition pipelines.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/ATrousDenoisePass').ATrousDenoisePass["compile"]>[0]} device - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/ATrousDenoisePass').ATrousDenoisePass["compile"]>[1]} renderer - Active renderer.
		* @returns {Promise<this>} Compiled pass.
		*/
	async compile( device, renderer ) {

		await super.compile( device, renderer );
		const make = async ( source, entry ) => {

			const shader = device.createShaderModule( { source, stage: 'compute',
				entryPoint: entry, target: 'cs_6_6' } );
			await waitShaderDiagnostic( device, shader, `${this.name} ${entry}` );
			const pipeline = device.createComputePipeline( { shader, bindless: true } );
			return { shader, pipeline };

		};

		this._auxiliary = {
			copy: await make( ATROUS_COPY_SHADER, 'CopyMain' ),
			compose: await make( ATROUS_COMPOSE_SHADER, 'ComposeMain' ),
		};
		await waitNextFrame( device );
		return this;

	}

	_ensureOutputs() {

		const width = this.width, height = this.height;
		const fullWidth = this._renderer?.renderWidth || this._renderer?.viewport?.width || width;
		const fullHeight = this._renderer?.renderHeight || this._renderer?.viewport?.height || height;
		if ( ! this._ping || this._ping.width !== width || this._ping.height !== height ) {

			this._retireResource( this._ping );
			this._retireResource( this._pong );
			this._ping = this._createTexture();
			this._pong = this._createTexture();

		}

		if ( ! this._frameSnapshot || this._frameSnapshot.width !== fullWidth || this._frameSnapshot.height !== fullHeight ) {

			this._retireResource( this._frameSnapshot );
			this._frameSnapshot = this._device.createTexture( {
				width: fullWidth, height: fullHeight,
				format: GpuTextureFormat.RGBA16_FLOAT, bindless: true,
				usage: TextureUsage.STORAGE | TextureUsage.SAMPLED | TextureUsage.COPY_DST,
				label: `${this.name} snapshot`,
			} );

		}

	}

	_discover( graph ) {

		const declarations = graph?.passes || [];
		const enabled = ( candidate ) => candidate && candidate.enabled !== false &&
		declarations.every( ( entry ) => ! ( entry.pass === candidate ||
			entry.id === candidate.id || entry.name === candidate.name ) || entry.enabled );
		const find = ( kind ) => declarations.find( ( entry ) =>
			entry.enabled !== false && entry.pass?.enabled !== false &&
		entry.pass?.type === kind )?.pass || null;
		const active = {};
		for ( const key of [ 'shadowPass', 'aoPass', 'reflectionPass',
			'restirDiPass', 'restirGiPass' ] ) {

			active[ key ] = enabled( this[ key ] ) ? this[ key ] : find( {
				shadowPass: 'DXRShadowPass', aoPass: 'RTAOPass',
				reflectionPass: 'DXRReflectionPass', restirDiPass: 'ReSTIRDIPass',
				restirGiPass: 'ReSTIRGIPass',
			}[ key ] );

		}

		active.inputPass = enabled( this.inputPass ) ? this.inputPass :
			active.restirGiPass || active.restirDiPass || active.reflectionPass ||
		active.aoPass || active.shadowPass;
		active.guidePass = active.shadowPass || active.aoPass || null;
		return active;

	}

	/**
		* Records multi-iteration filtering and optional frame composition.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/ATrousDenoisePass').ATrousDenoisePass["record"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/ATrousDenoisePass').ATrousDenoisePass["record"]>[1]} [context] - Graph, frame targets, and renderer state.
		* @returns {this} This pass.
		*/
	record( encoder, context = {} ) {

		if ( this.enabled === false ) return this;
		const renderer = this._renderer;
		const fullWidth = renderer.renderWidth || renderer.viewport.width;
		const fullHeight = renderer.renderHeight || renderer.viewport.height;
		const width = Math.max( 1, Math.round( fullWidth * this.resolutionScale ) );
		const height = Math.max( 1, Math.round( fullHeight * this.resolutionScale ) );
		if ( this._autoSize && renderer?.viewport &&
			( this.width !== width || this.height !== height ) ) {

			this.width = width;
			this.height = height;
			this._retireResource( this._ping );
			this._retireResource( this._pong );
			this._ping = null; this._pong = null;

		}

		if ( this._frameSnapshot &&
			( this._frameSnapshot.width !== fullWidth || this._frameSnapshot.height !== fullHeight ) ) {

			this._retireResource( this._frameSnapshot );
			this._frameSnapshot = null;

		}

		const active = this._discover( context.graph || this._renderer?.renderGraph );
		this._activeInputPass = active.inputPass;
		this._activeGuidePass = active.guidePass;
		if ( ! active.inputPass ) {

			this._activeInputPass = null;
			return this;

		}

		this._ensureOutputs();
		let source = active.inputPass;
		let destination = this._ping;
		for ( let round = 0; round < this.iterations; round ++ ) {

			this._filterInput = source;
			this.filterStep = 1 << round;
			this._output = destination;
			super.record( encoder, context );
			source = { outputResource: destination };
			destination = destination === this._ping ? this._pong : this._ping;

		}

		this._filterInput = null;
		this._output = source.outputResource;
		this.outputResource = source.outputResource;
		if ( this.compose && context.frameTarget?.handle && this._auxiliary ) {

			const gpu = this._device, target = context.renderState?.colorTarget || context.frameTarget;
			const composeOut = context.renderState ? this._frameSnapshot : target;
			const fullWidth = renderer.renderWidth || renderer.viewport.width;
			const fullHeight = renderer.renderHeight || renderer.viewport.height;
			const descriptor = ( resource, view ) => resource?.handle
				? gpu.getDescriptorIndex( resource, view ) : 0;
			const channel = ( key ) => active[ key ] ? descriptor(
				active[ key ] === active.inputPass ? this.outputResource :
					active[ key ].outputResource, 'srv' ) : 0;
			const srv = ( resource ) => ( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource,
				stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			} );
			const uav = ( resource ) => ( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource,
				stateBefore: ResourceState.SHADER_READ_NON_PIXEL, stateAfter: ResourceState.UNORDERED_ACCESS,
			} );
			let baseTex = target;
			if ( ! context.renderState ) {

				encoder.barrier?.( [ srv( target ), uav( this._frameSnapshot ) ] );
				const copy = new Uint32Array( 16 );
				copy.set( [ descriptor( target, 'srv' ),
					descriptor( this._frameSnapshot, 'uav' ), fullWidth, fullHeight ] );
				encoder.dispatchCompute( { pipeline: this._auxiliary.copy.pipeline,
					workgroups: [ Math.ceil( fullWidth / 8 ), Math.ceil( fullHeight / 8 ), 1 ],
					constants: copy, explicitSync: true } );
				baseTex = this._frameSnapshot;

			}

			const composeBarriers = [ srv( baseTex ), uav( composeOut ) ];
			for ( const key of [ 'shadowPass', 'aoPass', 'reflectionPass', 'restirDiPass', 'restirGiPass' ] ) {

				const res = active[ key ] === active.inputPass ? this.outputResource : active[ key ]?.outputResource;
				if ( res?.handle ) composeBarriers.push( srv( res ) );

			}

			encoder.barrier?.( composeBarriers );
			const constants = new Uint32Array( 64 );
			const floats = new Float32Array( constants.buffer );
			constants.set( [
				descriptor( baseTex, 'srv' ), descriptor( renderer.gBuffer.depth, 'srv' ),
				descriptor( renderer.gBuffer.normalRoughness, 'srv' ), descriptor( composeOut, 'uav' ),
				descriptor( renderer.gBuffer.albedoMetallic, 'srv' ),
				channel( 'shadowPass' ), channel( 'aoPass' ), channel( 'restirDiPass' ),
				fullWidth, fullHeight, channel( 'restirGiPass' ),
				channel( 'reflectionPass' ),
			] );
			if ( renderer.gBufferPipeline._cameraPosition ) {

				floats.set( renderer.gBufferPipeline._cameraPosition, 12 );

			}

			floats[ 15 ] = renderer?.reversedDepthBuffer !== false ? 1.0 : 0.0;

			if ( renderer.gBufferPipeline._viewProjectionInverse ) {

				floats.set( renderer.gBufferPipeline._viewProjectionInverse, 16 );

			}

			encoder.dispatchCompute( { pipeline: this._auxiliary.compose.pipeline,
				workgroups: [ Math.ceil( fullWidth / 8 ), Math.ceil( fullHeight / 8 ), 1 ],
				constants, explicitSync: true } );
			if ( context.renderState ) context.renderState.colorTarget = composeOut;

		}

		this._activeInputPass = null;
		return this;

	}

	/** Releases denoiser pipelines and temporary textures. */
	dispose() {

		this._output = null;
		super.dispose();
		for ( const texture of [ this._ping, this._pong ] ) {

			if ( texture?.handle ) this._device?.destroy( texture );

		}

		this._ping = null; this._pong = null;
		this._frameSnapshot?.handle && this._device?.destroy( this._frameSnapshot );
		this._frameSnapshot = null;
		if ( this._auxiliary ) {

			for ( const item of Object.values( this._auxiliary ) ) {

				this._device.destroy( item.pipeline );
				this._device.destroy( item.shader );

			}

			this._auxiliary = null;

		}

	}

}
