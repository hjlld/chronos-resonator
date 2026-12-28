import { BufferUsage } from '@casimir-gpu/gpu';
import { DirectAssetLoader } from '../loaders/DirectAssetLoader.mjs';
import { CvgCompressionCodec } from './CvgFormat.mjs';
import { INVALID_PAGE_SLOT } from './GpuPagePool.mjs';

/**
 * Maximum deduplicated page requests emitted per frame into the GPU PageRequestRing.
 * @type {number}
 */
export const VG_MAX_PAGE_REQUESTS = 1024;

/**
 * Byte offset of the 32,768-bit resident-page touch bitset inside PageRequestRing.
 * @type {number}
 */
export const VG_TOUCHED_BITSET_OFFSET = 16 + VG_MAX_PAGE_REQUESTS * 16;

/**
 * Total byte size of PageRequestRing (header + 1024 requests + 4KB touched bitset).
 * @type {number}
 */
export const VG_PAGE_REQUEST_RING_BYTES = VG_TOUCHED_BITSET_OFFSET + 4096;

/**
 * Byte size of GPU-only PageSeenBitset (131,072 bits = 16 KB).
 * @type {number}
 */
export const VG_PAGE_SEEN_BITSET_BYTES = 16384;

function isDirectStorageUri( uri ) {

	return typeof uri === 'string' && /^(casimir-asset:|file:|[a-zA-Z]:[\\/]|\\\\)/i.test( uri );

}

function isHttpFetchableUri( uri ) {

	return typeof uri === 'string' && uri.length > 0 && ! isDirectStorageUri( uri );

}

function linearTouchBit( packedSlot ) {

	const chunkIdx = packedSlot >>> 20;
	const slotInChunk = packedSlot & 0xfffff;
	return ( ( chunkIdx << 11 ) | ( slotInChunk & 0x7ff ) ) & 32767;

}

async function fetchHttpRange( uri, offset, byteLength ) {

	const end = offset + byteLength - 1;
	const res = await fetch( uri, { headers: { Range: `bytes=${offset}-${end}` } } );
	if ( ! res.ok && res.status !== 206 ) {

		throw new Error( `HTTP Range request failed (${res.status}) for ${uri} [${offset}..${end}]` );

	}

	return new Uint8Array( await res.arrayBuffer() );

}

/**
 * Out-of-Core virtual geometry page streaming manager implementing:
 * - GPU PageSeenBitset + PageRequestRing + resident LRU touch bitset
 * - 3-frame non-blocking async readback ring (zero WaitForGpuIdle)
 * - Dual transport: DirectStorage 1.2 (local/native DMA) + HTTP Range / custom fetchRange
 * - Strict 2-frame delayed LRU eviction protecting pinned root and visible pages.
 */
export class PageStreamingManager {

	/**
	 * Creates a PageStreamingManager.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('./GpuPagePool.mjs').GpuPagePool} pagePool - Shared chunked GPU page pool.
	 * @param {import('./PageStreamingManager.d.ts').PageStreamingManagerOptions} [options] - Streaming budgets and transport options.
	 */
	constructor( device, pagePool, options = {} ) {

		this.device = device;
		this.pagePool = pagePool;
		this.maxPagesPerFrame = Math.max( 1, Math.trunc( Number( options.maxPagesPerFrame ) || 8 ) );
		this.maxConcurrentFetches = Math.max( 1, Math.trunc( Number( options.maxConcurrentFetches ) || 6 ) );
		this.maxInFlightReadbacks = Math.max( 1, Math.min( 3, Math.trunc( Number( options.maxInFlightReadbacks ) || 3 ) ) );
		this.preferDirectStorage = options.preferDirectStorage !== false;
		this.decompressGDeflate = typeof options.decompressGDeflate === 'function' ? options.decompressGDeflate : null;
		this._onActivity = typeof options.onActivity === 'function' ? options.onActivity : null;
		this._lastReadbackRawCount = 0;

		this._directLoader = null;
		if ( this.preferDirectStorage && device?.isNative && typeof device.loadAssetToBuffer === 'function' ) {

			try {

				this._directLoader = new DirectAssetLoader( device );

			} catch {

				this._directLoader = null;

			}

		}

		this.pageSeenBuffer = null;
		this.pageRequestBuffer = null;
		this.pageSeenUav = 0;
		this.pageRequestUav = 0;
		this._assets = new Map();
		this._residentLru = new Map();
		this._inFlight = new Set();
		this._pendingQueue = new Map();
		this._activeReadbacks = 0;
		this._currentFrame = 0;
		this.stats = {
			streamedPages: 0,
			evictedPages: 0,
			directStorageTransfers: 0,
			httpRangeTransfers: 0,
			failedTransfers: 0,
			readbacksCompleted: 0,
		};

	}

