import {
	gpuErrorSequence, nowMs, pollExporter, positiveInteger, pumpDevice,
	recorderReady, refreshRecorderStats, throwOnNewGpuError, waitForNativeFrame,
} from '../../addons/exporters/OfflineExportValidation.mjs';

/** Installs export finalization and lifecycle methods on the exporter core. */
export function installOfflineExporterLifecycle( OfflineExporter ) {

	class Lifecycle {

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

	Object.defineProperties( OfflineExporter.prototype,
		Object.getOwnPropertyDescriptors( Lifecycle.prototype ) );

}
