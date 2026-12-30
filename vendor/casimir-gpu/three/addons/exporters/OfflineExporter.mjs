import { requestNativeDevice } from '@casimir-gpu/gpu';
import { OfflineExportUi } from './OfflineExportUi.mjs';
import { installOfflineExporterLifecycle } from '../../src/exporters/OfflineExporterLifecycle.mjs';
import {
	DEFAULT_CODEC, DEFAULT_FPS, DEFAULT_WARMUP_FRAMES, audioLeasesReady,
	copyProjection, emptyStats, ensureRecordResolution, framesExecuted,
	gpuErrorSequence, nonNegativeInteger, normalizeAudioTracks, normalizeCodec,
	normalizeExportFileName, nowMs, pollExporter, positiveInteger, positiveNumber,
	recorderReady, throwOnNewGpuError, waitForNativeFrame,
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

		this.renderFrame = typeof options.renderFrame === 'function' ? options.renderFrame : null;
		this.recordTargetOption = options.recordTarget ?? null;
		this.hdrTransfer = options.hdrTransfer === 'pq' ? 'pq' : ( options.hdrTransfer === 'sdr' ? 'sdr' : undefined );
		if ( ! this.renderFrame && ( ! renderer || typeof renderer.render !== 'function' ) ) {

			throw new TypeError( 'OfflineExporter requires a renderer' );

		}

		if ( ! this.renderFrame && ( ! scene || ! camera ) ) {

			throw new TypeError( 'OfflineExporter requires a scene and camera' );

		}

		this.renderer = renderer || null;
		this.scene = scene || null;
		this.camera = camera || null;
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
		this._gpu = options.gpu ?? options.device ?? renderer?.device ??
		requestNativeDevice( { canvas: renderer?.domElement } );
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

		return ( this.renderFrame ? true : this.renderer?.isNative === true ) && this._gpu?.isNative === true;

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

		if ( ! this.renderer ) { this._savedState = null; return; }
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

		if ( ! this.renderer ) return;
		this.renderer.setPixelRatio?.( 1, false );
		this.renderer.setSize?.( this.width, this.height, false );
		ensureRecordResolution( this.renderer );
		if ( this.camera && 'aspect' in this.camera ) {

			this.camera.aspect = this.width / this.height;

		}

		this.camera?.updateProjectionMatrix?.();

	}

	_restoreState() {

		const saved = this._savedState;
		if ( ! saved || ! this.renderer ) return;
		this.renderer.setPixelRatio?.( saved.pixelRatio, false );
		this.renderer.setSize?.( saved.width, saved.height, false );
		if ( typeof this.renderer.setRenderScale === 'function' &&
			Number( this.renderer.renderScale ) !== saved.renderScale ) {

			this.renderer.setRenderScale( saved.renderScale );

		}

		if ( this.camera && 'aspect' in this.camera ) {

			this.camera.aspect = saved.aspect;

		}

		this.camera?.updateProjectionMatrix?.();
		const elements = this.camera?.projectionMatrix?.elements;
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
	_resolveRecordTarget() {

		if ( typeof this.recordTargetOption === 'function' ) return this.recordTargetOption();
		if ( this.recordTargetOption ) return this.recordTargetOption;
		return this.renderer?.getRecordTarget?.() ?? null;

	}
	_pumpHardwareFrame() {

		if ( ! this._disposed ) {

			if ( this.renderFrame ) this.renderFrame( { frameIndex: this.frameIndex, timeSec: this.timeSec, dt: 0, isWarmup: true } );
			else this.renderer?.render?.( this.scene, this.camera, 0 );

		}

	}
	_renderExportFrame( deltaSeconds = 0 ) {

		if ( this.renderFrame ) {

			return this.renderFrame( {
				frameIndex: this.frameIndex, timeSec: this.timeSec, dt: deltaSeconds,
				isWarmup: ! this._started,
			} );

		}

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
			if ( typeof this.renderer?.ready === 'function' ) {

				await this.renderer.ready( this.scene );

			}

			if ( this._cancelled ) return this;
			const target = this._resolveRecordTarget();
			if ( ! target?.handle ) {

				throw new Error( 'Renderer getRecordTarget() did not return a GPU texture' );

			}

			const errorBeforeCreate = gpuErrorSequence( this._gpu );
			this._recorder = this._gpu.createHardwareRecorder( {
				width: this.width, height: this.height, fps: this.fps,
				codec: this.codec, hdr10Bit: this.codec === 'hevc-10bit' || this.codec === 'av1-10',
				...( this.hdrTransfer ? { hdrTransfer: this.hdrTransfer } : {} ),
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
		this.renderer?.setSimulationTime?.( this.timeSec );
		this.physicsWorld?.step( fixedDt );
		this.physicsWorld?.syncTransforms?.();
		this._renderExportFrame( fixedDt );
		const target = this._resolveRecordTarget();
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


}

installOfflineExporterLifecycle( OfflineExporter );

export default OfflineExporter;
