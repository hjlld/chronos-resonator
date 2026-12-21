import { TextureUsage } from '@casimir-gpu/gpu';
import { ComputePass } from '../../src/renderer/ComputePass.mjs';
import { waitNextFrame } from '../../src/renderer/UniformPacker.mjs';
import { TransientTexturePool } from './TransientTexturePool.mjs';
import { constantFloat } from './PostPassBase.mjs';
import {
	BLOOM_COMBINE_SOURCE, DOWNSAMPLE_SOURCE, SEPARABLE_BLUR_SOURCE, UPSAMPLE_SOURCE,
} from './PostShaders.mjs';

const DISPATCH = ( width, height ) => [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ];

/** HDR bloom pass built from threshold, downsample, upsample, and combine stages. */
export class BloomPass {

	/**
		* Creates a bloom pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass>[0]} [options] - Identifier, threshold, strength, radius, and enabled state.
		*/
	constructor( options = {} ) {

		this.type = 'BloomPass'; this.id = options.id || this.type; this.name = options.name || this.id;
		this.threshold = Number( options.threshold ?? 1 ); this.strength = Number( options.strength ?? 0.35 );
		this.radius = Number( options.radius ?? 1 ); this.enabled = options.enabled !== false;
		this.needsGBuffer = false; this.dependencies = [ 'TransparentForwardPass' ];
		this._explicitDependencies = Array.isArray( options.dependencies ) && options.dependencies.length > 0;
		this.device = null; this.renderer = null; this.pool = null; this._pipelines = null;
		this._output = null; this._resources = null; this._registered = false; this._disposed = false;
		this._retiredPools = []; this._retiredOutputs = [];
		this.frame = 0;

	}
	/**
		* Registers the bloom chain with a render graph.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass["attach"]>[0]} renderer - NativeRenderer instance.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass["attach"]>[1]} [options] - Optional insertion target for sequential post chaining.
		* @returns {this} This pass.
		* @throws {TypeError} When the renderer has no graph.
		*/
	attach( renderer, options = {} ) {

		if ( ! renderer?.renderGraph ) throw new TypeError( 'attach requires a NativeRenderer' );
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
		* Compiles all bloom compute stages.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass["compile"]>[0]} device - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass["compile"]>[1]} [renderer=null] - Active renderer.
		* @returns {Promise<void>} Promise resolved when all stages compile.
		*/
	async compile( device, renderer = null ) {

		if ( this._pipelines && this.device === device ) return;
		this.device = device; this.renderer = renderer || this.renderer;
		this.pool = new TransientTexturePool( device );
		const make = async ( source, name ) => {

			const pass = new ComputePass( { hlslSource: source, entryPoint: 'CSMain', bindless: true,
				name: `Bloom ${name}` } );
			await pass.compile( device ); return pass;

		};

		this._pipelines = { down: await make( DOWNSAMPLE_SOURCE, 'downsample' ),
			blur: await make( SEPARABLE_BLUR_SOURCE, 'separable blur' ),
			up: await make( UPSAMPLE_SOURCE, 'upsample' ),
			combine: await make( BLOOM_COMBINE_SOURCE, 'combine' ) };
		await waitNextFrame( device );

	}
	_ensureResources( width, height ) {

		if ( this._resources && this._resources.width === width && this._resources.height === height ) return;
		if ( this._resources ) {

			this._retiredPools.push( this.pool );
			if ( this._output?.handle ) this._retiredOutputs.push( this._output );

		}
		this.pool = new TransientTexturePool( this.device );
		const dim = ( divisor ) => [ Math.max( 1, Math.ceil( width / divisor ) ), Math.max( 1, Math.ceil( height / divisor ) ) ];
		const d0 = dim( 2 ), d1 = dim( 4 ), d2 = dim( 8 ), d3 = dim( 16 );
		const sixLevels = Math.min( width, height ) > 512;
		const usage = TextureUsage.STORAGE | TextureUsage.SAMPLED;
		const create = ( name, size, aliasGroup, start, end ) => this.pool.create( name, {
			width: size[ 0 ], height: size[ 1 ], format: 'rgba16float', usage,
			aliasGroup, lifetimeStartPass: start, lifetimeEndPass: end, bindless: true } );
		if ( sixLevels ) {

			const d4 = dim( 32 ), d5 = dim( 64 );
			this._resources = { width, height, levels: 6, d0: create( 'bloom.d0', d0, 1, 0, 12 ),
				h: create( 'bloom.blurH', d0, 13, 1, 2 ),
				d1: create( 'bloom.d1', d1, 2, 3, 11 ), d2: create( 'bloom.d2', d2, 3, 4, 10 ),
				d3: create( 'bloom.d3', d3, 4, 5, 9 ), d4: create( 'bloom.d4', d4, 5, 6, 8 ),
				d5: create( 'bloom.d5', d5, 6, 7, 8 ), u4: create( 'bloom.u4', d4, 7, 8, 9 ),
				u3: create( 'bloom.u3', d3, 8, 9, 10 ), u2: create( 'bloom.u2', d2, 9, 10, 11 ),
				u1: create( 'bloom.u1', d1, 10, 11, 12 ),
				u0: create( 'bloom.u0', d0, 13, 12, 13 ), sizes: { d0, d1, d2, d3, d4, d5 } };

		} else {

			this._resources = { width, height, d0: create( 'bloom.d0', d0, 1, 0, 8 ),
				h: create( 'bloom.blurH', d0, 8, 1, 2 ),
				d1: create( 'bloom.d1', d1, 2, 3, 7 ), d2: create( 'bloom.d2', d2, 3, 4, 6 ),
				d3: create( 'bloom.d3', d3, 4, 5, 6 ), u2: create( 'bloom.u2', d2, 5, 6, 7 ),
				u1: create( 'bloom.u1', d1, 6, 7, 8 ), u0: create( 'bloom.u0', d0, 8, 8, 9 ),
				sizes: { d0, d1, d2, d3 } };

		}

		this._output = this.device.createTexture( { width, height, format: 'rgba16float',
			usage, bindless: true, label: 'Bloom output' } );

	}
	_constants( input, output, width, height, a = 0, b = 0 ) {

		const constants = new Uint32Array( 64 );
		constants[ 0 ] = this.device.getDescriptorIndex( input, 'srv' );
		constants[ 1 ] = this.device.getDescriptorIndex( output, 'uav' );
		constants[ 2 ] = width; constants[ 3 ] = height;
		constants[ 16 ] = constantFloat( a ); constants[ 17 ] = constantFloat( b );
		constants[ 20 ] = constantFloat( Math.max( Number( this.radius ) || 0, 0 ) );
		return constants;

	}
	_stage( encoder, pipeline, input, output, size, a, b ) {

		pipeline.record( encoder, { workgroups: DISPATCH( size[ 0 ], size[ 1 ] ),
			constants: this._constants( input, output, size[ 0 ], size[ 1 ], a, b ) } );

	}
	_upsampleConstants( input, accum, output, size, lowerSize, radius, scatterWeight ) {

		const constants = this._constants( input, output, size[ 0 ], size[ 1 ], radius, scatterWeight );
		constants[ 8 ] = this.device.getDescriptorIndex( accum, 'srv' );
		constants[ 10 ] = lowerSize[ 0 ]; constants[ 11 ] = lowerSize[ 1 ];
		return constants;

	}
	_upsample( encoder, input, accum, output, size, lowerSize, radius, scatterWeight ) {

		this._pipelines.up.record( encoder, { workgroups: DISPATCH( size[ 0 ], size[ 1 ] ),
			constants: this._upsampleConstants( input, accum, output, size, lowerSize,
				radius, scatterWeight ) } );

	}
	/**
		* Records downsample, upsample, and combine dispatches.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass["record"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass["record"]>[1]} context - Frame color target and viewport.
		* @throws {Error} When the pass has not been compiled.
		*/
	record( encoder, context ) {

		if ( ! this.enabled ) return;
		if ( ! this._pipelines ) throw new Error( 'BloomPass must be compiled before recording' );
		const state = context.renderState; if ( ! state?.colorTarget ) return;
		const input = state.colorTarget, viewport = context.viewport || this.renderer.viewport;
		const width = input.width || viewport.width, height = input.height || viewport.height;
		this._ensureResources( width, height );
		const r = this._resources, p = this._pipelines;
		const acquire = ( name ) => this.pool.acquire( encoder, name );
		const release = ( name ) => this.pool.release( encoder, name );
		acquire( 'bloom.d0' );
		p.down.record( encoder, { workgroups: DISPATCH( ...r.sizes.d0 ),
			constants: this._constants( input, r.d0, ...r.sizes.d0, this.threshold, 0.5 ) } );
		acquire( 'bloom.blurH' );
		this._stage( encoder, p.blur, r.d0, r.h, r.sizes.d0, 1, 0 );
		this._stage( encoder, p.blur, r.h, r.d0, r.sizes.d0, 0, 1 );
		release( 'bloom.blurH' );
		acquire( 'bloom.d1' ); this._stage( encoder, p.down, r.d0, r.d1, r.sizes.d1, 0, 1e-5 );
		acquire( 'bloom.d2' );
		this._stage( encoder, p.down, r.d1, r.d2, r.sizes.d2, 0, 1e-5 );
		acquire( 'bloom.d3' );
		this._stage( encoder, p.down, r.d2, r.d3, r.sizes.d3, 0, 1e-5 );
		if ( r.levels === 6 ) {

			acquire( 'bloom.d4' );
			this._stage( encoder, p.down, r.d3, r.d4, r.sizes.d4, 0, 1e-5 );
			acquire( 'bloom.d5' );
			this._stage( encoder, p.down, r.d4, r.d5, r.sizes.d5, 0, 1e-5 );
			acquire( 'bloom.u4' );
			this._upsample( encoder, r.d5, r.d4, r.u4, r.sizes.d4, r.sizes.d5, this.radius, 1 );
			release( 'bloom.d5' ); release( 'bloom.d4' );
			acquire( 'bloom.u3' );
			this._upsample( encoder, r.u4, r.d3, r.u3, r.sizes.d3, r.sizes.d4, this.radius, 1 );
			release( 'bloom.u4' ); release( 'bloom.d3' );
			acquire( 'bloom.u2' );
			this._upsample( encoder, r.u3, r.d2, r.u2, r.sizes.d2, r.sizes.d3, this.radius, 1 );
			release( 'bloom.u3' ); release( 'bloom.d2' );
			acquire( 'bloom.u1' );
			this._upsample( encoder, r.u2, r.d1, r.u1, r.sizes.d1, r.sizes.d2, this.radius, 1 );
			release( 'bloom.u2' ); release( 'bloom.d1' );
			acquire( 'bloom.u0' );
			this._upsample( encoder, r.u1, r.d0, r.u0, r.sizes.d0, r.sizes.d1, this.radius, 1 );
			release( 'bloom.u1' ); release( 'bloom.d0' );
			const constants = this._baseCombine( input, r.u0, width, height );
			p.combine.record( encoder, { workgroups: DISPATCH( width, height ), constants } );
			release( 'bloom.u0' ); state.colorTarget = this._output; this.frame ++;
			return;

		}

		acquire( 'bloom.u2' );
		this._upsample( encoder, r.d3, r.d2, r.u2, r.sizes.d2, r.sizes.d3,
			this.radius, 1 );
		release( 'bloom.d3' ); release( 'bloom.d2' );
		acquire( 'bloom.u1' );
		this._upsample( encoder, r.u2, r.d1, r.u1, r.sizes.d1, r.sizes.d2,
			this.radius, 1 );
		release( 'bloom.u2' ); release( 'bloom.d1' );
		acquire( 'bloom.u0' );
		this._upsample( encoder, r.u1, r.d0, r.u0, r.sizes.d0, r.sizes.d1,
			this.radius, 1 );
		release( 'bloom.u1' ); release( 'bloom.d0' );
		const constants = this._baseCombine( input, r.u0, width, height );
		p.combine.record( encoder, { workgroups: DISPATCH( width, height ), constants } );
		release( 'bloom.u0' ); state.colorTarget = this._output; this.frame ++;

	}
	_baseCombine( input, glow, width, height ) {

		const constants = this._constants( input, this._output, width, height, this.strength, 0 );
		constants[ 6 ] = this.device.getDescriptorIndex( glow, 'srv' );
		return constants;

	}
	/**
		* Enables or disables bloom.
		* @param {boolean} enabled - Desired state.
		* @returns {this} This pass.
		*/
	setEnabled( enabled ) {

		this.enabled = enabled !== false; return this;

	}
	/**
		* Returns transient-texture allocation and reuse statistics.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/passes/BloomPass').BloomPass["getStats"]>} Pool statistics.
		*/
	getStats() {

		return this.pool?.getStats?.() || { transientHeapBytes: 0, transientSavedBytes: 0,
			textureCount: 0, reuseCount: 0 };

	}
	/** Destroys pipelines, pool, output texture, and graph registration. */
	dispose() {

		if ( this._disposed ) return; this._disposed = true;
		for ( const pipeline of Object.values( this._pipelines || {} ) ) pipeline.dispose?.();
		if ( this._output?.handle ) this.device?.destroy( this._output );
		for ( const output of this._retiredOutputs ) this.device?.destroy( output );
		for ( const pool of this._retiredPools ) pool.dispose();
		this.pool?.dispose(); this._output = null; this._pipelines = null; this.pool = null;
		this._retiredPools = []; this._retiredOutputs = [];
		if ( this._registered ) {

			try {

				this.renderer?.renderGraph?.removePass( this.id );

			} catch {}

		}

	}

}
