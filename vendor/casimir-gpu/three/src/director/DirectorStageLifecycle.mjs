import { applyVisemeWeights } from '../../addons/director/DirectorCharacter.mjs';
import { normalizeAudioTracks } from '../../addons/exporters/OfflineExportValidation.mjs';
import { hashDirectorState, serializeDirectorState } from '../../addons/director/DirectorTelemetry.mjs';

/** Installs offline rendering, playback, telemetry, and cleanup methods. */
export function installDirectorStageLifecycle( DirectorStage ) {

	class Lifecycle {

		/**
		* Renders the stage to video with the offline exporter.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["renderOffscreen"]>[0]} [options] - Range, codec, resolution, and output options.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["renderOffscreen"]>} Export statistics.
		* @throws {Error} When no renderer is attached.
		*/
		async renderOffscreen( options = {} ) {

			this._assertLive();
			if ( ! this.renderer ) throw new Error( 'DirectorStage.renderOffscreen requires a native renderer' );
			const { OfflineExporter } = await import( '../../addons/exporters/OfflineExporter.mjs' );
			const exportOptions = {
				...options,
				physicsWorld: null,
				onStep: ( frame ) => {

					if ( ! frame.isWarmup ) {

						this.step( frame.dt ?? 1 / frame.fps, this._time + ( frame.dt ?? 1 / frame.fps ) );
						this.physicsWorld.syncTransforms?.();

					}

				},
			};
			if ( options.audioTracks == null && options.audioTrack == null ) {

				const audioTracks = [];
				for ( const track of this._audio ) {

					if ( typeof track.uri !== 'string' ) continue;
					try {

						audioTracks.push( normalizeAudioTracks( [ {
							uri: track.uri, startSec: track.startSec,
							volume: track.volume, loop: track.loop,
						} ] )[ 0 ] );

					} catch {
					// Tracks without a portable audio URL are not forwarded to export.
					}

				}

				if ( audioTracks.length ) exportOptions.audioTracks = audioTracks;

			}

			const exporter = new OfflineExporter(
				this.renderer, this.scene, this.camera,
				exportOptions,
			);
			try {

				this._lastExport = await exporter.renderRange( options );
				return this._lastExport;

			} finally {

				await exporter.dispose?.();

			}

		}

		_applyAudioAtCurrentTime() {

			for ( const track of this._audio ) {

				const entity = this._entities.get( track.entityId );
				if ( ! entity ) continue;
				const local = this._time - track.startSec;
				if ( local < 0 || typeof track.sampleVisemeWeights !== 'function' ) continue;
				const effectiveTime = track.loop && track.envelope.durationSec > 0
					? local % track.envelope.durationSec : local;
				entity.visemeWeights = applyVisemeWeights(
					entity.object, track.sampleVisemeWeights( track.envelope, effectiveTime ),
				);

			}

		}

		_evaluateCurrentPose() {

			this._applyAudioAtCurrentTime();
			if ( this.activeShot?.name === 'orbit' || this.activeShot?.name === 'tracking' ) {

				this._setShot( { ...this.activeShot, time: this._time } );

			}

		}

		/**
		* Lists internal entity records for export and telemetry.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["listEntityRecords"]>} Live entity records.
		*/
		listEntityRecords() {

			return Array.from( this._entities.values() );

		}

		/**
		* Returns structured stage, physics, render-graph, and export telemetry.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["getTelemetry"]>} Telemetry snapshot.
		*/
		getTelemetry() {

			this._assertLive();
			return {
				schemaVersion: '2.0.0', disposed: this._disposed, frame: this._frame, timeSec: this._time,
				entityCount: this._entities.size, entities: this.listEntityRecords().map( ( entity ) => this.getEntity( entity.id ) ),
				activeShot: this.activeShot, audioTracks: this.audioTracks,
				physics: { native: this.physicsWorld.isNative === true, bodies: this.physicsWorld.bodies?.length ?? 0 },
				renderGraph: this.renderer?.inspectRenderGraph?.() ?? null,
				lastExport: this._lastExport, errorSeq: this._errors.length,
			};

		}

		/**
		* Computes a deterministic hash of the public stage state.
		* @returns {string} State hash.
		*/
		computeStateHash() {

			return hashDirectorState( serializeDirectorState( this ) );

		}

		/** Releases entities, tracks, and owned physics resources. */
		dispose() {

			if ( this._disposed ) return;
			for ( const entity of this._entities.values() ) {

				if ( entity.body ) this.physicsWorld.removeBody( entity.body );
				this.scene.remove( entity.object );

			}

			this._entities.clear();
			this._audio.length = 0;
			this.postCompositePass?.dispose?.();
			if ( this.autoExposurePass ) {

				try {

					this.renderer?.renderGraph?.removePass?.( this.autoExposurePass.id );

				} catch {}

				this.autoExposurePass.dispose?.();

			}

			this.radiancePass?.dispose?.();
			this.skyPass?.dispose?.();
			this.postCompositePass = this.autoExposurePass = this.radiancePass = this.skyPass = null;
			if ( this._ownsPhysics ) this.physicsWorld.dispose?.();
			if ( globalThis.__casimirDirectorStage === this ) delete globalThis.__casimirDirectorStage;
			this._disposed = true;

		}

	}

	Object.defineProperties( DirectorStage.prototype,
		Object.getOwnPropertyDescriptors( Lifecycle.prototype ) );

}
