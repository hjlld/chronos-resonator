import { BarrierKind, BarrierResourceKind, ResourceState, TextureUsage } from '@casimir-gpu/gpu';
import { ComputePass } from '../../src/renderer/ComputePass.mjs';
import { waitNextFrame } from '../../src/renderer/UniformPacker.mjs';
import { constantFloat } from './PostPassBase.mjs';
import {
	DOF_BOKEH_SOURCE, DOF_COMPOSITE_SOURCE, DOF_PREFILTER_SOURCE,
} from './PostShaders.mjs';

const DISPATCH = ( width, height ) => [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ];

function srvBarrier( texture ) {

	return {
		kind: BarrierKind.TRANSITION,
		resourceKind: BarrierResourceKind.TEXTURE,
		resource: texture,
		stateBefore: ResourceState.UNORDERED_ACCESS,
		stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
	};

}

function uavBarrier( texture ) {

	return {
		kind: BarrierKind.TRANSITION,
		resourceKind: BarrierResourceKind.TEXTURE,
		resource: texture,
		stateBefore: ResourceState.SHADER_READ_NON_PIXEL,
		stateAfter: ResourceState.UNORDERED_ACCESS,
	};

}

/** @typedef {{ focusDistance?: number; focalLength?: number; fStop?: number; aperture?: number; maxBlur?: number; combine?: boolean; enabled?: boolean; id?: string; name?: string; dependencies?: string[] }} DepthOfFieldPassParameters */

/** 3-stage Half-Res Tile Max-CoC Depth-of-Field pass with zero-trig 16-tap Vogel-disk bokeh. */
export class DepthOfFieldPass {

	/**
		* Creates a depth-of-field pass.
		* @param {DepthOfFieldPassParameters} [options] - Focus, lens, blur, and fusion settings.
		*/
	constructor( options = {} ) {

		this.type = 'DepthOfFieldPass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.needsGBuffer = true;
		this.needsDepthOnly = true;
		this.combine = options.combine !== false;
		this.dependencies = Array.isArray( options.dependencies ) && options.dependencies.length > 0
			? options.dependencies.slice() : [ 'TransparentForwardPass' ];
		this._explicitDependencies = Array.isArray( options.dependencies ) && options.dependencies.length > 0;
		this.focusDistance = Number( options.focusDistance ?? 10 );
		this.focalLength = Number( options.focalLength ?? 50 ) / 1000;
		this.fStop = Number( options.fStop ?? 2.8 );
		this.maxBlur = Number( options.maxBlur ?? 12 );
		this.device = null; this.renderer = null; this._pipelines = null;
		this._targets = null; this._output = null; this.dofTexture = null;
		this._registered = false; this._disposed = false;
		this.frame = 0;

	}

	/**
		* Registers the depth-of-field pass with a render graph.
		* @param {import('@casimir-gpu/three').NativeRenderer} renderer - NativeRenderer instance.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass["attach"]>[1]} [options] - Optional insertion target.
		* @returns {this} This pass.
		*/
	attach( renderer, options = {} ) {

		if ( ! renderer?.renderGraph || ! renderer.device ) throw new TypeError( 'attach requires a NativeRenderer' );
		this.renderer = renderer; this.device = renderer.device;
		if ( ! this._registered ) {

			const targetRef = options.before || 'CompositePass';
			if ( ! this._explicitDependencies ) {

				const passes = renderer.renderGraph.passes;
				const targetIndex = passes.findIndex( ( entry ) => entry.id === targetRef || entry.name === targetRef );
				const previous = targetIndex > 0 ? passes[ targetIndex - 1 ] : null;
				if ( previous && previous.id !== 'OpaqueForwardPass' && previous.id !== this.id &&
					! this.dependencies.includes( previous.id ) ) this.dependencies.push( previous.id );

			}

			const declaration = { id: this.id, name: this.name, pass: this, dependencies: this.dependencies };
			try {

				renderer.renderGraph.insertPassBefore( targetRef, declaration );

			} catch ( error ) {

				if ( ! String( error?.message ).includes( 'Unknown RenderGraph pass' ) ) throw error;
				renderer.renderGraph.addPass( declaration );

			}

			this._registered = true;

		}

		return this;

	}

