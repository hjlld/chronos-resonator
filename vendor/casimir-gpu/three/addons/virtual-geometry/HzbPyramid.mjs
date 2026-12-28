import {
	BarrierKind,
	BarrierResourceKind,
	BufferUsage,
	ResourceState,
} from '@casimir-gpu/gpu';
import { waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import {
	VG_HZB_BUILD_MIP0_HLSL,
	VG_HZB_DOWNSAMPLE_HLSL,
} from './VirtualGeometryHzbShaders.mjs';

function prevPow2( n ) {

	let p = 1;
	while ( p * 2 <= n ) p *= 2;
	return p;

}

/**
 * Double-buffered conservative Reversed-Z Min-Z HZB pyramid (previous + current frame)
 * stored in flat mip-packed GPU buffers for zero-view-churn two-pass occlusion culling.
 */
export class HzbPyramid {

	/**
	 * Creates an HZB pyramid manager.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {boolean} [useInt64VisBuf=true] - Whether Mip 0 reads 64-bit VisBuffer or fallback D32 texture.
	 */
	constructor( device, useInt64VisBuf = true ) {

		this.device = device;
		this.useInt64VisBuf = useInt64VisBuf === true;
		this.width = 0;
		this.height = 0;
		this.mips = [];
		this.mipInfoBuffer = null;
		this.mipInfoSrv = 0;
		this.buffers = [ null, null ];
		this.currSlot = 0;
		this.hasPreviousFrame = false;
		this.latestBuiltSrv = 0;
		this._mip0Pso = null;
		this._downsamplePso = null;
		this._shaders = [];

	}

	/**
	 * Compiles HZB Mip 0 extraction and downsample compute pipelines.
	 * @returns {Promise<this>} Compiled HZB manager.
	 */
	async compile() {

		if ( this._mip0Pso ) return this;
		const makeCompute = async ( label, source, entryPoint ) => {

			const shader = this.device.createShaderModule( {
				source, stage: 'compute', entryPoint, target: 'cs_6_6', hlslVersion: 2021, optimizationLevel: 3,
			} );
			await waitShaderDiagnostic( this.device, shader, label );
			this._shaders.push( shader );
			const pso = this.device.createComputePipeline( { shader, bindless: true } );
			if ( ! pso?.handle ) throw new Error( `Failed creating HZB pipeline ${label}` );
			return pso;

		};

		const mip0Source = ( this.useInt64VisBuf ? '#define VG_USE_INT64_VISBUF 1\n' : '' ) + VG_HZB_BUILD_MIP0_HLSL;
		this._mip0Pso = await makeCompute( 'VG BuildHzbMip0CS', mip0Source, 'BuildHzbMip0CS' );
		this._downsamplePso = await makeCompute( 'VG DownsampleHzbCS', VG_HZB_DOWNSAMPLE_HLSL, 'DownsampleHzbCS' );
		return this;

	}

	/**
	 * Ensures double-buffered HZB storage matches the active viewport size.
	 * @param {number} viewportWidth - Render viewport width in pixels.
	 * @param {number} viewportHeight - Render viewport height in pixels.
	 * @param {((resource: object) => void) | null} [retireFn=null] - Optional deferred-retirement callback for old buffers.
	 * @returns {this} This HZB pyramid.
	 */
	ensureSize( viewportWidth, viewportHeight, retireFn = null ) {

		const m0W = Math.max( 1, prevPow2( Math.max( 1, viewportWidth ) ) );
		const m0H = Math.max( 1, prevPow2( Math.max( 1, viewportHeight ) ) );
		if ( this.width === m0W && this.height === m0H && this.buffers[ 0 ] ) return this;

		this._destroySizeResources( retireFn );
		this.width = m0W;
		this.height = m0H;
		this.hasPreviousFrame = false;
		this.mips = [];

		let w = m0W, h = m0H, offset = 0;
		while ( true ) {

			this.mips.push( { offset, width: w, height: h } );
			offset += w * h;
			if ( w === 1 && h === 1 ) break;
			w = Math.max( 1, w >> 1 );
			h = Math.max( 1, h >> 1 );

		}

		const totalBytes = Math.max( 16, offset * 4 );
		for ( let i = 0; i < 2; i ++ ) {

			this.buffers[ i ] = this.device.createBuffer( {
				sizeBytes: totalBytes,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				structureStride: 4,
				bindless: true,
				label: `VG HZB Pyramid [${i}] ${m0W}x${m0H}`,
			} );
			if ( ! this.buffers[ i ]?.handle ) throw new Error( 'Failed allocating HZB pyramid buffer' );

		}

		const infoWords = new Uint32Array( this.mips.length * 4 );
		for ( let i = 0; i < this.mips.length; i ++ ) {

			infoWords[ i * 4 ] = this.mips[ i ].offset;
			infoWords[ i * 4 + 1 ] = this.mips[ i ].width;
			infoWords[ i * 4 + 2 ] = this.mips[ i ].height;
			infoWords[ i * 4 + 3 ] = 0;

		}

		this.mipInfoBuffer = this.device.createBuffer( {
			sizeBytes: Math.max( 16, infoWords.byteLength ),
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			structureStride: 16,
			bindless: true,
			label: 'VG HZB Mip Info',
		} );
		this.device.writeBuffer( this.mipInfoBuffer, 0, infoWords );
		this.mipInfoSrv = this.device.getDescriptorIndex( this.mipInfoBuffer, 'srv' );
		return this;

	}

	/**
	 * Returns SRV descriptor index of the previous frame's completed HZB, or 0 on frame 0 / resize.
	 * @returns {number} Bindless SRV index or 0.
	 */
	getPreviousSrv() {

		if ( ! this.hasPreviousFrame ) return 0;
		const prev = this.buffers[ 1 - this.currSlot ];
		return prev ? this.device.getDescriptorIndex( prev, 'srv' ) : 0;

	}

	/**
	 * Returns SRV descriptor index of the current frame's HZB pyramid.
	 * @returns {number} Bindless SRV index or 0.
	 */
	getCurrentSrv() {

		const curr = this.buffers[ this.currSlot ];
		return curr ? this.device.getDescriptorIndex( curr, 'srv' ) : 0;

	}

	/**
	 * Records HZB Mip 0 extraction and full Min-Z mip-chain reduction into the current HZB buffer.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
	 * @param {number} srcSrv - Bindless SRV of 64-bit VisBuffer or fallback depth texture.
	 * @param {number} viewportWidth - Source viewport width.
	 * @param {number} viewportHeight - Source viewport height.
	 * @param {boolean} [invertStandardZ=false] - Converts Standard-Z [0..1] depth into Reversed-Z [1..0].
	 * @returns {void}
	 */
	recordBuild( encoder, srcSrv, viewportWidth, viewportHeight, invertStandardZ = false ) {

		const currBuf = this.buffers[ this.currSlot ];
		if ( ! currBuf || this.mips.length === 0 ) return;
		const dstUav = this.device.getDescriptorIndex( currBuf, 'uav' );
		const m0 = this.mips[ 0 ];
		const invertFlag = invertStandardZ === true ? 1 : 0;

		encoder.barrier( [
			{ kind: BarrierKind.TRANSITION, buffer: currBuf, state: ResourceState.UNORDERED_ACCESS },
		] );
		encoder.dispatchCompute( {
			pipeline: this._mip0Pso,
			workgroups: [ Math.ceil( m0.width / 8 ), Math.ceil( m0.height / 8 ), 1 ],
			constants: [ viewportWidth, viewportHeight, m0.width, m0.height, srcSrv, dstUav, invertFlag, m0.offset ],
			explicitSync: true,
		} );

		for ( let mip = 1; mip < this.mips.length; mip ++ ) {

			const src = this.mips[ mip - 1 ];
			const dst = this.mips[ mip ];
			encoder.barrier( [
				{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: currBuf },
			] );
			encoder.dispatchCompute( {
				pipeline: this._downsamplePso,
				workgroups: [ Math.ceil( dst.width / 8 ), Math.ceil( dst.height / 8 ), 1 ],
				constants: [ src.width, src.height, dst.width, dst.height, 0, dstUav, src.offset, dst.offset ],
				explicitSync: true,
			} );

		}

		encoder.barrier( [
			{ kind: BarrierKind.TRANSITION, buffer: currBuf, state: ResourceState.SHADER_READ_ALL },
		] );
		this.latestBuiltSrv = this.device.getDescriptorIndex( currBuf, 'srv' );

	}

	/**
	 * Marks the current HZB valid and swaps double-buffer slots for the next frame.
	 * @returns {void}
	 */
	commitFrame() {

		this.hasPreviousFrame = true;
		this.currSlot = 1 - this.currSlot;

	}

	_destroySizeResources( retireFn = null ) {

		const release = typeof retireFn === 'function'
			? retireFn
			: ( res ) => this.device.destroy( res );
		for ( let i = 0; i < 2; i ++ ) {

			if ( this.buffers[ i ] ) release( this.buffers[ i ] );
			this.buffers[ i ] = null;

		}

		if ( this.mipInfoBuffer ) release( this.mipInfoBuffer );
		this.mipInfoBuffer = null;

	}

	/**
	 * Releases all GPU pipelines, shaders, and buffers owned by this HZB pyramid.
	 * @returns {void}
	 */
	dispose() {

		this._destroySizeResources();
		if ( this._mip0Pso ) this.device.destroy( this._mip0Pso );
		if ( this._downsamplePso ) this.device.destroy( this._downsamplePso );
		for ( const s of this._shaders ) this.device.destroy( s );
		this._mip0Pso = this._downsamplePso = null;
		this._shaders = [];

	}

}
