import {
	BarrierKind,
	BarrierResourceKind,
	GpuTextureFormat,
	ResourceState,
	TextureUsage,
} from '@casimir-gpu/gpu';
import { environmentInfo } from '../../src/internal/renderer/NativeRendererDraw.mjs';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import { RADIANCE_RESOLVE_HLSL } from './RadianceResolveShader.mjs';

const DEBUG_MODES = Object.freeze( {
	none: 0,
	'bent-normal': 1,
	ao: 2,
	shadow: 3,
	'diffuse-gi': 4,
	'specular-gi': 5,
	'multi-scatter': 6,
} );

function srv( device, resource ) {

	return resource?.handle ? device.getDescriptorIndex( resource, 'srv' ) : 0;

}

function uav( device, resource ) {

	return resource?.handle ? device.getDescriptorIndex( resource, 'uav' ) : 0;

}

function selectPrimaryShadowLightIndex( scene, explicitIndex ) {

	if ( Number.isInteger( explicitIndex ) && explicitIndex >= 0 ) return explicitIndex;
	if ( ! scene?.traverseVisible ) return 0;
	let lightSlot = 0;
	let bestIdx = - 1;
	let bestScore = - 1;
	scene.traverseVisible( ( obj ) => {

		if ( obj.isLight !== true || obj.isAmbientLight === true || lightSlot >= 128 ) return;
		if ( obj.isDirectionalLight || obj.isPointLight || obj.isSpotLight ) {

			const c = obj.color || { r: 1, g: 1, b: 1 };
			const luma = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
			const intensity = Math.max( 0, Number( obj.intensity ?? 1 ) );
			const score = obj.isDirectionalLight ? ( luma * intensity * 100 + 1 ) : ( luma * intensity );
			if ( score > bestScore ) {

				bestScore = score;
				bestIdx = lightSlot;

			}

			lightSlot ++;

		}

	} );
	return bestIdx;

}

function explicitSceneAmbient( scene ) {

	const rgb = [ 0, 0, 0 ];
	scene?.traverseVisible?.( ( obj ) => {

		if ( obj.isAmbientLight === true ) {

			const i = Number( obj.intensity ?? 1 );
			rgb[ 0 ] += ( obj.color?.r ?? 1 ) * i;
			rgb[ 1 ] += ( obj.color?.g ?? 1 ) * i;
			rgb[ 2 ] += ( obj.color?.b ?? 1 ) * i;

		}

	} );
	return rgb;

}

/**
 * Split-Lighting physical radiance composition pass uniting unmodulated emission,
 * deterministic key-light shadows, multi-light ReSTIR DI, multi-bounce SHaRC + ReSTIR GI,
 * Visibility-Bitmask Bent Normals, all-roughness reflections, multiple-scattering GGX
 * energy compensation, and Streamline DLSS Ray Reconstruction guide buffer export.
 */
export class RadianceResolvePass {

	/**
	 * Creates a RadianceResolvePass.
	 * @param {import('@casimir-gpu/three/addons/passes/RadianceResolvePass').RadianceResolvePassOptions} [options] - Input passes, intensities, and debug visualization options.
	 */
	constructor( options = {} ) {

		this.type = 'RadianceResolvePass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.isRenderPass = true;
		this.needsGBuffer = true;
		this.requiresSplitLighting = true;
		this.giIntensity = Math.max( 0, Number( options.giIntensity ?? 1.0 ) );
		this.reflectionIntensity = Math.max( 0, Number( options.reflectionIntensity ?? 1.0 ) );
		this.aoIntensity = Math.max( 0, Math.min( 2, Number( options.aoIntensity ?? 1.0 ) ) );
		this.contactGiIntensity = Math.max( 0, Number( options.contactGiIntensity ?? 1.0 ) );
		this.primaryLightIndex = Number.isInteger( options.primaryLightIndex ) ? options.primaryLightIndex : - 1;
		this.debugView = options.debugView || 'none';

		this.denoiserPass = options.denoiserPass || null;
		this.diffusePass = options.diffusePass || options.restirGiPass || null;
		this.specularPass = options.specularPass || options.reflectionPass || null;
		this.shadowPass = options.shadowPass || null;
		this.restirDiPass = options.restirDiPass || null;
		this.bentNormalPass = options.bentNormalPass || null;

		const deps = new Set( Array.isArray( options.dependencies )
			? options.dependencies : [ 'OpaqueForwardPass' ] );
		for ( const p of [
			this.denoiserPass, this.diffusePass, this.specularPass,
			this.shadowPass, this.restirDiPass, this.bentNormalPass,
		] ) {

			if ( p && ( p.id || p.name || p.type ) ) deps.add( p.id || p.name || p.type );

		}

		this.dependencies = [ ...deps ];

		this.outputResource = null;
		this._device = null;
		this._renderer = null;
		this._shader = null;
		this._pipeline = null;
		this._resolvedTargets = [ null, null ];
		this._slot = 0;
		this._diffAlbedoGuide = null;
		this._specAlbedoGuide = null;
		this._specHitDistGuide = null;
		this._width = 0;
		this._height = 0;
		this._constants = new Uint32Array( 48 );
		this._floats = new Float32Array( this._constants.buffer );

	}