	/**
		* Compiles the 3-stage half-res DOF pipelines.
		* @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native graphics device.
		* @param {import('@casimir-gpu/three').NativeRenderer | null} [renderer=null] - Active renderer.
		* @returns {Promise<void>} Promise resolved when compiled.
		*/
	async compile( device, renderer = null ) {

		if ( this._pipelines && this.device === device ) return;
		this.device = device; this.renderer = renderer || this.renderer;
		const make = async ( source, name ) => {

			const pass = new ComputePass( { hlslSource: source, entryPoint: 'CSMain', bindless: true,
				name: `DOF ${name}` } );
			await pass.compile( device ); return pass;

		};

		this._pipelines = {
			prefilter: await make( DOF_PREFILTER_SOURCE, 'prefilter' ),
			bokeh: await make( DOF_BOKEH_SOURCE, 'bokeh' ),
			composite: await make( DOF_COMPOSITE_SOURCE, 'composite' ),
		};
		await waitNextFrame( device );

	}

	_ensureTargets( width, height ) {

		if ( this._targets && this._targets.width === width && this._targets.height === height ) return this._targets;
		this._destroyTargets();
		const halfW = Math.max( 1, Math.ceil( width / 2 ) );
		const halfH = Math.max( 1, Math.ceil( height / 2 ) );
		const tileW = Math.max( 1, Math.ceil( halfW / 8 ) );
		const tileH = Math.max( 1, Math.ceil( halfH / 8 ) );
		const usage = TextureUsage.STORAGE | TextureUsage.SAMPLED;
		const halfCoc = this.device.createTexture( {
			width: halfW, height: halfH, format: 'rgba16float', usage, bindless: true, label: 'DOF halfCoc',
		} );
		const tileMax = this.device.createTexture( {
			width: tileW, height: tileH, format: 'r32float', usage, bindless: true, label: 'DOF tileMaxCoc',
		} );
		const bokeh = this.device.createTexture( {
			width: halfW, height: halfH, format: 'rgba16float', usage, bindless: true, label: 'DOF bokeh',
		} );
		if ( this.combine ) {

			this._output = this.device.createTexture( {
				width, height, format: 'rgba16float',
				usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.STORAGE | TextureUsage.SAMPLED,
				bindless: true, label: `${this.name} output`,
			} );

		}

		this._targets = { width, height, halfW, halfH, tileW, tileH, halfCoc, tileMax, bokeh };
		return this._targets;

	}

	_destroyTargets() {

		if ( this._targets ) {

			for ( const tex of [ this._targets.halfCoc, this._targets.tileMax, this._targets.bokeh ] ) {

				if ( tex?.handle ) this.device?.destroy( tex );

			}

			this._targets = null;

		}

		if ( this._output?.handle ) this.device?.destroy( this._output );
		this._output = null;
		this.dofTexture = null;

	}

	/**
		* Records prefilter+tile-max, tile-rejected half-res bokeh, and optional full-res composite.
		* @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
		* @param {import('@casimir-gpu/three').PassRecordContext} context - Frame context.
		* @throws {Error} When uncompiled or depth is missing.
		*/
	record( encoder, context ) {

		if ( ! this.enabled ) {

			this.dofTexture = null;
			return;

		}

		if ( ! this.device ) this.device = context.device || context.renderer?.device;
		if ( context.renderer && this.renderer !== context.renderer ) this.attach( context.renderer );
		if ( ! this._pipelines ) throw new Error( `${this.name} must be compiled before recording` );
		const state = context.renderState; if ( ! state?.colorTarget ) return;
		const g = context.gBuffer || state.gBuffer;
		if ( ! g?.depth?.handle ) throw new Error( 'DepthOfFieldPass requires gBuffer.depth' );
		const input = state.colorTarget;
		const viewport = context.viewport || context.renderer?.viewport || {};
		const width = input.width || viewport.width;
		const height = input.height || viewport.height;
		if ( ! width || ! height ) return;
		const t = this._ensureTargets( width, height );

