import { BarrierKind, BarrierResourceKind, ResourceState, TextureUsage } from '@casimir-gpu/gpu';
import { ComputePass } from '../../src/renderer/ComputePass.mjs';
import { waitNextFrame } from '../../src/renderer/UniformPacker.mjs';
import { POST_PRELUDE, constantFloat } from './PostPassBase.mjs';

const POST_COMPOSITE_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
float3 MapAces(float3 x) {
  x *= 0.6f; return saturate((x * (2.51f * x + 0.03f)) / (x * (2.43f * x + 0.59f) + 0.14f));
}
float3 MapAgX(float3 x) {
  x = max(x, 0.0f);
  float3 rec2020 = float3(
    dot(x, float3(0.6274f, 0.3293f, 0.0433f)),
    dot(x, float3(0.0691f, 0.9195f, 0.0113f)),
    dot(x, float3(0.0164f, 0.0880f, 0.8956f)));
  float3 a = float3(
    dot(rec2020, float3(0.856627153315983f, 0.0951212405381588f, 0.0482516061458583f)),
    dot(rec2020, float3(0.137318972929847f, 0.761241990602591f, 0.101439036467562f)),
    dot(rec2020, float3(0.11189821299995f, 0.0767994186031903f, 0.811302368396859f)));
  a = saturate((log2(max(a, 1.0e-10f)) + 12.47393f) / 16.5f);
  float3 x2 = a * a;
  float3 x4 = x2 * x2;
  a = 15.5f * x4 * x2 - 40.14f * x4 * a + 31.96f * x4 - 6.868f * x2 * a +
    0.4298f * x2 + 0.1191f * a - 0.00232f;
  float3 outset = float3(
    dot(a, float3(1.1271005818144368f, -0.11060664309660323f, -0.016493938717834573f)),
    dot(a, float3(-0.1413297634984383f, 1.157823702216272f, -0.016493938717834257f)),
    dot(a, float3(-0.14132976349843826f, -0.11060664309660294f, 1.2519364065950405f)));
  outset = pow(max(outset, 0.0f), 2.2f);
  return saturate(float3(
    dot(outset, float3(1.6605f, -0.5876f, -0.0728f)),
    dot(outset, float3(-0.1246f, 1.1329f, -0.0083f)),
    dot(outset, float3(-0.0182f, -0.1006f, 1.1187f))));
}
float3 MapNeutral(float3 x) {
  float peak = max(x.r, max(x.g, x.b));
  return peak > 0.0f ? x * ((peak * (1.0f + peak * 0.5f)) / (peak + 1.0f)) / peak : x;
}
float3 MapReinhard(float3 x) { return x / (1.0f + x); }
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  if (any(id.xy >= ScreenSize)) return;
  float2 uv = (float2(id.xy) + 0.5f) / float2(ScreenSize);
  float3 c = SanitizeHdr3(PostLoad(int2(id.xy)).rgb);
  uint dofSrv = gParams[1].x;
  uint bloomSrv = gParams[1].y;
  uint volumetricSrv = gParams[1].z;
  uint exposureSrv = gParams[2].x;
  if (dofSrv != 0u) {
    Texture2D<float4> DofTex = ResourceDescriptorHeap[dofSrv];
    float4 bokeh = DofTex.SampleLevel(CasimirLinearClampSampler, uv, 0);
    float blend = smoothstep(0.25f, 1.75f, bokeh.a);
    c = lerp(c, SanitizeHdr3(bokeh.rgb), blend);
  }
  if (bloomSrv != 0u) {
    Texture2D<float4> BloomTex = ResourceDescriptorHeap[bloomSrv];
    float3 glow = SanitizeHdr3(BloomTex.SampleLevel(CasimirLinearClampSampler, uv, 0).rgb);
    c += glow * max(asfloat(gParams[5].x), 0.0f);
  }
  if (volumetricSrv != 0u) {
    Texture2D<float4> VolTex = ResourceDescriptorHeap[volumetricSrv];
    float4 vol = VolTex.SampleLevel(CasimirLinearClampSampler, uv, 0);
    c = c * saturate(vol.a) + SanitizeHdr3(vol.rgb) * max(asfloat(gParams[5].y), 0.0f);
  }
  float exposure = asfloat(gParams[4].x);
  if (exposureSrv != 0u) {
    StructuredBuffer<float> ExposureBuf = ResourceDescriptorHeap[exposureSrv];
    exposure = max(ExposureBuf[0], 1.0e-5f);
  }
  if (!isfinite(exposure) || exposure <= 0.0f) exposure = 1.0f;
  float vignette = asfloat(gParams[5].z);
  if (vignette > 0.0f) {
    float2 centered = uv * 2.0f - 1.0f;
    float v = saturate(1.0f - dot(centered, centered) * vignette);
    c *= v;
  }
  uint mode = gParams[4].y;
  float3 mapped = c * exposure;
  if (mode == 0u) mapped = MapAces(mapped);
  else if (mode == 1u) mapped = MapAgX(mapped);
  else if (mode == 2u) mapped = MapNeutral(mapped);
  else if (mode == 3u) mapped = MapReinhard(mapped);
  float lum = Luma(mapped);
  float sat = max(asfloat(gParams[4].z), 0.0f);
  mapped = max(lerp(float3(lum, lum, lum), mapped, sat), 0.0f);
  float gamma = max(asfloat(gParams[4].w), 0.0001f);
  mapped = pow(saturate(mapped), 1.0f / gamma);
  float dither = asfloat(gParams[5].w);
  if (dither > 0.0f) {
    mapped = saturate(mapped + (IgnNoise(float2(id.xy)) - 0.5f) * dither);
  }
  OutputTexture[id.xy] = float4(mapped, 1.0f);
}`;

const MODES = Object.freeze( { aces: 0, agx: 1, neutral: 2, reinhard: 3, linear: 4 } );

/**
 * Single-pass fused full-res post-processing pass combining optional Half-Res DOF,
 * Bloom additive, Volumetric overlay, Exposure, ToneMapping, Vignette, Gamma/sRGB,
 * and IGN 8-bit dither in one VRAM roundtrip.
 */
export class PostCompositePass {

	/**
		* Creates a fused post-composite pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/PostCompositePass').PostCompositePass>[0]} [options] - Tone mapping, exposure, bloom/DOF/volumetric sources, vignette, dither, and dependencies.
		*/
	constructor( options = {} ) {

		this.type = 'PostCompositePass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.isToneMappingPass = true;
		this.needsGBuffer = false;
		this.mode = options.mode || 'aces';
		this.exposure = options.exposure ?? 1;
		this.saturation = Number( options.saturation ?? 1 );
		this.gamma = Number( options.gamma ?? 2.2 );
		this.vignette = Number( options.vignette ?? 0 );
		this.dither = Number( options.dither ?? ( 1 / 255 ) );
		this.bloomPass = options.bloomPass || null;
		this.bloomStrength = options.bloomStrength ?? null;
		this.dofPass = options.dofPass || null;
		this.volumetricPass = options.volumetricPass || null;
		this.volumetricStrength = Number( options.volumetricStrength ?? 1 );
		this.dependencies = Array.isArray( options.dependencies ) && options.dependencies.length > 0
			? options.dependencies.slice() : [ 'TransparentForwardPass' ];
		this._explicitDependencies = Array.isArray( options.dependencies ) && options.dependencies.length > 0;
		this.device = null; this.renderer = null; this._compute = null;
		this._output = null; this._width = 0; this._height = 0;
		this._registered = false; this._disposed = false;
		this.frame = 0;

	}

	/**
		* Registers the pass with a NativeRenderer render graph.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/PostCompositePass').PostCompositePass["attach"]>[0]} renderer - Active renderer.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/PostCompositePass').PostCompositePass["attach"]>[1]} [options] - Insertion target.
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
		* Compiles the fused post-composite compute shader.
		* @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native graphics device.
		* @param {import('@casimir-gpu/three').NativeRenderer | null} [renderer=null] - Active renderer.
		* @returns {Promise<void>} Promise resolved after compilation.
		*/
	async compile( device, renderer = null ) {

		if ( this._compute && this.device === device ) return;
		this.device = device; this.renderer = renderer || this.renderer;
		this._compute = new ComputePass( {
			hlslSource: POST_COMPOSITE_SOURCE, entryPoint: 'CSMain', bindless: true,
			name: `${this.name} compute`,
		} );
		await this._compute.compile( device );
		await waitNextFrame( device );

	}

	/**
		* Selects a tone-mapping curve.
		* @param {string} mode - Curve name ('aces' | 'agx' | 'neutral' | 'reinhard' | 'linear').
		* @returns {this} This pass.
		*/
	setMode( mode ) {

		if ( MODES[ mode ] === undefined ) throw new RangeError( `Unknown tone mapping mode: ${mode}` );
		this.mode = mode;
		return this;

	}

	/**
		* Sets a scalar, buffer, or AutoExposurePass exposure source.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/PostCompositePass').PostCompositePass["setExposure"]>[0]} value - Exposure value or source.
		* @returns {this} This pass.
		*/
	setExposure( value ) {

		this.exposure = value;
		return this;

	}

	_ensureOutput( width, height ) {

		if ( this._output && this._width === width && this._height === height ) return this._output;
		if ( this._output?.handle ) this.device.destroy( this._output );
		this._output = this.device.createTexture( {
			width, height, format: 'rgba16float',
			usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.STORAGE | TextureUsage.SAMPLED,
			bindless: true, label: `${this.name} output`,
		} );
		this._width = width; this._height = height;
		return this._output;

	}

	/**
		* Records the single-pass fused post-processing dispatch.
		* @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
		* @param {import('@casimir-gpu/three').PassRecordContext} context - Frame context.
		*/
	record( encoder, context ) {

		if ( ! this.enabled ) return;
		if ( ! this.device ) this.device = context.device || context.renderer?.device;
		if ( ! this._compute?._compiled ) throw new Error( `${this.name} must be compiled before recording` );
		const state = context.renderState;
		if ( ! state?.colorTarget ) return;
		const input = state.colorTarget;
		const viewport = context.viewport || context.renderer?.viewport || {};
		const width = input.width || viewport.width;
		const height = input.height || viewport.height;
		if ( ! width || ! height ) return;
		const output = this._ensureOutput( width, height );
		const mode = MODES[ this.mode ];
		if ( mode === undefined ) throw new RangeError( `Unknown tone mapping mode: ${this.mode}` );

		const dofTex = ( this.dofPass?.enabled !== false ? this.dofPass?.dofTexture : null ) ||
			( this.dofPass === null ? state.dofTexture : null );
		const bloomTex = ( this.bloomPass?.enabled !== false ? this.bloomPass?.bloomTexture : null ) ||
			( this.bloomPass === null ? state.bloomTexture : null );
		const bloomStrength = this.bloomStrength !== null && this.bloomStrength !== undefined
			? Number( this.bloomStrength )
			: Number( this.bloomPass?.strength ?? state.bloomStrength ?? 0.35 );
		const volTex = ( this.volumetricPass?.enabled !== false ? this.volumetricPass?.volumetricTexture : null ) ||
			( this.volumetricPass === null ? state.volumetricTexture : null );

		let exposure = 1, exposureBufIdx = 0;
		if ( typeof this.exposure === 'number' ) exposure = this.exposure;
		else if ( this.exposure?.isAutoExposurePass ) {

			exposure = Number( this.exposure.exposure ?? 1 );
			const buffer = this.exposure.getExposureBuffer?.( this.device );
			if ( buffer?.handle ) exposureBufIdx = this.device.getDescriptorIndex( buffer, 'srv' );

		} else if ( this.exposure?.handle ) {

			exposureBufIdx = this.device.getDescriptorIndex( this.exposure, 'srv' );

		}

		const barriers = [
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: input,
				stateBefore: ResourceState.UNORDERED_ACCESS, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: output,
				stateBefore: ResourceState.SHADER_READ_NON_PIXEL, stateAfter: ResourceState.UNORDERED_ACCESS,
			},
		];
		encoder.barrier?.( barriers );

		const constants = new Uint32Array( 64 );
		constants[ 0 ] = this.device.getDescriptorIndex( input, 'srv' );
		constants[ 1 ] = this.device.getDescriptorIndex( output, 'uav' );
		constants[ 2 ] = width;
		constants[ 3 ] = height;
		constants[ 4 ] = dofTex?.handle ? this.device.getDescriptorIndex( dofTex, 'srv' ) : 0;
		constants[ 5 ] = bloomTex?.handle ? this.device.getDescriptorIndex( bloomTex, 'srv' ) : 0;
		constants[ 6 ] = volTex?.handle ? this.device.getDescriptorIndex( volTex, 'srv' ) : 0;
		constants[ 8 ] = exposureBufIdx;
		constants[ 16 ] = constantFloat( exposure );
		constants[ 17 ] = mode;
		constants[ 18 ] = constantFloat( this.saturation );
		constants[ 19 ] = constantFloat( this.gamma );
		constants[ 20 ] = constantFloat( bloomStrength );
		constants[ 21 ] = constantFloat( this.volumetricStrength );
		constants[ 22 ] = constantFloat( this.vignette );
		constants[ 23 ] = constantFloat( this.dither );

		this._compute.record( encoder, {
			workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
			constants,
			explicitSync: true,
		} );

		state.colorTarget = output;
		if ( context.renderer ) context.renderer._toneMappingActive = true;
		this.frame ++;

	}

	/**
		* Enables or disables the pass.
		* @param {boolean} enabled - Desired state.
		* @returns {this} This pass.
		*/
	setEnabled( enabled ) {

		this.enabled = enabled !== false;
		return this;

	}

	/** Destroys compiled pipeline, output texture, and graph registration. */
	dispose() {

		if ( this._disposed ) return;
		this._disposed = true;
		this._compute?.dispose?.();
		this._compute = null;
		if ( this._output?.handle ) this.device?.destroy( this._output );
		this._output = null;
		if ( this._registered ) {

			try {

				this.renderer?.renderGraph?.removePass( this.id );

			} catch {}

		}

	}

}
