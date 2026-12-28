import { TextureUsage } from '@casimir-gpu/gpu';
import { ComputePass } from '../../src/renderer/ComputePass.mjs';
import { waitNextFrame } from '../../src/renderer/UniformPacker.mjs';

/**
		* Shared HLSL declarations for texture access, coordinates, and luminance.
		* @type {string}
		*/
export const POST_PRELUDE = `
#define InputTexture ResolvedInputTexture
#define OutputTexture ResolvedOutputTexture
#define ScreenSize ResolvedScreenSize
#define PostPixel(p) min((p), ResolvedScreenSize - 1u)
float3 SanitizeHdr3(float3 c) { return float3(isfinite(c.r) ? clamp(c.r, 0.0f, 65504.0f) : 0.0f, isfinite(c.g) ? clamp(c.g, 0.0f, 65504.0f) : 0.0f, isfinite(c.b) ? clamp(c.b, 0.0f, 65504.0f) : 0.0f); }
float4 SanitizeHdr4(float4 s) { return float4(SanitizeHdr3(s.rgb), isfinite(s.a) ? clamp(s.a, 0.0f, 1.0f) : 1.0f); }
#define PostLoad(p) SanitizeHdr4(ResolvedInputTexture.Load(int3(clamp((p), int2(0, 0), int2(ResolvedScreenSize) - 1), 0)))
SamplerState CasimirLinearClampSampler : register(s1);
float Luma(float3 c) { return dot(c, float3(0.2126, 0.7152, 0.0722)); }
float IgnNoise(float2 pixel) {
	return frac(52.9829189 * frac(dot(pixel, float2(0.06711056, 0.00583715))));
}
float4 PackTone(float3 c) { return float4(max(c, 0.0), 1.0); }
`;

/**
		* Reinterprets a JavaScript number as 32-bit shader constant data.
		* @param {number} value - Numeric value.
		* @returns {number} Unsigned 32-bit representation.
		*/
export function constantFloat( value ) {

	const bytes = new Float32Array( [ Number( value ) || 0 ] );
	return new Uint32Array( bytes.buffer )[ 0 ];

}

/** Base render-graph pass for full-screen compute post-processing. */
export class PostPassBase {

