import {
	BufferUsage, CompositeMode, GpuTextureFormat, TextureUsage, requestNativeDevice,
} from '@casimir-gpu/gpu';
import { BuiltinPipelines, builtinCullMode, builtinVariant, isBuiltinMaterial } from './BuiltinPipelines.mjs';
import { GpuResourceCache } from './GpuResourceCache.mjs';
import { RenderGraph } from './RenderGraph.mjs';
import { HLSLMaterial } from './HLSLMaterial.mjs';
import { PrimitivePipelines, preparePrimitiveDraw, preparePrimitivePipelines,
	prepareSpriteDraw } from './PrimitivePipelines.mjs';
import { Vector3 } from '../math.mjs';

/** @typedef {{ active?: boolean }} RenderSubmissionOptions */
import { AccelerationStructureManager } from '../raytracing/AccelerationStructureManager.mjs';
import { GBufferPipeline } from './GBufferPipeline.mjs';
import { inspectRenderGraph as buildRenderGraphInspection } from './RenderGraphInspector.mjs';
import { NodeMaterialRuntime } from './NodeMaterialRuntime.mjs';

function rgba( color, alpha = 1 ) {

	if ( typeof color === 'number' ) return [ ( ( color >> 16 ) & 255 ) / 255, ( ( color >> 8 ) & 255 ) / 255, ( color & 255 ) / 255, alpha ];
	if ( typeof color === 'string' && color.startsWith( '#' ) ) return rgba( parseInt( color.slice( 1 ).replace( /^([0-9a-f]{3})$/i, '$1$1' ).replace( /^(.)(.)(.)$/i, '$1$1$2$2$3$3' ), 16 ), alpha );
	return [ Number( color?.r ) || 0, Number( color?.g ) || 0, Number( color?.b ) || 0, Number( color?.a ?? alpha ) || 0 ];

}

function materialList( material ) {

	return Array.isArray( material ) ? material : [ material ];

}

function firstVisibleMaterial( material ) {

	if ( Array.isArray( material ) ) return material.find( ( entry ) => entry?.isMaterial && entry.visible !== false ) ?? null;
	return material?.isMaterial && material.visible !== false ? material : null;

}

function materialsAreVisible( material ) {

	if ( Array.isArray( material ) ) return material.every( ( entry ) => entry?.visible !== false );
	return material?.visible !== false;

}

function materialsAreTransparent( material ) {

	return Array.isArray( material )
		? material.some( ( entry ) => entry?.transparent === true )
		: material?.transparent === true;

}

function attributeForSemantic( stream ) {

	const semantic = String( stream?.semanticName || '' ).toUpperCase();
	return semantic === 'POSITION' ? 'position' : semantic === 'NORMAL' ? 'normal' :
		semantic === 'TEXCOORD' ? 'uv' : semantic === 'COLOR' ? 'color' :
			semantic === 'BLENDINDICES' ? 'skinIndex' : semantic === 'BLENDWEIGHTS' ? 'skinWeight' : null;

}

function isForwardObject( object ) {

	return object?.isMesh === true || object?.isMeshletMesh === true || object?.isLine === true ||
		object?.isPoints === true || object?.isSprite === true;

}

function isBasicRasterMaterial( material ) {

	return isBuiltinMaterial( material ) || material?.isLineBasicMaterial || material?.isLineDashedMaterial || material?.isPointsMaterial;

}

/** Three-compatible renderer that records scenes into an explicit native render graph. */
export class NativeRenderer {

