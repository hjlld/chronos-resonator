import { DXRReflectionPass } from './DXRReflectionPass.mjs';
import { DXRShadowPass } from './DXRShadowPass.mjs';
import { DualChannelDenoiserPass } from './DualChannelDenoiserPass.mjs';
import { RadianceResolvePass } from './RadianceResolvePass.mjs';
import { ReSTIRDIPass } from './ReSTIRDIPass.mjs';
import { ReSTIRGIPass } from './ReSTIRGIPass.mjs';
import { ScreenSpaceBentNormalPass } from './ScreenSpaceBentNormalPass.mjs';
import { WorldRadianceCache } from './WorldRadianceCache.mjs';

/**
 * Unified three-scale physical global illumination and Split-Lighting orchestrator:
 * - Micro-scale (0 to 0.5m): Shared HZB 32-bit Visibility Bitmask Bent Normals, Contact GI, and Contact Shadows
 * - Meso-scale: Jacobian-corrected ReSTIR GI, full-BRDF ReSTIR DI, and all-roughness VNDF DXR Reflections
 * - Macro-scale: 4-cascade Spatially Hashed Radiance Cache (SHaRC) for 5 to 10+ infinite bounces
 * - Denoise & Resolve: ReBLUR-style dual-channel denoiser (or DLSS-RR bypass) + multi-scatter GGX resolve.
 * Automatically falls back to HZB Visibility Bitmask SSGI + Bent Normal IBL on non-DXR adapters.
 */
export class RadianceSystemPass {

	/**
	 * Creates a three-scale physical global illumination orchestrator.
	 * @param {import('@casimir-gpu/three/addons/passes/CasimirRadiancePass').CasimirRadiancePassOptions} [options] - Multi-scale lighting, denoising, and fallback options.
	 */
	constructor( options = {} ) {

		this.type = 'CasimirRadiancePass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.isRenderPass = true;
		this.isTemporalDenoiser = true;
		this.needsGBuffer = true;
		this.requiresSplitLighting = true;
		this.isRayTracingPass = options.enableRayTracing !== false;
		this.enableRayTracing = options.enableRayTracing !== false;
		this.enableManyLightDi = options.enableManyLightDi === true;
		this.manyLightThreshold = Math.max( 2, Math.trunc( Number( options.manyLightThreshold ?? 6 ) ) );
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'OpaqueForwardPass' ];

		this.bentNormalPass = new ScreenSpaceBentNormalPass( {
			id: `${this.id}_BentNormal`,
			radius: options.microRadius ?? 0.55,
			thickness: options.microThickness ?? 0.22,
			contactShadowLength: options.contactShadowLength ?? 0.22,
			contactGiIntensity: options.contactGiIntensity ?? 1.0,
		} );
		this.worldCache = new WorldRadianceCache( {
			id: `${this.id}_WorldCache`,
			baseCellSize: options.worldCacheCellSize ?? 0.25,
			maxHistorySamples: options.worldCacheHistory ?? 28,
		} );
		this.shadowPass = new DXRShadowPass( {
			id: `${this.id}_Shadow`,
			mode: 'rayquery',
			lightRadius: options.lightRadius ?? 0.025,
			samplesPerPixel: options.shadowSamples ?? 2,
			bias: options.bias ?? 0.003,
		} );
		this.restirDiPass = new ReSTIRDIPass( {
			id: `${this.id}_ReSTIRDI`,
			bias: options.bias ?? 0.003,
			maxDistance: options.maxDistance ?? 80,
		} );
		this.restirGiPass = new ReSTIRGIPass( {
			id: `${this.id}_ReSTIRGI`,
			bias: options.bias ?? 0.004,
			maxDistance: options.maxDistance ?? 80,
		} );
		this.reflectionPass = new DXRReflectionPass( {
			id: `${this.id}_Reflection`,
			maxRoughness: options.maxRoughness ?? 0.95,
			samplesPerPixel: options.reflectionSamples ?? 1,
			bias: options.bias ?? 0.003,
		} );
		this.denoiserPass = new DualChannelDenoiserPass( {
			id: `${this.id}_Denoiser`,
			iterations: options.denoiseIterations ?? 4,
			diffusePass: this.restirGiPass,
			specularPass: this.reflectionPass,
			shadowPass: this.shadowPass,
			bentNormalPass: this.bentNormalPass,
		} );
		this.resolvePass = new RadianceResolvePass( {
			id: `${this.id}_Resolve`,
			giIntensity: options.giIntensity ?? 1.0,
			reflectionIntensity: options.reflectionIntensity ?? 1.0,
			aoIntensity: options.aoIntensity ?? 1.0,
			contactGiIntensity: options.contactGiIntensity ?? 1.0,
			debugView: options.debugView || 'none',
			denoiserPass: this.denoiserPass,
			diffusePass: this.restirGiPass,
			specularPass: this.reflectionPass,
			shadowPass: this.shadowPass,
			restirDiPass: this.restirDiPass,
			bentNormalPass: this.bentNormalPass,
		} );

