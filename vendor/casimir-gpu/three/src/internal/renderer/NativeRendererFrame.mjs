import { Frustum, Matrix4, Sphere, Vector3 } from '../../math.mjs';
import { isForwardObject, materialsAreTransparent, materialsAreVisible } from './NativeRendererDraw.mjs';
import { isReversedZ, remapProjectionToD3D12 } from './DepthConvention.mjs';
import { recordOffscreenView } from './OffscreenViewPass.mjs';

const _frustum = new Frustum();
const _projScreenMatrix = new Matrix4();
const _worldSphere = new Sphere();

/** Records and submits one NativeRenderer frame. */
export function renderFrame( renderer, scene, camera, deltaSeconds, options ) {

	if ( renderer._disposed ) throw new Error( 'NativeRenderer is disposed' );
	if ( ! renderer.isNative ) return false;
	if ( ! renderer._ready ) throw new Error( 'NativeRenderer is not ready; await renderer.ready(scene) before rendering' );
	if ( renderer._activeRenderTarget ) {

		const encoder = renderer.device.createCommandEncoder();
		const recorded = recordOffscreenView( renderer, encoder, scene, camera, {
			renderTarget: renderer._activeRenderTarget,
			activeCubeFace: renderer._activeCubeFace,
			activeMipmapLevel: renderer._activeMipmapLevel,
		} );
		if ( ! recorded ) return false;
		return encoder.submit( false ) === true;

	}

	const frameDeltaSeconds = Math.max( 0, Number( deltaSeconds ) || 0 );
	renderer._elapsedSeconds += frameDeltaSeconds;
	scene.onBeforeRender?.( renderer, scene, camera, null );
	scene.updateMatrixWorld(); camera.updateMatrixWorld();
	_projScreenMatrix.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse );
	_frustum.setFromProjectionMatrix( _projScreenMatrix );
	renderer._toneMappingActive = false;
	const objects = [], opaqueObjects = [], transparentObjects = [];
	let sortObjects = false;
	scene.traverseVisible( ( object ) => {

		if ( ! isForwardObject( object ) || ! materialsAreVisible( object.material ) ) return;
		if ( object.frustumCulled !== false && ! object.isInstancedMesh && ! object.isSkinnedMesh &&
			! object.isMeshletMesh && object.geometry ) {

			const posAttr = object.geometry.attributes?.position;
			if ( object.geometry.boundingSphere === null && posAttr && ! posAttr.isStorageBufferAttribute &&
				posAttr.array && posAttr.count > 0 && Number.isFinite( posAttr.array[ 0 ] ) ) {

				object.geometry.computeBoundingSphere?.();

			}

			if ( object.geometry.boundingSphere && Number.isFinite( object.geometry.boundingSphere.radius ) ) {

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

	for ( const declaration of renderer.renderGraph.passes ) {

		if ( declaration.enabled && declaration.pass?.enabled !== false ) {

			declaration.pass?.beforeRender?.( { renderer, scene, camera,
				frame: renderer.info.render.frame, deltaSeconds: Math.max( 0, Number( deltaSeconds ) || 0 ) } );

		}

	}

	const encoder = renderer.device.createCommandEncoder();
	renderer.nodeMaterials.recordPendingComputes( encoder );
	const videoTextures = new Set();
	for ( const material of renderer._hasVideoTextures ? renderer._materials( scene ) : [] ) {

		for ( const value of Object.values( material ) ) {

			if ( value?.isHardwareVideoTexture ) videoTextures.add( value );

		}

	}

	for ( const texture of videoTextures ) texture.update( deltaSeconds, encoder );
	const lights = renderer._createLights( scene );
	const reversedZ = isReversedZ( renderer );
	const projection = remapProjectionToD3D12( camera.projectionMatrix.clone(), reversedZ, camera );
	const clip = projection.elements;

	const unjitteredViewProj = projection.clone().multiply( camera.matrixWorldInverse );
	const jitter = renderer.gBufferPipeline?._jitter || [ 0, 0 ];
	if ( jitter[ 0 ] || jitter[ 1 ] ) {

		clip[ 12 ] += jitter[ 0 ] * 2 / ( renderer.renderWidth || renderer.viewport.width );
		clip[ 13 ] -= jitter[ 1 ] * 2 / ( renderer.renderHeight || renderer.viewport.height );

	}

	const viewProj = projection.multiply( camera.matrixWorldInverse );
	const cameraPos = camera.getWorldPosition( new Vector3() );
	renderer.info.render.calls = 0; renderer.info.render.triangles = 0;
	const needsGBuffer = renderer._needsGBuffer();
	const needsFullGBuffer = renderer._needsFullGBuffer();
	const splitLightingActive = renderer._needsSplitLighting?.() === true;
	const useDepthOnlyGBuffer = needsGBuffer && ! needsFullGBuffer && renderer.gBufferMode !== 'rayquery';
	const useSinglePassMrt = needsFullGBuffer && renderer._shouldUseSinglePassMrt( opaqueObjects );
	renderer._currentFrame = { objects, opaqueObjects, transparentObjects, camera, scene,
		lights: lights || { count: 0, srvIndex: 0 },
		time: renderer._elapsedSeconds, deltaSeconds: frameDeltaSeconds,
		viewProj: viewProj.elements, cameraPos: [ cameraPos.x, cameraPos.y, cameraPos.z ],
		unjitteredViewProj: unjitteredViewProj.elements,
		previousUnjitteredViewProj: renderer._previousUnjitteredViewProj?.elements || unjitteredViewProj.elements,
		ambient: lights?.ambient || [ 0.06, 0.06, 0.06 ],
		reversedDepthBuffer: reversedZ,
		jitter: [ Number( jitter[ 0 ] ) || 0, Number( jitter[ 1 ] ) || 0 ],
		renderWidth: renderer.renderWidth || renderer.viewport.width,
		renderHeight: renderer.renderHeight || renderer.viewport.height,
		mrtActive: useSinglePassMrt,
		splitLightingActive,
		textureIndexer: ( texture ) => renderer._textureIndex( texture ) };
	renderer._packBuiltinUniforms( renderer._currentFrame );
	renderer._renderState = {
		renderer, camera, scene, frame: renderer.info.render.frame,
		reversedDepthBuffer: reversedZ,
		colorTarget: renderer._frameTarget, displayTarget: renderer._displayTarget,
		depthTarget: renderer._depthTarget,
		gBuffer: null, previousCamera: renderer._previousCamera,
		jitter: [ ...( renderer.gBufferPipeline?._jitter || [ 0, 0 ] ) ],
	};
	if ( useDepthOnlyGBuffer ) {

		renderer.gBuffer = {
			depth: renderer._depthTarget,
			normalRoughness: null,
			albedoMetallic: null,
			motionVectors: null,
			mode: 'depth-only',
		};
		renderer.gBufferPipeline.syncCameraMatrices( camera );
		renderer.gBufferPipeline.disable();
		renderer.rasterGBufferPipeline.disable();
		renderer._renderState.gBuffer = renderer.gBuffer;

	} else if ( useSinglePassMrt ) {

		renderer.gBuffer = renderer._ensureMrtTargets();
		renderer.gBufferPipeline.syncCameraMatrices( camera );
		if ( renderer._hasRayTracingPass() ) {

			renderer.gBufferPipeline.syncRayTracingScene( encoder, scene );

		}

		renderer.gBufferPipeline.disable();
		renderer.rasterGBufferPipeline.disable();
		renderer._renderState.gBuffer = renderer.gBuffer;

	} else if ( needsGBuffer ) {

		if ( renderer._shouldUseRasterGBuffer( scene ) ) {

			if ( ! renderer.rasterGBufferPipeline.compiled ) {

				throw new Error( 'RasterGBufferPipeline is not compiled; call ready() after enabling G-Buffer' );

			}

			renderer.gBuffer = renderer.rasterGBufferPipeline.record( encoder, renderer._currentFrame );
			renderer.gBufferPipeline.disable();

		} else {

			if ( ! renderer.gBufferPipeline.compiled ) {

				throw new Error( 'GBufferPipeline is not compiled; call ready() after enabling G-Buffer' );

			}

			renderer.gBuffer = renderer.gBufferPipeline.record( encoder, renderer._currentFrame );
			renderer.rasterGBufferPipeline.disable();

		}

		renderer._renderState.gBuffer = renderer.gBuffer;

	} else {

		renderer.gBufferPipeline.disable();
		renderer.rasterGBufferPipeline.disable();
		renderer.gBuffer = null;

	}

	renderer.nodeMaterials?.beginUniformFrame?.();
	renderer.renderGraph.record( encoder, { objects, camera, scene, frameTarget: renderer._frameTarget,
		displayTarget: renderer._displayTarget, depthTarget: renderer._depthTarget, gBuffer: renderer.gBuffer, lights,
		renderState: renderer._renderState, previousCamera: renderer._previousCamera,
		viewport: { width: renderer.renderWidth, height: renderer.renderHeight }, renderer } );
	renderer.nodeMaterials?.flushUniformRing?.();
	const forward = [
		- camera.matrixWorld.elements[ 8 ],
		- camera.matrixWorld.elements[ 9 ],
		- camera.matrixWorld.elements[ 10 ],
	];
	const forwardLength = Math.hypot( forward[ 0 ], forward[ 1 ], forward[ 2 ] );
	if ( forwardLength > 1e-6 ) {

		forward[ 0 ] /= forwardLength;
		forward[ 1 ] /= forwardLength;
		forward[ 2 ] /= forwardLength;

	} else {

		forward[ 0 ] = 0;
		forward[ 1 ] = 0;
		forward[ 2 ] = - 1;

	}

	if ( renderer.gBuffer?.depth && renderer.gBuffer?.motionVectors &&
		typeof encoder.setFrameGenerationInputs === 'function' ) {

		const width = Number( renderer.renderWidth ) || renderer.gBuffer.depth.width;
		const height = Number( renderer.renderHeight ) || renderer.gBuffer.depth.height;
		const position = camera.matrixWorld.elements.slice( 12, 15 );
		const previousPosition = renderer._previousCamera?.position;
		const prevFwd = renderer._previousCamera?.forward;
		const angleCut = Array.isArray( prevFwd ) &&
			( forward[ 0 ] * prevFwd[ 0 ] + forward[ 1 ] * prevFwd[ 1 ] +
				forward[ 2 ] * prevFwd[ 2 ] ) < 0.35;
		const cameraCut = ( previousPosition &&
			Math.hypot( position[ 0 ] - previousPosition.x, position[ 1 ] - previousPosition.y,
				position[ 2 ] - previousPosition.z ) > 10 ) || angleCut;
		const reset = renderer.info.render.frame === 0 || cameraCut ||
			renderer._frameGenInputWidth !== width || renderer._frameGenInputHeight !== height;
		renderer._frameGenInputWidth = width; renderer._frameGenInputHeight = height;
		const jitter = renderer.gBufferPipeline?._jitter || [ 0, 0 ];
		encoder.setFrameGenerationInputs( {
			depth: renderer.gBuffer.depth,
			motionVectors: renderer.gBuffer.motionVectors,
			renderWidth: width,
			renderHeight: height,
			jitterX: Number( jitter[ 0 ] ) || 0,
			jitterY: Number( jitter[ 1 ] ) || 0,
			frameTimeDeltaMs: Math.max( 1, Number( deltaSeconds || 1 / 60 ) * 1000 ),
			cameraNear: Number( camera.near ),
			cameraFar: Number( camera.far ),
			cameraFovVertical: Number( camera.fov ) * Math.PI / 180,
			reset,
			depthInverted: reversedZ,
			viewMatrix: camera.matrixWorldInverse.elements,
			projectionMatrix: camera.projectionMatrix.elements,
			cameraPosition: position,
		} );

	}

	renderer.device._drainFrameTasks?.( encoder );
	renderer._previousCamera = {
		view: camera.matrixWorldInverse.clone(), projection: camera.projectionMatrix.clone(),
		position: camera.getWorldPosition( new Vector3() ), time: Number( performance.now?.() ?? Date.now() ),
		forward,
	};
	renderer._previousUnjitteredViewProj = unjitteredViewProj.clone();
	renderer._currentFrame = null;
	renderer._renderState = null;
	const submittedBytes = Number( encoder.byteLength || 0 );
	renderer._lastSubmittedCommandBytes = submittedBytes;
	if ( ! encoder.submit( options.deferPump === true ? 'defer' : true ) ) {

		const status = renderer.device?.getLastSubmitStatus?.();
		if ( status?.name === 'background_tab' || status?.name === 'retired' ) {

			return false;

		}

		const reason = status?.name && status.name !== 'ok' ? ` (${status.name})` : '';
		throw new Error( `NativeRenderer command submission failed${reason}` );

	}

	renderer.cache.releaseRetired();
	if ( renderer._retiredTargets.length > 0 ) {

		const gpuFrame = Number( renderer.device.getAdapterInfo?.()?.framesExecuted ) || 0;
		for ( let index = renderer._retiredTargets.length - 1; index >= 0; index -- ) {

			const entry = renderer._retiredTargets[ index ];
			if ( entry.afterGpuFrame === undefined ) {

				entry.afterGpuFrame = gpuFrame > 0 ? gpuFrame + 2 : 0;

			}

			const gpuReady = ! entry.afterGpuFrame || gpuFrame >= entry.afterGpuFrame ||
				renderer.info.render.frame >= entry.afterFrame + 120;
			if ( renderer.info.render.frame >= entry.afterFrame && gpuReady ) {

				if ( entry.resource?.handle ) renderer.device.destroy( entry.resource );
				renderer._retiredTargets.splice( index, 1 );

			}

		}

	}

	renderer.info.render.frame ++;
	Object.assign( renderer.info.memory, renderer.cache.info, {
		geometries: renderer.cache.info.geometries, textures: renderer.cache.info.textures } );
	return true;

}
