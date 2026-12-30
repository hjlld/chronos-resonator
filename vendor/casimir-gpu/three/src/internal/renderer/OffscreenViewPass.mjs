import { GpuTextureFormat, TextureUsage } from '@casimir-gpu/gpu';
import { Frustum, Matrix4, Sphere, Vector3 } from '../../math.mjs';
import {
	drawObject, isForwardObject, materialsAreTransparent, materialsAreVisible,
} from './NativeRendererDraw.mjs';
import { depthClearOf, isReversedZ, remapProjectionToD3D12 } from './DepthConvention.mjs';

const _frustum = new Frustum();
const _projScreen = new Matrix4();
const _worldSphere = new Sphere();
const _renderTargetMap = new WeakMap();

function rgbaClear( hex, alpha ) {

	const color = typeof hex === 'number' ? hex : ( hex?.getHex?.() ?? 0x000000 );
	return [ ( ( color >> 16 ) & 0xff ) / 255, ( ( color >> 8 ) & 0xff ) / 255, ( color & 0xff ) / 255, Number( alpha ?? 1 ) ];

}

function resolveRenderTargetColorFormat( texture ) {

	if ( texture?.type === 1015 ) return GpuTextureFormat.RGBA32_FLOAT;
	if ( texture?.type === 1009 ) return texture?.colorSpace === 'srgb' ? GpuTextureFormat.RGBA8_UNORM_SRGB : GpuTextureFormat.RGBA8_UNORM;
	return GpuTextureFormat.RGBA16_FLOAT;

}

/**
 * Ensures native D3D12 color and depth TextureResources exist for a Three.js
 * RenderTarget / WebGLRenderTarget / WebGLCubeRenderTarget and binds them to
 * `renderTarget.texture.gpuResource` (and `gpuEnvironmentResource` for cube targets).
 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
 * @param {Record<string, unknown>} renderTarget - Three.js RenderTarget or WebGLCubeRenderTarget.
 * @returns {{ color: import('@casimir-gpu/gpu').TextureResource; colors: import('@casimir-gpu/gpu').TextureResource[]; depth: import('@casimir-gpu/gpu').TextureResource | null; width: number; height: number; isCube: boolean }} Native attachment bundle.
 */
export function ensureRenderTargetResources( device, renderTarget ) {

	const width = Math.max( 1, Math.floor( Number( renderTarget?.width ) || 1 ) );
	const height = Math.max( 1, Math.floor( Number( renderTarget?.height ) || 1 ) );
	const isCube = renderTarget?.isWebGLCubeRenderTarget === true || renderTarget?.isCubeRenderTarget === true || renderTarget?.texture?.isCubeTexture === true;
	const textures = Array.isArray( renderTarget?.textures ) && renderTarget.textures.length > 0
		? renderTarget.textures : [ renderTarget?.texture ];
	const count = Math.min( 4, Math.max( 1, Number( renderTarget?.count ) || textures.length || 1 ) );
	const wantsDepth = renderTarget?.depthBuffer !== false;
	const mipLevels = renderTarget?.texture?.generateMipmaps === true
		? Math.max( 1, Math.floor( Math.log2( Math.max( width, height ) ) ) + 1 ) : 1;
	const formatSig = textures.slice( 0, count ).map( ( t ) => resolveRenderTargetColorFormat( t ) ).join( ',' );
	const cached = _renderTargetMap.get( renderTarget );
	if ( cached && cached.device === device && cached.width === width && cached.height === height &&
		cached.isCube === isCube && cached.count === count && cached.wantsDepth === wantsDepth &&
		cached.mipLevels === mipLevels && cached.formatSig === formatSig &&
		cached.color?.handle && ( ! wantsDepth || cached.depth?.handle ) ) {

		return cached;

	}

	if ( cached ) {

		for ( const col of cached.colors || [ cached.color ] ) if ( col?.handle ) cached.device?.destroy?.( col );
		if ( cached.depth?.handle ) cached.device?.destroy?.( cached.depth );

	}

	const colors = [];
	for ( let i = 0; i < count; i ++ ) {

		const tex = textures[ i ] || renderTarget?.texture;
		const fmt = resolveRenderTargetColorFormat( tex );
		const col = device.createTexture( {
			width, height, format: fmt, mipLevels,
			arrayLayers: isCube ? 6 : 1,
			isCube,
			usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED | TextureUsage.STORAGE | TextureUsage.COPY_DST,
			bindless: true,
			label: tex?.name || ( isCube ? `CubeRenderTarget Color ${i}` : `RenderTarget Color ${i}` ),
		} );
		if ( ! col?.handle ) {

			for ( const prev of colors ) device.destroy( prev );
			throw new Error( 'Failed to allocate native RenderTarget color texture' );

		}

		colors.push( col );
		if ( tex ) {

			tex.gpuResource = col;
			if ( isCube ) tex.gpuEnvironmentResource = col;

		}

	}

	let depth = null;
	if ( wantsDepth ) {

		depth = device.createTexture( {
			width, height, format: GpuTextureFormat.D32_FLOAT,
			arrayLayers: isCube && renderTarget?.depthTexture?.isCubeDepthTexture ? 6 : 1,
			isCube: Boolean( isCube && renderTarget?.depthTexture?.isCubeDepthTexture ),
			usage: TextureUsage.DEPTH_STENCIL | TextureUsage.SAMPLED,
			bindless: true,
			label: isCube ? 'CubeRenderTarget Depth' : 'RenderTarget Depth',
		} );
		if ( ! depth?.handle ) {

			for ( const prev of colors ) device.destroy( prev );
			throw new Error( 'Failed to allocate native RenderTarget depth texture' );

		}

		if ( renderTarget?.depthTexture ) renderTarget.depthTexture.gpuResource = depth;

	}

	const bundle = { device, color: colors[ 0 ], colors, depth, width, height, isCube, count, wantsDepth, mipLevels, formatSig };
	_renderTargetMap.set( renderTarget, bundle );
	if ( renderTarget?.texture ) {

		renderTarget.texture.gpuResource = colors[ 0 ];
		if ( isCube ) renderTarget.texture.gpuEnvironmentResource = colors[ 0 ];

	}

	return bundle;

}