	/**
	 * Allocates GPU PageSeenBitset and PageRequestRing buffers.
	 * @returns {this} Initialized streaming manager.
	 */
	ensureInitialized() {

		if ( this.pageSeenBuffer ) return this;
		this.pageSeenBuffer = this.device.createBuffer( {
			sizeBytes: VG_PAGE_SEEN_BITSET_BYTES,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			structureStride: 4, bindless: true, label: 'VG PageSeenBitset',
		} );
		this.pageRequestBuffer = this.device.createBuffer( {
			sizeBytes: VG_PAGE_REQUEST_RING_BYTES,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
			bindless: true, label: 'VG PageRequestRing',
		} );
		if ( ! this.pageSeenBuffer?.handle || ! this.pageRequestBuffer?.handle ) {

			throw new Error( 'PageStreamingManager failed allocating GPU feedback buffers' );

		}

		this.pageSeenUav = this.device.getDescriptorIndex( this.pageSeenBuffer, 'uav' );
		this.pageRequestUav = this.device.getDescriptorIndex( this.pageRequestBuffer, 'uav' );
		return this;

	}

	/**
	 * Registers a VirtualGeometryAsset for streaming request resolution.
	 * @param {import('./VirtualGeometryAsset.mjs').VirtualGeometryAsset} asset - Asset to register.
	 * @returns {number} 16-bit streaming asset identifier embedded in VgDrawBatch.
	 */
	registerAsset( asset ) {

		const streamId = asset.id & 0xffff;
		this._assets.set( streamId, asset );
		return streamId;

	}

	/**
	 * Launches a non-blocking async readback of the GPU PageRequestRing if a ring slot is free.
	 * @param {number} frameIndex - Current monotonic frame number.
	 * @returns {boolean} True when a readback was launched.
	 */
	scheduleReadback( frameIndex ) {

		this._currentFrame = frameIndex;
		if ( ! this.pageRequestBuffer || typeof this.device?.readbackBufferAsync !== 'function' ) return false;
		if ( this._activeReadbacks >= this.maxInFlightReadbacks ) return false;

		this._activeReadbacks ++;
		const capturedFrame = frameIndex;
		Promise.resolve(
			this.device.readbackBufferAsync( this.pageRequestBuffer, 0, VG_PAGE_REQUEST_RING_BYTES ),
		).then( ( bytes ) => {

			this._activeReadbacks = Math.max( 0, this._activeReadbacks - 1 );
			if ( bytes && bytes.byteLength >= VG_PAGE_REQUEST_RING_BYTES ) {

				this.stats.readbacksCompleted ++;
				this.ingestReadbackBytes( bytes, capturedFrame );

			}

		} ).catch( () => {

			this._activeReadbacks = Math.max( 0, this._activeReadbacks - 1 );

		} );
		return true;

	}

	/**
	 * Parses a completed PageRequestRing buffer (requests + resident LRU touch bitset).
	 * @param {Uint8Array} bytes - Raw readback bytes of length VG_PAGE_REQUEST_RING_BYTES.
	 * @param {number} frameIndex - Frame at which the feedback was generated.
	 * @returns {number} Number of unique missing page requests queued.
	 */
	ingestReadbackBytes( bytes, frameIndex ) {

		const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );

		// 1. Update lastUsedFrame on every resident streaming page touched by the GPU.
		for ( const entry of this._residentLru.values() ) {

			const bit = linearTouchBit( entry.packedSlot );
			const word = view.getUint32( VG_TOUCHED_BITSET_OFFSET + ( bit >>> 5 ) * 4, true );
			if ( ( word & ( 1 << ( bit & 31 ) ) ) !== 0 ) {

				entry.lastUsedFrame = Math.max( entry.lastUsedFrame, frameIndex );

			}

		}

