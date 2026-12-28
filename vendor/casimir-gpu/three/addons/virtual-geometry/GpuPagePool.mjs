import { BufferUsage } from '@casimir-gpu/gpu';

const DEFAULT_CHUNK_BYTES = 64 * 1024 * 1024;
const DEFAULT_SLOT_BYTES = 65536;
const MAX_UPLOAD_SLICE_BYTES = 4 * 1024 * 1024;

/**
 * Sentinel value indicating a geometry page is not currently resident in GPU VRAM.
 * @type {number}
 */
export const INVALID_PAGE_SLOT = 0xffffffff;

function alignUp( value, alignment ) {

	return Math.ceil( value / alignment ) * alignment;

}

/**
 * Chunked GPU page pool storing fixed-size geometry pages across multiple
 * raw ByteAddressBuffer chunks to stay below per-buffer and IPC size ceilings.
 */
export class GpuPagePool {

	/**
	 * Creates a chunked GPU geometry page pool.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('./GpuPagePool.d.ts').GpuPagePoolOptions} [options] - Budget, chunk size, and slot sizing options.
	 */
	constructor( device, options = {} ) {

		if ( ! device ) throw new TypeError( 'GpuPagePool requires a NativeGpuDevice' );
		this.device = device;
		this.slotSizeBytes = alignUp( Math.max( 16384, Number( options.slotSizeBytes ) || DEFAULT_SLOT_BYTES ), 4096 );
		const budgetMB = Math.max( 16, Number( options.budgetMB ) || 256 );
		const budgetBytes = budgetMB * 1024 * 1024;
		this.chunkBytes = Math.min(
			budgetBytes,
			alignUp( Math.max( this.slotSizeBytes * 16, Number( options.chunkBytes ) || DEFAULT_CHUNK_BYTES ), this.slotSizeBytes ),
		);
		this.slotsPerChunk = Math.max( 1, Math.floor( this.chunkBytes / this.slotSizeBytes ) );
		this.maxChunks = Math.max( 1, Math.ceil( budgetBytes / this.chunkBytes ) );
		this.chunks = [];
		this.chunkSrvIndices = new Uint32Array( this.maxChunks );
		this.poolSrvTableBuffer = null;
		this.poolSrvTableIndex = 0;
		this._freeSlots = [];
		this._retiredSlots = [];
		this._residentMap = new Map();
		this._disposed = false;

	}

	/**
	 * Ensures the chunk SRV descriptor table and initial pool chunk are allocated on GPU.
	 * @returns {this} This page pool.
	 */
	ensureInitialized() {

		if ( this.poolSrvTableBuffer ) return this;
		this.poolSrvTableBuffer = this.device.createBuffer( {
			sizeBytes: Math.max( 16, this.maxChunks * 4 ),
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			structureStride: 4,
			bindless: true,
			label: 'VG GpuPagePool SRV table',
		} );
		if ( ! this.poolSrvTableBuffer?.handle ) {

			throw new Error( 'GpuPagePool failed to allocate pool SRV table buffer' );

		}

		this.poolSrvTableIndex = this.device.getDescriptorIndex( this.poolSrvTableBuffer, 'srv' );
		this._allocateChunk();
		return this;

	}

	_allocateChunk() {

		if ( this.chunks.length >= this.maxChunks ) return false;
		const chunkIndex = this.chunks.length;
		const buffer = this.device.createBuffer( {
			sizeBytes: this.chunkBytes,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			bindless: true,
			label: `VG GpuPagePool chunk ${chunkIndex}`,
		} );
		if ( ! buffer?.handle ) {

			throw new Error( `GpuPagePool failed to allocate chunk ${chunkIndex} (${this.chunkBytes} bytes)` );

		}

		const srvIndex = this.device.getDescriptorIndex( buffer, 'srv' );
		this.chunks.push( { chunkIndex, buffer, srvIndex } );
		this.chunkSrvIndices[ chunkIndex ] = srvIndex;
		this.device.writeBuffer( this.poolSrvTableBuffer, 0, this.chunkSrvIndices );
		for ( let slot = this.slotsPerChunk - 1; slot >= 0; slot -- ) {

			this._freeSlots.push( ( chunkIndex << 20 ) | slot );

		}

		return true;

	}

