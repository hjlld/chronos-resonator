import { requestNativeDevice } from '@casimir-gpu/gpu';
import { OfflineExportUi } from './OfflineExportUi.mjs';
import {
	DEFAULT_CODEC, DEFAULT_FPS, DEFAULT_WARMUP_FRAMES, audioLeasesReady,
	copyProjection, emptyStats, ensureRecordResolution, framesExecuted,
	gpuErrorSequence, nonNegativeInteger, normalizeAudioTracks, normalizeCodec,
	normalizeExportFileName, nowMs, pollExporter, positiveInteger, positiveNumber,
	pumpDevice, recorderReady, refreshRecorderStats, throwOnNewGpuError,
	waitForNativeFrame,
} from './OfflineExportValidation.mjs';

/**
		* Deterministic hardware-video exporter. Every recorded pixel stays in a
		* native GPU texture from NativeRenderer.getRecordTarget() to NVENC.
		*/
export class OfflineExporter {

	/**
		* Creates a recording session.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter>[0]} renderer - Native renderer with a recordable color target.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter>[1]} scene - Scene to render.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter>[2]} camera - Active camera.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter>[3]} [options] - Dimensions, frame rate, codec, bitrate, destination, warmup, audio, and callbacks.
		* @throws {TypeError} When required objects or numeric options are invalid.
		*/
	constructor( renderer, scene, camera, options = {} ) {

		if ( ! renderer || typeof renderer.render !== 'function' ) {

			throw new TypeError( 'OfflineExporter requires a renderer' );

		}

		if ( ! scene || ! camera ) {

			throw new TypeError( 'OfflineExporter requires a scene and camera' );

		}

		this.renderer = renderer;
		this.scene = scene;
		this.camera = camera;
		this.width = positiveInteger( options.width, 1920, 'width' );
		this.height = positiveInteger( options.height, 1080, 'height' );
		if ( ( this.width & 1 ) || ( this.height & 1 ) ) {

			throw new TypeError( 'NVENC export dimensions must be even' );

		}

		this.fps = positiveInteger( options.fps, DEFAULT_FPS, 'fps' );
		this.codec = normalizeCodec( options.codec ?? DEFAULT_CODEC );
		this.bitrateMbps = positiveNumber( options.bitrateMbps,
			this.width * this.height >= 3840 * 2160 ? 60 : 24, 'bitrateMbps' );
		this.fileName = normalizeExportFileName( options );
		this.outputPath = this.fileName;
		this.warmupFrames = nonNegativeInteger(
			options.warmupFrames, DEFAULT_WARMUP_FRAMES, 'warmupFrames',
		);
		this.audioTracks = normalizeAudioTracks(
			options.audioTracks ?? ( options.audioTrack ? [ options.audioTrack ] : [] ),
		);
		this.audioTrackCount = 0;
		this.physicsWorld = options.physicsWorld ?? null;
		this.onStep = typeof options.onStep === 'function' ? options.onStep : null;
		this._gpu = options.gpu ?? options.device ?? renderer.device ??
		requestNativeDevice( { canvas: renderer.domElement } );
		this._ui = new OfflineExportUi( {
			title: options.overlayTitle,
			showOverlay: options.showProgressOverlay,
			pauseAnimationFrames: options.pausePageRaf,
		} );
		this._recorder = null;
		this._recorderStats = Object.freeze( { ...emptyStats(), fileName: this.fileName } );
		this._savedState = null;
		this._started = false;
		this._finished = false;
		this._cancelled = false;
		this._disposed = false;
		this._finishing = null;
		this.frameIndex = 0;
		this.timeSec = 0;
		this.recordedFrames = 0;
		this.elapsedWallMs = 0;
		this.effectiveExportFps = 0;
		this._rangeStart = 0;

	}

	/**
		* Whether renderer and recorder use native GPU execution.
		* @type {boolean}
		*/
	get isNative() {

		return this.renderer?.isNative === true && this._gpu?.isNative === true;

	}

	/**
		* Snapshot of hardware recorder statistics.
		* @type {import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter["recorderStats"]}
		*/
	get recorderStats() {

		return Object.freeze( { ...this._recorderStats } );

	}

	/**
		* Whether export was cancelled.
		* @type {boolean}
		*/
	get cancelled() {

		return this._cancelled;

	}