/**
 * Records a lightweight offscreen forward+depth scene view into any native color+depth
 * texture pair (or Three.js RenderTarget) without triggering main-frame G-Buffer/DXR/Upscaler overhead.
 * @param {import('../../renderer/NativeRenderer.mjs').NativeRenderer} renderer - Active NativeRenderer.
 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
 * @param {import('../../scene.mjs').Scene} scene - Scene to render.
 * @param {import('../../math.mjs').Camera} camera - View camera.
 * @param {Record<string, any>} [options] - Color/depth targets, clear settings, and cube face / mip selection.
 * @returns {boolean} True when the offscreen view was recorded.
 */
export function recordOffscreenView( renderer, encoder, scene, camera, options = {} ) {

	if ( ! renderer || ! encoder || ! scene || ! camera ) return false;
	const targetObj = options.renderTarget || null;
	const resources = targetObj ? ensureRenderTargetResources( renderer.device, targetObj ) : null;
	const explicitColors = Array.isArray( options.colorTargets ) && options.colorTargets.length > 0
		? options.colorTargets.slice( 0, 4 )
		: ( options.colorTarget ? [ options.colorTarget ] : ( resources?.colors || ( resources?.color ? [ resources.color ] : [] ) ) );
	const depthTarget = options.depthTarget ?? resources?.depth ?? null;
	if ( explicitColors.length === 0 && ! depthTarget?.handle ) return false;

	const mipLevel = Math.max( 0, Math.trunc( Number( options.activeMipmapLevel ) || 0 ) );
	const arrayLayer = Math.max( 0, Math.trunc( Number( options.activeCubeFace ) || 0 ) );
	const baseW = Math.max( 1, Math.floor( Number( options.width || resources?.width || explicitColors[ 0 ]?.width || depthTarget?.width ) || 1 ) );
	const baseH = Math.max( 1, Math.floor( Number( options.height || resources?.height || explicitColors[ 0 ]?.height || depthTarget?.height ) || 1 ) );
	const width = Math.max( 1, baseW >> mipLevel );
	const height = Math.max( 1, baseH >> mipLevel );

	scene.onBeforeRender?.( renderer, scene, camera, targetObj );
	scene.updateMatrixWorld?.();
	camera.updateMatrixWorld?.();
	_projScreen.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse );
	_frustum.setFromProjectionMatrix( _projScreen );

	const objects = [], opaqueObjects = [], transparentObjects = [];
	let sortObjects = false;
	scene.traverseVisible( ( object ) => {

		if ( ! isForwardObject( object ) || ! materialsAreVisible( object.material ) ) return;
		if ( camera.layers && object.layers && ! camera.layers.test( object.layers ) ) return;
		if ( object.frustumCulled !== false && ! object.isInstancedMesh && ! object.isSkinnedMesh &&
			object.geometry?.isBufferGeometry ) {

			if ( ! object.geometry.boundingSphere ) object.geometry.computeBoundingSphere?.();
			if ( object.geometry.boundingSphere ) {

				_worldSphere.copy( object.geometry.boundingSphere ).applyMatrix4( object.matrixWorld );
				if ( ! _frustum.intersectsSphere( _worldSphere ) ) return;

			}

		}

		objects.push( object );
		( materialsAreTransparent( object.material ) ? transparentObjects : opaqueObjects ).push( object );
		sortObjects ||= Boolean( object.renderOrder );

	} );
	if ( sortObjects ) {

		const order = ( left, right ) => ( left.renderOrder || 0 ) - ( right.renderOrder || 0 );
		objects.sort( order ); opaqueObjects.sort( order ); transparentObjects.sort( order );

	}

	const reversedZ = isReversedZ( renderer );
	const projection = remapProjectionToD3D12( camera.projectionMatrix.clone(), reversedZ, camera );
	if ( Array.isArray( options.jitter ) && ( options.jitter[ 0 ] || options.jitter[ 1 ] ) ) {

		projection.elements[ 12 ] += options.jitter[ 0 ] * 2 / width;
		projection.elements[ 13 ] -= options.jitter[ 1 ] * 2 / height;

	}

	const viewProj = projection.multiply( camera.matrixWorldInverse );
	const cameraPos = camera.getWorldPosition( new Vector3() );
	const lights = renderer._createLights( scene );
	const frame = {
		objects, opaqueObjects, transparentObjects, camera, scene,
		lights: lights || { count: 0, srvIndex: 0 },
		time: renderer._elapsedSeconds, deltaSeconds: 0,
		viewProj: viewProj.elements, cameraPos: [ cameraPos.x, cameraPos.y, cameraPos.z ],
		unjitteredViewProj: viewProj.elements,
		previousUnjitteredViewProj: viewProj.elements,
		ambient: lights?.ambient || [ 0.06, 0.06, 0.06 ],
		reversedDepthBuffer: reversedZ,
		jitter: Array.isArray( options.jitter ) ? [ Number( options.jitter[ 0 ] ) || 0, Number( options.jitter[ 1 ] ) || 0 ] : [ 0, 0 ],
		renderWidth: width,
		renderHeight: height,
		mrtActive: false,
		splitLightingActive: false,
		textureIndexer: ( texture ) => renderer._textureIndex( texture ),
	};

	const savedFrame = renderer._currentFrame;
	const ownRing = typeof renderer.nodeMaterials?.beginUniformFrame === 'function' && ! renderer.nodeMaterials._uniformRing?.active;
	if ( ownRing ) renderer.nodeMaterials.beginUniformFrame();
	renderer._currentFrame = frame;
	try {

		renderer._packBuiltinUniforms( frame );
		const dClear = depthClearOf( renderer );
		const clearColor = rgbaClear( options.clearColor ?? renderer.clearColor, options.clearAlpha ?? renderer.clearAlpha );
		const colorLoadOp = options.clear === false ? 'load' : 'clear';
		const depthLoadOp = options.clearDepth === false ? 'load' : 'clear';
		const depthLayer = depthTarget?.arrayLayers > 1 ? arrayLayer : 0;
		encoder.beginRenderPass( {
			colors: explicitColors.map( ( tex ) => ( {
				texture: tex, loadOp: colorLoadOp, clear: clearColor, arrayLayer, mipLevel,
			} ) ),
			...( depthTarget?.handle ? { depth: { texture: depthTarget, loadOp: depthLoadOp, clear: dClear, arrayLayer: depthLayer, mipLevel } } : {} ),
		} );
		const vpOpt = options.viewport || ( targetObj?.viewport && ( targetObj.viewport.z > 0 && targetObj.viewport.w > 0 )
			? { x: targetObj.viewport.x, y: targetObj.viewport.y, width: targetObj.viewport.z, height: targetObj.viewport.w } : null );
		const vx = Math.max( 0, Number( vpOpt?.x ) || 0 ), vy = Math.max( 0, Number( vpOpt?.y ) || 0 );
		const vw = Math.max( 1, Math.min( width - vx, Number( vpOpt?.width ) || width ) );
		const vh = Math.max( 1, Math.min( height - vy, Number( vpOpt?.height ) || height ) );
		const scOpt = options.scissor || ( targetObj?.scissorTest && targetObj.scissor
			? { x: targetObj.scissor.x, y: targetObj.scissor.y, width: targetObj.scissor.z, height: targetObj.scissor.w } : null );
		const sx = Math.max( 0, Number( scOpt?.x ?? vx ) || 0 ), sy = Math.max( 0, Number( scOpt?.y ?? vy ) || 0 );
		const sw = Math.max( 1, Number( scOpt?.width ?? vw ) || vw ), sh = Math.max( 1, Number( scOpt?.height ?? vh ) || vh );
		encoder.setViewportScissor( { x: vx, y: vy, width: vw, height: vh, scissorLeft: sx, scissorTop: sy, scissorRight: sx + sw, scissorBottom: sy + sh } );
		for ( const object of opaqueObjects ) drawObject( renderer, encoder, object, frame, false );
		for ( const object of transparentObjects ) drawObject( renderer, encoder, object, frame, false );
		encoder.endRenderPass();

	} finally {

		if ( ownRing ) renderer.nodeMaterials?.flushUniformRing?.();
		renderer._currentFrame = savedFrame;

	}

	return true;

}