		// 2. Collect deduplicated missing page requests sorted later by screen-space error.
		const count = Math.min( VG_MAX_PAGE_REQUESTS, view.getUint32( 0, true ) );
		let queued = 0;
		for ( let i = 0; i < count; i ++ ) {

			const base = 16 + i * 16;
			const assetStreamId = view.getUint32( base, true );
			const pageId = view.getUint32( base + 4, true );
			const errorPx = view.getFloat32( base + 8, true );
			const asset = this._assets.get( assetStreamId );
			if ( ! asset || pageId >= asset.pageDirectory.length ) continue;
			if ( asset.pageTable[ pageId ] !== INVALID_PAGE_SLOT ) continue;

			const key = `${asset.id}:${pageId}`;
			if ( this._inFlight.has( key ) ) continue;
			const prev = this._pendingQueue.get( key );
			if ( ! prev || errorPx > prev.errorPx ) {

				this._pendingQueue.set( key, { key, asset, pageId, errorPx } );
				queued ++;

			}

		}

		this._lastReadbackRawCount = count;
		this._notifyActivity( 'readback', frameIndex, count );
		return queued;

	}

	/**
	 * Evicts the least-recently-used non-root streaming page when the pool is full.
	 * @param {number} currentFrame - Monotonic renderer frame counter.
	 * @returns {boolean} True when a page was evicted and retired.
	 */
	_evictOneLru( currentFrame ) {

		let victim = null;
		for ( const entry of this._residentLru.values() ) {

			// Protect pages used in the current or previous frame from thrashing.
			if ( entry.lastUsedFrame >= currentFrame - 1 ) continue;
			if ( ! victim || entry.lastUsedFrame < victim.lastUsedFrame ) {

				victim = entry;

			}

		}

		if ( ! victim ) return false;
		this._residentLru.delete( victim.key );
		if ( victim.asset.evictPage( victim.pageId, currentFrame ) ) {

			this.stats.evictedPages ++;
			return true;

		}

		return false;

	}

	_allocateSlotWithEviction( pageKey, currentFrame ) {

		let slot = this.pagePool.allocateSlot( pageKey );
		if ( slot !== INVALID_PAGE_SLOT ) return slot;
		// Attempt LRU eviction; note evicted slots enter 2-frame cooldown, so immediate reuse
		// only occurs if reclaimed slots are ready on a subsequent frame.
		this._evictOneLru( currentFrame );
		this.pagePool.reclaimRetired( currentFrame );
		slot = this.pagePool.allocateSlot( pageKey );
		return slot;

	}

	/**
	 * Processes highest-priority pending page requests up to the per-frame and concurrency budgets.
	 * @param {number} currentFrame - Monotonic renderer frame counter.
	 * @returns {number} Number of page transfers initiated this tick.
	 */
	processPending( currentFrame ) {

		this._currentFrame = currentFrame;
		this.pagePool.reclaimRetired( currentFrame );
		if ( this._pendingQueue.size === 0 ) return 0;

		const sorted = Array.from( this._pendingQueue.values() ).sort( ( a, b ) => b.errorPx - a.errorPx );
		let started = 0;

		for ( const req of sorted ) {

			if ( started >= this.maxPagesPerFrame ) break;
			if ( this._inFlight.size >= this.maxConcurrentFetches ) break;
			if ( req.asset.pageTable[ req.pageId ] !== INVALID_PAGE_SLOT ) {

				this._pendingQueue.delete( req.key );
				continue;

			}

			const slot = this._allocateSlotWithEviction( req.key, currentFrame );
			if ( slot === INVALID_PAGE_SLOT ) {

				// Trigger proactive LRU eviction so slots become reclaimable in 2 frames.
				this._evictOneLru( currentFrame );
				break;

			}

			this._pendingQueue.delete( req.key );
			this._startTransfer( req, slot, currentFrame );
			started ++;

		}

		return started;

	}

	_startTransfer( req, slot, currentFrame ) {

		const { key, asset, pageId } = req;
		const dirEntry = asset.pageDirectory[ pageId ];
		const loc = this.pagePool.resolveSlotLocation( slot );
		if ( ! dirEntry || ! loc ) return;

		// Fast path 1: Local/native DirectStorage 1.2 DMA directly into Chunked Page Pool.
		const canDirect = this._directLoader !== null &&
			isDirectStorageUri( asset.sourceUri ) &&
			! asset.fetchRange;

		if ( canDirect ) {

			try {

				this._directLoader.loadAssetToBuffer( asset.sourceUri, loc.buffer, {
					fileOffset: dirEntry.fileOffset,
					byteSize: dirEntry.compressedSize,
					uncompressedSize: dirEntry.uncompressedSize,
					compression: dirEntry.compressionCodec === CvgCompressionCodec.GDEFLATE ? 'gdeflate' : 'none',
					bufferOffset: loc.byteOffset,
				} );
				this._commitResidentPage( asset, pageId, key, slot, currentFrame );
				this.stats.directStorageTransfers ++;
				return;

			} catch {

				this.stats.failedTransfers ++;
				this.pagePool.retireSlot( key, currentFrame );
				return;

			}

		}

		// Fast path 2: Async HTTP Range or custom VFS byte-range fetch + upload.
		this._inFlight.add( key );
		const fetchPromise = asset.fetchRange
			? asset.fetchRange( dirEntry.fileOffset, dirEntry.compressedSize )
			: isHttpFetchableUri( asset.sourceUri )
				? fetchHttpRange( asset.sourceUri, dirEntry.fileOffset, dirEntry.compressedSize )
				: Promise.reject( new Error( `No streaming transport available for asset ${asset.id} page ${pageId}` ) );

		Promise.resolve( fetchPromise ).then( async ( rawBytes ) => {

			let pageBytes = rawBytes;
			if ( dirEntry.compressionCodec === CvgCompressionCodec.GDEFLATE ) {

				const decoder = asset.decompressGDeflate || this.decompressGDeflate;
				if ( ! decoder ) {

					throw new Error( 'GDeflate page fetched over HTTP/VFS requires a decompressGDeflate decoder' );

				}

				pageBytes = await decoder( rawBytes, dirEntry.uncompressedSize );

			}

			if ( ! this.pagePool.uploadPageBytes( slot, pageBytes ) ) {

				throw new Error( `Failed uploading streamed page ${pageId}` );

			}

			this._inFlight.delete( key );
			this._commitResidentPage( asset, pageId, key, slot, this._currentFrame );
			this.stats.httpRangeTransfers ++;

		} ).catch( () => {

			this.stats.failedTransfers ++;
			this.pagePool.retireSlot( key, this._currentFrame );

		} ).finally( () => {

			this._inFlight.delete( key );

		} );

	}

	_commitResidentPage( asset, pageId, key, slot, frame ) {

		asset.setPageResident( pageId, slot );
		if ( ! asset.isRootPage( pageId ) ) {

			this._residentLru.set( key, { key, asset, pageId, packedSlot: slot, lastUsedFrame: frame } );

		}

		this.stats.streamedPages ++;
		this._notifyActivity( 'commit', frame, 0 );

	}

	_notifyActivity( kind, frameIndex, rawRequestCount ) {

		if ( ! this._onActivity ) return;
		this._onActivity( {
			kind,
			frameIndex,
			rawRequestCount,
			stats: this.getStats(),
		} );

	}

	/**
	 * Returns current streaming health and cache utilization metrics.
	 * @returns {import('./PageStreamingManager.d.ts').PageStreamingStats} Streaming telemetry snapshot.
	 */
	getStats() {

		return {
			...this.stats,
			residentStreamingPages: this._residentLru.size,
			pendingRequests: this._pendingQueue.size,
			inFlightFetches: this._inFlight.size,
			activeReadbacks: this._activeReadbacks,
			lastReadbackRequestCount: this._lastReadbackRawCount,
		};

	}

	/**
	 * Releases GPU feedback buffers and clears streaming queues.
	 * @returns {void}
	 */
	dispose() {

		if ( this.pageSeenBuffer ) this.device.destroy( this.pageSeenBuffer );
		if ( this.pageRequestBuffer ) this.device.destroy( this.pageRequestBuffer );
		this.pageSeenBuffer = this.pageRequestBuffer = null;
		this._assets.clear();
		this._residentLru.clear();
		this._pendingQueue.clear();
		this._inFlight.clear();

	}

}
