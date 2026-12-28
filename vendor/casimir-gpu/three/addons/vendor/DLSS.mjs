import { UpscalerPass, adapterFeatures } from './UpscalerPass.mjs';
import {
	MissingGuideBufferError, UnsupportedCapabilityError,
} from './errors.mjs';

/** @typedef {{maxFrames?: number, intervalMs?: number}} DLSSWarmupOptions */

/** DLSS upscaler for supported NVIDIA graphics adapters, with optional Ray Reconstruction. */
export class DLSS extends UpscalerPass {

	/**
		* Creates a DLSS pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/vendor/DLSS').DLSS>[0]} [options] - Upscaler options plus the rayReconstruction flag.
		*/
	constructor( options = {} ) {

		super( { mode: 'quality', ...options }, 'DLSS' );
		this.rayReconstruction = options.rayReconstruction === true;
		this.needsGBuffer = true; this.backend = this.rayReconstruction ? 'dlss_rr' : 'dlss_sr';

	}
	/**
		* Tests adapter support for DLSS super resolution.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/DLSS').DLSS.isSupported>[0]} device - Graphics device.
		* @returns {boolean} Whether DLSS is available.
		*/
	static isSupported( device ) {

		const { features } = adapterFeatures( device );
		if ( features.dlss === true ) {

			device._casimirConfirmedDlssCaps = { resetGen: device.getResetGeneration?.( ) ?? 0,
				dlss: true, dlssRr: features.dlssRayReconstruction === true };
			return true;

		}

		const caps = device?._casimirConfirmedDlssCaps;
		return caps?.dlss === true &&
			caps.resetGen === ( device.getResetGeneration?.( ) ?? 0 );

	}
	/**
		* Advances native vendor initialization in short frames until DLSS is
		* resolved, the provider reports initialization, or a hard DLL error occurs.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/DLSS').DLSS.isSupported>[0]} device - Graphics device.
		* @param {DLSSWarmupOptions} [options] - Warmup frame budget and pacing.
		* @returns {Promise<boolean>} Whether DLSS is available after warmup.
		*/
	static async whenReady( device, options = {} ) {

		const adapter = device?.getAdapterInfo?.() || {};
		const nvidia = Number( adapter.vendorId ) === 0x10de ||
			/nvidia|geforce|rtx|quadro/i.test( String( adapter.deviceName || '' ) );
		if ( ! nvidia || DLSS.isSupported( device ) || device?._casimirVendorWarmupDone ) {

			return DLSS.isSupported( device );

		}

		const maxFrames = Math.max( 1, Math.min( 600, Math.floor( Number( options.maxFrames ?? 600 ) || 600 ) ) );
		const intervalMs = Math.max( 0, Number( options.intervalMs ?? 20 ) || 0 );
		const hardDllError = /no streamline|streamline.*(dll|missing|unavailable)|sl[._-]?dll|dlss.*not found/i;
		const readHostCaps = () => {

			try {

				const host = globalThis.casimir;
				return typeof host?.getCapabilities === 'function' ? host.getCapabilities() : null;

			} catch {

				return null;

			}

		};

		const isProviderAbsent = ( caps ) => {

			if ( ! caps ) return false;
			if ( Number( caps.probeState ) >= 2 && caps.dlssSr !== true ) return true;
			return Boolean( caps.dlssRrLastError && hardDllError.test( String( caps.dlssRrLastError ) ) );

		};

		if ( isProviderAbsent( readHostCaps() ) ) {

			device._casimirVendorWarmupDone = true;
			return false;

		}

		device._casimirVendorWarmupFrames = 0;
		let providerResolved = false;
		for ( let frame = 0; frame < maxFrames; frame ++ ) {

			const executed = Number( device.getAdapterInfo?.()?.framesExecuted || 0 );
			if ( executed === 0 || ( frame % 16 ) === 0 ) {

				device.pumpFrame?.();

			} else if ( typeof device.pumpNativeQueue === 'function' ) {

				device.pumpNativeQueue();

			} else {

				device.pumpFrame?.();

			}

			device._casimirVendorWarmupFrames = frame + 1;
			if ( intervalMs > 0 ) await new Promise( ( resolve ) => setTimeout( resolve, intervalMs ) );
			const info = device.getAdapterInfo?.() || {};
			const features = info.features || {};
			const vendor = info.vendor || {};
			if ( features.dlss === true ) {

				providerResolved = true; break;

			}

			if ( isProviderAbsent( readHostCaps() ) ) {

				providerResolved = true; break;

			}

			if ( hardDllError.test( `${vendor.lastError || ''} ${info.lastError || ''}` ) ) {

				providerResolved = true; break;

			}

		}

		const ready = DLSS.isSupported( device );
		if ( ready || providerResolved ) device._casimirVendorWarmupDone = true;
		return ready;

	}
	/**
		* Tests adapter support for DLSS Ray Reconstruction.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/DLSS').DLSS.isRayReconstructionSupported>[0]} device - Graphics device.
		* @returns {boolean} Whether Ray Reconstruction is available.
		*/
	static isRayReconstructionSupported( device ) {

		const { features } = adapterFeatures( device );
		if ( features.dlss === true ) {

			device._casimirConfirmedDlssCaps = { resetGen: device.getResetGeneration?.( ) ?? 0,
				dlss: true, dlssRr: features.dlssRayReconstruction === true };
			return features.dlssRayReconstruction === true;

		}

		const caps = device?._casimirConfirmedDlssCaps;
		return caps?.dlss === true && caps.dlssRr === true &&
			caps.resetGen === ( device.getResetGeneration?.( ) ?? 0 );

	}
	/**
		* Reads Streamline, DLSS, and Ray Reconstruction versions.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/DLSS').DLSS.getSupportedVersions>[0]} device - Graphics device.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/vendor/DLSS').DLSS.getSupportedVersions>} Version and frame-generation capability data.
		*/
	static getSupportedVersions( device ) {

		const { features, vendor } = adapterFeatures( device );
		return { slVersion: vendor.slVersion || '', dlssVersion: vendor.dlssVersion || '',
			dlssRrVersion: vendor.dlssRrVersion || '',
			frameGenSupported: features.dlssFrameGen === true };

	}
	/**
		* Reports whether the attached adapter supports the selected DLSS mode.
		* @returns {boolean} Whether the pass can run.
		*/
	isSupported() {

		return this.rayReconstruction ? DLSS.isRayReconstructionSupported( this.renderer?.device ) :
			DLSS.isSupported( this.renderer?.device );

	}
	/**
		* Returns the adapter diagnostic for an unavailable DLSS feature.
		* @returns {string} Unavailability reason.
		*/
	unsupportedReason() {

		const info = this.renderer?.device?.getAdapterInfo?.() || {};
		return String( info.vendor?.lastError || info.lastError || 'the adapter did not report this capability' );

	}
	/**
		* Compiles and validates the selected DLSS mode.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/DLSS').DLSS["compile"]>[0]} device - Graphics device.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/DLSS').DLSS["compile"]>[1]} [renderer] - Active renderer.
		* @throws {Error} When Ray Reconstruction is unsupported.
		*/
	compile( device, renderer ) {

		if ( renderer?.device === device && this.renderer !== renderer ) this.renderer = renderer;
		super.compile();
		if ( this.rayReconstruction && ! DLSS.isRayReconstructionSupported( device ) ) {

			throw new UnsupportedCapabilityError( 'DLSS Ray Reconstruction', this.unsupportedReason() );

		}

	}
	/**
		* Records DLSS super resolution or Ray Reconstruction.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/DLSS').DLSS["record"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/DLSS').DLSS["record"]>[1]} context - Frame targets and guide buffers.
		* @throws {Error} When required guide buffers are missing.
		*/
	record( encoder, context ) {

		this.backend = this.rayReconstruction ? 'dlss_rr' : 'dlss_sr';
		if ( this._applied && ! this.isSupported() ) {

			this._resetHistory = true; return;

		}

		if ( this.rayReconstruction ) {

			const g = context.gBuffer || context.renderState?.gBuffer || {};
			const missing = [ 'normalRoughness', 'albedoMetallic' ].filter( ( key ) => ! g[ key ]?.handle );
			if ( missing.length ) throw new MissingGuideBufferError( 'DLSS Ray Reconstruction', missing );

		}

		super.record( encoder, context );

	}
	/**
		* Enables or disables Ray Reconstruction.
		* @param {boolean} enabled - Desired mode.
		* @returns {this} This pass.
		* @throws {Error} When the adapter does not support Ray Reconstruction.
		*/
	setRayReconstruction( enabled ) {

		const value = enabled === true;
		if ( value && ! DLSS.isRayReconstructionSupported( this.renderer?.device ) ) {

			throw new UnsupportedCapabilityError( 'DLSS Ray Reconstruction', 'adapter does not support it' );

		}

		this.rayReconstruction = value; this.backend = value ? 'dlss_rr' : 'dlss_sr';
		this._resetHistory = true; return this;

	}

}