/**
 * Atomic, composable RenderGraph pass for offscreen multi-camera rendering
 * (rearview mirrors, planar water reflections, dynamic cubemap faces, portals).
 */
export class OffscreenViewPass {

	/**
	 * Creates an OffscreenViewPass.
	 * @param {Record<string, any>} [options] - Scene, camera, target/renderTarget, clear, and layer options.
	 */
	constructor( options = {} ) {

		this.isRenderPass = true;
		this.type = 'OffscreenViewPass';
		this.id = options.id || options.name || 'OffscreenViewPass';
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.dependencies = Array.isArray( options.dependencies ) ? [ ...options.dependencies ] : [];
		this.scene = options.scene || null;
		this.camera = options.camera || null;
		this.renderTarget = options.renderTarget || null;
		this.colorTarget = options.colorTarget || null;
		this.colorTargets = Array.isArray( options.colorTargets ) ? options.colorTargets : null;
		this.depthTarget = options.depthTarget || null;
		this.width = options.width;
		this.height = options.height;
		this.viewport = options.viewport || null;
		this.scissor = options.scissor || null;
		this.jitter = options.jitter || null;
		this.activeCubeFace = Number( options.activeCubeFace ) || 0;
		this.activeMipmapLevel = Number( options.activeMipmapLevel ) || 0;
		this.clear = options.clear !== false;
		this.clearDepth = options.clearDepth !== false;
		this.clearColor = options.clearColor;
		this.clearAlpha = options.clearAlpha;
		this.beforeRecord = typeof options.beforeRecord === 'function' ? options.beforeRecord : null;

	}

