const DEFAULT_STABLE_READBACKS = 3;

function nowMs() {

	return typeof performance !== 'undefined' && typeof performance.now === 'function'
		? performance.now()
		: Date.now();

}

function invokeListener( listener, payload ) {

	if ( typeof listener !== 'function' ) return;
	try {

		listener( payload );

	} catch ( error ) {

		queueMicrotask( () => {

			throw error;

		} );

	}

}

function createAbortError( message ) {

	const error = new Error( message );
	error.name = 'AbortError';
	return error;

}

/**
 * Tracks Virtual Geometry first-paint and LOD streaming convergence milestones,
 * supporting both option-based callbacks and Promise-based waiters.
 */
export class VirtualGeometryLifecycle {

	/**
	 * Creates a lifecycle tracker for a VirtualGeometryPass.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleOptions} [options] - Initial callbacks and convergence thresholds.
	 */
	constructor( options = {} ) {

		this.detailStableReadbacks = Math.max(
			1, Math.trunc( Number( options.detailStableReadbacks ) || DEFAULT_STABLE_READBACKS ),
		);
		this.onFirstPaint = typeof options.onFirstPaint === 'function' ? options.onFirstPaint : null;
		this.onStreamingProgress = typeof options.onStreamingProgress === 'function' ? options.onStreamingProgress : null;
		this.onDetailReady = typeof options.onDetailReady === 'function' ? options.onDetailReady : null;

		this._createdAtMs = nowMs();
		this._firstPaintAtMs = null;
		this._phase = 'idle';
		this._hasFirstPaint = false;
		this._hasCompletedInitialDetail = false;
		this._hasStreamingAssets = false;
		this._frame = 0;
		this._meshCount = 0;
		this._rootPages = 0;
		this._residentStreamingPages = 0;
		this._totalStreamingPages = 0;
		this._pendingRequests = 0;
		this._inFlightFetches = 0;
		this._lastReadbackRequestCount = 0;
		this._readbacksCompleted = 0;
		this._consecutiveIdleReadbacks = 0;
		this._lastCommitFrame = - 1;
		this._lastProgressKey = '';
		this._disposed = false;

		this._listeners = {
			firstPaint: new Set(),
			streamingProgress: new Set(),
			detailReady: new Set(),
		};
		this._firstPaintWaiters = new Set();
		this._detailWaiters = new Set();

	}

	/**
	 * Returns an immutable snapshot of the current lifecycle state.
	 * @returns {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleEvent} Current lifecycle snapshot.
	 */
	getState() {

		return this._buildEvent( this._phase === 'ready' ? 'detailReady' : ( this._hasFirstPaint ? 'streamingProgress' : 'firstPaint' ) );

	}

	/**
	 * Subscribes a listener to 'firstPaint', 'streamingProgress', or 'detailReady'.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleEventType} eventType - Lifecycle event name.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleCallback} listener - Callback invoked with lifecycle telemetry.
	 * @returns {() => void} Unsubscribe function.
	 */
	on( eventType, listener ) {

		const bucket = this._listeners[ eventType ];
		if ( ! bucket ) throw new RangeError( `Unknown VirtualGeometry lifecycle event: ${eventType}` );
		if ( typeof listener !== 'function' ) throw new TypeError( 'Lifecycle listener must be a function' );
		bucket.add( listener );
		return () => {

			bucket.delete( listener );

		};

	}

	/**
	 * Resolves when the first Virtual Geometry frame (root LOD) has been recorded.
	 * Resolves immediately if firstPaint has already occurred.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryWaitOptions} [options] - Optional timeout and AbortSignal.
	 * @returns {Promise<import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleEvent>} First-paint lifecycle event.
	 */
	whenFirstPaint( options = {} ) {

		if ( this._disposed ) {

			return Promise.reject( new Error( 'VirtualGeometryPass has been disposed' ) );

		}

		if ( this._hasFirstPaint ) {

			return Promise.resolve( this._buildEvent( 'firstPaint' ) );

		}

		return this._createWaiter( this._firstPaintWaiters, {
			timeoutMs: options.timeoutMs,
			signal: options.signal,
			timeoutLabel: 'Timed out waiting for VirtualGeometry firstPaint',
		} );

	}