	/**
		* Number of page animation callbacks held while recording.
		* @type {number}
		*/
	get rafCallbacksSuppressed() {

		return this._ui.rafCallbacksSuppressed;

	}

	_assertLive() {

		if ( this._disposed ) throw new Error( 'OfflineExporter has been disposed' );

	}

	_assertNative() {

		if ( ! this.isNative ) {

			throw new Error( 'OfflineExporter requires a native GPU renderer and device' );

		}

	}

	_captureState() {

		this._savedState = {
			width: this.renderer.width,
			height: this.renderer.height,
			pixelRatio: Number( this.renderer.getPixelRatio?.() ??
			this.renderer.pixelRatio ?? 1 ),
			renderScale: Number( this.renderer.renderScale ?? 1 ),
			aspect: this.camera && 'aspect' in this.camera
				? this.camera.aspect : undefined,
			projection: copyProjection( this.camera ),
		};

	}

	_configureState() {

		this.renderer.setPixelRatio?.( 1, false );
		this.renderer.setSize( this.width, this.height, false );
		ensureRecordResolution( this.renderer );
		if ( this.camera && 'aspect' in this.camera ) {

			this.camera.aspect = this.width / this.height;

		}

		this.camera.updateProjectionMatrix?.();

	}

	_restoreState() {

		const saved = this._savedState;
		if ( ! saved ) return;
		this.renderer.setPixelRatio?.( saved.pixelRatio, false );
		this.renderer.setSize( saved.width, saved.height, false );
		if ( typeof this.renderer.setRenderScale === 'function' &&
			Number( this.renderer.renderScale ) !== saved.renderScale ) {

			this.renderer.setRenderScale( saved.renderScale );

		}

		if ( this.camera && 'aspect' in this.camera ) {

			this.camera.aspect = saved.aspect;

		}

		this.camera.updateProjectionMatrix?.();
		const elements = this.camera.projectionMatrix?.elements;
		if ( saved.projection && elements &&
			saved.projection.length === elements.length ) {

			for ( let index = 0; index < elements.length; index ++ ) {

				elements[ index ] = saved.projection[ index ];

			}

		}

		this._savedState = null;

	}

	_endUiAndRestore() {

		try {

			this._ui.close();

		} finally {

			this._restoreState();

		}

	}

	_destroyRecorder() {

		try {

			this._recorder?.destroy?.();

		} catch {
			// Cleanup follows the authoritative recorder error.
		}

		this._recorder = null;
		this.audioTrackCount = 0;

	}