	/**
	 * Compiles the RadianceResolveCS compute pipeline.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('@casimir-gpu/three').NativeRenderer} renderer - Active renderer.
	 * @returns {Promise<this>} Compiled pass instance.
	 */
	async compile( device, renderer ) {

		if ( this._pipeline && this._device === device ) return this;
		this._device = device;
		this._renderer = renderer;
		this._shader = device.createShaderModule( {
			source: RADIANCE_RESOLVE_HLSL,
			stage: 'compute',
			entryPoint: 'RadianceResolveCS',
			target: 'cs_6_6',
		} );
		await waitShaderDiagnostic( device, this._shader, this.name );
		this._pipeline = device.createComputePipeline( { shader: this._shader, bindless: true } );
		if ( ! this._pipeline?.handle ) throw new Error( `${this.name} pipeline creation failed` );
		await waitNextFrame( device );
		return this;

	}

	_retire( resource ) {

		if ( ! resource?.handle ) return;
		if ( Array.isArray( this._renderer?._retiredTargets ) ) {

			this._renderer._retiredTargets.push( {
				resource,
				afterFrame: ( this._renderer.info?.render?.frame ?? 0 ) + 2,
			} );

		} else {

			this._device?.destroy( resource );

		}

	}

	_ensureTargets( width, height, needDlssRrGuides ) {

		if ( this._width !== width || this._height !== height || ! this._resolvedTargets[ 0 ]?.handle ) {

			for ( let i = 0; i < 2; i ++ ) {

				this._retire( this._resolvedTargets[ i ] );
				this._resolvedTargets[ i ] = this._device.createTexture( {
					width, height, format: GpuTextureFormat.RGBA16_FLOAT, bindless: true,
					usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.STORAGE | TextureUsage.SAMPLED,
					label: `${this.name} Resolved [${i}]`,
				} );

			}

			for ( const g of [ this._diffAlbedoGuide, this._specAlbedoGuide, this._specHitDistGuide ] ) {

				this._retire( g );

			}

			this._diffAlbedoGuide = this._specAlbedoGuide = this._specHitDistGuide = null;
			this._width = width;
			this._height = height;
			this._slot = 0;

		}

		if ( needDlssRrGuides && ! this._diffAlbedoGuide?.handle ) {

			const usage = TextureUsage.STORAGE | TextureUsage.SAMPLED;
			this._diffAlbedoGuide = this._device.createTexture( {
				width, height, format: GpuTextureFormat.RGBA16_FLOAT, bindless: true,
				usage, label: `${this.name} DLSS-RR DiffuseAlbedo`,
			} );
			this._specAlbedoGuide = this._device.createTexture( {
				width, height, format: GpuTextureFormat.RGBA16_FLOAT, bindless: true,
				usage, label: `${this.name} DLSS-RR SpecularAlbedo`,
			} );
			this._specHitDistGuide = this._device.createTexture( {
				width, height, format: GpuTextureFormat.R32_FLOAT, bindless: true,
				usage, label: `${this.name} DLSS-RR SpecHitDistance`,
			} );

		}

	}

	_discover( graph ) {

		const declarations = graph?.passes || [];
		const find = ( typeName ) => declarations.find( ( e ) =>
			e.enabled !== false && e.pass?.enabled !== false && e.pass?.type === typeName )?.pass || null;
		const live = ( p, fallbackType ) => ( p && p.enabled !== false ? p : find( fallbackType ) );
		return {
			denoiser: live( this.denoiserPass, 'DualChannelDenoiserPass' ),
			diffuse: live( this.diffusePass, 'ReSTIRGIPass' ),
			specular: live( this.specularPass, 'DXRReflectionPass' ),
			shadow: live( this.shadowPass, 'DXRShadowPass' ),
			restirDi: live( this.restirDiPass, 'ReSTIRDIPass' ),
			bentNormal: live( this.bentNormalPass, 'ScreenSpaceBentNormalPass' ),
			dlssRr: declarations.some( ( e ) =>
				e.enabled !== false && e.pass?.enabled !== false &&
				e.pass?.type === 'DLSS' && e.pass?.rayReconstruction === true ),
		};

	}

