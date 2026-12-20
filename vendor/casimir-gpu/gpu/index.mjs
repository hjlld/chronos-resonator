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
	let boundGl = null;
	let auxiliaryCanvas = null;
	let auxiliaryGl = null;

	const drainCanvas = ( gl ) => {

		if ( ! gl || gl.isContextLost?.() === true ) return false;
		try {

			gl.enable( gl.SCISSOR_TEST );
			gl.scissor( 0, 0, 1, 1 );
			gl.clearColor( 0, 0, 0, 0 );
			gl.clear( gl.COLOR_BUFFER_BIT );
			gl.disable( gl.SCISSOR_TEST );
			return true;

		} catch {

			return false;

		}

	};

	const destroyAuxiliaryCanvas = () => {

		if ( ! auxiliaryCanvas ) return;
		try {

			auxiliaryCanvas.remove();

		} catch {}

		try {

			auxiliaryGl?.getExtension?.( 'WEBGL_lose_context' )?.loseContext?.();

		} catch {}

		auxiliaryCanvas.width = 0; auxiliaryCanvas.height = 0;
		auxiliaryCanvas = null; auxiliaryGl = null;

	};

	const ensureAuxiliaryCanvas = () => {

		if ( auxiliaryGl || typeof document === 'undefined' || ! document.body ||
			typeof document.createElement !== 'function' ) return auxiliaryGl;
		const canvas = document.createElement( 'canvas' );
		canvas.width = 64; canvas.height = 64;
		canvas.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:64px;opacity:0.004;pointer-events:none;z-index:-2147483648';
		document.body.appendChild( canvas );
		auxiliaryCanvas = canvas;
		auxiliaryGl = canvas.getContext( 'webgl2', { antialias: false } );
		device.setTargetCanvasSize?.( 64, 64 );
		return auxiliaryGl;

	};

	const bindCanvas = ( canvas ) => {

		if ( ! canvas || typeof canvas.getContext !== 'function' ) return false;
		const gl = canvas.getContext( 'webgl2', { antialias: false, depth: false, stencil: false } );
		boundCanvas = canvas; boundGl = gl;
		destroyAuxiliaryCanvas();
		device.setTargetCanvasSize?.( Math.max( 1, canvas.width || 1 ), Math.max( 1, canvas.height || 1 ) );
		return !! gl;

	};

	const pumpFrame = () => {

		if ( device._flushPendingBinaryCommands?.() === false ) return false;
		if ( typeof raw?.pumpFrame === 'function' ) raw.pumpFrame();
		const gl = ( ! boundCanvas ? ensureAuxiliaryCanvas() : boundGl );
		return drainCanvas( gl );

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
		pumpFrame,

	};
	const context = { raw, isNative, state: { lastCreatedShader: 0, fallbackScopes } };
	installAdapterBindings( device, context );
	installResourceBindings( device, context );
	installDeviceBindings( device, context );
	Object.setPrototypeOf( device, NativeGpuDevice.prototype );
	if ( options.canvas ) device.bindCanvas( options.canvas );
	return device;

}

export default requestNativeDevice;