	/**
	 * Reclaims slots whose GPU retirement frame has safely passed.
	 * @param {number} currentFrame - Monotonic renderer frame counter.
	 * @returns {number} Number of reclaimed slots.
	 */
	reclaimRetired( currentFrame ) {

		let reclaimed = 0;
		const keep = [];
		for ( const entry of this._retiredSlots ) {

			if ( currentFrame >= entry.readyFrame ) {

				this._freeSlots.push( entry.packedSlot );
				reclaimed ++;

			} else {

				keep.push( entry );

			}

		}

		this._retiredSlots = keep;
		return reclaimed;

	}

	/**
	 * Allocates a resident slot for a unique global page key.
	 * @param {string} pageKey - Unique asset+page identifier.
	 * @returns {number} Packed slot `(chunkIndex << 20) | slotInChunk`, or INVALID_PAGE_SLOT if full.
	 */
	allocateSlot( pageKey ) {

		this.ensureInitialized();
		const existing = this._residentMap.get( pageKey );
		if ( existing !== undefined ) return existing;
		if ( this._freeSlots.length === 0 && ! this._allocateChunk() ) {

			return INVALID_PAGE_SLOT;

		}

		const packedSlot = this._freeSlots.pop();
		this._residentMap.set( pageKey, packedSlot );
		return packedSlot;

	}

	/**
	 * Schedules a resident page slot for safe 2-frame delayed retirement.
	 * @param {string} pageKey - Unique asset+page identifier.
	 * @param {number} currentFrame - Monotonic renderer frame counter.
	 * @returns {boolean} True when a resident slot was retired.
	 */
	retireSlot( pageKey, currentFrame ) {

		const packedSlot = this._residentMap.get( pageKey );
		if ( packedSlot === undefined ) return false;
		this._residentMap.delete( pageKey );
		this._retiredSlots.push( { packedSlot, readyFrame: currentFrame + 2 } );
		return true;

	}

	/**
	 * Uploads raw uncompressed page bytes into an allocated pool slot.
	 * @param {number} packedSlot - Packed slot returned by allocateSlot.
	 * @param {Uint8Array} pageBytes - Decompressed Geometry Page payload.
	 * @returns {boolean} True when the upload succeeded.
	 */
	uploadPageBytes( packedSlot, pageBytes ) {

		if ( packedSlot === INVALID_PAGE_SLOT ) return false;
		if ( pageBytes.byteLength > this.slotSizeBytes ) {

			throw new RangeError( `Page size ${pageBytes.byteLength} exceeds pool slotSizeBytes ${this.slotSizeBytes}` );

		}

		const chunkIndex = packedSlot >>> 20;
		const slotInChunk = packedSlot & 0xfffff;
		const chunk = this.chunks[ chunkIndex ];
		if ( ! chunk ) return false;
		const baseOffset = slotInChunk * this.slotSizeBytes;
		for ( let offset = 0; offset < pageBytes.byteLength; offset += MAX_UPLOAD_SLICE_BYTES ) {

			const end = Math.min( pageBytes.byteLength, offset + MAX_UPLOAD_SLICE_BYTES );
			const slice = pageBytes.subarray( offset, end );
			if ( ! this.device.writeBuffer( chunk.buffer, baseOffset + offset, slice ) ) {

				return false;

			}

		}

		return true;

	}

	/**
	 * Resolves chunk buffer and byte offset for a packed slot (for DirectStorage DMA).
	 * @param {number} packedSlot - Packed slot identifier.
	 * @returns {{ buffer: import('@casimir-gpu/gpu').BufferResource, byteOffset: number, chunkIndex: number, slotInChunk: number } | null} Target location or null.
	 */
	resolveSlotLocation( packedSlot ) {

		if ( packedSlot === INVALID_PAGE_SLOT ) return null;
		const chunkIndex = packedSlot >>> 20;
		const slotInChunk = packedSlot & 0xfffff;
		const chunk = this.chunks[ chunkIndex ];
		if ( ! chunk ) return null;
		return {
			buffer: chunk.buffer,
			byteOffset: slotInChunk * this.slotSizeBytes,
			chunkIndex,
			slotInChunk,
		};

	}

	/**
	 * Releases all GPU buffers owned by this page pool.
	 * @returns {void}
	 */
	dispose() {

		if ( this._disposed ) return;
		this._disposed = true;
		for ( const chunk of this.chunks ) this.device.destroy( chunk.buffer );
		this.chunks.length = 0;
		if ( this.poolSrvTableBuffer ) this.device.destroy( this.poolSrvTableBuffer );
		this.poolSrvTableBuffer = null;
		this._freeSlots.length = 0;
		this._retiredSlots.length = 0;
		this._residentMap.clear();

	}

}
