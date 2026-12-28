if ( typeof globalThis !== 'undefined' ) globalThis.__casimirOpenSdkActive = true;
// @casimir-gpu/gpu — Tier 1 W3C-WebGPU-Idiomatic Atomic Native GPU API
// Exposes direct DX12 / DXR 1.1 / HLSL SM 6.5+ JIT / DLSS-RR / FSR 3.1 primitives.
// Graceful zero-error no-op fallback in standard browsers.

import { BinaryCommandEncoder } from '@casimir-gpu/gpu/binary-command-encoder';

export { BinaryCommandEncoder } from '@casimir-gpu/gpu/binary-command-encoder';

export { CBufferPacker } from '@casimir-gpu/gpu/cbuffer-packer';
export * from './src/constants.mjs';
export {
	resolveAssetUrl,
	resolveHttpAssetUrl,
	resolveVirtualAssetUrl,
} from './src/asset-contract.mjs';

import { CANVAS_COLOR_FALLBACK, CANVAS_DEPTH_FALLBACK, getRawGpu } from './src/helpers.mjs';
import { installAdapterBindings } from './src/adapter-bindings.mjs';
import { installResourceBindings } from './src/resource-bindings.mjs';
import { installDeviceBindings } from './src/device-bindings.mjs';

/**
		* Reports whether the current host provides a native GPU implementation.
		* @returns {boolean} Whether native GPU execution is available.
		*/
export function isNativeGpuSupported() {

	return !! getRawGpu();

}

/** Native GPU device with resource, pipeline, command, and synchronization methods installed at runtime. */
export class NativeGpuDevice {}

let sharedWebGpuPromise = null;
let sharedWebGpuRecord = null;
let sharedWebGpuRetryAfterMs = 0;

/**
 * Acquires the page-wide WebGPU device used only to drive Dawn's native canvas
 * presenter. Native Casimir rendering remains on the device exposed by casimir.gpu.
 * @returns {Promise<{ adapter: object, device: object, format: string } | null>} Shared presenter device.
 */
export function ensureSharedWebGpuDevice() {

	if ( sharedWebGpuRecord ) return Promise.resolve( sharedWebGpuRecord );
	if ( sharedWebGpuPromise ) return sharedWebGpuPromise;
	const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
	if ( sharedWebGpuRetryAfterMs > 0 && now < sharedWebGpuRetryAfterMs ) return Promise.resolve( null );
	const gpu = globalThis.navigator?.gpu;
	if ( ! gpu || typeof gpu.requestAdapter !== 'function' ) return Promise.resolve( null );
	sharedWebGpuPromise = Promise.resolve()
		.then( () => gpu.requestAdapter( { powerPreference: 'high-performance' } ) )
		.then( async ( adapter ) => {

			if ( ! adapter ) {

				sharedWebGpuRetryAfterMs = ( typeof performance !== 'undefined' ? performance.now() : Date.now() ) + 500;
				return null;

			}

			const device = await adapter.requestDevice();
			const format = gpu.getPreferredCanvasFormat?.() || 'bgra8unorm';
			const record = { adapter, device, format };
			sharedWebGpuRecord = record;
			sharedWebGpuRetryAfterMs = 0;
			device.lost?.then?.( () => {

				if ( sharedWebGpuRecord !== record ) return;
				sharedWebGpuRecord = null;
				sharedWebGpuPromise = null;
				sharedWebGpuRetryAfterMs = ( typeof performance !== 'undefined' ? performance.now() : Date.now() ) + 500;

			} ).catch?.( () => {} );
			return record;

		} )
		.catch( () => {

			sharedWebGpuRetryAfterMs = ( typeof performance !== 'undefined' ? performance.now() : Date.now() ) + 500;
			return null;

		} )
		.finally( () => {

			if ( ! sharedWebGpuRecord ) sharedWebGpuPromise = null;

		} );
	return sharedWebGpuPromise;

}

/**
		* Creates a native GPU device or a safe fallback facade when native execution is unavailable.
		* @param {Parameters<typeof import('@casimir-gpu/gpu').requestNativeDevice>[0]} [options] - Canvas and device creation options.
		* @returns {ReturnType<typeof import('@casimir-gpu/gpu').requestNativeDevice>} Device facade.
		*/
