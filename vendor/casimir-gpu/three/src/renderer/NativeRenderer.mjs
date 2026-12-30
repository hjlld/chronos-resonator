import {
	CompositeMode, TextureUsage, requestNativeDevice,
} from '@casimir-gpu/gpu';
import { BuiltinPipelines } from './BuiltinPipelines.mjs';
import { GpuResourceCache } from './GpuResourceCache.mjs';
import { RenderGraph } from './RenderGraph.mjs';
import { PrimitivePipelines } from './PrimitivePipelines.mjs';
import {
	builtinVariantFor, drawObject, environmentIndex, forwardPass, isForwardObject,
	materialList, materialsAreTransparent, packBuiltinUniforms, textureIndex,
} from '../internal/renderer/NativeRendererDraw.mjs';

/** @typedef {{ active?: boolean }} RenderSubmissionOptions */
import { AccelerationStructureManager } from '../raytracing/AccelerationStructureManager.mjs';
import { GBufferPipeline } from './GBufferPipeline.mjs';
import { RasterGBufferPipeline, isRasterGBufferObject } from '../gbuffer/RasterGBufferPipeline.mjs';
import { inspectRenderGraph as buildRenderGraphInspection } from './RenderGraphInspector.mjs';
import { NodeMaterialRuntime } from './NodeMaterialRuntime.mjs';
import { renderFrame } from '../internal/renderer/NativeRendererFrame.mjs';
import { allocateRendererTargets, clearRendererTargets, compileSceneMaterials, disposeRenderer, prepareRenderer } from '../internal/renderer/NativeRendererLifecycle.mjs';
import { createLights } from '../internal/renderer/NativeRendererLights.mjs';
import { depthClearOf, depthCompareOf, remapProjectionToD3D12 } from '../internal/renderer/DepthConvention.mjs';
import { Matrix4 } from '../math.mjs';

/** Three-compatible renderer that records scenes into an explicit native render graph. */
export class NativeRenderer {

