import { waitShaderDiagnostic } from './UniformPacker.mjs';
import { mipmapComputeShaderSource } from '../internal/renderer/MipmapComputeShaders.mjs';

/** Synchronous, zero-readback GPU mip generation into single-mip UAVs. */
export class GpuMipmapCompute {

	/**
	 * Creates a GPU mipmap compute generator bound to a native graphics device.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 */
	constructor( device ) {

		this.device = device; this.pipelines = new Map(); this._preparing = new Map();

	}

	async _prepareFormat( format, isArray = false ) {

		const key = isArray ? `${format}:array` : format;
		if ( this.pipelines.has( key ) ) return this.pipelines.get( key );
		if ( this._preparing.has( key ) ) return this._preparing.get( key );
		const pending = ( async () => {

			const shader = this.device.createShaderModule( { source: mipmapComputeShaderSource( format, isArray ),
				stage: 'compute', entryPoint: 'CSMain', target: 'cs_6_6' } );
			await waitShaderDiagnostic( this.device, shader, `GPU mip generation ${key}` );
			const pipeline = this.device.createComputePipeline( { shader, bindless: true } );
			if ( ! pipeline?.handle ) throw new Error( `GPU mip generation pipeline failed for ${key}` );
			const entry = { shader, pipeline };
			this.pipelines.set( key, entry );
			return entry;

		} )();
		this._preparing.set( key, pending );
		try {

			return await pending;

		} finally {

			this._preparing.delete( key );

		}

	}

	/**
	 * Precompiles compute mipmap pipelines for the specified texture formats.
	 * @param {readonly string[]} [formats] - Texture formats to precompile.
	 * @param {Record<string, unknown>} [options] - Optional `includeArray` flag for Texture2DArray and CubeMap pipelines.
	 * @returns {Promise<this>} This mipmap generator.
	 */
	async prepare( formats = [ 'rgba8unorm', 'rgba8unorm-srgb', 'rgba16float', 'rgba32float' ], options = {} ) {

		const jobs = formats.map( ( format ) => this._prepareFormat( format, false ) );
		if ( options.includeArray === true ) {

			for ( const format of formats ) jobs.push( this._prepareFormat( format, true ) );

		}

		await Promise.all( jobs );
		return this;

	}

	/**
	 * Reports whether a mipmap compute pipeline for the format and dimension is already compiled.
	 * @param {string} format - Canonical texture format name.
	 * @param {boolean} [isArray=false] - Whether to check the Texture2DArray/CubeMap variant.
	 * @returns {boolean} True when the compute pipeline is ready.
	 */
	isPrepared( format, isArray = false ) {

		return this.pipelines.has( isArray ? `${format}:array` : format );

	}

	/**
	 * Records compute mipmap generation for a 2D, 2D-array, or cube texture resource.
	 * @param {import('@casimir-gpu/gpu').TextureResource} resource - Target native texture resource.
	 * @param {string} format - Canonical texture format name.
	 * @param {number} width - Base mip width in texels.
	 * @param {number} height - Base mip height in texels.
	 * @param {Record<string, unknown>} [options] - Optional mip/layer bounds and caller command encoder.
	 * @returns {boolean} True when mipmap dispatches succeeded.
	 */
	generate( resource, format, width, height, options = {} ) {

		const totalLayers = Math.max( 1, Math.trunc( Number( resource?.arrayLayers ) || 1 ) );
		const isArray = totalLayers > 1;
		const key = isArray ? `${format}:array` : format;
		const entry = this.pipelines.get( key ) || this.pipelines.get( format );
		if ( ! entry ) throw new Error( `GPU mip generation pipeline is not prepared for ${key}` );
		const callerEncoder = options.encoder || null;
		const encoder = callerEncoder || this.device.createCommandEncoder();
		const baseLayer = Math.max( 0, Math.min( totalLayers - 1, Math.trunc( Number( options.baseArrayLayer ) || 0 ) ) );
		const layerCount = Math.max( 1, Math.min( totalLayers - baseLayer, Math.trunc( Number( options.layerCount ) || ( totalLayers - baseLayer ) ) ) );
		const constants = new Uint32Array( isArray ? 6 : 4 );
		const maxMips = Math.max( 1, Math.trunc( Number( options.mipCount ) || ( Math.floor( Math.log2( Math.max( width, height ) ) ) + 1 ) ) );
		const startLevel = Math.max( 1, Math.trunc( Number( options.baseMip ) || 1 ) );
		let sourceWidth = Math.max( 1, width >> ( startLevel - 1 ) );
		let sourceHeight = Math.max( 1, height >> ( startLevel - 1 ) );
		for ( let level = startLevel; level < maxMips && ( sourceWidth > 1 || sourceHeight > 1 ); level ++ ) {

			const outputWidth = Math.max( 1, sourceWidth >> 1 );
			const outputHeight = Math.max( 1, sourceHeight >> 1 );
			constants[ 0 ] = this.device.getDescriptorIndex( resource, 'srv', level - 1 );
			constants[ 1 ] = this.device.getDescriptorIndex( resource, 'uav', level );
			constants[ 2 ] = outputWidth; constants[ 3 ] = outputHeight;
			if ( isArray ) { constants[ 4 ] = baseLayer; constants[ 5 ] = layerCount; }
			encoder.dispatchCompute( { pipeline: entry.pipeline,
				workgroups: [ Math.ceil( outputWidth / 8 ), Math.ceil( outputHeight / 8 ), isArray ? layerCount : 1 ],
				constants } );
			sourceWidth = outputWidth; sourceHeight = outputHeight;

		}

		if ( ! callerEncoder && ! encoder.submit( false ) ) throw new Error( 'GPU mip generation dispatch failed' );
		return true;

	}

	/**
	 * Releases compiled mipmap compute shaders and pipelines owned by this generator.
	 * @returns {void}
	 */
	dispose() {

		for ( const entry of this.pipelines.values() ) {

			this.device.destroy( entry.pipeline ); this.device.destroy( entry.shader );

		}

		this.pipelines.clear();

	}

}