	/**
     * Creates a renderer.
     * @param {ConstructorParameters<typeof import('@casimir-gpu/three').NativeRenderer>[0]} [options] - Canvas, device, size, pixel ratio, clear color, and composite mode.
     */
	constructor( options = {} ) {

		this.domElement = options.canvas ?? null;
		this.device = options.device ?? requestNativeDevice( { canvas: this.domElement } );
		if ( options.device && this.domElement ) this.device.bindCanvas?.( this.domElement );
		this.isNative = this.device?.isNative === true;
		this.backend = this.device?.backend ?? 'unsupported';
		this.pixelRatio = Math.max( Number( options.pixelRatio ) || 1, 0.01 );
		const canvasWidth = this.domElement?.clientWidth || this.domElement?.width || 640;
		const canvasHeight = this.domElement?.clientHeight || this.domElement?.height || 480;
		this.width = Math.max( 1, Math.floor( Number( options.width ) || canvasWidth ) );
		this.height = Math.max( 1, Math.floor( Number( options.height ) || canvasHeight ) );
		this.clearColor = options.clearColor ?? 0x101822; this.clearAlpha = options.clearAlpha ?? 1;
		this.compositeMode = options.compositeMode ?? 'replace';
		this.outputColorSpace = options.outputColorSpace ?? 'srgb';
		this.toneMapping = options.toneMapping ?? 'aces';
		this._toneMappingActive = false;
		this.viewport = { x: 0, y: 0, width: this.width, height: this.height };
		this.scissor = { x: 0, y: 0, width: this.width, height: this.height };
		this.renderScale = 1;
		this._shadingRate = null;
		this._previousCamera = null;
		this.info = { render: { frame: 0, calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0, buffers: 0 } };
		this.lighting = { enabled: true };
		this.cache = new GpuResourceCache( this.device ); this.builtins = new BuiltinPipelines( this.device, this.cache );
		this.primitivePipelines = new PrimitivePipelines( this.device );
		this.accelerationStructures = new AccelerationStructureManager( this.device, this.cache );
		this.gBufferPipeline = new GBufferPipeline( this.device, this );
		this.nodeMaterials = new NodeMaterialRuntime( this.device, this.cache, this );
		this.debug = { getNodeMaterialShader: ( material ) => this.nodeMaterials.getShader( material ) };
		this.gBuffer = null; this.gBufferEnabled = false;
		this.renderGraph = new RenderGraph( this.device, { name: 'NativeRenderer' } );
		this._uniforms = new WeakMap(); this._uniformEntries = new Set(); this._frameTarget = null;
		this._uniformRingBuffer = null; this._uniformFloatView = null; this._uniformUintView = null;
		this._uniformRingCapacity = 0; this._uniformStride = 256;
		this._uniformOffsets = new WeakMap(); this._builtinVariants = new WeakMap();
		this._builtinVertexBuffers = new WeakMap(); this._frameGeometryRecords = new WeakMap();
		this._hasVideoTextures = false;
		this._uniformPackResources = { renderer: this, cache: this.cache, variantFlags: 0, geometryRecord: null, skeletonIndex: 0 };
		this._uniformRingDrawCount = 0;
		this._displayTarget = null; this._depthTarget = null; this._lightsBuffer = null;
		this._retiredTargets = [];
		this._lastPresentedTarget = null;
		this._loop = 0; this._disposed = false; this._ready = false; this._readyPromise = null;
		this._elapsedSeconds = 0;
		this.renderGraph.addPass( { id: 'OpaqueForwardPass', name: 'OpaqueForwardPass', callback: ( encoder, context ) => this._forwardPass( encoder, 'opaque', context ) } );
		this.renderGraph.addPass( { id: 'TransparentForwardPass', name: 'TransparentForwardPass', dependencies: [ 'OpaqueForwardPass' ], callback: ( encoder, context ) => this._forwardPass( encoder, 'transparent', context ) } );
		this.renderGraph.addPass( { id: 'CompositePass', name: 'CompositePass', dependencies: [ 'TransparentForwardPass' ], callback: ( encoder ) => {

			const source = this._renderState?.colorTarget || this._frameTarget;
			this._lastPresentedTarget = source || null;
			if ( source ) {

				const requested = typeof this.compositeMode === 'number'
					? this.compositeMode : CompositeMode[ String( this.compositeMode ).toUpperCase() ] ?? 0;
				let mode = requested;
				if ( ! this._toneMappingActive ) {

					if ( this.outputColorSpace === 'srgb' ) mode |= CompositeMode.LINEAR_TO_SRGB;
					if ( this.toneMapping === 'aces' ) mode |= CompositeMode.TONEMAP_ACES;

				}

				encoder.compositeToCanvas( { source, mode, opacity: 1 } );

			}

		} } );
		this.setSize( this.width, this.height, false );

	}
	/**
     * Sets the display pixel ratio.
     * @param {number} pixelRatio - Positive device-pixel ratio.
     * @param {boolean} [resize=true] - Whether to rebuild targets immediately.
     * @returns {this} This renderer.
     */
	setPixelRatio( pixelRatio, resize = true ) {

		this.pixelRatio = Math.max( Number( pixelRatio ) || 1, 0.01 );
		if ( resize ) this.setSize( this.width, this.height, false );
		return this;

	}
	/**
     * Sets logical canvas dimensions and rebuilds native targets.
     * @param {number} width - Logical width.
     * @param {number} height - Logical height.
     * @param {boolean} [updateStyle=true] - Whether to update canvas CSS size.
     * @returns {this} This renderer.
     */
	setSize( width, height, updateStyle = true ) {

		this.width = Math.max( 1, Math.floor( Number( width ) || 1 ) ); this.height = Math.max( 1, Math.floor( Number( height ) || 1 ) );
		const physicalWidth = Math.max( 1, Math.floor( this.width * this.pixelRatio ) ), physicalHeight = Math.max( 1, Math.floor( this.height * this.pixelRatio ) );
		if ( updateStyle && this.domElement?.style ) {

			this.domElement.style.width = `${this.width}px`; this.domElement.style.height = `${this.height}px`;

		}

		if ( this.domElement ) {

			this.domElement.width = physicalWidth; this.domElement.height = physicalHeight;

		}

		if ( this._physicalSize && this._physicalSize[ 0 ] === physicalWidth && this._physicalSize[ 1 ] === physicalHeight &&
			this.domElement?.width === physicalWidth && this.domElement?.height === physicalHeight &&
			( ! this.isNative || ( this._frameTarget?.handle && this._displayTarget?.handle && this._depthTarget?.handle ) ) ) {

			this.viewport.width = physicalWidth; this.viewport.height = physicalHeight;
			this.scissor.width = physicalWidth; this.scissor.height = physicalHeight;
			this.device.setTargetCanvasSize?.( physicalWidth, physicalHeight );
			return this;

		}

		this.viewport.width = physicalWidth; this.viewport.height = physicalHeight; this.scissor.width = physicalWidth; this.scissor.height = physicalHeight;
		this.device.setTargetCanvasSize?.( physicalWidth, physicalHeight );
		this._physicalSize = [ physicalWidth, physicalHeight ];
		this._allocateTargets();
		return this;

	}
	_allocateTargets() {

		if ( ! this.isNative || ! this._physicalSize ) return;
		const [ displayWidth, displayHeight ] = this._physicalSize;
		const width = Math.max( 1, Math.round( displayWidth * this.renderScale ) );
		const height = Math.max( 1, Math.round( displayHeight * this.renderScale ) );
		this.renderWidth = width; this.renderHeight = height;
		this._lastPresentedTarget = null;
		for ( const resource of [ this._frameTarget, this._displayTarget, this._depthTarget ] ) {

			if ( resource?.handle ) this._retiredTargets.push( { resource, afterFrame: this.info.render.frame + 2 } );

		}

		this._displayTarget = this.device.createTexture( { width: displayWidth, height: displayHeight,
			format: 'rgba16float', usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED |
      TextureUsage.STORAGE, bindless: true, label: 'NativeRenderer display' } );
		this._frameTarget = this.device.createTexture( { width, height, format: 'rgba16float',
			usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED | TextureUsage.STORAGE,
			bindless: true, label: this.renderScale < 1 ? 'NativeRenderer internal frame' : 'NativeRenderer frame' } );
		this._depthTarget = this.device.createTexture( { width, height, format: 'depth32float',
			usage: TextureUsage.DEPTH_STENCIL | TextureUsage.SAMPLED, bindless: true,
			label: 'NativeRenderer depth' } );
		if ( ! this._frameTarget?.handle || ! this._displayTarget?.handle || ! this._depthTarget?.handle ) {

			throw new Error( 'NativeRenderer failed to allocate its render targets' );

		}

	}
	/**
     * Sets the internal render resolution relative to display resolution.
     * @param {number} [scale=1] - Scale from 0.25 to 1.
     * @returns {this} This renderer.
     * @throws {RangeError} When the scale is outside the supported range.
     */
	setRenderScale( scale = 1 ) {

		const value = Number( scale );
		if ( ! Number.isFinite( value ) || value < 0.25 || value > 1 ) {

			throw new RangeError( 'renderer.setRenderScale requires a scale between 0.25 and 1.0' );

		}

		if ( value === this.renderScale ) return this;
		this.renderScale = value;
		this._allocateTargets();
		return this;

	}
	/**
     * Sets variable-rate shading state.
     * @param {Parameters<import('@casimir-gpu/three').NativeRenderer["setShadingRate"]>[0]} [options=null] - Shading-rate image, base rate, and combiner.
     * @returns {this} This renderer.
     * @throws {TypeError} When no shading-rate image is supplied.
     */
	setShadingRate( options = null ) {

		if ( ! options || options.image == null && ! options.texture ) {

			throw new TypeError( 'setShadingRate requires a shading-rate image' );

		}

		this._shadingRate = Object.freeze( {
			image: options.image ?? options.texture,
			baseRate: options.baseRate ?? '1x1',
			combiner: options.combiner ?? 'passthrough',
		} );
		return this;

	}
	/**
     * Restores uniform pixel shading.
     * @returns {this} This renderer.
     */
	clearShadingRate() {

		this._shadingRate = null; return this;

	}
	/**
     * Returns the current color target for recording or presentation.
     * @returns {ReturnType<import('@casimir-gpu/three').NativeRenderer["getRecordTarget"]>} Display or internal color texture.
     */
	getRecordTarget() {

		return this._lastPresentedTarget ??
      ( this.renderScale < 1 ? this._displayTarget : this._frameTarget );

	}
	/**
     * Returns the current render-graph execution and timing report.
     * @returns {ReturnType<import('@casimir-gpu/three').NativeRenderer["inspectRenderGraph"]>} Structured graph inspection.
     */
	inspectRenderGraph() {

		return buildRenderGraphInspection( this );

	}
	_needsGBuffer() {

		return this.gBufferEnabled || this.renderGraph.passes.some( ( entry ) =>
			entry.enabled && entry.pass?.enabled !== false && entry.pass?.needsGBuffer === true );

	}
	/**
     * Sets the viewport rectangle.
     * @param {number} x - Left coordinate.
     * @param {number} y - Top coordinate.
     * @param {number} w - Width.
     * @param {number} h - Height.
     * @returns {this} This renderer.
     */
	setViewport( x, y, w, h ) {

		Object.assign( this.viewport, { x, y, width: w, height: h } ); return this;

	}
	/**
     * Sets the scissor rectangle.
     * @param {number} x - Left coordinate.
     * @param {number} y - Top coordinate.
     * @param {number} w - Width.
     * @param {number} h - Height.
     * @returns {this} This renderer.
     */
	setScissor( x, y, w, h ) {

		Object.assign( this.scissor, { x, y, width: w, height: h } ); return this;

	}
	/**
     * Sets the clear color.
     * @param {number|string} color - Packed or CSS color.
     * @param {number} [alpha] - Clear alpha.
     * @returns {this} This renderer.
     */
	setClearColor( color, alpha = this.clearAlpha ) {

		this.clearColor = color; this.clearAlpha = alpha; return this;

	}
	/**
     * Updates ray-tracing acceleration structures for a scene.
     * @param {Parameters<import('@casimir-gpu/three').NativeRenderer["updateRayTracingScene"]>[0]} scene - Scene to synchronize.
     * @param {Parameters<import('@casimir-gpu/three').NativeRenderer["updateRayTracingScene"]>[1]} [options] - Update controls.
     * @returns {ReturnType<import('@casimir-gpu/three').NativeRenderer["updateRayTracingScene"]>} Acceleration-structure update result.
     */
	updateRayTracingScene( scene, options = {} ) {

		return this.accelerationStructures.ensure( scene, options );

	}
	/**
     * Sets projection jitter for temporal sampling.
     * @param {number} [x=0] - Horizontal offset.
     * @param {number} [y=0] - Vertical offset.
     * @returns {this} This renderer.
     */
	setJitter( x = 0, y = 0 ) {

		this.gBufferPipeline.setJitter( x, y ); return this;

	}
	/**
     * Clears projection jitter.
     * @returns {this} This renderer.
     */
	clearJitter() {

		return this.setJitter( 0, 0 );

	}
	/**
     * Compiles built-in pipelines and prepares materials, meshlets, and passes.
     * @param {Parameters<import('@casimir-gpu/three').NativeRenderer["ready"]>[0]} [scene=null] - Scene to prepare.
     * @returns {Promise<boolean>} Whether a native renderer is ready.
     */
	async ready( scene = null ) {

		if ( ! this.isNative ) return false;
		this._readyPromise ??= this.builtins.compile();
		await this._readyPromise; this._ready = true;
		if ( scene ) {

			const variants = [], primitiveVariants = [];
			await this.nodeMaterials.ready( scene );
			for ( const material of this._materials( scene ) ) {

				if ( material?.isHLSLMaterial ) await material.compile( this.device, this.cache );
				if ( ! this._hasVideoTextures ) this._hasVideoTextures = Object.values( material ).some( ( value ) => value?.isHardwareVideoTexture );

			}

			scene.traverseVisible( ( object ) => {

				if ( ! isForwardObject( object ) ) return;
				if ( object.isMeshletMesh ) return;
				if ( object.isSprite ) {

					if ( materialList( object.material ).some( ( material ) => material?.isSpriteMaterial ) ) primitiveVariants.push( null );
					return;

				}

				const materials = materialList( object.material ).filter( isBasicRasterMaterial );
				if ( materials.length ) variants.push( builtinVariant( this.cache.getGeometry( object ) ) );

			} );
			await this.builtins.prepare( variants );
			await preparePrimitivePipelines( this, primitiveVariants );

			const meshlets = [];
			scene.traverseVisible( ( object ) => {

				if ( object.isMeshletMesh ) meshlets.push( object );

			} );
			for ( const meshlet of meshlets ) await meshlet.compile( this.device, this );
			for ( const declaration of this.renderGraph.passes ) {

				const pass = declaration.pass;
				if ( typeof pass?.compile === 'function' ) await pass.compile( this.device, this );

			}

			const adapterFeatures = this.device.getAdapterInfo?.()?.features || {};
			if ( this.gBufferEnabled || adapterFeatures.dxr === true ||
				this.renderGraph.passes.some( ( entry ) =>
					entry.enabled && entry.pass?.enabled !== false && entry.pass?.needsGBuffer === true ) ) {

				await this.gBufferPipeline.compile();

			}

		}

		return true;

	}
	_materials( scene ) {

		const materials = []; scene?.traverse?.( ( object ) => {

			if ( object.visible !== false && isForwardObject( object ) && object.isMeshletMesh !== true ) {

				for ( const material of materialList( object.material ) ) {

					if ( material?.isMaterial && material.visible !== false ) materials.push( material );

				}

			}

		} ); return [ ...new Set( materials ) ];

	}
	/**
     * Records and submits one frame.
     * @param {import('@casimir-gpu/three').Scene} scene - Scene to render.
     * @param {import('@casimir-gpu/three').Camera} camera - Active camera.
     * @param {number} [deltaSeconds] - Elapsed simulation time.
     * @param {RenderSubmissionOptions} [options] - Submission controls.
     * @returns {boolean} Whether a frame was submitted.
     * @throws {Error} When the renderer is disposed, not ready, or submission fails.
     */
	render( scene, camera, deltaSeconds = 1 / 60, options = {} ) {

		if ( this._disposed ) throw new Error( 'NativeRenderer is disposed' );
		if ( ! this.isNative ) return false;
		if ( ! this._ready ) throw new Error( 'NativeRenderer is not ready; await renderer.ready(scene) before rendering' );
		const frameDeltaSeconds = Math.max( 0, Number( deltaSeconds ) || 0 );
		this._elapsedSeconds += frameDeltaSeconds;
		scene.updateMatrixWorld(); camera.updateMatrixWorld();
		this._toneMappingActive = false;
		const objects = [], opaqueObjects = [], transparentObjects = [];
		let sortObjects = false;
		scene.traverseVisible( ( object ) => {

			if ( ! isForwardObject( object ) || ! materialsAreVisible( object.material ) ) return;
			objects.push( object );
			( materialsAreTransparent( object.material ) ? transparentObjects : opaqueObjects ).push( object );
			sortObjects ||= Boolean( object.renderOrder );

		} );
		if ( sortObjects ) {

			const order = ( left, right ) => ( left.renderOrder || 0 ) - ( right.renderOrder || 0 );
			objects.sort( order ); opaqueObjects.sort( order ); transparentObjects.sort( order );

		}

		for ( const declaration of this.renderGraph.passes ) {

			if ( declaration.enabled && declaration.pass?.enabled !== false ) {

				declaration.pass?.beforeRender?.( { renderer: this, scene, camera, frame: this.info.render.frame,
					deltaSeconds: Math.max( 0, Number( deltaSeconds ) || 0 ) } );

			}

		}

		const encoder = this.device.createCommandEncoder();
		this.nodeMaterials.recordPendingComputes( encoder );
		const videoTextures = new Set();
		for ( const material of this._hasVideoTextures ? this._materials( scene ) : [] ) {

			for ( const value of Object.values( material ) ) {

				if ( value?.isHardwareVideoTexture ) videoTextures.add( value );

			}

		}

		for ( const texture of videoTextures ) texture.update( deltaSeconds, encoder );
		const lights = this._createLights( scene );
		const projection = camera.projectionMatrix.clone();
		const clip = projection.elements;
		for ( let column = 0; column < 4; column ++ ) {

			const zIndex = column * 4 + 2, wIndex = column * 4 + 3;
			clip[ zIndex ] = 0.5 * ( clip[ zIndex ] + clip[ wIndex ] );

		}

		const jitter = this.gBufferPipeline?._jitter || [ 0, 0 ];
		if ( jitter[ 0 ] || jitter[ 1 ] ) {

			clip[ 12 ] += jitter[ 0 ] * 2 / ( this.renderWidth || this.viewport.width );
			clip[ 13 ] -= jitter[ 1 ] * 2 / ( this.renderHeight || this.viewport.height );

		}

		const viewProj = projection.multiply( camera.matrixWorldInverse );
		const cameraPos = camera.getWorldPosition( new Vector3() );
		this.info.render.calls = 0; this.info.render.triangles = 0;
		this._currentFrame = { objects, opaqueObjects, transparentObjects, camera, scene,
			lights: lights || { count: 0, srvIndex: 0 },
			time: this._elapsedSeconds, deltaSeconds: frameDeltaSeconds,
			viewProj: viewProj.elements, cameraPos: [ cameraPos.x, cameraPos.y, cameraPos.z ],
			ambient: lights?.ambient || [ 0.06, 0.06, 0.06 ],
			textureIndexer: ( texture ) => this._textureIndex( texture ) };
		// Pack and upload every standard draw into one persistent ring before any
		// render pass is recorded. Draw calls only contribute offsets thereafter.
		this._packBuiltinUniforms( this._currentFrame );
		this._renderState = {
			renderer: this, camera, scene, frame: this.info.render.frame,
			colorTarget: this._frameTarget, displayTarget: this._displayTarget,
			gBuffer: null, previousCamera: this._previousCamera,
			jitter: [ ...( this.gBufferPipeline?._jitter || [ 0, 0 ] ) ],
		};
		const wantsGBuffer = this._needsGBuffer();
		if ( wantsGBuffer ) {

			if ( ! this.gBufferPipeline.compiled ) throw new Error( 'GBufferPipeline is not compiled; call ready() after enabling G-Buffer' );
			this.gBuffer = this.gBufferPipeline.record( encoder, this._currentFrame );
			this._renderState.gBuffer = this.gBuffer;

		} else {

			this.gBufferPipeline.disable();
			this.gBuffer = null;

		}

		this.renderGraph.record( encoder, { objects, camera, scene, frameTarget: this._frameTarget,
			displayTarget: this._displayTarget, gBuffer: this.gBuffer, lights,
			renderState: this._renderState, previousCamera: this._previousCamera,
			viewport: { width: this.renderWidth, height: this.renderHeight }, renderer: this } ); this.device._drainFrameTasks?.( encoder );
		// Readback and picking tasks ride this submitted frame, so they observe
		// its completed draws without presenting an empty side frame.
		this._previousCamera = {
			view: camera.matrixWorldInverse.clone(), projection: camera.projectionMatrix.clone(),
			position: camera.getWorldPosition( new Vector3() ), time: Number( performance.now?.() ?? Date.now() ),
		};
		this._currentFrame = null;
		this._renderState = null;
		if ( ! encoder.submit( options.deferPump === true ? 'defer' : true ) ) {

			throw new Error( 'NativeRenderer command submission failed' );

		}

		this.cache.releaseRetired();
		for ( let index = this._retiredTargets.length - 1; index >= 0; index -- ) {

			const entry = this._retiredTargets[ index ];
			if ( this.info.render.frame >= entry.afterFrame ) {

				if ( entry.resource?.handle ) this.device.destroy( entry.resource );
				this._retiredTargets.splice( index, 1 );

			}

		}

		this.info.render.frame ++; Object.assign( this.info.memory, this.cache.info, { geometries: this.cache.info.geometries, textures: this.cache.info.textures } );
		return true;

	}
	/**
		* Compiles and dispatches a native TSL compute node.
		* @param {import('../upstream/nodes/gpgpu/ComputeNode.mjs').default} computeNode - Upstream ComputeNode returned by `.compute()`.
		* @param {Record<string, unknown>} [options] - Native dispatch options.
		* @returns {Promise<boolean>} Whether the dispatch was submitted.
		*/
	compute( computeNode, options = {} ) {

		if ( this._disposed ) return Promise.reject( new Error( 'NativeRenderer is disposed' ) );
		if ( ! this._ready ) return Promise.reject( new Error( 'NativeRenderer is not ready; await renderer.ready() before compute()' ) );
		return this.nodeMaterials.compute( computeNode, options );

	}
	/**
		* Alias of {@link NativeRenderer#compute} for async render loops.
		* @param {import('../upstream/nodes/gpgpu/ComputeNode.mjs').default} computeNode - Upstream ComputeNode returned by `.compute()`.
		* @returns {Promise<boolean>} Whether the dispatch was submitted.
		*/
	computeAsync( computeNode ) {

		return this.compute( computeNode );

	}
	_createLights( scene ) {

		const lights = []; let ambient = [ 0.06, 0.06, 0.06 ];
		scene.traverseVisible( ( object ) => {

			if ( object.isLight !== true || lights.length >= 128 ) return;
			if ( object.isAmbientLight ) {

				ambient = [ object.color.r * object.intensity, object.color.g * object.intensity, object.color.b * object.intensity ];
				return;

			}

			const color = object.color ?? { r: 1, g: 1, b: 1 }, intensity = Number( object.intensity ?? 1 );
			if ( object.isDirectionalLight ) {

				object.target?.updateWorldMatrix?.( true, false ); object.updateWorldMatrix?.( true, false );
				const target = object.target?.getWorldPosition?.( new Vector3() ) ?? new Vector3();
				const origin = object.getWorldPosition?.( new Vector3() ) ?? new Vector3();
				const dx = origin.x - target.x, dy = origin.y - target.y, dz = origin.z - target.z;
				const len = Math.hypot( dx, dy, dz ) || 1;
				lights.push( { type: 0, dir: [ dx / len, dy / len, dz / len ], intensity, color: [ color.r, color.g, color.b ] } );

			} else if ( object.isPointLight || object.isSpotLight ) {

				const p = object.getWorldPosition ? object.getWorldPosition( new Vector3() ) : object.position;
				let direction = [ 0, - 1, 0 ];
				if ( object.isSpotLight ) {

					object.target?.updateWorldMatrix?.( true, false );
					const target = object.target?.getWorldPosition?.( new Vector3() ) ?? new Vector3();
					const dx = target.x - p.x, dy = target.y - p.y, dz = target.z - p.z;
					const len = Math.hypot( dx, dy, dz ) || 1;
					direction = [ dx / len, dy / len, dz / len ];

				}

				lights.push( { type: object.isSpotLight ? 2 : 1, position: [ p.x, p.y, p.z ], range: object.distance || 100,
					intensity, color: [ color.r, color.g, color.b ], direction, cone: [ Math.cos( object.angle ?? 1 ), Math.cos( ( object.angle ?? 1 ) * ( 1 - ( object.penumbra ?? 0 ) ) ) ] } );

			}

		} );
		const data = new Float32Array( 16 * 128 );
		lights.forEach( ( light, i ) => {

			const o = i * 16;
			if ( light.type === 0 ) {

				data.set( [ 0, 0, 0, 0, ...light.dir, light.intensity, ...light.color, 0, 1, 1, 1 ], o );

			} else {

				data.set( [ ...light.position, light.range ], o ); data.set( [ ...light.direction, light.intensity ], o + 4 );
				data.set( [ ...light.color, light.type ], o + 8 ); data.set( [ ...light.cone, 0, 0 ], o + 12 );

			}

		} );
		if ( ! this._lightsBuffer ) {

			this._lightsBuffer = this.device.createBuffer( { sizeBytes: data.byteLength,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, structureStride: 64,
				bindless: true, label: 'Scene lights' } );

		}

		if ( ! this.device.writeBuffer( this._lightsBuffer, 0, data ) ) throw new Error( 'Scene light upload failed' );
		return { count: lights.length, srvIndex: this.device.getDescriptorIndex( this._lightsBuffer, 'srv' ), ambient };

	}
	_forwardPass( encoder, bucket, context = null ) {

		const frame = this._currentFrame; if ( ! frame ) return;
		const target = this._frameTarget;
		const targetWidth = this.renderWidth || target?.width || this.viewport.width;
		const targetHeight = this.renderHeight || target?.height || this.viewport.height;
		const scaleX = targetWidth / Math.max( 1, this.viewport.width );
		const scaleY = targetHeight / Math.max( 1, this.viewport.height );
		const renderPass = { colors: [ { texture: target, loadOp: bucket === 'opaque' ? 'clear' : 'load',
			clear: rgba( this.clearColor, this.clearAlpha ) } ], depth: { texture: this._depthTarget,
			loadOp: bucket === 'opaque' ? 'clear' : 'load', clear: 1 } };
		const shadingRate = context?.vrs || this._shadingRate;
		if ( shadingRate ) {

			renderPass.vrs = { texture: shadingRate.image || shadingRate.texture,
				baseRate: shadingRate.baseRate, combiner: shadingRate.combiner };

		}

		encoder.beginRenderPass( renderPass );
		encoder.setViewportScissor( { x: this.viewport.x * scaleX, y: this.viewport.y * scaleY,
			width: this.viewport.width * scaleX, height: this.viewport.height * scaleY,
			scissorLeft: this.scissor.x * scaleX, scissorTop: this.scissor.y * scaleY,
			scissorRight: ( this.scissor.x + this.scissor.width ) * scaleX,
			scissorBottom: ( this.scissor.y + this.scissor.height ) * scaleY } );
		const bucketObjects = bucket === 'transparent' ? frame.transparentObjects : frame.opaqueObjects;
		for ( const object of bucketObjects ) this._drawObject( encoder, object, frame );

		encoder.endRenderPass();

	}
	_textureIndex( texture ) {

		if ( ! texture?.isTexture ) return 0;
		const resource = this.cache.ensureTexture( texture );
		return this.cache.getDescriptorIndex( resource, 'srv' );

	}
	_builtinVariant( object, geometry ) {

		let variant = this._builtinVariants.get( object );
		if ( ! variant ) {

			variant = builtinVariant( geometry );
			this._builtinVariants.set( object, variant );

		}

		return variant;

	}
	_packBuiltinUniforms( frame ) {

		this._uniformStride = this.builtins.uniformStride;
		if ( ! this._uniformRingBuffer ) {

			let capacity = Math.max( 512, this._uniformRingCapacity || 0 );
			const buffer = this.device.createBuffer( { sizeBytes: capacity * this._uniformStride,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'Per-frame built-in uniform ring' } );
			if ( ! buffer?.handle ) throw new Error( 'NativeRenderer could not allocate its uniform ring' );
			this._uniformRingBuffer = buffer;
			this._uniformRingCapacity = capacity;
			this._uniformFloatView = new Float32Array( buffer.sizeBytes ?? capacity * this._uniformStride );
			this._uniformUintView = new Uint32Array( this._uniformFloatView.buffer );

		}

		if ( frame.environmentMapIndex === undefined ) {

			frame.environmentMapIndex = frame.scene.environment ? this._textureIndex( frame.scene.environment ) : 0xffffffff;

		}

		const strideWords = this._uniformStride / 4;
		let drawIndex = 0;
		for ( const object of frame.objects ) {

			if ( object.isMeshletMesh ) continue;
			const material = firstVisibleMaterial( object.material );
			if ( ! material || ! isBasicRasterMaterial( material ) || material.isNodeMaterial ||
				material.isHLSLMaterial || material.isSpriteMaterial ) continue;
			if ( drawIndex >= this._uniformRingCapacity ) {

				const previous = this._uniformFloatView; let capacity = this._uniformRingCapacity * 2;
				while ( drawIndex >= capacity ) capacity *= 2;
				const buffer = this.device.createBuffer( { sizeBytes: capacity * this._uniformStride,
					usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'Per-frame built-in uniform ring' } );
				if ( ! buffer?.handle ) throw new Error( 'NativeRenderer could not grow its uniform ring' );
				this.device.destroy( this._uniformRingBuffer );
				this._uniformRingBuffer = buffer; this._uniformRingCapacity = capacity;
				this._uniformFloatView = new Float32Array( buffer.sizeBytes ?? capacity * this._uniformStride );
				this._uniformFloatView.set( previous ); this._uniformUintView = new Uint32Array( this._uniformFloatView.buffer );

			}

			const geometry = this.cache.getGeometry( object );
			this._frameGeometryRecords.set( object, geometry );
			const variant = this._builtinVariant( object, geometry );
			const baseWordOffset = drawIndex * strideWords;
			this._uniformPackResources.variantFlags = variant.flags;
			this._uniformPackResources.geometryRecord = geometry;
			this._uniformPackResources.skeletonIndex = object.isSkinnedMesh && object.skeleton?.boneMatrices
				? this.cache.ensureSkeletonMatrices( object.skeleton ) : 0;
			this.builtins.packInto( this._uniformFloatView, this._uniformUintView, baseWordOffset,
				object, material, frame, this._uniformPackResources );
			this._uniformOffsets.set( object, baseWordOffset * 4 );
			drawIndex ++;

		}

		this._uniformRingDrawCount = drawIndex;
		if ( ! drawIndex ) return;

		const frameBytes = new Uint8Array( this._uniformFloatView.buffer, 0, drawIndex * this._uniformStride );
		if ( ! this.device.writeBuffer( this._uniformRingBuffer, 0, frameBytes ) ) {

			throw new Error( 'NativeRenderer uniform-ring upload failed' );

		}

	}
	_drawObject( encoder, object, frame ) {

		if ( object.isMeshletMesh ) {

			object.record( encoder, frame );
			this.info.render.calls ++;
			this.info.render.triangles += object.asset?.triangleCount ?? 0;
			return;

		}

		const material = firstVisibleMaterial( object.material );
		if ( ! material ) return;
		const geometry = isBasicRasterMaterial( material )
			? ( this._frameGeometryRecords.get( object ) || this.cache.getGeometry( object ) )
			: this.cache.getGeometry( object );
		let pipeline, cbvHandles = [], vertexInputs = null, nodeVertexBuffers = null;
		let uniformRingOffset = 0, uniformRingSize = 0, cbvOffsets = null, cbvSizes = null;
		let vertexBufferHandles = null, vertexBufferOffsets = null, vertexBufferStrides = null;
		let reuseDraw = null, cacheBuiltinDraw = false, builtinVariantKey = null;
		if ( material.isNodeMaterial ) {

			const prepared = this.nodeMaterials.prepareDraw( this, object, material, geometry, frame );
			pipeline = prepared.pipeline; cbvHandles = prepared.cbvHandles; vertexInputs = prepared.vertexInputs;
			nodeVertexBuffers = prepared.vertexBuffers;

		} else if ( material.isHLSLMaterial ) {

			if ( ! material._compiled?.pipeline ) throw new Error( 'HLSLMaterial is not compiled; await renderer.ready(scene)' );
			if ( material._uniformsDirty ) material.syncUniforms( this.device, this.cache );
			pipeline = material._compiled.pipeline;
			cbvHandles = material._uniformBuffer ? [ material._uniformBuffer ] : [];
			vertexInputs = material._compiled.inputStreams;

		} else if ( material.isSpriteMaterial ) {

			const prepared = prepareSpriteDraw( this, object, material, frame );
			pipeline = prepared.pipeline; cbvHandles = prepared.cbvHandles; vertexInputs = prepared.vertexInputs;

		} else if ( isBasicRasterMaterial( material ) ) {

			const built = this.builtins.ready();
			const kind = material.isMeshBasicMaterial || material.isLineBasicMaterial || material.isLineDashedMaterial ||
				material.isPointsMaterial ? 'basic' : material.isMeshNormalMaterial ? 'normal' :
					material.isMeshDepthMaterial ? 'depth' : material.transparent ? 'transparent' : 'standard';
			const variant = this._builtinVariant( object, geometry );
			pipeline = this.builtins.pipeline( variant, kind, builtinCullMode( object, material ) );
			if ( ! pipeline ) throw new Error( `Builtin pipeline variant is not ready; await renderer.ready(scene)` );
			vertexInputs = variant.streams;
			uniformRingOffset = this._uniformOffsets.get( object ) ?? 0;
			uniformRingSize = this._uniformStride;
			builtinVariantKey = variant;
			const cached = this._builtinVertexBuffers.get( object );
			if ( cached?.geometry === geometry && cached.pipeline === pipeline && cached.variant === variant ) {

				reuseDraw = cached; cbvHandles = cached.cbvHandles;
				cbvHandles[ 0 ] = this._uniformRingBuffer;
				cbvOffsets = cached.cbvOffsets; cbvOffsets[ 0 ] = uniformRingOffset;
				cbvSizes = cached.cbvSizes; cbvSizes[ 0 ] = uniformRingSize;
				vertexBufferHandles = cached.vertexBufferHandles;
				vertexBufferOffsets = cached.vertexBufferOffsets;
				vertexBufferStrides = cached.vertexBufferStrides;

			} else {

				cbvHandles = [ this._uniformRingBuffer ]; cacheBuiltinDraw = true;

			}

		} else {

			throw new Error( `NativeRenderer has no pipeline for material type: ${material.type}` );

		}

		if ( ! pipeline?.handle ) throw new Error( `NativeRenderer pipeline is missing for ${object.name || object.type} (${material.type})` );

		if ( ! vertexInputs ) throw new Error( `No vertex input layout is available for material type: ${material.type}` );
		let vertexBuffers;
		if ( material.isNodeMaterial ) {

			vertexBuffers = nodeVertexBuffers;

		} else if ( material.isHLSLMaterial ) {

			const count = vertexInputs.reduce( ( highest, stream ) => Math.max( highest, Number( stream.inputSlot ) || 0 ), - 1 ) + 1;
			vertexBuffers = Array.from( { length: count }, () => null );
			for ( const stream of vertexInputs ) {

				const name = attributeForSemantic( stream );
				const view = name ? geometry.attributes.get( name ) : null;
				if ( ! view ) throw new Error( `HLSLMaterial requires geometry attribute ${name || stream.semanticName}` );
				vertexBuffers[ Number( stream.inputSlot ) || 0 ] = { buffer: view.resource, offset: view.offset, stride: view.stride };

			}

		} else if ( material.isSpriteMaterial || material.isLineBasicMaterial ||
			material.isLineDashedMaterial || material.isPointsMaterial ) {

			vertexBuffers = vertexInputs.map( ( stream ) => {

				const view = geometry.attributes.get( stream.attributeName );
				if ( ! view ) throw new Error( `Primitive vertex stream ${stream.semanticName} has no geometry attribute` );
				return { buffer: view.resource, offset: view.offset, stride: view.stride };

			} );

		} else if ( reuseDraw ) {

			vertexBuffers = reuseDraw.vertexBuffers;

		} else {

			vertexBuffers = vertexInputs.map( ( stream ) => {

				const view = geometry.attributes.get( stream.attributeName );
				if ( ! view ) throw new Error( `Builtin vertex stream ${stream.semanticName} has no geometry attribute` );
				return { buffer: view.resource, offset: view.offset, stride: view.stride };

			} );
			if ( cacheBuiltinDraw ) {

				cbvOffsets = [ uniformRingOffset, 0, 0, 0, 0, 0, 0, 0 ];
				cbvSizes = [ uniformRingSize, 0, 0, 0, 0, 0, 0, 0 ];
				vertexBufferHandles = vertexBuffers.map( ( entry ) => entry.buffer );
				vertexBufferOffsets = vertexBuffers.map( ( entry ) => entry.offset );
				vertexBufferStrides = vertexBuffers.map( ( entry ) => entry.stride );
				this._builtinVertexBuffers.set( object, {
					geometry, pipeline, variant: builtinVariantKey, vertexBuffers, cbvHandles,
					cbvOffsets, cbvSizes, vertexBufferHandles, vertexBufferOffsets, vertexBufferStrides,
				} );

			}

		}

		const index = geometry.index;
		const instanceCount = object.isInstancedMesh ? Math.max( 0, Math.min( object.count ?? 0, object.geometry?.instanceCount ?? Infinity ) ) : 1;
		if ( ! index || ! instanceCount ) return;
		encoder.drawIndexed( { pipeline, vertexBuffers, vertexBufferHandles, vertexBufferOffsets, vertexBufferStrides,
			indexBuffer: index.resource, indexFormat: index.format,
			indexCount: index.count, indexOffsetBytes: index.offset || 0, instanceCount, firstIndex: 0,
			cbvHandles, cbvOffsets: cbvOffsets || [ uniformRingOffset, 0, 0, 0, 0, 0, 0, 0 ],
			cbvSizes: cbvSizes || [ uniformRingSize, 0, 0, 0, 0, 0, 0, 0 ] } );
		this.info.render.calls ++;
		this.info.render.triangles += ( object.isLine || object.isPoints ? 0 : Math.floor( index.count / 3 ) ) * instanceCount;

	}
	/**
     * Installs or removes the animation-frame callback.
     * @param {Function|null} callback - Receives time in milliseconds.
     */
	setAnimationLoop( callback ) {

		if ( this._loop ) cancelAnimationFrame( this._loop );
		this._loop = 0;
		if ( ! callback ) return;
		const tick = ( time ) => {

			if ( ! this._disposed ) {

				try {

					callback( time, null );

				} finally {

					this._loop = requestAnimationFrame( tick );

				}

			}

		};

		this._loop = requestAnimationFrame( tick );

	}
	/** Stops animation and releases renderer-owned resources. */
	dispose() {

		if ( this._disposed ) return; this._disposed = true;
		if ( this._loop ) cancelAnimationFrame( this._loop );
		for ( const declaration of this.renderGraph.passes ) {

			if ( typeof declaration.pass?.dispose === 'function' ) {

				declaration.pass.dispose?.();

			}

		}

		this.renderGraph.dispose(); this.gBufferPipeline.dispose(); this.accelerationStructures.dispose();
		this.nodeMaterials.dispose();
		this.primitivePipelines.dispose(); this.builtins.dispose(); this.cache.dispose();
		for ( const buffer of this._uniformEntries ) this.device.destroy( buffer );
		this._uniformEntries.clear();
		if ( this._uniformRingBuffer ) this.device.destroy( this._uniformRingBuffer );
		this._uniformRingBuffer = this._uniformFloatView = this._uniformUintView = null;
		if ( this._frameTarget ) this.device.destroy( this._frameTarget ); this._frameTarget = null;
		for ( const entry of this._retiredTargets ) if ( entry.resource?.handle ) this.device.destroy( entry.resource );
		this._retiredTargets.length = 0;
		if ( this._displayTarget ) this.device.destroy( this._displayTarget ); this._displayTarget = null;
		if ( this._depthTarget ) this.device.destroy( this._depthTarget ); this._depthTarget = null;
		this._lastPresentedTarget = null;
		if ( this._lightsBuffer ) this.device.destroy( this._lightsBuffer ); this._lightsBuffer = null;

	}

}
