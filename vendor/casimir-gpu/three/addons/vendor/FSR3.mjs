import { UpscalerPass, adapterFeatures } from './UpscalerPass.mjs';

/** FSR 3 temporal upscaler for supported AMD and compatible graphics adapters. */
export class FSR3 extends UpscalerPass {

	/**
		* Creates an FSR 3 pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/vendor/FSR3').FSR3>[0]} [options] - Upscaler identifier, mode, sharpness, and enabled state.
		*/
	constructor( options = {} ) {

		super( { mode: 'quality', ...options }, 'FSR3' );
		this.backend = 'fsr3'; this.needsGBuffer = true;

	}
	/**
		* Tests adapter support for FSR 3 upscaling.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/FSR3').FSR3.isSupported>[0]} device - Graphics device.
		* @returns {boolean} Whether FSR 3 is available.
		*/
	static isSupported( device ) {

		return adapterFeatures( device ).features.fsr3 === true;

	}
	/**
		* Reads upscale, frame-generation, and capability versions.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/vendor/FSR3').FSR3.getSupportedVersions>[0]} device - Graphics device.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/vendor/FSR3').FSR3.getSupportedVersions>} Version and frame-generation data.
		*/
	static getSupportedVersions( device ) {

		const { features, vendor } = adapterFeatures( device );
		return { upscaleVersion: vendor.fsrUpscaleVersion || '',
			frameGenVersion: vendor.fsrFrameGenVersion || '',
			frameGenSupported: features.fsr3FrameGen === true };

	}
	/**
		* Reports whether the attached adapter supports FSR 3.
		* @returns {boolean} Whether this pass can run.
		*/
	isSupported() {

		return FSR3.isSupported( this.renderer?.device );

	}
	/**
		* Returns the adapter diagnostic for unavailable FSR 3.
		* @returns {string} Unavailability reason.
		*/
	unsupportedReason() {

		const info = this.renderer?.device?.getAdapterInfo?.() || {};
		return String( info.vendor?.lastError || info.lastError || 'the adapter did not report this capability' );

	}
	/**
		* Compiles and validates FSR 3 state.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/FSR3').FSR3["compile"]>[0]} device - Graphics device.
		* @param {Parameters<import('@casimir-gpu/three/addons/vendor/FSR3').FSR3["compile"]>[1]} [renderer] - Active renderer.
		* @throws {Error} When FSR 3 is unsupported.
		*/
	compile( device, renderer ) {

		if ( renderer?.device === device && this.renderer !== renderer ) this.renderer = renderer;
		super.compile();

	}

}