		this.dxrActive = false;
		this.outputResource = null;
		this._device = null;
		this._renderer = null;
		this._registered = false;

	}

	/**
	 * Active debug inspection channel forwarded to RadianceResolvePass.
	 * @type {import('@casimir-gpu/three/addons/passes/RadianceResolvePass').RadianceDebugView}
	 */
	get debugView() {

		return this.resolvePass.debugView;

	}

	/**
	 * Selects an inspection channel ('none' | 'bent-normal' | 'ao' | 'shadow' | 'diffuse-gi' | 'specular-gi' | 'multi-scatter').
	 * @param {import('@casimir-gpu/three/addons/passes/RadianceResolvePass').RadianceDebugView} view - Channel view name.
	 */
	set debugView( view ) {

		this.resolvePass.debugView = view;

	}

	/**
	 * Registers the radiance orchestrator before TransparentForwardPass so translucent materials
	 * blend cleanly over physically resolved opaque radiance.
	 * @param {import('@casimir-gpu/three').NativeRenderer} renderer - Target NativeRenderer.
	 * @param {import('@casimir-gpu/three/addons/passes/CasimirRadiancePass').RadianceAttachOptions} [options] - Optional RenderGraph insertion target.
	 * @returns {this} This orchestrator pass.
	 */
	attach( renderer, options = {} ) {

		if ( ! renderer?.renderGraph ) throw new TypeError( 'CasimirRadiancePass.attach requires a NativeRenderer' );
		this._renderer = renderer;
		this._device = renderer.device;
		if ( ! this._registered ) {

			const target = options.before || 'TransparentForwardPass';
			const decl = { id: this.id, name: this.name, pass: this, dependencies: this.dependencies };
			try {

				renderer.renderGraph.insertPassBefore( target, decl );

			} catch {

				renderer.renderGraph.insertPassBefore( 'CompositePass', decl );

			}

			this._registered = true;

		}

		return this;

	}

	/**
	 * Resets temporal reservoirs, spatial hash world cache, and denoiser history.
	 * @returns {this} This orchestrator pass.
	 */
	reset() {

		this.worldCache.reset();
		this.denoiserPass.resetHistory();
		for ( const rt of [ this.restirGiPass, this.restirDiPass, this.reflectionPass, this.shadowPass ] ) {

			rt.sampleCount = 0;
			rt._historyValid = false;

		}

		return this;

	}

	/**
	 * Compiles micro-scale HZB bitmask, radiance resolve, and (when DXR 1.1 is supported)
	 * SHaRC world cache, ReSTIR GI/DI, VNDF reflection, and dual-channel denoiser pipelines.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('@casimir-gpu/three').NativeRenderer} renderer - Active renderer.
	 * @returns {Promise<this>} Compiled orchestrator pass.
	 */
	async compile( device, renderer ) {

		this._device = device;
		this._renderer = renderer;
		const features = device?.getAdapterInfo?.()?.features || {};
		this.dxrActive = this.enableRayTracing && features.dxr11 !== false;
		this.isRayTracingPass = this.dxrActive;

		await this.bentNormalPass.compile( device, renderer );
		if ( this.dxrActive ) {

			await this.worldCache.compile( device, renderer );
			await this.shadowPass.compile( device, renderer );
			await this.restirDiPass.compile( device, renderer );
			await this.restirGiPass.compile( device, renderer );
			await this.reflectionPass.compile( device, renderer );
			await this.denoiserPass.compile( device, renderer );

		}

		await this.resolvePass.compile( device, renderer );
		return this;

	}

	/**
	 * Prepares world cache and previous-frame resolved radiance references prior to frame recording.
	 * @param {import('@casimir-gpu/three').RenderGraphContext} context - Pre-render context.
	 * @returns {void}
	 */
	beforeRender( context ) {

		if ( ! this.enabled ) {

			if ( context?.renderer ) context.renderer._worldRadianceCache = null;
			return;

		}

		this.resolvePass.beforeRender( context );
		if ( this.dxrActive ) this.worldCache.beforeRender( context );

	}

	/**
	 * Records the complete three-scale radiance, denoising, and energy-conserving resolve pipeline.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - Frame render context.
	 * @returns {this} This orchestrator pass.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled ) return this;
		const renderer = context.renderer || this._renderer;
		if ( context.renderState && renderer?._previousResolvedRadiance?.handle ) {

			context.renderState.previousResolvedRadiance = renderer._previousResolvedRadiance;

		}

		this.bentNormalPass.record( encoder, context );

		const hasTlas = this.dxrActive &&
			Boolean( renderer?.accelerationStructures?.get( context.scene )?.tlas ) &&
			Boolean( renderer?.gBufferPipeline?.table?.buffer );

		if ( hasTlas ) {

			const lightCount = context.lights?.count || 0;
			const runDi = this.enableManyLightDi || lightCount >= this.manyLightThreshold;
			this.restirDiPass.enabled = runDi;
			this.restirDiPass.excludeLightIndex = 0;

			this.shadowPass.record( encoder, context );
			if ( runDi ) this.restirDiPass.record( encoder, context );
			this.restirGiPass.record( encoder, context );
			this.reflectionPass.record( encoder, context );
			this.worldCache.record( encoder, context );
			this.denoiserPass.record( encoder, context );
			this.resolvePass.restirDiPass = runDi ? this.restirDiPass : null;

		} else {

			this.resolvePass.denoiserPass = null;
			this.resolvePass.diffusePass = null;
			this.resolvePass.specularPass = null;
			this.resolvePass.shadowPass = null;
			this.resolvePass.restirDiPass = null;

		}

		if ( hasTlas ) {

			this.resolvePass.denoiserPass = this.denoiserPass;
			this.resolvePass.diffusePass = this.restirGiPass;
			this.resolvePass.specularPass = this.reflectionPass;
			this.resolvePass.shadowPass = this.shadowPass;

		}

		this.resolvePass.record( encoder, context );
		this.outputResource = this.resolvePass.outputResource;
		return this;

	}

	/**
	 * Disposes all sub-passes and removes graph registration if attached.
	 * @returns {void}
	 */
	dispose() {

		this.bentNormalPass.dispose();
		this.worldCache.dispose();
		this.shadowPass.dispose();
		this.restirDiPass.dispose();
		this.restirGiPass.dispose();
		this.reflectionPass.dispose();
		this.denoiserPass.dispose();
		this.resolvePass.dispose();
		if ( this._registered && this._renderer?.renderGraph ) {

			try {

				this._renderer.renderGraph.removePass( this.id );

			} catch {}

		}

		this._registered = false;
		this.outputResource = null;

	}

}

export { RadianceSystemPass as CasimirRadiancePass };
