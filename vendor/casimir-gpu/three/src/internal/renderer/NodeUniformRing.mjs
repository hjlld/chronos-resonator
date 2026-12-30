import { BufferUsage } from '@casimir-gpu/gpu';

const RING_ALIGN = 256;
const INITIAL_RING_BYTES = 64 * 1024;

function align256( value ) {

	return Math.max( RING_ALIGN, ( ( Number( value ) || 0 ) + ( RING_ALIGN - 1 ) ) & ~ ( RING_ALIGN - 1 ) );

}

/**
 * Per-frame GPU uniform ring buffer for NodeMaterial draws. Batches all per-draw
 * cbuffer writes within a frame into a single `device.writeBuffer` upload using
 * 256-byte D3D12 CBV-aligned dynamic offsets.
 */
export class NodeUniformRing {

	/**
	 * Creates a per-frame uniform ring allocator.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 */
	constructor( device ) {

		this.device = device;
		this.buffer = null;
		this.capacity = 0;
		this._staging = null;
		this.cursor = 0;
		this.active = false;
		this.flushedDraws = 0;
		this.flushedBytes = 0;

	}

	_ensureCapacity( requiredBytes ) {

		if ( this.buffer?.handle && requiredBytes <= this.capacity ) return;
		let nextCapacity = Math.max( INITIAL_RING_BYTES, this.capacity || INITIAL_RING_BYTES );
		while ( nextCapacity < requiredBytes ) nextCapacity *= 2;
		const nextBuffer = this.device.createBuffer( {
			sizeBytes: nextCapacity,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			label: 'NodeMaterial per-frame uniform ring',
		} );
		if ( ! nextBuffer?.handle ) {

			throw new Error( `NodeUniformRing failed allocating ${nextCapacity} bytes` );

		}

		const nextStaging = new Uint8Array( nextCapacity );
		if ( this._staging && this.cursor > 0 ) {

			nextStaging.set( this._staging.subarray( 0, this.cursor ) );

		}

		if ( this.buffer?.handle ) this.device.destroy( this.buffer );
		this.buffer = nextBuffer;
		this.capacity = nextCapacity;
		this._staging = nextStaging;

	}

	/**
	 * Starts a new frame's linear uniform allocation cursor.
	 * @returns {void}
	 */
	beginFrame() {

		this.cursor = 0;
		this.flushedDraws = 0;
		this.flushedBytes = 0;
		this.active = true;

	}

	/**
	 * Allocates a 256-byte aligned slice inside the frame ring and copies packed bytes into staging.
	 * @param {Uint8Array} bytes - Packed uniform bytes.
	 * @returns {{ buffer: import('@casimir-gpu/gpu').BufferResource; offset: number; size: number }} Dynamic CBV binding descriptor.
	 */
	allocate( bytes ) {

		const size = align256( bytes.byteLength );
		const offset = this.cursor;
		this._ensureCapacity( offset + size );
		if ( bytes.byteLength > 0 ) {

			this._staging.set( bytes, offset );

		}

		if ( size > bytes.byteLength ) {

			this._staging.fill( 0, offset + bytes.byteLength, offset + size );

		}

		this.cursor = offset + size;
		this.flushedDraws ++;
		return { buffer: this.buffer, offset, size };

	}

	/**
	 * Uploads all staged uniform slices for the current frame in a single writeBuffer call.
	 * @returns {number} Bytes uploaded to GPU.
	 */
	flush() {

		const uploaded = this.cursor;
		this.active = false;
		if ( uploaded <= 0 || ! this.buffer?.handle || ! this._staging ) {

			this.flushedBytes = 0;
			return 0;

		}

		if ( ! this.device.writeBuffer( this.buffer, 0, this._staging.subarray( 0, uploaded ) ) ) {

			throw new Error( 'NodeMaterial uniform ring upload failed' );

		}

		this.flushedBytes = uploaded;
		return uploaded;

	}

	/**
	 * Destroys the owned GPU ring buffer.
	 * @returns {void}
	 */
	dispose() {

		if ( this.buffer?.handle ) this.device.destroy( this.buffer );
		this.buffer = null;
		this._staging = null;
		this.capacity = 0;
		this.cursor = 0;
		this.active = false;

	}

}
