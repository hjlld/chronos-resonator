import { TextureUsage } from '@casimir-gpu/gpu';
import { builtinVariant } from '../../renderer/BuiltinPipelines.mjs';
import { preparePrimitivePipelines } from '../../renderer/PrimitivePipelines.mjs';
import { isBasicRasterMaterial, isForwardObject, materialList } from './NativeRendererDraw.mjs';
import { pumpUploadBudget } from './ResourceUploadBackpressure.mjs';
import { DLSS } from '../../../addons/vendor/DLSS.mjs';

function materialTextures( material ) {

	const values = new Set();
	for ( const value of Object.values( material ) ) {

		if ( value?.isTexture === true ) values.add( value );

	}

	for ( const uniform of Object.values( material.uniforms || {} ) ) {

		const value = uniform?.isTexture === true ? uniform : uniform?.value;
		if ( value?.isTexture === true ) values.add( value );

	}

	return values;

}

export function clearRendererTargets( renderer, color = true, depth = true, stencil = true ) {

	if ( renderer._disposed || ! renderer.device?.createCommandEncoder ) return;
	const colorTarget = renderer._activeRenderTarget?.texture?.gpuResource || renderer._frameTarget;
	const depthTarget = renderer._activeRenderTarget?.depthTexture?.gpuResource || renderer._depthTarget;
	if ( ! colorTarget && ! depthTarget ) return;
	const c = typeof renderer.clearColor === 'number'
		? [ ( ( renderer.clearColor >> 16 ) & 255 ) / 255, ( ( renderer.clearColor >> 8 ) & 255 ) / 255, ( renderer.clearColor & 255 ) / 255, renderer.clearAlpha ]
		: [ renderer.clearColor?.r ?? 0, renderer.clearColor?.g ?? 0, renderer.clearColor?.b ?? 0, renderer.clearAlpha ];
	const sub = renderer._activeRenderTarget
		? { arrayLayer: renderer._activeCubeFace, mipLevel: renderer._activeMipmapLevel } : {};
	const encoder = renderer.device.createCommandEncoder();
	encoder.beginRenderPass( {
		colors: colorTarget ? [ { texture: colorTarget, loadOp: color ? 'clear' : 'load', clear: c, ...sub } ] : [],
		...( depthTarget ? { depth: { texture: depthTarget, loadOp: depth ? 'clear' : 'load', clear: renderer.depthClearValue, ...sub } } : {} ),
		stencil: { loadOp: stencil ? 'clear' : 'load', clear: 0 },
	} );
	encoder.endRenderPass();
	encoder.submit( false );

}

export function allocateRendererTargets( renderer ) {

	if ( ! renderer.isNative || ! renderer._physicalSize ) return;
	const [ displayWidth, displayHeight ] = renderer._physicalSize;
	const width = Math.max( 1, Math.round( displayWidth * renderer.renderScale ) );
	const height = Math.max( 1, Math.round( displayHeight * renderer.renderScale ) );
	renderer.renderWidth = width; renderer.renderHeight = height;
	renderer._lastPresentedTarget = null;
	if ( renderer.allocateTargets === false ) return;
	for ( const resource of [ renderer._frameTarget, renderer._displayTarget, renderer._depthTarget,
		renderer._mrtNormalRoughness, renderer._mrtAlbedoMetallic, renderer._mrtMotion ] ) {

		if ( resource?.handle ) renderer._retiredTargets.push( {
			resource, afterFrame: renderer.info.render.frame + 2 } );

	}

	renderer._mrtNormalRoughness = null;
	renderer._mrtAlbedoMetallic = null;
	renderer._mrtMotion = null;

	renderer._displayTarget = renderer.device.createTexture( { width: displayWidth, height: displayHeight,
		format: 'rgba16float', usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED |
			TextureUsage.STORAGE, bindless: true, label: 'NativeRenderer display' } );
	renderer._frameTarget = renderer.device.createTexture( { width, height, format: 'rgba16float',
		usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED | TextureUsage.STORAGE,
		bindless: true, label: renderer.renderScale < 1 ? 'NativeRenderer internal frame' : 'NativeRenderer frame' } );
	renderer._depthTarget = renderer.device.createTexture( { width, height, format: 'depth32float',
		usage: TextureUsage.DEPTH_STENCIL | TextureUsage.SAMPLED, bindless: true,
		label: 'NativeRenderer depth' } );
	if ( ! renderer._frameTarget?.handle || ! renderer._displayTarget?.handle ||
		! renderer._depthTarget?.handle ) {

		throw new Error( 'NativeRenderer failed to allocate its render targets' );

	}

}