	_framesExecuted() {

		return framesExecuted( this._gpu );

	}
	_pumpHardwareFrame() {

		if ( ! this._disposed ) this.renderer.render( this.scene, this.camera, 0 );

	}
	_renderExportFrame( deltaSeconds = 0 ) {

		return this.renderer.render( this.scene, this.camera, deltaSeconds );

	}
	/**
		* Initializes the hardware encoder, audio leases, and warmup frames.
		* @returns {Promise<this>} Started exporter.
		* @throws {Error} When initialization or capability checks fail.
		*/
	async start() {

		this._assertLive();
		if ( this._started ) return this;
		if ( this._cancelled ) throw new Error( 'OfflineExporter was cancelled' );
		this._assertNative();
		this._ui.open( 'Preparing hardware encoder' );
		try {

			this._captureState();
			this._configureState();
			if ( typeof this.renderer.ready === 'function' ) {

				await this.renderer.ready( this.scene );

			}

			if ( this._cancelled ) return this;
			const target = this.renderer.getRecordTarget?.();
			if ( ! target?.handle ) {

				throw new Error( 'Renderer getRecordTarget() did not return a GPU texture' );

			}

			const errorBeforeCreate = gpuErrorSequence( this._gpu );
			this._recorder = this._gpu.createHardwareRecorder( {
				width: this.width, height: this.height, fps: this.fps,
				codec: this.codec, hdr10Bit: this.codec === 'hevc-10bit',
				bitrateMbps: this.bitrateMbps, fileName: this.fileName,
			} );
			if ( ! this._recorder?.handle ) {

				throwOnNewGpuError( this._gpu, errorBeforeCreate, 'Hardware recorder creation' );
				throw new Error( 'Hardware recorder creation failed: ' +
			( this._gpu.getLastError?.()?.message || 'no recorder handle' ) );

			}

			await pollExporter( this, () => {

				throwOnNewGpuError( this._gpu, errorBeforeCreate,
					'Hardware recorder initialization' );
				const stats = this._recorder?.getStats?.() ?? this._recorderStats;
				this._recorderStats = Object.freeze( { ...stats, fileName: this.fileName } );
				return recorderReady( stats );

			}, 'Hardware recorder initialization' );
			if ( this.audioTracks.length ) {

				const errorBeforeAudio = gpuErrorSequence( this._gpu );
				for ( const track of this.audioTracks ) {

					if ( ! this._gpu.addRecorderAudioTrack( this._recorder, track ) ) {

						throwOnNewGpuError( this._gpu, errorBeforeAudio, 'Audio track lease' );
						throw new Error( 'Hardware recorder rejected an audio track: ' +
				( this._gpu.getLastError?.()?.message || track.assetUri ) );

					}

					this.audioTrackCount ++;

				}

				await pollExporter( this, () => {

					throwOnNewGpuError( this._gpu, errorBeforeAudio, 'Audio track lease' );
					const stats = this._recorder?.getStats?.() ?? this._recorderStats;
					this._recorderStats = Object.freeze( { ...stats, fileName: this.fileName } );
					return audioLeasesReady( this, stats );

				}, 'Hardware recorder audio registration' );

			}

			const primeFrames = this._framesExecuted();
			this._renderExportFrame( 0 );
			await waitForNativeFrame( this._gpu, primeFrames, 'Export priming frame' );
			this.frameIndex = - this.warmupFrames;
			this.timeSec = 0;
			for ( let warmup = 0; warmup < this.warmupFrames; warmup ++ ) {

				this._ui.update( { message: 'Warming up',
					current: warmup, total: this.warmupFrames, elapsedMs: 0 } );
				const previous = this._framesExecuted();
				this.onStep?.( { frameIndex: this.frameIndex, timeSec: 0,
					dt: 1 / this.fps, isWarmup: true } );
				this._renderExportFrame( 0 );
				await waitForNativeFrame( this._gpu, previous, `Warmup frame ${warmup}` );
				this.frameIndex ++;
				if ( this._cancelled ) return this;

			}

			this.frameIndex = 0;
			this.timeSec = 0;
			this._started = true;
			this._rangeStart = nowMs();
			this._ui.update( { message: 'Rendering 0 / 0', current: 0, total: 0 } );
			return this;

		} catch ( error ) {

			this._destroyRecorder();
			this._finished = true;
			try {

				this._endUiAndRestore();

			} catch { /* preserve primary error */ }

			throw error;

		}

	}

	/**
		* Renders and records one frame at the exporter frame rate.
		* @param {number} [dt] - Positive time increment.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter["stepFrame"]>} Recorded frame index, time, and count.
		* @throws {Error} When the session is not ready or recording fails.
		* @throws {TypeError} When dt is invalid.
		*/
	stepFrame( dt = 1 / this.fps ) {

		this._assertLive();
		if ( ! this._started ) throw new Error( 'Call start() before stepFrame()' );
		if ( this._finished ) throw new Error( 'Cannot step a finished exporter' );
		if ( this._cancelled ) throw new Error( 'OfflineExporter was cancelled' );
		if ( ! Number.isFinite( Number( dt ) ) || Number( dt ) <= 0 ) {

			throw new TypeError( 'dt must be a positive finite number' );

		}

		const fixedDt = 1 / this.fps;
		this.timeSec = this.frameIndex / this.fps;
		this.onStep?.( { frameIndex: this.frameIndex, timeSec: this.timeSec,
			dt: fixedDt, isWarmup: false } );
		this.renderer.setSimulationTime?.( this.timeSec );
		this.physicsWorld?.step( fixedDt );
		this.physicsWorld?.syncTransforms?.();
		this._renderExportFrame( fixedDt );
		const target = this.renderer.getRecordTarget?.();
		if ( ! target?.handle ) throw new Error( 'Renderer record target is unavailable' );
		if ( ! this._gpu.recordTexture( this._recorder, target, this.frameIndex ) ) {

			throw new Error( `NVENC frame ${this.frameIndex} submission failed: ` +
			( this._gpu.getLastError?.()?.message || 'recordTexture rejected' ) );

		}

		const step = Object.freeze( {
			frameIndex: this.frameIndex, timeSec: this.timeSec,
			dt: fixedDt, recordedFrames: ++ this.recordedFrames,
		} );
		this.frameIndex ++;
		this.timeSec = this.frameIndex / this.fps;
		return step;

	}