		// Stage 1: Half-res Prefilter + CoC + 8x8 groupshared Tile Max-CoC
		encoder.barrier?.( [
			srvBarrier( input ),
			srvBarrier( g.depth ),
			uavBarrier( t.halfCoc ),
			uavBarrier( t.tileMax ),
		] );
		const c1 = new Uint32Array( 64 );
		c1[ 0 ] = this.device.getDescriptorIndex( input, 'srv' );
		c1[ 1 ] = this.device.getDescriptorIndex( t.halfCoc, 'uav' );
		c1[ 2 ] = t.halfW;
		c1[ 3 ] = t.halfH;
		c1[ 6 ] = this.device.getDescriptorIndex( g.depth, 'srv' );
		c1[ 7 ] = this.device.getDescriptorIndex( t.tileMax, 'uav' );
		c1[ 8 ] = width;
		c1[ 9 ] = height;
		c1[ 16 ] = constantFloat( this.focusDistance );
		c1[ 17 ] = constantFloat( this.focalLength );
		c1[ 18 ] = constantFloat( this.fStop );
		c1[ 19 ] = constantFloat( this.maxBlur );
		c1[ 20 ] = constantFloat( Number( context.camera?.near ?? 0.1 ) );
		c1[ 21 ] = constantFloat( Number( context.camera?.far ?? 1000 ) );
		c1[ 22 ] = ( context.renderer || this.renderer )?.reversedDepthBuffer !== false ? 1 : 0;
		this._pipelines.prefilter.record( encoder, {
			workgroups: DISPATCH( t.halfW, t.halfH ),
			constants: c1,
			explicitSync: true,
		} );

		// Stage 2: Half-res Tile-Rejected 16-tap Vogel-disk Bokeh
		encoder.barrier?.( [
			srvBarrier( t.halfCoc ),
			srvBarrier( t.tileMax ),
			uavBarrier( t.bokeh ),
		] );
		const c2 = new Uint32Array( 64 );
		c2[ 0 ] = this.device.getDescriptorIndex( t.halfCoc, 'srv' );
		c2[ 1 ] = this.device.getDescriptorIndex( t.bokeh, 'uav' );
		c2[ 2 ] = t.halfW;
		c2[ 3 ] = t.halfH;
		c2[ 6 ] = this.device.getDescriptorIndex( t.tileMax, 'srv' );
		this._pipelines.bokeh.record( encoder, {
			workgroups: DISPATCH( t.halfW, t.halfH ),
			constants: c2,
			explicitSync: true,
		} );

		this.dofTexture = t.bokeh;
		state.dofTexture = t.bokeh;

		// Stage 3: Full-res bilinear upsample composite (or defer to PostCompositePass when combine === false)
		if ( this.combine && this._output ) {

			encoder.barrier?.( [ srvBarrier( t.bokeh ), uavBarrier( this._output ) ] );
			const c3 = new Uint32Array( 64 );
			c3[ 0 ] = this.device.getDescriptorIndex( input, 'srv' );
			c3[ 1 ] = this.device.getDescriptorIndex( this._output, 'uav' );
			c3[ 2 ] = width;
			c3[ 3 ] = height;
			c3[ 6 ] = this.device.getDescriptorIndex( t.bokeh, 'srv' );
			this._pipelines.composite.record( encoder, {
				workgroups: DISPATCH( width, height ),
				constants: c3,
				explicitSync: true,
			} );
			state.colorTarget = this._output;

		} else {

			encoder.barrier?.( [ srvBarrier( t.bokeh ) ] );

		}

		this.frame ++;

	}

	/**
		* Enables or disables depth of field.
		* @param {boolean} enabled - Desired state.
		* @returns {this} This pass.
		*/
	setEnabled( enabled ) {

		this.enabled = enabled !== false;
		return this;

	}

	/** Releases compiled pipelines, textures, and graph registration. */
	dispose() {

		if ( this._disposed ) return;
		this._disposed = true;
		for ( const pipeline of Object.values( this._pipelines || {} ) ) pipeline.dispose?.();
		this._pipelines = null;
		this._destroyTargets();
		if ( this._registered ) {

			try {

				this.renderer?.renderGraph?.removePass( this.id );

			} catch {}

		}

	}

}