	/**
	 * Resolves when LOD streaming has converged for the active camera view.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryDetailWaitOptions} [options] - Convergence threshold, timeout, and abort options.
	 * @returns {Promise<import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryLifecycleEvent>} Detail-ready lifecycle event.
	 */
	whenDetailReady( options = {} ) {

		if ( this._disposed ) {

			return Promise.reject( new Error( 'VirtualGeometryPass has been disposed' ) );

		}

		const stableReadbacks = Math.max(
			1, Math.trunc( Number( options.stableReadbacks ) || this.detailStableReadbacks ),
		);
		const waitForNextCycle = options.waitForNextCycle === true;
		if ( waitForNextCycle && this._hasFirstPaint && this._hasStreamingAssets ) {

			this.resetDetailState();

		}

		const readyNow = this._hasFirstPaint &&
			this._phase === 'ready' &&
			( ! this._hasStreamingAssets || this._consecutiveIdleReadbacks >= stableReadbacks );

		if ( readyNow && ! waitForNextCycle ) {

			return Promise.resolve( this._buildEvent( 'detailReady', stableReadbacks ) );

		}

		return this._createWaiter( this._detailWaiters, {
			timeoutMs: options.timeoutMs,
			signal: options.signal,
			timeoutLabel: 'Timed out waiting for VirtualGeometry detailReady',
			stableReadbacks,
			minReadbacksCompleted: waitForNextCycle ? this._readbacksCompleted + stableReadbacks : 0,
			minFrame: waitForNextCycle ? this._frame + 1 : 0,
		} );

	}

	/**
	 * Resets convergence counters so subsequent frames re-verify LOD settlement
	 * (useful after programmatic camera teleports or LOD threshold changes).
	 * @returns {void}
	 */
	resetDetailState() {

		this._consecutiveIdleReadbacks = 0;
		this._lastProgressKey = '';
		if ( this._hasFirstPaint ) {

			this._lastCommitFrame = Math.max( this._lastCommitFrame, this._frame );
			if ( this._hasStreamingAssets ) {

				this._phase = 'streaming';

			}

		}

	}

	/**
	 * Records a rendered Virtual Geometry frame and emits firstPaint / resident detailReady.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryFrameRecordInfo} info - Frame summary collected by VirtualGeometryPass.record().
	 * @returns {void}
	 */
	onFrameRecorded( info ) {

		if ( this._disposed ) return;
		const prevStreamingPages = this._totalStreamingPages;
		const hadStreamingAssets = this._hasStreamingAssets;
		this._frame = Math.max( this._frame, Math.trunc( Number( info.frame ) || 0 ) );
		this._meshCount = Math.max( 0, Math.trunc( Number( info.meshCount ) || 0 ) );
		this._rootPages = Math.max( 0, Math.trunc( Number( info.rootPages ) || 0 ) );
		this._totalStreamingPages = Math.max( 0, Math.trunc( Number( info.totalStreamingPages ) || 0 ) );
		this._hasStreamingAssets = info.hasStreamingAssets === true && this._totalStreamingPages > 0;
		if ( info.streamingStats ) this._applyStreamingStats( info.streamingStats );

		if ( ! this._hasFirstPaint ) {

			this._hasFirstPaint = true;
			this._firstPaintAtMs = nowMs();
			this._phase = this._hasStreamingAssets ? 'firstPaint' : 'ready';
			const fpEvent = this._buildEvent( 'firstPaint' );
			this._emit( 'firstPaint', this.onFirstPaint, fpEvent );
			this._resolveWaiters( this._firstPaintWaiters, () => true, () => fpEvent );

			if ( ! this._hasStreamingAssets ) {

				const readyEvent = this._buildEvent( 'detailReady' );
				this._emit( 'detailReady', this.onDetailReady, readyEvent );
				this._hasCompletedInitialDetail = true;
				this._resolveWaiters( this._detailWaiters, () => true, () => readyEvent );

			}

			return;

		}

		if ( this._hasStreamingAssets && ( ! hadStreamingAssets || this._totalStreamingPages > prevStreamingPages ) ) {

			this._lastCommitFrame = Math.max( this._lastCommitFrame, this._frame - 1 );
			this._consecutiveIdleReadbacks = 0;
			this._phase = 'streaming';
			this._emitProgressIfChanged();
			return;

		}

		if ( ! this._hasStreamingAssets ) {

			this._phase = 'ready';
			this._resolveWaiters(
				this._detailWaiters,
				( waiter ) => this._frame >= waiter.minFrame,
				( waiter ) => this._buildEvent( 'detailReady', waiter.stableReadbacks ),
			);

		}

	}