	/**
		* Creates a post-processing pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/PostPassBase').PostPassBase>[0]} [options] - Identifier, dependencies, HLSL source, and entry point.
		* @param {string} [type='PostPassBase'] - Pass type name.
		* @param {string} [source] - Optional HLSL source.
		*/
	constructor( options = {}, type = 'PostPassBase', source = '' ) {

		this.type = type; this.id = options.id || type; this.name = options.name || this.id;
		this.renderer = null; this.device = null; this.enabled = options.enabled !== false;
		this.needsGBuffer = options.needsGBuffer === true; this.dependencies = options.dependencies || [ 'TransparentForwardPass' ];
		this._explicitDependencies = Array.isArray( options.dependencies ) && options.dependencies.length > 0;
		this.hlslSource = source || options.hlslSource || PostPassBase.minimalSource();
		this.entryPoint = options.entryPoint || 'CSMain';
		this._compute = new ComputePass( { hlslSource: this.hlslSource, entryPoint: this.entryPoint, bindless: true } );
		this._registered = false; this._output = null; this._width = 0; this._height = 0;
		this._disposed = false;

	}
	/**
		* Returns HLSL that copies the input texture.
		* @returns {string} Minimal compute-shader source.
		*/
	static minimalSource() {

		return `${POST_PRELUDE}
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
		if (any(id.xy >= ScreenSize)) return;
		OutputTexture[id.xy] = InputTexture.Load(int3(id.xy, 0));
}`;

	}
	/**
		* Registers the post pass with a renderer.
		* @param {import('@casimir-gpu/three').NativeRenderer} renderer - NativeRenderer instance.
		* @param {import('@casimir-gpu/three').RenderGraphPass | null} [options] - Optional pass inserted before this one.
		* @returns {this} This pass.
		* @throws {TypeError} When the renderer is invalid.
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
		* Compiles the compute shader for a device.
		* @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native graphics device.
		* @param {import('@casimir-gpu/three').NativeRenderer | null} [renderer=null] - Optional attached renderer.
		* @returns {Promise<void>} Promise resolved after compilation.
		*/
	async compile( device, renderer = null ) {

		this.device = device; this.renderer = renderer || this.renderer;
		await this._compute.compile( device );
		await waitNextFrame( device );

	}
	_ensureOutput( width, height ) {

		if ( this._output && this._width === width && this._height === height ) return this._output;
		if ( this._output?.handle ) {

			if ( Array.isArray( this.renderer?._retiredTargets ) ) {

				this.renderer._retiredTargets.push( {
					resource: this._output,
					afterFrame: ( this.renderer.info?.render?.frame ?? 0 ) + 2,
				} );

			} else {

				this.device.destroy( this._output );

			}

		}

		this._output = this.device.createTexture( { width, height, format: 'rgba16float',
			usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.STORAGE | TextureUsage.SAMPLED,
			bindless: true, label: `${this.name} output` } );
		if ( ! this._output?.handle ) throw new Error( `${this.name} failed to allocate its output` );
		this._width = width; this._height = height; return this._output;

	}
	_baseConstants( input, output, width, height ) {

		const constants = new Uint32Array( 64 );
		constants[ 0 ] = this.device.getDescriptorIndex( input, 'srv' );
		constants[ 1 ] = this.device.getDescriptorIndex( output, 'uav' );
		constants[ 2 ] = width; constants[ 3 ] = height;
		return constants;

	}
	/**
		* Creates shader constants for a custom post effect.
		* @returns {Uint32Array} Up to 64 constant words.
		*/
	pack() {

		return new Uint32Array( 64 );

	}
	/**
		* Decides whether the current dispatch runs.
		* @returns {boolean} False to skip the dispatch.
		*/
	beforeDispatch() {

		return true;

	}
	/** Runs after the compute dispatch is recorded. */
	afterDispatch() {}
	/**
		* Records the full-screen post-processing dispatch.
		* @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
		* @param {import('@casimir-gpu/three').PassRecordContext} context - Frame targets, viewport, and render state.
		* @throws {Error} When the pass has not been compiled.
		*/
	record( encoder, context ) {

		if ( ! this.enabled ) return;
		if ( ! this.device ) this.device = context.device || context.renderer?.device;
		if ( context.renderer && this.renderer !== context.renderer ) this.attach( context.renderer );
		if ( ! this._compute._compiled ) throw new Error( `${this.name} must be compiled before recording` );
		const state = context.renderState; if ( ! state?.colorTarget ) return;
		const input = state.colorTarget; const viewport = context.viewport || context.renderer?.viewport || {};
		const width = input.width || viewport.width || context.renderer?.viewport?.width;
		const height = input.height || viewport.height || context.renderer?.viewport?.height;
		if ( ! width || ! height ) return;
		const output = this._ensureOutput( width, height );
		if ( this.beforeDispatch( context, input, output ) === false ) return;
		const constants = this._baseConstants( input, output, width, height );
		this.pack( constants, context, input, output, width, height );
		this._compute.record( encoder, { workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
			constants: this.constants ? this.constants( constants, context ) : constants } );
		state.colorTarget = output;
		this.afterDispatch( context, input, output );
		this.frame ++;

	}
	/**
		* Enables or disables the pass.
		* @param {boolean} enabled - Desired state.
		* @returns {this} This pass.
		*/
	setEnabled( enabled ) {

		this.enabled = enabled !== false;
		if ( ! this.enabled ) this.onDisabled?.();
		return this;

	}
	/** Releases shader, texture, and graph registration state. */
	dispose() {

		if ( this._disposed ) return; this._disposed = true;
		this.onDisabled?.(); this._compute.dispose();
		if ( this._output?.handle ) this.device?.destroy( this._output );
		this._output = null;
		if ( this._registered ) {

			try {

				this.renderer?.renderGraph?.removePass( this.id );

			} catch {}

		}

	}

}
PostPassBase.prototype.frame = 0;