	async _completeFinish() {

		let failure = null;
		try {

			this._assertLive();
			if ( this._cancelled ) throw new Error( 'OfflineExporter was cancelled' );
			if ( ! this._recorder ) throw new Error( 'No active hardware recorder' );
			const errorBeforeDrain = gpuErrorSequence( this._gpu );
			if ( this.recordedFrames > 0 ) {

				const beforeDrainFrame = this._framesExecuted();
				this._renderExportFrame( 0 );
				await waitForNativeFrame( this._gpu, beforeDrainFrame, 'Recorder frame drain' );
				throwOnNewGpuError( this._gpu, errorBeforeDrain, 'Recorder frame drain' );

			}

			let stats = await refreshRecorderStats( this );
			if ( Number( stats.encodedFrames || 0 ) < this.recordedFrames ) {

				await pollExporter( this, async () => {

					throwOnNewGpuError( this._gpu, errorBeforeDrain, 'Recorder frame drain' );
					stats = await refreshRecorderStats( this );
					return Number( stats.encodedFrames || 0 ) >= this.recordedFrames;

				}, 'Recorder frame drain' );

			}

			const beforeFinishFrame = this._framesExecuted();
			const errorBeforeFinish = gpuErrorSequence( this._gpu );
			if ( ! this._gpu.finishHardwareRecorder( this._recorder ) ) {

				throwOnNewGpuError( this._gpu, errorBeforeFinish, 'Hardware recorder finalize' );
				throw new Error( 'Hardware recorder finish request was rejected' );

			}

			this._renderExportFrame( 0 );
			await waitForNativeFrame( this._gpu, beforeFinishFrame, 'Recorder finalize frame' );
			throwOnNewGpuError( this._gpu, errorBeforeFinish, 'Hardware recorder finalize' );
			stats = await refreshRecorderStats( this );
			const gpuError = this._gpu.getLastError?.() ?? { seq: 0 };
			if ( Number( stats.encodedFrames || 0 ) < this.recordedFrames ||
			! recorderReady( stats ) ) {

				throw new Error( `Hardware recorder did not encode every frame (${
					stats.encodedFrames}/${this.recordedFrames})` );

			}

			if ( stats.zeroCopyInput !== true ) {

				throw new Error( 'Hardware recorder did not confirm zero-copy input' );

			}

			if ( stats.cpuPixelReadback !== false ) {

				throw new Error( 'Hardware recorder did not confirm zero-copy pixel input' );

			}

			if ( stats.droppedFrames !== 0 ) {

				throw new Error( `Hardware recorder dropped ${stats.droppedFrames} frames` );

			}

			if ( Number( gpuError.seq || 0 ) > errorBeforeFinish ) {

				throw new Error( 'GPU error during export: ' + gpuError.message );

			}

			const browserDownloadRequested =
				typeof window !== 'undefined' &&
				typeof globalThis.casimir?.downloadExport === 'function' &&
				globalThis.casimir.downloadExport( this.fileName ) === true;
			return {
				...stats, fileName: this.fileName, gpuError,
				browserDownloadRequested,
			};

		} catch ( error ) {

			failure = error;
			throw error;

		} finally {

			this._finished = true;
			if ( ! this._started ) this._finished = true;
			try {

				this._endUiAndRestore();

			} catch ( error ) {

				if ( ! failure ) throw error;

			}

		}

	}

	/**
		* Drains, finalizes, and verifies the encoded output.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter["finish"]>} Final recorder statistics.
		* @throws {Error} When encoding is incomplete or invalid.
		*/
	async finish() {

		this._assertLive();
		if ( this._finished ) return { ...this._recorderStats };
		if ( this._finishing ) return this._finishing;
		this._finishing = this._completeFinish();
		try {

			return await this._finishing;

		} finally {

			this._finishing = null;

		}

	}