	/**
     * Creates a renderer.
     * @param {ConstructorParameters<typeof import('@casimir-gpu/three').NativeRenderer>[0]} [options] - Canvas, device, size, pixel ratio, clear color, and composite mode.
     */
	constructor( options = {} ) {

		this.domElement = options.canvas ?? null;
		const canvasOptions = { alpha: options.alpha === true };
		this.device = options.device ?? requestNativeDevice( { canvas: this.domElement, ...canvasOptions } );
		if ( options.device && this.domElement ) this.device.bindCanvas?.( this.domElement, canvasOptions );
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
		this.reversedDepthBuffer = options.reversedDepthBuffer !== false;
		this.coordinateSystem = 2001;
		this.autoClear = true;
		this.allocateTargets = options.allocateTargets !== false;
		this.shadowMap = { enabled: false, type: 1 };
		this.missingMaterialPolicy = options.missingMaterialPolicy ?? 'throw';
		this._lastSubmittedCommandBytes = 0;
		this.xr = { enabled: false };
		this._activeRenderTarget = null;
		this._activeCubeFace = 0;
		this._activeMipmapLevel = 0;
		this._mrtNode = null;
		this._toneMappingActive = false;
		this.viewport = { x: 0, y: 0, width: this.width, height: this.height };
		this.scissor = { x: 0, y: 0, width: this.width, height: this.height };
		this.renderScale = 1;
		this._shadingRate = null;
		this._previousCamera = null;
		this.info = { render: { frame: 0, calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0, buffers: 0 } };
		this.lighting = { enabled: true };
		this.cache = new GpuResourceCache( this.device ); this.builtins = new BuiltinPipelines( this.device, this.cache, this );
		this.primitivePipelines = new PrimitivePipelines( this.device, this );
		this.accelerationStructures = new AccelerationStructureManager( this.device, this.cache );
		this.gBufferPipeline = new GBufferPipeline( this.device, this );
		this.gBufferMode = options.gBufferMode ?? 'auto';
		this.rasterGBufferPipeline = new RasterGBufferPipeline( this.device, this );
		this.nodeMaterials = new NodeMaterialRuntime( this.device, this.cache, this );
		this.debug = { getNodeMaterialShader: ( material ) => this.nodeMaterials.getShader( material ) };
		this.gBuffer = null; this.gBufferEnabled = false;
		this.renderGraph = new RenderGraph( this.device, { name: 'NativeRenderer' } );
		this._uniforms = new WeakMap(); this._uniformEntries = new Set(); this._frameTarget = null;
		this._uniformRingBuffer = null; this._uniformFloatView = null; this._uniformUintView = null;
		this._uniformRingCapacity = 0; this._uniformStride = 256;
		this._uniformOffsets = new WeakMap(); this._builtinVariants = new WeakMap();
		this._builtinVertexBuffers = new WeakMap(); this._frameGeometryRecords = new WeakMap();
		this._previousModels = new WeakMap();
		this._cameraMotionBuffer = null; this._cameraMotionData = new Float32Array( 64 );
		this._prevModelRingBuffer = null; this._prevModelFloatView = null; this._prevModelUintView = null;
		this._prevModelRingCapacity = 0; this._prevModelOffsets = new WeakMap();
		this._mrtNormalRoughness = null; this._mrtAlbedoMetallic = null; this._mrtMotion = null;
		this._hasVideoTextures = false;
		this._uniformPackResources = { renderer: this, cache: this.cache, variantFlags: 0, geometryRecord: null, skeletonIndex: 0 };
		this._uniformRingDrawCount = 0;
		this._displayTarget = null; this._depthTarget = null; this._lightsBuffer = null;
		this._lightsData = new Float32Array( 16 * 129 );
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
     * Returns the current device-pixel ratio.
     * @returns {number} Active device-pixel ratio.
     */
	getPixelRatio() {

		return this.pixelRatio;

	}
	/**
     * Writes the logical viewport rectangle `(x, y, width, height)` in CSS pixels into `target`.
     * @param {import('@casimir-gpu/three').Vector4} target - Vector4-like output object.
     * @returns {import('@casimir-gpu/three').Vector4} Populated target object.
     */
	getViewport( target ) {

		const dpr = Math.max( this.pixelRatio || 1, 0.01 ), v = this.viewport;
		const x = v.x / dpr, y = v.y / dpr, w = v.width / dpr, h = v.height / dpr;
		if ( typeof target?.set === 'function' ) return target.set( x, y, w, h );
		if ( target ) return Object.assign( target, { x, y, z: w, w: h } );
		return { x, y, z: w, w: h };

	}
	/**
     * Writes the physical drawing buffer dimensions `(width, height)` into `target`.
     * @param {import('@casimir-gpu/three').Vector2} target - Vector2-like output object.
     * @returns {import('@casimir-gpu/three').Vector2} Populated target object.
     */
	getDrawingBufferSize( target ) {

		const w = this.renderWidth || Math.max( 1, Math.round( this.width * this.pixelRatio * this.renderScale ) );
		const h = this.renderHeight || Math.max( 1, Math.round( this.height * this.pixelRatio * this.renderScale ) );
		if ( typeof target?.set === 'function' ) return target.set( w, h );
		if ( target ) return Object.assign( target, { x: w, y: h } );
		return { x: w, y: h };

	}
	/**
     * Clears the active render target (or main frame/depth targets) with the current clear color and depth clear value.
     * @param {boolean} [color=true] - Whether to clear the color attachment.
     * @param {boolean} [depth=true] - Whether to clear the depth attachment.
     * @param {boolean} [stencil=true] - Whether to clear the stencil attachment.
     * @returns {void}
     */
	clear( color = true, depth = true, stencil = true ) {

		clearRendererTargets( this, color, depth, stencil );

	}
	/**
     * Clears only the color attachment of the active target.
     * @returns {void}
     */
	clearColor() {

		clearRendererTargets( this, true, false, false );

	}
	/**
     * Clears only the depth attachment of the active target.
     * @returns {void}
     */
	clearDepth() {

		clearRendererTargets( this, false, true, false );

	}
	/**
     * Clears only the stencil attachment of the active target.
     * @returns {void}
     */
	clearStencil() {

		clearRendererTargets( this, false, false, true );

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

		const requestedWidth = Number( width ), requestedHeight = Number( height );
		const minimized = requestedWidth <= 0 || requestedHeight <= 0 ||
			( typeof document !== 'undefined' && document.hidden &&
			requestedWidth <= 2 && requestedHeight <= 2 );
		if ( minimized && this._physicalSize?.[ 0 ] > 1 && this._physicalSize?.[ 1 ] > 1 &&
			this._frameTarget?.handle && this._displayTarget?.handle && this._depthTarget?.handle ) return this;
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

		return allocateRendererTargets( this );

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
	_needsSplitLighting() {

		return this.renderGraph.passes.some( ( entry ) =>
			entry.enabled && entry.pass?.enabled !== false && entry.pass?.requiresSplitLighting === true );

	}
	_needsGBuffer() {

		return this.gBufferEnabled || this._needsSplitLighting() || this.renderGraph.passes.some( ( entry ) =>
			entry.enabled && entry.pass?.enabled !== false && entry.pass?.needsGBuffer === true );

	}
	_needsFullGBuffer() {

		return this.gBufferEnabled || this._needsSplitLighting() || this.renderGraph.passes.some( ( entry ) =>
			entry.enabled && entry.pass?.enabled !== false &&
			entry.pass?.needsGBuffer === true && entry.pass?.needsDepthOnly !== true );

	}
	_mayNeedGBuffer() {

		return this.gBufferEnabled || this.renderGraph.passes.some( ( entry ) => {

			const pass = entry.pass;
			return pass?.needsGBuffer === true || pass?.requiresSplitLighting === true ||
				pass?.isRayTracingPass === true || pass?.type === 'PathTracingPass';

		} );

	}
	_hasRayTracingPass() {

		return this.renderGraph.passes.some( ( entry ) => entry.enabled && entry.pass?.enabled !== false &&
			( entry.pass?.isRayTracingPass === true || entry.pass?.type === 'PathTracingPass' ) );

	}
	_ensureMrtTargets() {

		if ( this._mrtNormalRoughness?.handle && this._mrtAlbedoMetallic?.handle &&
			this._mrtMotion?.handle &&
			this._mrtNormalRoughness.width === this.renderWidth &&
			this._mrtNormalRoughness.height === this.renderHeight ) {

			return {
				depth: this._depthTarget,
				normalRoughness: this._mrtNormalRoughness,
				albedoMetallic: this._mrtAlbedoMetallic,
				motionVectors: this._mrtMotion,
				mode: 'mrt',
			};

		}

		for ( const res of [ this._mrtNormalRoughness, this._mrtAlbedoMetallic, this._mrtMotion ] ) {

			if ( res?.handle ) this._retiredTargets.push( { resource: res, afterFrame: this.info.render.frame + 2 } );

		}

		const width = this.renderWidth || this.viewport.width;
		const height = this.renderHeight || this.viewport.height;
		const usage = TextureUsage.RENDER_ATTACHMENT | TextureUsage.SAMPLED | TextureUsage.STORAGE;
		this._mrtNormalRoughness = this.device.createTexture( {
			width, height, format: 'rgba16float', usage, bindless: true, label: 'MRT normalRoughness',
		} );
		this._mrtAlbedoMetallic = this.device.createTexture( {
			width, height, format: 'rgba8unorm', usage, bindless: true, label: 'MRT albedoMetallic',
		} );
		this._mrtMotion = this.device.createTexture( {
			width, height, format: 'rg16float', usage, bindless: true, label: 'MRT motionVectors',
		} );
		return {
			depth: this._depthTarget,
			normalRoughness: this._mrtNormalRoughness,
			albedoMetallic: this._mrtAlbedoMetallic,
			motionVectors: this._mrtMotion,
			mode: 'mrt',
		};

	}
	_shouldUseSinglePassMrt( opaqueObjects ) {

		if ( this.gBufferMode === 'rayquery' || this.gBufferMode === 'raster-separate' ) return false;
		if ( ! this.builtins.hasMrt() ) return false;
		if ( ! Array.isArray( opaqueObjects ) || opaqueObjects.length === 0 ) return true;
		// Verify at least one builtin opaque object exists or scene is empty; custom opaque objects draw in a loadOp=load follow-up pass.
		return true;

	}
	_shouldUseRasterGBuffer( scene ) {

		if ( this.gBufferMode === 'rayquery' || ! scene?.traverseVisible ) return false;
		let eligible = true;
		scene.traverseVisible( ( object ) => {

			if ( ! eligible || ! isForwardObject( object ) ) return;
			if ( object.isMeshletMesh || ( ! materialsAreTransparent( object.material ) &&
				! isRasterGBufferObject( object ) ) ) eligible = false;

		} );
		return eligible;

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
		* Compiles built-in pipelines and prepares materials, passes, and G-buffer backends.
		* @param {import('@casimir-gpu/three').Scene|null} [scene=null] - Scene to prepare.
		* @param {import('@casimir-gpu/three').Camera|Record<string, unknown>|null} [cameraOrOptions=null] - Active camera or prepare options.
		* @param {Record<string, unknown>} [options] - Optional concurrency, visibleOnly, onProgress, and signal controls.
		* @returns {Promise<boolean>} Whether the native renderer is ready.
		*/
	async ready( scene = null, cameraOrOptions = null, options = {} ) {

		return prepareRenderer( this, scene, cameraOrOptions, options );

	}
	/**
		* Asynchronously compiles all NodeMaterials and HLSLMaterials in a scene without resetting renderer state.
		* @param {import('@casimir-gpu/three').Scene} scene - Scene whose materials should be compiled.
		* @param {import('@casimir-gpu/three').Camera|null} [camera=null] - Active camera for view-dependent nodes.
		* @param {Record<string, unknown>} [options] - Optional concurrency, visibleOnly, onProgress, and signal controls.
		* @returns {Promise<void>}
		*/
	async compileAsync( scene, camera = null, options = {} ) {

		return compileSceneMaterials( this, scene, camera, options );

	}
	/**
		* Returns per-frame binary command stream capacity and last submitted byte count.
		* @returns {{ maxFrameCommandBytes: number; lastSubmittedBytes: number }} Command stream budget stats.
		*/
	getCommandStreamStats() {

		return { maxFrameCommandBytes: 2 * 1024 * 1024, lastSubmittedBytes: this._lastSubmittedCommandBytes };

	}
	/**
		* Compiles one NodeMaterial on demand without traversing the entire scene.
		* @param {import('@casimir-gpu/three').Object3D} object - Render object owning the geometry and material.
		* @param {import('@casimir-gpu/three').Material} material - NodeMaterial to compile.
		* @param {import('@casimir-gpu/three').Scene|null} [scene=null] - Active scene for light nodes.
		* @param {import('@casimir-gpu/three').Camera|null} [camera=null] - Active camera.
		* @param {Record<string, unknown>} [options] - Optional custom attachment formats, depth format, and per-RT blendStates.
		* @returns {Promise<unknown>} Compiled NodeMaterial runtime record.
		*/
	async compileMaterial( object, material, scene = null, camera = null, options = {} ) {

		if ( this._disposed ) throw new Error( 'NativeRenderer is disposed' );
		if ( ! material?.isNodeMaterial ) return null;
		return this.nodeMaterials.compile( object, material, scene, camera, options );

	}
	/**
		* Sets the active caller-defined MRTNode applied when compiling NodeMaterials.
		* @param {Record<string, unknown> | null} mrtNode - MRTNode or null to clear.
		* @returns {this} This renderer.
		*/
	setMRT( mrtNode ) {

		this._mrtNode = mrtNode ?? null;
		return this;

	}
	/**
		* Returns the currently bound caller-defined MRTNode, or null.
		* @returns {Record<string, unknown> | null} Active MRTNode.
		*/
	getMRT() {

		return this._mrtNode;

	}
	/**
		* Atomic object-level draw primitive for custom RenderGraph passes.
		* @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active render pass encoder.
		* @param {import('@casimir-gpu/three').Object3D} object - Renderable object to draw.
		* @param {Record<string, unknown> | null} [frame=null] - Optional view frame context (defaults to active frame).
		* @param {boolean} [useMrt=false] - Whether to select the 4-RT MRT pipeline variant.
		* @returns {void}
		*/
	drawObject( encoder, object, frame = null, useMrt = false ) {

		const activeFrame = frame || this._currentFrame;
		if ( ! activeFrame || ! encoder || ! object ) return;
		drawObject( this, encoder, object, activeFrame, useMrt );

	}
	/**
		* Generates GPU mipmaps for a 2D, 2D-array, or cube texture resource without CPU readback.
		* @param {import('@casimir-gpu/gpu').TextureResource | import('@casimir-gpu/three').Texture} texture - Native TextureResource or Three.js Texture with `gpuResource`.
		* @param {Record<string, unknown>} [options] - Optional mip/layer range and encoder override.
		* @returns {Promise<boolean>} Whether mipmap generation was dispatched.
		*/
	async generateMipmaps( texture, options = {} ) {

		const resource = texture?.gpuResource || texture;
		const gpuMips = this.cache?.textures?.gpuMips;
		if ( ! gpuMips || ! resource?.handle ) return false;
		const format = options.format || resource.format || 'rgba16float';
		if ( ! gpuMips.isPrepared( format ) ) await gpuMips.prepare( [ format ] );
		return gpuMips.generate( resource, format, resource.width || texture?.width || 1, resource.height || texture?.height || 1, options );

	}	_materials( scene ) {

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
		* @param {number} [deltaSeconds=0.016666666666666666] - Elapsed simulation time.
		* @param {RenderSubmissionOptions} [options] - Submission controls.
		* @returns {boolean} Whether a frame was submitted.
		*/
	render( scene, camera, deltaSeconds = 1 / 60, options = {} ) {

		if ( this._renderingFrame ) return false;
		this._renderingFrame = true;
		try {

			return renderFrame( this, scene, camera, deltaSeconds, options );

		} finally {

			this._renderingFrame = false;

		}

	}
	/**
		* Returns whether the renderer can currently submit a frame without
		* colliding with an in-progress render or disposed state.
		* @returns {boolean} Whether frame submission is currently allowed.
		*/
	canSubmitFrame() {

		if ( this._disposed || ! this._ready || this._renderingFrame ) return false;
		const status = this.device?.getLastSubmitStatus?.();
		return status?.name !== 'retired';

	}
	/**
		* Depth clear value matching the active depth convention (0 for Reversed-Z, 1 for Forward-Z).
		* @type {number}
		*/
	get depthClearValue() {

		return depthClearOf( this );

	}
	/**
		* Default depth comparison function matching the active depth convention.
		* @type {number}
		*/
	get depthCompare() {

		return depthCompareOf( this );

	}
	/**
		* Computes a D3D12 clip-space view-projection matrix matching this renderer's
		* depth convention (Reversed-Z by default, or Forward-Z when reversedDepthBuffer is false).
		* @param {import('@casimir-gpu/three').Camera} camera - Active camera.
		* @param {Matrix4} [target] - Optional output Matrix4.
		* @returns {Matrix4} D3D12 clip-space view-projection matrix.
		*/
	getViewProjectionMatrix( camera, target = new Matrix4() ) {

		camera.updateMatrixWorld?.();
		const proj = remapProjectionToD3D12( camera.projectionMatrix.clone(), this.reversedDepthBuffer );
		return target.multiplyMatrices( proj, camera.matrixWorldInverse );

	}
	/**
		* Binds a Three.js RenderTarget (or CubeRenderTarget) as the active offscreen target,
		* or pass null to resume rendering to the main swapchain RenderGraph.
		* @param {Record<string, any> | null} renderTarget - Offscreen RenderTarget, or null for main screen.
		* @param {number} [activeCubeFace=0] - Cube face index (0..5) when targeting a CubeRenderTarget.
		* @param {number} [activeMipmapLevel=0] - Target mip level.
		* @returns {this} This renderer.
		*/
	setRenderTarget( renderTarget, activeCubeFace = 0, activeMipmapLevel = 0 ) {

		this._activeRenderTarget = renderTarget ?? null;
		this._activeCubeFace = Math.max( 0, Math.trunc( Number( activeCubeFace ) || 0 ) );
		this._activeMipmapLevel = Math.max( 0, Math.trunc( Number( activeMipmapLevel ) || 0 ) );
		return this;

	}
	/**
		* Returns the currently bound offscreen RenderTarget, or null for the main screen.
		* @returns {Record<string, any> | null} Active RenderTarget.
		*/
	getRenderTarget() {

		return this._activeRenderTarget;

	}
	/**
		* Returns the active cube face index bound by setRenderTarget().
		* @returns {number} Active cube face index (0..5).
		*/
	getActiveCubeFace() {

		return this._activeCubeFace;

	}
	/**
		* Returns the active mipmap level bound by setRenderTarget().
		* @returns {number} Active mip level.
		*/
	getActiveMipmapLevel() {

		return this._activeMipmapLevel;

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

		return createLights( this, scene );

	}
	_forwardPass( encoder, bucket, context = null ) {

		return forwardPass( this, encoder, bucket, context );

	}
	_textureIndex( texture ) {

		return textureIndex( this, texture );

	}
	_environmentIndex( texture ) {

		return environmentIndex( this, texture );

	}
	_builtinVariant( object, geometry ) {

		return builtinVariantFor( this, object, geometry );

	}
	_packBuiltinUniforms( frame ) {

		return packBuiltinUniforms( this, frame );

	}
	_drawObject( encoder, object, frame ) {

		return drawObject( this, encoder, object, frame );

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
	/**
		* Stops animation and releases renderer-owned resources.
		* @returns {void} Completes after releasing the renderer.
		*/
	dispose() {

		return disposeRenderer( this );

	}

}