export function requestNativeDevice( options = {} ) {

	const raw = getRawGpu();
	const isNative = !! raw;
	const fallbackScopes = [];
	let boundCanvas = null;
	let boundGpuCtx = null;
	let auxiliaryCanvas = null;
	let auxiliaryGpuCtx = null;
	let configuredCanvas = null;
	let configuredContext = null;
	let configuredWidth = 0;
	let configuredHeight = 0;
	let configuredRecord = null;
	let configuredAlpha = false;
	let canvasAlpha = options.alpha === true;

	const resetConfiguration = () => {

		configuredCanvas = null;
		configuredContext = null;
		configuredWidth = 0;
		configuredHeight = 0;
		configuredRecord = null;
		configuredAlpha = false;

	};

	const configureCanvas = ( canvas, gpuCtx, record ) => {

		if ( ! canvas || ! gpuCtx || ! record ) return false;
		const width = Math.max( 0, Number( canvas.width ) || 0 );
		const height = Math.max( 0, Number( canvas.height ) || 0 );
		if ( width <= 0 || height <= 0 ) return false;
		if ( configuredCanvas === canvas && configuredContext === gpuCtx &&
			configuredRecord === record && configuredWidth === width &&
			configuredHeight === height && configuredAlpha === canvasAlpha ) return true;
		const usage = ( globalThis.GPUTextureUsage?.RENDER_ATTACHMENT ?? 0x10 ) |
			( globalThis.GPUTextureUsage?.COPY_DST ?? 0x02 );
		gpuCtx.configure( {
			device: record.device,
			format: record.format,
			alphaMode: canvasAlpha ? 'premultiplied' : 'opaque',
			usage,
		} );
		configuredCanvas = canvas;
		configuredContext = gpuCtx;
		configuredWidth = width;
		configuredHeight = height;
		configuredRecord = record;
		configuredAlpha = canvasAlpha;
		return true;

	};

	const destroyAuxiliaryCanvas = () => {

		if ( ! auxiliaryCanvas ) return;
		try {

			auxiliaryGpuCtx?.unconfigure?.();
			if ( configuredCanvas === auxiliaryCanvas ) resetConfiguration();
			auxiliaryCanvas.remove();

		} catch {}

		auxiliaryCanvas.width = 0; auxiliaryCanvas.height = 0;
		auxiliaryCanvas = null; auxiliaryGpuCtx = null;

	};

	const ensureAuxiliaryCanvas = () => {

		if ( auxiliaryGpuCtx || typeof document === 'undefined' || ! document.body ||
			typeof document.createElement !== 'function' ) return auxiliaryCanvas;
		const canvas = document.createElement( 'canvas' );
		canvas.width = 64; canvas.height = 64;
		canvas.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:64px;opacity:0.004;pointer-events:none;z-index:-2147483648';
		document.body.appendChild( canvas );
		auxiliaryCanvas = canvas;
		auxiliaryGpuCtx = canvas.getContext( 'webgpu' );
		device.setTargetCanvasSize?.( 64, 64 );
		if ( auxiliaryGpuCtx ) {

			void ensureSharedWebGpuDevice().then( ( record ) => {

				if ( auxiliaryCanvas === canvas ) configureCanvas( canvas, auxiliaryGpuCtx, record );

			} );

		}

		return auxiliaryCanvas;

	};

	const bindCanvas = ( canvas, bindOptions = {} ) => {

		if ( ! canvas || typeof canvas.getContext !== 'function' ) return false;
		const gpuCtx = canvas.getContext( 'webgpu' );
		boundCanvas = canvas; boundGpuCtx = gpuCtx;
		canvasAlpha = bindOptions?.alpha === true;
		resetConfiguration();
		destroyAuxiliaryCanvas();
		device.setTargetCanvasSize?.( Math.max( 1, canvas.width || 1 ), Math.max( 1, canvas.height || 1 ) );
		if ( isNative && gpuCtx ) {

			void ensureSharedWebGpuDevice().then( ( record ) => {

				if ( boundCanvas === canvas && boundGpuCtx === gpuCtx ) configureCanvas( canvas, gpuCtx, record );

			} );

		}

		return !! gpuCtx;

	};

	const reconfigureCanvas = () => {

		if ( ! isNative || ! boundCanvas || ! boundGpuCtx || ! sharedWebGpuRecord ) return false;
		try {

			boundGpuCtx.unconfigure?.();

		} catch {}

		resetConfiguration();
		return configureCanvas( boundCanvas, boundGpuCtx, sharedWebGpuRecord );

	};

	const pumpWebGpuCanvas = ( canvas, gpuCtx ) => {

		if ( ! isNative ) return true;
		if ( ! canvas || ! gpuCtx || ( Number( canvas.width ) || 0 ) <= 0 ||
			( Number( canvas.height ) || 0 ) <= 0 ) return true;
		if ( ! sharedWebGpuRecord ) {

			void ensureSharedWebGpuDevice();
			return true;

		}

		if ( ! configureCanvas( canvas, gpuCtx, sharedWebGpuRecord ) ) return true;
		const texture = gpuCtx.getCurrentTexture?.();
		if ( ! texture ) return false;
		const encoder = sharedWebGpuRecord.device.createCommandEncoder();
		const pass = encoder.beginRenderPass( { colorAttachments: [ {
			view: texture.createView(),
			loadOp: 'clear',
			clearValue: { r: 0, g: 0, b: 0, a: 1 },
			storeOp: 'store',
		} ] } );
		pass.end();
		sharedWebGpuRecord.device.queue.submit( [ encoder.finish() ] );
		return true;

	};

	/**
	 * Advances native GPU work without acquiring a WebGPU canvas texture.
	 * @returns {boolean} Returns true when the native queue accepts the pump request.
	 */
	const pumpNativeQueue = () => {

		if ( device._flushPendingBinaryCommands?.() === false ) return false;
		if ( typeof raw?.pumpFrame === 'function' ) raw.pumpFrame();
		return true;

	};

	const pumpFrame = () => {

		if ( device._flushPendingBinaryCommands?.() === false ) return false;
		if ( typeof raw?.pumpFrame === 'function' ) raw.pumpFrame();
		const canvas = boundCanvas || ensureAuxiliaryCanvas();
		const gpuCtx = boundCanvas ? boundGpuCtx : auxiliaryGpuCtx;
		return pumpWebGpuCanvas( canvas, gpuCtx );

	};

	const whenCanvasReady = async () => {

		if ( ! isNative ) return false;
		const record = await ensureSharedWebGpuDevice();
		if ( ! record ) return false;
		const canvas = boundCanvas || ensureAuxiliaryCanvas();
		const gpuCtx = boundCanvas ? boundGpuCtx : auxiliaryGpuCtx;
		return configureCanvas( canvas, gpuCtx, record );

	};

	const device = {
		isNative,
		get backend() {

			const api = String( raw?.getAdapterInfo?.()?.api ?? '' ).toLowerCase();
			if ( api.includes( 'd3d12' ) || api === '12' ) return 'd3d12';
			if ( api.includes( 'vulkan' ) ) return 'vulkan';
			if ( api.includes( 'metal' ) ) return 'metal';
			return 'unsupported';

		},
		get canvasColor() {

			return raw ? raw.CANVAS_COLOR : CANVAS_COLOR_FALLBACK;

		},
		get canvasDepth() {

			return raw ? raw.CANVAS_DEPTH : CANVAS_DEPTH_FALLBACK;

		},
		CANVAS_COLOR: raw ? raw.CANVAS_COLOR : CANVAS_COLOR_FALLBACK,
		CANVAS_DEPTH: raw ? raw.CANVAS_DEPTH : CANVAS_DEPTH_FALLBACK,
		bindCanvas,
		reconfigureCanvas,
		pumpNativeQueue,
		pumpFrame,
		whenCanvasReady,

	};
	const context = { raw, isNative, state: { lastCreatedShader: 0, fallbackScopes } };
	installAdapterBindings( device, context );
	installResourceBindings( device, context );
	installDeviceBindings( device, context );
	Object.setPrototypeOf( device, NativeGpuDevice.prototype );
	if ( options.canvas ) device.bindCanvas( options.canvas, { alpha: options.alpha === true } );
	return device;

}

export default requestNativeDevice;
