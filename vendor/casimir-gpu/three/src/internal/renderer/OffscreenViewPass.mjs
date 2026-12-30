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

/**
 * Ensures native D3D12 color and depth TextureResources exist for a Three.js
 * RenderTarget / WebGLRenderTarget / WebGLCubeRenderTarget and binds them to
 * `renderTarget.texture.gpuResource` (and `gpuEnvironmentResource` for cube targets).
 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
 * @param {Record<string, any>} renderTarget - Three.js RenderTarget or WebGLCubeRenderTarget.
 * @returns {{ color: import('@casimir-gpu/gpu').TextureResource; depth: import('@casimir-gpu/gpu').TextureResource; width: number; height: number; isCube: boolean }} Native attachment bundle.
 */
export function ensureRenderTargetResources( device, renderTarget ) {

	const width = Math.max( 1, Math.floor( Number( renderTarget?.width ) || 1 ) );
	const height = Math.max( 1, Math.floor( Number( renderTarget?.height ) || 1 ) );
	const isCube = renderTarget?.isWebGLCubeRenderTarget === true || renderTarget?.texture?.isCubeTexture === true;
	const format = GpuTextureFormat.RGBA16_FLOAT;
	const cached = _renderTargetMap.get( renderTarget );
	if ( cached && cached.device === device && cached.width === width && cached.height === height &&
		cached.isCube === isCube && cached.color?.handle && cached.depth?.handle ) {

		return cached;

	}

	if ( cached ) {

		if ( cached.color?.handle ) cached.device?.destroy?.( cached.color );
		if ( cached.depth?.handle ) cached.device?.destroy?.( cached.depth );

	}

	const color = device.createTexture( {
		width, height, format,
		arrayLayers: isCube ? 6 : 1,
		isCube,
		usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED | TextureUsage.COPY_DST,
		bindless: true,
		label: renderTarget?.texture?.name || ( isCube ? 'CubeRenderTarget Color' : 'RenderTarget Color' ),
	} );
	const depth = device.createTexture( {
		width, height, format: GpuTextureFormat.D32_FLOAT,
		usage: TextureUsage.DEPTH_STENCIL | TextureUsage.SAMPLED,
		bindless: true,
		label: isCube ? 'CubeRenderTarget Depth' : 'RenderTarget Depth',
	} );
	if ( ! color?.handle || ! depth?.handle ) {

		if ( color?.handle ) device.destroy( color );
		if ( depth?.handle ) device.destroy( depth );
		throw new Error( 'Failed to allocate native RenderTarget textures' );

	}

	const bundle = { device, color, depth, width, height, isCube };
	_renderTargetMap.set( renderTarget, bundle );
	if ( renderTarget?.texture ) {

		renderTarget.texture.gpuResource = color;
		if ( isCube ) renderTarget.texture.gpuEnvironmentResource = color;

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
	const colorTarget = options.colorTarget || resources?.color;
	const depthTarget = options.depthTarget || resources?.depth;
	if ( ! colorTarget?.handle || ! depthTarget?.handle ) return false;

	const width = Math.max( 1, Math.floor( Number( options.width || resources?.width || colorTarget.width ) || 1 ) );
	const height = Math.max( 1, Math.floor( Number( options.height || resources?.height || colorTarget.height ) || 1 ) );

	scene.updateMatrixWorld?.();
	camera.updateMatrixWorld?.();
	_projScreen.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse );
	_frustum.setFromProjectionMatrix( _projScreen );

	const objects = [], opaqueObjects = [], transparentObjects = [];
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

	} );

	const reversedZ = isReversedZ( renderer );
	const projection = remapProjectionToD3D12( camera.projectionMatrix.clone(), reversedZ );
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
		mrtActive: false,
		splitLightingActive: false,
		textureIndexer: ( texture ) => renderer._textureIndex( texture ),
	};

	const savedFrame = renderer._currentFrame;
	renderer._currentFrame = frame;
	try {

		renderer._packBuiltinUniforms( frame );
		const dClear = depthClearOf( renderer );
		const clearColor = rgbaClear( options.clearColor ?? renderer.clearColor, options.clearAlpha ?? renderer.clearAlpha );
		const colorLoadOp = options.clear === false ? 'load' : 'clear';
		const depthLoadOp = options.clearDepth === false ? 'load' : 'clear';
		encoder.beginRenderPass( {
			colors: [ {
				texture: colorTarget, loadOp: colorLoadOp, clear: clearColor,
				arrayLayer: options.activeCubeFace ?? 0,
				mipLevel: options.activeMipmapLevel ?? 0,
			} ],
			depth: { texture: depthTarget, loadOp: depthLoadOp, clear: dClear },
		} );
		encoder.setViewportScissor( { x: 0, y: 0, width, height, scissorLeft: 0, scissorTop: 0, scissorRight: width, scissorBottom: height } );
		for ( const object of opaqueObjects ) drawObject( renderer, encoder, object, frame, false );
		for ( const object of transparentObjects ) drawObject( renderer, encoder, object, frame, false );
		encoder.endRenderPass();

	} finally {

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
		this.depthTarget = options.depthTarget || null;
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
			depthTarget: this.depthTarget,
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