	/**
		* Records a requested number of frames and finalizes the video.
		* @param {Parameters<import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter["renderRange"]>[0]} [options] - Frame count, duration, and progress callback.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/exporters/OfflineExporter').OfflineExporter["renderRange"]>} Export result and statistics.
		* @throws {Error} When recording or finalization fails.
		*/
	async renderRange( options = {} ) {

		this._assertLive();
		const hasFrames = options.frames != null || options.totalFrames != null;
		const requestedFrames = Math.max( 1, Math.ceil(
			Number( options.durationSec ?? 0 ) * this.fps,
		) );
		const totalFrames = positiveInteger(
			options.frames ?? options.totalFrames,
			hasFrames ? 1 : Math.max( 1, requestedFrames ), 'frames',
		);
		const onProgress = typeof options.onProgress === 'function'
			? options.onProgress : null;
		if ( ! this._started ) await this.start();
		this._rangeStart = nowMs();
		let completed = 0;
		try {

			for ( ; completed < totalFrames; completed ++ ) {

				if ( this._cancelled ) return this._result( totalFrames, 0 );
				const previous = this._framesExecuted();
				const step = this.stepFrame();
				await waitForNativeFrame( this._gpu, previous,
					`Offline frame ${step.frameIndex}` );
				this.elapsedWallMs = Math.max( 0, nowMs() - this._rangeStart );
				this._ui.update( { message: `Rendering ${completed + 1} / ${totalFrames}`,
					current: completed + 1, total: totalFrames,
					elapsedMs: this.elapsedWallMs } );
				onProgress?.( { completedFrames: completed + 1, totalFrames,
					frameIndex: step.frameIndex } );
				await Promise.resolve();

			}

			this._ui.update( { message: 'Finalizing MP4', indeterminate: true,
				elapsedMs: nowMs() - this._rangeStart } );
			const stats = await this.finish();
			this.elapsedWallMs = Math.max( 0, nowMs() - this._rangeStart );
			this.effectiveExportFps = this.elapsedWallMs > 0
				? completed / ( this.elapsedWallMs / 1000 ) : 0;
			return this._result( totalFrames, stats );

		} catch ( error ) {

			if ( this._cancelled ) return this._result( totalFrames, 0 );
			this._destroyRecorder();
			this._finished = true;
			try {

				this._endUiAndRestore();

			} catch { /* preserve primary error */ }

			throw error;

		}

	}

	_result( totalFrames, stats = this._recorderStats ) {

		const snapshot = { ...stats };
		delete snapshot.gpuError;
		return Object.freeze( {
			...snapshot,
			fileName: this.fileName, outputPath: this.outputPath,
			width: this.width, height: this.height,
			fps: this.fps, codec: this.codec, totalFrames,
			warmupFrames: this.warmupFrames, recordedFrames: this.recordedFrames,
			audioTrackCount: this.audioTrackCount,
			elapsedWallMs: this.elapsedWallMs,
			effectiveExportFps: this.effectiveExportFps,
			rafCallbacksSuppressed: this.rafCallbacksSuppressed,
			overlayShown: this._ui.overlayShown, cancelled: this._cancelled,
			recorderStats: snapshot,
			...( stats.gpuError ? { gpuError: stats.gpuError } : {} ),
		} );

	}

	/**
		* Cancels recording and restores renderer and UI state.
		* @returns {Promise<void>} Promise resolved after cleanup.
		*/
	async cancel() {

		if ( this._finished || this._cancelled ) return;
		if ( this._finishing ) {

			try {

				await this._finishing;

			} catch { /* cancellation remains authoritative */ }

			return;

		}

		this._cancelled = true;
		try {

			this._destroyRecorder();

		} finally {

			this._finished = true;
			this._endUiAndRestore();

		}

	}

	/**
		* Finishes an active export when possible, then releases recorder and overlay state.
		* @returns {Promise<void>} Promise resolved after cleanup.
		*/
	async dispose() {

		if ( this._disposed ) return;
		let failure = null;
		try {

			if ( this._started && ! this._finished && ! this._cancelled ) {

				await this.finish();

			}

		} catch ( error ) {

			failure = error;
			this._destroyRecorder();

		} finally {

			this._destroyRecorder();
			this._ui.close();
			try {

				this._restoreState();

			} catch ( error ) {

				if ( ! failure ) failure = error;

			}

			this._started = false;
			this._disposed = true;

		}

		if ( failure ) throw failure;

	}

}

export default OfflineExporter;