	/**
	 * Publishes previous-frame resolved HDR radiance onto renderState before ScreenSpaceBentNormalPass runs.
	 * @param {import('@casimir-gpu/three').RenderGraphContext} context - Pre-render context.
	 * @returns {void}
	 */
	beforeRender( context ) {

		const prev = this._resolvedTargets[ 1 - this._slot ];
		if ( context?.renderer && prev?.handle ) {

			context.renderer._previousResolvedRadiance = prev;

		}

	}

	/**
	 * Records Split-Lighting energy-conserving radiance composition and optional DLSS-RR guide export.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - Frame render context.
	 * @returns {this} This pass instance.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled ) return this;
		if ( ! this._pipeline ) throw new Error( `${this.name} must be compiled before recording` );
		const renderer = context.renderer || this._renderer;
		const gBuffer = context.gBuffer || renderer?.gBuffer;
		const inputTarget = context.renderState?.colorTarget || context.frameTarget;
		if ( ! inputTarget?.handle || ! gBuffer?.depth?.handle ||
			! gBuffer?.normalRoughness?.handle || ! gBuffer?.albedoMetallic?.handle ) {

			return this;

		}

		const active = this._discover( context.graph || renderer.renderGraph );
		const width = inputTarget.width || renderer.renderWidth || renderer.viewport.width;
		const height = inputTarget.height || renderer.renderHeight || renderer.viewport.height;
		this._ensureTargets( width, height, active.dlssRr );

		const outTarget = this._resolvedTargets[ this._slot ];
		const denoised = context.renderState?.denoisedRadiance || null;
		const micro = context.renderState?.microLighting || null;

		const diffTex = denoised?.diffuse || active.denoiser?.diffuseOutput || active.diffuse?.outputResource || null;
		const specTex = denoised?.specular || active.denoiser?.specularOutput || active.specular?.outputResource || null;
		const shadTex = denoised?.shadow || active.denoiser?.shadowOutput || active.shadow?.outputResource || null;
		const diTex = active.restirDi?.outputResource || null;
		const bentAoTex = micro?.bentNormalAo || active.bentNormal?.outputResource || null;
		const contactTex = micro?.contactGiShadow || active.bentNormal?.contactResource || null;

		const barriers = [
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: inputTarget, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.depth, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.normalRoughness, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: gBuffer.albedoMetallic, stateAfter: ResourceState.SHADER_READ_NON_PIXEL },
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: outTarget, stateAfter: ResourceState.UNORDERED_ACCESS },
		];
		for ( const optTex of [ diffTex, specTex, shadTex, diTex, bentAoTex, contactTex ] ) {

			if ( optTex?.handle ) {

				barriers.push( {
					kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
					resource: optTex, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
				} );

			}

		}

		if ( active.dlssRr && this._diffAlbedoGuide?.handle ) {

			barriers.push(
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._diffAlbedoGuide, stateAfter: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._specAlbedoGuide, stateAfter: ResourceState.UNORDERED_ACCESS },
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._specHitDistGuide, stateAfter: ResourceState.UNORDERED_ACCESS },
			);

		}

		encoder.barrier?.( barriers );

		const envTex = context.scene?.environment;
		const env = envTex?.isTexture === true
			? environmentInfo( renderer, envTex )
			: { index: 0xffff, isCube: false };
		const envIntensity = envTex?.isTexture === true
			? Math.max( 0, Number( context.scene?.environmentIntensity ?? 1 ) || 0 ) : 0;
		const explicitAmbient = explicitSceneAmbient( context.scene );
		const primaryIdx = selectPrimaryShadowLightIndex(
			context.scene,
			this.primaryLightIndex >= 0 ? this.primaryLightIndex : ( active.shadow?.lightIndex ?? - 1 ),
		);
		const debugCode = DEBUG_MODES[ this.debugView ] ?? 0;

		const u32 = this._constants;
		const f32 = this._floats;
		u32.fill( 0 );
		u32[ 0 ] = srv( this._device, inputTarget );
		u32[ 1 ] = srv( this._device, gBuffer.depth );
		u32[ 2 ] = srv( this._device, gBuffer.normalRoughness );
		u32[ 3 ] = srv( this._device, gBuffer.albedoMetallic );
		u32[ 4 ] = srv( this._device, diffTex );
		u32[ 5 ] = srv( this._device, specTex );
		u32[ 6 ] = srv( this._device, shadTex );
		u32[ 7 ] = srv( this._device, diTex );
		u32[ 8 ] = srv( this._device, bentAoTex );
		u32[ 9 ] = srv( this._device, contactTex );
		u32[ 10 ] = context.lights?.srvIndex || 0;
		u32[ 11 ] = env.index === 0xffffffff ? 0xffff : env.index;
		u32[ 12 ] = uav( this._device, outTarget );
		u32[ 13 ] = active.dlssRr ? uav( this._device, this._diffAlbedoGuide ) : 0;
		u32[ 14 ] = active.dlssRr ? uav( this._device, this._specAlbedoGuide ) : 0;
		u32[ 15 ] = active.dlssRr ? uav( this._device, this._specHitDistGuide ) : 0;
		u32[ 16 ] = width;
		u32[ 17 ] = height;
		u32[ 18 ] = context.lights?.count || 0;
		const primaryPlusOne = primaryIdx >= 0 ? ( ( primaryIdx + 1 ) & 0xffff ) : 0;
		const reversedZ = renderer?.reversedDepthBuffer !== false;
		u32[ 19 ] = ( primaryPlusOne |
			( ( env.isCube ? 1 : 0 ) << 16 ) |
			( ( debugCode & 0x7f ) << 17 ) |
			( ( diTex?.handle ? 1 : 0 ) << 24 ) |
			( ( reversedZ ? 1 : 0 ) << 25 ) ) >>> 0;

		f32[ 20 ] = explicitAmbient[ 0 ];
		f32[ 21 ] = explicitAmbient[ 1 ];
		f32[ 22 ] = explicitAmbient[ 2 ];
		f32[ 23 ] = envIntensity;
		f32[ 24 ] = this.giIntensity;
		f32[ 25 ] = this.reflectionIntensity;
		f32[ 26 ] = this.aoIntensity;
		f32[ 27 ] = this.contactGiIntensity;

		const camPos = renderer.gBufferPipeline?._cameraPosition || [ 0, 0, 0, 1 ];
		f32[ 28 ] = camPos[ 0 ];
		f32[ 29 ] = camPos[ 1 ];
		f32[ 30 ] = camPos[ 2 ];
		const invVp = renderer.gBufferPipeline?._viewProjectionInverse;
		if ( invVp ) f32.set( invVp, 32 );

		encoder.dispatchCompute( {
			pipeline: this._pipeline,
			workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
			constants: u32,
			explicitSync: true,
		} );

		const postBarriers = [
			{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: outTarget, stateAfter: ResourceState.SHADER_READ_ALL },
		];
		if ( active.dlssRr && this._diffAlbedoGuide?.handle ) {

			postBarriers.push(
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._diffAlbedoGuide, stateAfter: ResourceState.SHADER_READ_ALL },
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._specAlbedoGuide, stateAfter: ResourceState.SHADER_READ_ALL },
				{ kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: this._specHitDistGuide, stateAfter: ResourceState.SHADER_READ_ALL },
			);
			gBuffer.diffuseAlbedo = this._diffAlbedoGuide;
			gBuffer.specularAlbedo = this._specAlbedoGuide;
			gBuffer.specularHitDistance = this._specHitDistGuide;

		}

		encoder.barrier?.( postBarriers );

		this.outputResource = outTarget;
		if ( context.renderState ) {

			context.renderState.colorTarget = outTarget;
			context.renderState.previousResolvedRadiance = this._resolvedTargets[ 1 - this._slot ]?.handle
				? this._resolvedTargets[ 1 - this._slot ] : outTarget;

		}

		this._slot = 1 - this._slot;
		return this;

	}

	/**
	 * Destroys resolved HDR radiance buffers, DLSS-RR guide textures, and compiled pipeline state.
	 * @returns {void}
	 */
	dispose() {

		for ( const tex of [
			...this._resolvedTargets,
			this._diffAlbedoGuide, this._specAlbedoGuide, this._specHitDistGuide,
		] ) {

			if ( tex?.handle ) this._device?.destroy( tex );

		}

		this._resolvedTargets = [ null, null ];
		this._diffAlbedoGuide = this._specAlbedoGuide = this._specHitDistGuide = null;
		if ( this._pipeline?.handle ) this._device?.destroy( this._pipeline );
		if ( this._shader?.handle ) this._device?.destroy( this._shader );
		this._pipeline = this._shader = null;
		this.outputResource = null;

	}

}