	/**
	 * Records the offscreen camera view into its configured native texture or RenderTarget.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - RenderGraph pass context.
	 * @returns {this} This pass instance.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled ) return this;
		const renderer = context.renderer;
		if ( ! renderer ) return this;
		this.beforeRecord?.( context, this );
		recordOffscreenView( renderer, encoder, this.scene || context.scene, this.camera || context.camera, {
			renderTarget: this.renderTarget,
			colorTarget: this.colorTarget,
			colorTargets: this.colorTargets,
			depthTarget: this.depthTarget,
			width: this.width,
			height: this.height,
			viewport: this.viewport,
			scissor: this.scissor,
			jitter: this.jitter,
			activeCubeFace: this.activeCubeFace,
			activeMipmapLevel: this.activeMipmapLevel,
			clear: this.clear,
			clearDepth: this.clearDepth,
			clearColor: this.clearColor,
			clearAlpha: this.clearAlpha,
		} );
		return this;

	}

	/** Releases any resources attached solely to this pass's RenderTarget. */
	dispose() {

		if ( this.renderTarget ) {

			const cached = _renderTargetMap.get( this.renderTarget );
			if ( cached ) {

				if ( cached.color?.handle ) cached.device?.destroy?.( cached.color );
				if ( cached.depth?.handle ) cached.device?.destroy?.( cached.depth );
				_renderTargetMap.delete( this.renderTarget );

			}

		}

	}

}
