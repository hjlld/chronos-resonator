import {
	BarrierKind,
	BarrierResourceKind,
	GpuTextureFormat,
	ResourceState,
	TextureUsage,
} from '@casimir-gpu/gpu';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import { HzbPyramid } from '../virtual-geometry/HzbPyramid.mjs';
import { SCREEN_BENT_NORMAL_HLSL } from './ScreenSpaceBentNormalShader.mjs';

function bindlessIndex( device, resource, view ) {

	return resource?.handle ? device.getDescriptorIndex( resource, view ) : 0;

}

/**
 * Micro-scale screen-space indirect lighting pass using a 32-bit Visibility Bitmask
 * over the shared Reversed-Z HZB pyramid to output Bent Normals, thickness-aware AO,
 * 1-bounce screen-space Contact GI, and primary-light micro Contact Shadows.
 */
export class ScreenSpaceBentNormalPass {

	/**
	 * Creates a ScreenSpaceBentNormalPass.
	 * @param {import('@casimir-gpu/three/addons/passes/ScreenSpaceBentNormalPass').ScreenSpaceBentNormalPassOptions} [options] - Radius, thickness, contact shadow, and resolution options.
	 */
	constructor( options = {} ) {

		this.type = 'ScreenSpaceBentNormalPass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.isRenderPass = true;
		this.needsGBuffer = true;
		this.radius = Math.max( 0.05, Number( options.radius ?? 0.55 ) );
		this.thickness = Math.max( 0.02, Number( options.thickness ?? 0.22 ) );
		this.contactShadowLength = Math.max( 0.0, Number( options.contactShadowLength ?? 0.22 ) );
		this.contactGiIntensity = Math.max( 0.0, Number( options.contactGiIntensity ?? 1.0 ) );
		this.temporalBlend = Math.max( 0.0, Math.min( 0.95, Number( options.temporalBlend ?? 0.80 ) ) );
		this.resolutionScale = Math.max( 0.5, Math.min( 1.0, Number( options.resolutionScale ?? 1.0 ) ) );
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'OpaqueForwardPass' ];