	/**
	 * Ingests asynchronous PageStreamingManager readback or page-commit activity.
	 * @param {import('./VirtualGeometryLifecycle.d.ts').VirtualGeometryStreamingActivity} activity - Streaming state transition notification.
	 * @returns {void}
	 */
	onStreamingActivity( activity ) {

		if ( this._disposed || ! activity?.stats ) return;
		this._applyStreamingStats( activity.stats );

		if ( activity.kind === 'commit' ) {

			this._lastCommitFrame = Math.max( this._lastCommitFrame, Math.trunc( Number( activity.frameIndex ) || this._frame ) );
			this._consecutiveIdleReadbacks = 0;
			if ( this._hasFirstPaint ) {

				this._phase = 'streaming';
				this._emitProgressIfChanged();

			}

			return;

		}

		if ( activity.kind === 'readback' ) {

			const rawRequests = Math.max( 0, Math.trunc( Number( activity.rawRequestCount ) || 0 ) );
			const capturedFrame = Math.trunc( Number( activity.frameIndex ) || 0 );
			this._lastReadbackRequestCount = rawRequests;

			const idleNow = rawRequests === 0 &&
				this._pendingRequests === 0 &&
				this._inFlightFetches === 0 &&
				( this._lastCommitFrame < 0 || capturedFrame > this._lastCommitFrame );

			if ( idleNow ) {

				this._consecutiveIdleReadbacks ++;

			} else {

				this._consecutiveIdleReadbacks = 0;
				if ( this._hasFirstPaint ) this._phase = 'streaming';

			}

			if ( ! this._hasFirstPaint ) return;

			let isInitialCompletion = false;
			if ( this._consecutiveIdleReadbacks >= this.detailStableReadbacks ) {

				const wasReady = this._phase === 'ready';
				this._phase = 'ready';
				this._emitProgressIfChanged();
				if ( ! wasReady ) {

					isInitialCompletion = ! this._hasCompletedInitialDetail;
					const readyEvent = this._buildEvent( 'detailReady', this.detailStableReadbacks, isInitialCompletion );
					this._emit( 'detailReady', this.onDetailReady, readyEvent );
					this._hasCompletedInitialDetail = true;

				}

			} else {

				this._emitProgressIfChanged();

			}

			this._resolveWaiters(
				this._detailWaiters,
				( waiter ) => this._consecutiveIdleReadbacks >= waiter.stableReadbacks &&
					this._readbacksCompleted >= waiter.minReadbacksCompleted,
				( waiter ) => this._buildEvent(
					'detailReady',
					waiter.stableReadbacks,
					isInitialCompletion || ! this._hasCompletedInitialDetail,
					'ready',
				),
			);

		}

	}

	/**
	 * Rejects pending waiters, clears active timers, and removes all listeners.
	 * @returns {void}
	 */
	dispose() {

		if ( this._disposed ) return;
		this._disposed = true;
		const err = new Error( 'VirtualGeometryPass disposed before lifecycle completion' );
		for ( const waiter of Array.from( this._firstPaintWaiters ) ) {

			this._cleanupWaiter( this._firstPaintWaiters, waiter );
			waiter.reject( err );

		}

		for ( const waiter of Array.from( this._detailWaiters ) ) {

			this._cleanupWaiter( this._detailWaiters, waiter );
			waiter.reject( err );

		}

		this._listeners.firstPaint.clear();
		this._listeners.streamingProgress.clear();
		this._listeners.detailReady.clear();
		this.onFirstPaint = this.onStreamingProgress = this.onDetailReady = null;

	}

	_applyStreamingStats( stats ) {

		this._residentStreamingPages = Math.max( 0, Math.trunc( Number( stats.residentStreamingPages ) || 0 ) );
		this._pendingRequests = Math.max( 0, Math.trunc( Number( stats.pendingRequests ) || 0 ) );
		this._inFlightFetches = Math.max( 0, Math.trunc( Number( stats.inFlightFetches ) || 0 ) );
		this._readbacksCompleted = Math.max( 0, Math.trunc( Number( stats.readbacksCompleted ) || 0 ) );

	}