export async function prepareRenderer( renderer, scene, cameraOrOptions = null, options = {} ) {

	if ( ! renderer.isNative ) return false;
	const isCam = cameraOrOptions?.isCamera === true;
	const camera = isCam ? cameraOrOptions : ( cameraOrOptions?.camera || null );
	const opts = isCam ? ( options || {} ) : ( cameraOrOptions || options || {} );
	await renderer.device.whenCanvasReady?.();
	renderer._readyPromise ??= renderer.builtins.compile();
	await renderer._readyPromise; renderer._ready = true;
	if ( scene ) {

		const variants = [], primitiveVariants = [];
		const textureStore = renderer.cache._textureResources;
		await textureStore?.gpuMips?.prepare?.();
		await textureStore?.gpuIbl?.prepare?.();
		await renderer.nodeMaterials.ready( scene, camera, opts );
		const textures = new Set();
		for ( const material of renderer._materials( scene ) ) {

			if ( material?.isHLSLMaterial ) await material.compile( renderer.device, renderer.cache );
			for ( const value of materialTextures( material ) ) {

				if ( value.isHardwareVideoTexture ) renderer._hasVideoTextures = true;
				if ( value !== scene.environment ) textures.add( value );

			}

		}

		for ( const texture of textures ) {

			await renderer.cache.prepareTexture( texture );
			await pumpUploadBudget( renderer );

		}

		await pumpUploadBudget( renderer, true );

		const visibleObjects = [];
		scene.traverseVisible( ( object ) => visibleObjects.push( object ) );
		for ( const object of visibleObjects ) {

			if ( ! isForwardObject( object ) || object.isMeshletMesh ) continue;
			if ( object.isSprite ) {

				if ( materialList( object.material ).some( ( material ) => material?.isSpriteMaterial ) ) {

					primitiveVariants.push( null );

				}

				continue;

			}

			const materials = materialList( object.material ).filter( isBasicRasterMaterial );
			if ( materials.length ) variants.push( builtinVariant( renderer.cache.getGeometry( object ) ) );
			await pumpUploadBudget( renderer );

		}

		const wantMrt = renderer._mayNeedGBuffer() && renderer.gBufferMode !== 'rayquery';
		await renderer.builtins.prepare( variants, { includeMrt: wantMrt } );
		await preparePrimitivePipelines( renderer, primitiveVariants );
		await pumpUploadBudget( renderer, true );
		if ( scene.environment?.isTexture ) await renderer.cache.prepareEnvironmentMap( scene.environment );
		await pumpUploadBudget( renderer, true );
		const meshlets = [];
		scene.traverseVisible( ( object ) => {

			if ( object.isMeshletMesh ) meshlets.push( object );

		} );
		for ( const meshlet of meshlets ) await meshlet.compile( renderer.device, renderer );
		for ( const declaration of renderer.renderGraph.passes ) {

			if ( typeof declaration.pass?.compile === 'function' ) {

				await declaration.pass.compile( renderer.device, renderer );

			}

		}

		if ( renderer._mayNeedGBuffer() ) {

			if ( renderer.gBufferMode === 'rayquery' ) {

				await renderer.gBufferPipeline.compile();

			} else if ( ! wantMrt ) {

				await renderer.rasterGBufferPipeline.compile( scene );

			}

		}

	}

	if ( renderer._displayTarget?.handle &&
		Number( renderer.device.getAdapterInfo?.( )?.framesExecuted || 0 ) === 0 ) {

		const encoder = renderer.device.createCommandEncoder();
		encoder?.compositeToCanvas?.( { source: renderer._displayTarget, mode: 0, opacity: 1 } );
		encoder?.submit?.( true );

	}

	await DLSS.whenReady( renderer.device, { renderer } );
	return true;

}

export async function compileSceneMaterials( renderer, scene, camera = null, options = {} ) {

	if ( renderer._disposed ) throw new Error( 'NativeRenderer is disposed' );
	await renderer.nodeMaterials.ready( scene, camera, options );
	for ( const material of renderer._materials( scene ) ) {

		if ( material?.isHLSLMaterial ) await material.compile( renderer.device, renderer.cache );

	}

}

export function disposeRenderer( renderer ) {

	if ( renderer._disposed ) return; renderer._disposed = true;
	if ( renderer._loop ) cancelAnimationFrame( renderer._loop );
	for ( const declaration of renderer.renderGraph.passes ) {

		if ( typeof declaration.pass?.dispose === 'function' ) declaration.pass.dispose?.();

	}

	renderer.renderGraph.dispose(); renderer.gBufferPipeline.dispose();
	renderer.rasterGBufferPipeline.dispose(); renderer.accelerationStructures.dispose();
	renderer.nodeMaterials.dispose(); renderer.primitivePipelines.dispose();
	renderer.builtins.dispose(); renderer.cache.dispose();
	for ( const buffer of renderer._uniformEntries ) renderer.device.destroy( buffer );
	renderer._uniformEntries.clear();
	if ( renderer._uniformRingBuffer ) renderer.device.destroy( renderer._uniformRingBuffer );
	renderer._uniformRingBuffer = renderer._uniformFloatView = renderer._uniformUintView = null;
	if ( renderer._frameTarget ) renderer.device.destroy( renderer._frameTarget ); renderer._frameTarget = null;
	for ( const entry of renderer._retiredTargets ) {

		if ( entry.resource?.handle ) renderer.device.destroy( entry.resource );

	}

	renderer._retiredTargets.length = 0;
	if ( renderer._displayTarget ) renderer.device.destroy( renderer._displayTarget ); renderer._displayTarget = null;
	if ( renderer._depthTarget ) renderer.device.destroy( renderer._depthTarget ); renderer._depthTarget = null;
	if ( renderer._mrtNormalRoughness ) renderer.device.destroy( renderer._mrtNormalRoughness ); renderer._mrtNormalRoughness = null;
	if ( renderer._mrtAlbedoMetallic ) renderer.device.destroy( renderer._mrtAlbedoMetallic ); renderer._mrtAlbedoMetallic = null;
	if ( renderer._mrtMotion ) renderer.device.destroy( renderer._mrtMotion ); renderer._mrtMotion = null;
	if ( renderer._cameraMotionBuffer ) renderer.device.destroy( renderer._cameraMotionBuffer ); renderer._cameraMotionBuffer = null;
	if ( renderer._prevModelRingBuffer ) renderer.device.destroy( renderer._prevModelRingBuffer ); renderer._prevModelRingBuffer = null;
	renderer._lastPresentedTarget = null;
	if ( renderer._lightsBuffer ) renderer.device.destroy( renderer._lightsBuffer ); renderer._lightsBuffer = null;

}