		this.outputResource = null;
		this.contactResource = null;
		this._device = null;
		this._renderer = null;
		this._shader = null;
		this._pipeline = null;
		this._ownHzb = null;
		this._bentTargets = [ null, null ];
		this._contactTargets = [ null, null ];
		this._slot = 0;
		this._historyValid = false;
		this._width = 0;
		this._height = 0;
		this._frame = 0;
		this._constants = new Uint32Array( 64 );
		this._floats = new Float32Array( this._constants.buffer );

	}

	/**
	 * Compiles the Visibility Bitmask compute pipeline and fallback HZB pyramid.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('@casimir-gpu/three').NativeRenderer} renderer - Active renderer.
	 * @returns {Promise<this>} Compiled pass instance.
	 */
	async compile( device, renderer ) {

		if ( this._pipeline && this._device === device ) return this;
		this._device = device;
		this._renderer = renderer;
		this._shader = device.createShaderModule( {
			source: SCREEN_BENT_NORMAL_HLSL,
			stage: 'compute',
			entryPoint: 'VisibilityBitmaskCS',
			target: 'cs_6_6',
		} );
		await waitShaderDiagnostic( device, this._shader, this.name );
		this._pipeline = device.createComputePipeline( { shader: this._shader, bindless: true } );
		if ( ! this._pipeline?.handle ) throw new Error( `${this.name} pipeline creation failed` );
		this._ownHzb = new HzbPyramid( device, false );
		await this._ownHzb.compile();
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

	_ensureTargets( width, height ) {

		if ( this._width === width && this._height === height && this._bentTargets[ 0 ]?.handle ) return;
		for ( let i = 0; i < 2; i ++ ) {

			this._retire( this._bentTargets[ i ] );
			this._retire( this._contactTargets[ i ] );
			this._bentTargets[ i ] = this._device.createTexture( {
				width, height, format: GpuTextureFormat.RGBA16_FLOAT, bindless: true,
				usage: TextureUsage.STORAGE | TextureUsage.SAMPLED,
				label: `${this.name} BentNormalAO [${i}]`,
			} );
			this._contactTargets[ i ] = this._device.createTexture( {
				width, height, format: GpuTextureFormat.RGBA16_FLOAT, bindless: true,
				usage: TextureUsage.STORAGE | TextureUsage.SAMPLED,
				label: `${this.name} ContactGIShadow [${i}]`,
			} );

		}

		this._width = width;
		this._height = height;
		this._historyValid = false;
		this._slot = 0;

	}

	_ensureHzb( encoder, context, gBuffer, fullWidth, fullHeight ) {

		const shared = context.renderState?.hzb;
		if ( shared?.srv > 0 && shared.mipInfoSrv > 0 && shared.mipCount > 0 &&
			shared.viewportWidth === fullWidth && shared.viewportHeight === fullHeight ) {

			return shared;

		}

		const depthSrv = bindlessIndex( this._device, gBuffer.depth, 'srv' );
		if ( ! depthSrv || ! this._ownHzb ) return null;
		this._ownHzb.ensureSize( fullWidth, fullHeight, ( res ) => this._retire( res ) );
		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION,
			resourceKind: BarrierResourceKind.TEXTURE,
			resource: gBuffer.depth,
			stateBefore: ResourceState.DEPTH_WRITE,
			stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
		} ] );
		const reversedZ = ( context.renderer || this._renderer )?.reversedDepthBuffer !== false;
		this._ownHzb.recordBuild( encoder, depthSrv, fullWidth, fullHeight, ! reversedZ );
		const built = {
			pyramid: this._ownHzb,
			srv: this._ownHzb.latestBuiltSrv,
			mipInfoSrv: this._ownHzb.mipInfoSrv,
			mipCount: this._ownHzb.mips.length,
			viewportWidth: fullWidth,
			viewportHeight: fullHeight,
		};
		this._ownHzb.commitFrame();
		if ( context.renderState ) context.renderState.hzb = built;
		return built;

	}

	/**
	 * Records HZB polarity normalization (when not already built by VirtualGeometryPass)
	 * and dispatches 32-bit Visibility Bitmask Bent Normal + Contact Shadow evaluation.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - Frame render context.
	 * @returns {this} This pass instance.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled ) return this;
		if ( ! this._pipeline ) throw new Error( `${this.name} must be compiled before recording` );
		const renderer = context.renderer || this._renderer;
		const gBuffer = context.gBuffer || renderer?.gBuffer;
		if ( ! gBuffer?.depth?.handle || ! gBuffer?.normalRoughness?.handle ) return this;

		const fullWidth = renderer.renderWidth || gBuffer.depth.width || renderer.viewport.width;
		const fullHeight = renderer.renderHeight || gBuffer.depth.height || renderer.viewport.height;
		const width = Math.max( 1, Math.round( fullWidth * this.resolutionScale ) );
		const height = Math.max( 1, Math.round( fullHeight * this.resolutionScale ) );
		this._ensureTargets( width, height );

		const hzbInfo = this._ensureHzb( encoder, context, gBuffer, fullWidth, fullHeight );
		if ( ! hzbInfo ) return this;

		const currBent = this._bentTargets[ this._slot ];
		const prevBent = this._bentTargets[ 1 - this._slot ];
		const currContact = this._contactTargets[ this._slot ];
		const prevContact = this._contactTargets[ 1 - this._slot ];
		const directColor = renderer._needsSplitLighting?.() === true
			? ( context.renderState?.previousResolvedRadiance || null )
			: ( context.renderState?.colorTarget || context.frameTarget || null );

		const barriers = [
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
				resource: gBuffer.depth, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
				resource: gBuffer.normalRoughness, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
				resource: currBent, stateAfter: ResourceState.UNORDERED_ACCESS,
			},
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
				resource: currContact, stateAfter: ResourceState.UNORDERED_ACCESS,
			},
		];
		if ( gBuffer.motionVectors?.handle ) {

			barriers.push( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
				resource: gBuffer.motionVectors, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			} );

		}

		if ( this._historyValid ) {

			barriers.push(
				{
					kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
					resource: prevBent, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
				},
				{
					kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
					resource: prevContact, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
				},
			);

		}

		if ( directColor?.handle ) {

			barriers.push( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
				resource: directColor, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			} );

		}

		encoder.barrier?.( barriers );

		const u32 = this._constants;
		const f32 = this._floats;
		u32.fill( 0 );
		u32[ 0 ] = bindlessIndex( this._device, gBuffer.depth, 'srv' );
		u32[ 1 ] = bindlessIndex( this._device, gBuffer.normalRoughness, 'srv' );
		u32[ 2 ] = bindlessIndex( this._device, gBuffer.motionVectors, 'srv' );
		u32[ 3 ] = bindlessIndex( this._device, directColor, 'srv' );
		u32[ 4 ] = hzbInfo.srv;
		u32[ 5 ] = hzbInfo.mipInfoSrv;
		u32[ 6 ] = context.lights?.srvIndex || 0;
		u32[ 7 ] = this._historyValid ? bindlessIndex( this._device, prevBent, 'srv' ) : 0;
		u32[ 8 ] = bindlessIndex( this._device, currBent, 'uav' );
		u32[ 9 ] = bindlessIndex( this._device, currContact, 'uav' );
		u32[ 10 ] = width;
		u32[ 11 ] = height;
		u32[ 12 ] = this._historyValid ? bindlessIndex( this._device, prevContact, 'srv' ) : 0;
		u32[ 13 ] = hzbInfo.mipCount;
		u32[ 14 ] = context.lights?.count || 0;
		const reversedZ = renderer?.reversedDepthBuffer !== false;
		u32[ 15 ] = ( ( ++ this._frame ) & 0xffff ) | ( this._historyValid ? 0x10000 : 0 ) | ( reversedZ ? 0x20000 : 0 );

		f32[ 16 ] = this.radius;
		f32[ 17 ] = this.thickness;
		f32[ 18 ] = this.contactShadowLength;
		f32[ 19 ] = this.temporalBlend;

		const camPos = renderer.gBufferPipeline?._cameraPosition || [ 0, 0, 0, 1 ];
		f32[ 20 ] = camPos[ 0 ];
		f32[ 21 ] = camPos[ 1 ];
		f32[ 22 ] = camPos[ 2 ];
		f32[ 23 ] = this.contactGiIntensity;

		const vp = renderer.gBufferPipeline?._lastViewProj || renderer._currentFrame?.viewProj;
		const invVp = renderer.gBufferPipeline?._viewProjectionInverse;
		if ( vp ) f32.set( vp, 24 );
		if ( invVp ) f32.set( invVp, 40 );

		encoder.dispatchCompute( {
			pipeline: this._pipeline,
			workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
			constants: u32,
			explicitSync: true,
		} );

		encoder.barrier?.( [
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
				resource: currBent, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
				resource: currContact, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
		] );

		this.outputResource = currBent;
		this.contactResource = currContact;
		this._historyValid = true;
		this._slot = 1 - this._slot;
		if ( context.renderState ) {

			context.renderState.microLighting = {
				bentNormalAo: currBent,
				contactGiShadow: currContact,
			};

		}

		return this;

	}

	/**
	 * Releases GPU textures, fallback HZB buffers, and compiled pipeline state.
	 * @returns {void}
	 */
	dispose() {

		for ( let i = 0; i < 2; i ++ ) {

			if ( this._bentTargets[ i ]?.handle ) this._device?.destroy( this._bentTargets[ i ] );
			if ( this._contactTargets[ i ]?.handle ) this._device?.destroy( this._contactTargets[ i ] );
			this._bentTargets[ i ] = null;
			this._contactTargets[ i ] = null;

		}

		this._ownHzb?.dispose();
		this._ownHzb = null;
		if ( this._pipeline?.handle ) this._device?.destroy( this._pipeline );
		if ( this._shader?.handle ) this._device?.destroy( this._shader );
		this._pipeline = null;
		this._shader = null;
		this.outputResource = null;
		this.contactResource = null;

	}

}