	_computeProgress( requiredStable = this.detailStableReadbacks ) {

		if ( ! this._hasFirstPaint ) return 0;
		if ( ! this._hasStreamingAssets ) return 1;
		if ( this._phase === 'ready' && this._consecutiveIdleReadbacks >= requiredStable ) return 1;
		const remaining = this._pendingRequests + this._inFlightFetches + this._lastReadbackRequestCount;
		if ( remaining === 0 ) {

			return Math.min( 0.99, this._consecutiveIdleReadbacks / Math.max( 1, requiredStable ) );

		}

		const activeTotal = Math.max( 1, this._residentStreamingPages + remaining );
		return Math.min( 0.98, this._residentStreamingPages / activeTotal );

	}

	_buildEvent( type, requiredStable = this.detailStableReadbacks, isInitialOverride = null, phaseOverride = null ) {

		const now = nowMs();
		const phase = phaseOverride || this._phase;
		return {
			type,
			phase,
			isInitial: isInitialOverride === null ? ! this._hasCompletedInitialDetail : Boolean( isInitialOverride ),
			frame: this._frame,
			elapsedMs: Math.max( 0, now - this._createdAtMs ),
			sinceFirstPaintMs: this._firstPaintAtMs === null ? 0 : Math.max( 0, now - this._firstPaintAtMs ),
			meshCount: this._meshCount,
			rootPages: this._rootPages,
			residentStreamingPages: this._residentStreamingPages,
			totalStreamingPages: this._totalStreamingPages,
			pendingRequests: this._pendingRequests,
			inFlightFetches: this._inFlightFetches,
			lastReadbackRequestCount: this._lastReadbackRequestCount,
			readbacksCompleted: this._readbacksCompleted,
			consecutiveIdleReadbacks: this._consecutiveIdleReadbacks,
			requiredStableReadbacks: requiredStable,
			progress: phase === 'ready' ? 1 : this._computeProgress( requiredStable ),
		};

	}

	_emit( eventType, primaryCallback, payload ) {

		invokeListener( primaryCallback, payload );
		for ( const listener of Array.from( this._listeners[ eventType ] ) ) {

			invokeListener( listener, payload );

		}

	}

	_emitProgressIfChanged() {

		const key = `${this._phase}:${this._residentStreamingPages}:${this._pendingRequests}:${this._inFlightFetches}:${this._lastReadbackRequestCount}:${Math.min( this._consecutiveIdleReadbacks, this.detailStableReadbacks )}`;
		if ( key === this._lastProgressKey ) return;
		this._lastProgressKey = key;
		const event = this._buildEvent( 'streamingProgress' );
		this._emit( 'streamingProgress', this.onStreamingProgress, event );

	}

	_createWaiter( set, cfg ) {

		if ( cfg.signal?.aborted ) {

			return Promise.reject( createAbortError( 'VirtualGeometry lifecycle wait aborted' ) );

		}

		return new Promise( ( resolve, reject ) => {

			const waiter = {
				resolve,
				reject,
				stableReadbacks: cfg.stableReadbacks || this.detailStableReadbacks,
				minReadbacksCompleted: cfg.minReadbacksCompleted || 0,
				minFrame: cfg.minFrame || 0,
				timer: null,
				signal: cfg.signal || null,
				onAbort: null,
			};

			if ( Number.isFinite( cfg.timeoutMs ) && cfg.timeoutMs > 0 ) {

				waiter.timer = setTimeout( () => {

					this._cleanupWaiter( set, waiter );
					reject( new Error( cfg.timeoutLabel ) );

				}, cfg.timeoutMs );

			}

			if ( cfg.signal ) {

				waiter.onAbort = () => {

					this._cleanupWaiter( set, waiter );
					reject( createAbortError( 'VirtualGeometry lifecycle wait aborted' ) );

				};

				cfg.signal.addEventListener( 'abort', waiter.onAbort, { once: true } );

			}

			set.add( waiter );

		} );

	}

	_cleanupWaiter( set, waiter ) {

		set.delete( waiter );
		if ( waiter.timer !== null ) {

			clearTimeout( waiter.timer );
			waiter.timer = null;

		}

		if ( waiter.signal && waiter.onAbort ) {

			waiter.signal.removeEventListener( 'abort', waiter.onAbort );
			waiter.onAbort = null;

		}

	}

	_resolveWaiters( set, predicate, buildPayload ) {

		for ( const waiter of Array.from( set ) ) {

			if ( ! predicate( waiter ) ) continue;
			this._cleanupWaiter( set, waiter );
			waiter.resolve( buildPayload( waiter ) );

		}

	}

}
