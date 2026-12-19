import {
	AmbientLight, DirectionalLight, PerspectiveCamera, Scene, Vector3,
} from '@casimir-gpu/three';
import { PhysicsWorld } from '../physics/PhysicsWorld.mjs';
import {
	DirectorAssets, normalizeAnchor, queryAnchors,
} from './DirectorAssets.mjs';
import {
	applyVisemeWeights, createCharacterRig, setCharacterLookAt,
	setCharacterPose,
} from './DirectorCharacter.mjs';
import {
	applyCameraShot, cameraPreset, hasCameraObstruction,
} from './DirectorCamera.mjs';
import {
	hashDirectorState, serializeDirectorState,
} from './DirectorTelemetry.mjs';
import { normalizeAudioTracks } from '../exporters/OfflineExportValidation.mjs';

function finite( value, fallback ) {

	const n = Number( value ); return Number.isFinite( n ) ? n : fallback;

}

/** Staged scene controller for camera shots, entities, physics, and lipsync. */
export class DirectorStage {

	/**
		* Creates a stage.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage>[0]} [options] - Scene, camera, renderer, physics world, and lighting settings.
		*/
	constructor( options = {} ) {

		this.scene = options.scene ?? new Scene();
		this.camera = options.camera ?? new PerspectiveCamera( 42, 16 / 9, 0.05, 2000 );
		this.renderer = options.renderer ?? null;
		this.physicsWorld = options.physicsWorld ?? options.physics ?? new PhysicsWorld( options.physicsOptions );
		this._ownsPhysics = ! ( options.physicsWorld || options.physics );
		this._assets = new DirectorAssets();
		this._anchors = new Map();
		this._entities = new Map();
		this._audio = [];
		this._sequence = 0;
		this._audioSequence = 0;
		this._disposed = false;
		this._time = 0;
		this._frame = 0;
		this._errors = [];
		this._lastExport = null;
		this.activeShot = null;
		this._installLighting();
		this._setShot( { name: 'medium', subject: [ 0, 1, 0 ] } );
		if ( options.exposeGlobal !== false && typeof globalThis !== 'undefined' ) {

			globalThis.__casimirDirectorStage = this;

		}

	}

	_installLighting() {

		if ( ! this.scene.children?.some( ( child ) => child.isAmbientLight ) ) {

			this.scene.add( new AmbientLight( 0xffffff, 0.28 ) );

		}

		if ( ! this.scene.children?.some( ( child ) => child.isDirectionalLight ) ) {

			const key = new DirectionalLight( 0xfff1dd, 2.4 );
			key.position.set( 4, 7, 5 );
			key.name = 'DirectorKeyLight';
			this.scene.add( key );

		}

	}

	_assertLive() {

		if ( this._disposed ) throw new Error( 'DirectorStage is disposed' );

	}
	/**
		* Whether the stage has been disposed.
		* @type {boolean}
		*/
	get disposed() {

		return this._disposed;

	}
	/**
		* Current timeline position in seconds.
		* @type {number}
		*/
	get timeSec() {

		return this._time;

	}
	/**
		* Number of timeline frames advanced.
		* @type {number}
		*/
	get frame() {

		return this._frame;

	}
	/**
		* Number of live entities.
		* @type {number}
		*/
	get entityCount() {

		return this._entities.size;

	}
	/**
		* Snapshot of audio and lipsync tracks.
		* @type {import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["audioTracks"]}
		*/
	get audioTracks() {

		return this._audio.map( ( track ) => ( { ...track } ) );

	}

	/**
		* Registers an asset description.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["registerAsset"]>[0]} asset - Asset definition.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["registerAsset"]>} Registered asset.
		*/
	registerAsset( asset ) {

		this._assertLive(); return this._assets.registerAsset( asset );

	}
	/**
		* Lists registered assets.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["listAssets"]>} Asset definitions.
		*/
	listAssets() {

		this._assertLive(); return this._assets.listAssets();

	}

	/**
		* Registers a named scene anchor.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["registerAnchor"]>[0]} anchor - Anchor definition.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["registerAnchor"]>} Normalized anchor.
		* @throws {Error} When the identifier already exists.
		*/
	registerAnchor( anchor ) {

		this._assertLive();
		const normalized = normalizeAnchor( anchor );
		if ( this._anchors.has( normalized.id ) ) throw new Error( `Duplicate anchor: ${normalized.id}` );
		this._anchors.set( normalized.id, normalized );
		return normalized;

	}

	/**
		* Finds anchors matching optional filters.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["queryAnchors"]>[0]} [filter] - Identifier, kind, tag, or position filters.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["queryAnchors"]>} Matching anchors.
		*/
	queryAnchors( filter = {} ) {

		this._assertLive();
		return queryAnchors( Array.from( this._anchors.values() ), filter );

	}

	/**
		* Adds a renderable entity to the scene.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["spawnEntity"]>[0]} [spec] - Asset, identifier, transform, color, and metadata.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["spawnEntity"]>} Created entity identity.
		* @throws {Error} When the identifier already exists.
		*/
	spawnEntity( spec = {} ) {

		this._assertLive();
		const assetId = String( spec.asset ?? spec.assetId ?? spec.kind ?? 'cube' );
		const id = String( spec.id ?? `${assetId}-${++ this._sequence}` );
		if ( this._entities.has( id ) ) throw new Error( `Entity already exists: ${id}` );
		const object = assetId === 'character'
			? createCharacterRig( id, spec.color )
			: this._assets.create( assetId, { name: id, color: spec.color, userData: spec.userData } );
		const position = spec.position ?? [ 0, 0, 0 ];
		const rotation = spec.rotation ?? [ 0, 0, 0 ];
		object.position.set( ...position.map( ( v ) => finite( v, 0 ) ) );
		object.rotation.set( ...rotation.map( ( v ) => finite( v, 0 ) ) );
		if ( spec.scale != null ) {

			if ( Array.isArray( spec.scale ) ) object.scale.set( ...spec.scale );
			else object.scale.setScalar( finite( spec.scale, 1 ) );

		}

		this.scene.add( object );
		const entity = {
			id, asset: assetId, kind: spec.kind ?? ( assetId === 'character' ? 'character' : 'prop' ),
			object, body: null, pose: null, lookTarget: null, visemeWeights: {},
		};
		this._entities.set( id, entity );
		return { id, entityId: id, asset: entity.asset, kind: entity.kind };

	}

	/**
		* Removes an entity and its attached body.
		* @param {string} id - Entity identifier.
		* @returns {boolean} Whether an entity was removed.
		*/
	removeEntity( id ) {

		this._assertLive();
		const entity = this._entities.get( String( id ) );
		if ( ! entity ) return false;
		if ( entity.body ) this.physicsWorld.removeBody( entity.body );
		this.scene.remove( entity.object );
		this._entities.delete( entity.id );
		return true;

	}

	/**
		* Reads a public entity snapshot.
		* @param {string} id - Entity identifier.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["getEntity"]>} Entity state or null.
		*/
	getEntity( id ) {

		this._assertLive();
		const entity = this._entities.get( String( id ) );
		if ( ! entity ) return null;
		return {
			id: entity.id, entityId: entity.id, asset: entity.asset, kind: entity.kind,
			position: entity.object.position.toArray(), rotation: entity.object.rotation.toArray(),
			pose: entity.pose, lookTarget: entity.lookTarget, visemeWeights: { ...entity.visemeWeights },
			hasPhysics: !! entity.body,
		};

	}

	/**
		* Attaches or reuses a physics body for an entity.
		* @param {string} entityId - Target entity.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["attachJoltBody"]>[1]} [description] - Body type, mass, and motion settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["attachJoltBody"]>} Body attachment result.
		* @throws {RangeError} When the entity is unknown.
		*/
	attachJoltBody( entityId, description = {} ) {

		this._assertLive();
		const entity = this._entities.get( String( entityId ) );
		if ( ! entity ) throw new RangeError( `Unknown entity: ${entityId}` );
		if ( entity.body ) return { ok: true, reused: true, bodyType: entity.body.motionName };
		let geometry = entity.object.isMesh ? entity.object.geometry : null;
		if ( ! geometry ) entity.object.traverse?.( ( child ) => {

			if ( ! geometry && child.isMesh && child.geometry ) geometry = child.geometry;

		} );
		entity.body = this.physicsWorld.addBody( entity.object, {
			...description, ...( geometry ? { geometry } : {} ),
		} );
		return { ok: true, reused: false, bodyType: entity.body.motionName };

	}

	/**
		* Sets a character pose.
		* @param {string} entityId - Target entity.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["setAnimPose"]>[1]} [spec] - Pose rotation and blendshape values.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["setAnimPose"]>} Applied pose.
		* @throws {RangeError} When the entity is unknown.
		*/
	setAnimPose( entityId, spec = {} ) {

		this._assertLive();
		const entity = this._entities.get( String( entityId ) );
		if ( ! entity ) throw new RangeError( `Unknown entity: ${entityId}` );
		if ( entity.object.userData.character !== true ) setCharacterRig( entity, entity.object );
		entity.pose = setCharacterPose( entity.object, spec );
		return entity.pose;

	}

	/**
		* Aims a character toward a point.
		* @param {string} entityId - Target entity.
		* @param {number[]|null} target - World-space target or null.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["setLookAt"]>[2]} [options] - Aim limits and smoothing.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["setLookAt"]>} Applied look-at state.
		* @throws {RangeError} When the entity is unknown.
		*/
	setLookAt( entityId, target, options = {} ) {

		this._assertLive();
		const entity = this._entities.get( String( entityId ) );
		if ( ! entity ) throw new RangeError( `Unknown entity: ${entityId}` );
		if ( entity.object.userData.character !== true ) setCharacterRig( entity, entity.object );
		entity.lookTarget = target == null ? null : [ ...target ];
		return setCharacterLookAt( entity.object, target, options );

	}

	/**
		* Adds an audio track that drives character visemes.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["addAudioLipsync"]>[0]} [spec] - Target entity, WAV data or URI, envelope, timing, volume, and loop settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["addAudioLipsync"]>} Track identity.
		* @throws {RangeError} When the target is unknown.
		* @throws {TypeError} When no phrase source is supplied.
		* @throws {Error} When a WAV request fails.
		*/
	async addAudioLipsync( spec = {} ) {

		this._assertLive();
		const target = this._entities.get( String( spec.entityId ?? spec.targetEntityId ?? '' ) );
		if ( ! target ) throw new RangeError( 'Audio lipsync requires a live target entity' );
		let envelope = spec.envelope;
		if ( ! envelope && spec.wav ) {

			const { buildVisemeEnvelopeFromWav, sampleVisemeWeights } = await import( '../exporters/AudioLipsync.mjs' );
			envelope = buildVisemeEnvelopeFromWav( spec.wav, spec );
			spec._sampleVisemeWeights = sampleVisemeWeights;

		}

		if ( ! envelope && spec.uri ) {

			const response = await fetch( String( spec.uri ) );
			if ( ! response.ok ) throw new Error( `Unable to load WAV ${spec.uri}: ${response.status}` );
			const { buildVisemeEnvelopeFromWav, sampleVisemeWeights } = await import( '../exporters/AudioLipsync.mjs' );
			envelope = buildVisemeEnvelopeFromWav( new Uint8Array( await response.arrayBuffer() ), spec );
			spec._sampleVisemeWeights = sampleVisemeWeights;

		}

		if ( ! envelope ) throw new TypeError( 'Audio lipsync requires wav, uri, or envelope' );
		const track = {
			id: spec.id ?? `audio-${++ this._audioSequence}`, entityId: target.id,
			uri: spec.uri ?? null, startSec: finite( spec.startSec, 0 ), volume: finite( spec.volume, 1 ),
			loop: spec.loop === true, envelope, sampleVisemeWeights: spec._sampleVisemeWeights ?? spec.sampleVisemeWeights,
		};
		this._audio.push( track );
		return { id: track.id, entityId: target.id, hasVisemeEnvelope: true };

	}

	_setShot( spec = {} ) {

		const subject = spec.subject ?? spec.target ?? [ 0, 1, 0 ];
		const preset = applyCameraShot( this.camera, { ...spec, subject } );
		this.activeShot = {
			...preset, time: this._time,
			obstructed: hasCameraObstruction( this.camera, preset.target, this.physicsWorld ),
		};
		this.camera.userData.shot = this.activeShot.name;
		return this.activeShot;

	}

	/**
		* Selects a camera composition.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["setCameraShot"]>[0]} [spec] - Preset, subject, distance, angle, and lens settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["setCameraShot"]>} Active shot description.
		*/
	setCameraShot( spec = {} ) {

		this._assertLive();
		return this._setShot( spec );

	}

	/**
		* Renders the stage to video with the offline exporter.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["renderOffscreen"]>[0]} [options] - Range, codec, resolution, and output options.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["renderOffscreen"]>} Export statistics.
		* @throws {Error} When no renderer is attached.
		*/
	async renderOffscreen( options = {} ) {

		this._assertLive();
		if ( ! this.renderer ) throw new Error( 'DirectorStage.renderOffscreen requires a native renderer' );
		const { OfflineExporter } = await import( '../exporters/OfflineExporter.mjs' );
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

	/**
		* Advances speech, physics, and animated shots.
		* @param {number} [deltaSeconds] - Timeline increment.
		* @param {number} [timeSec] - Absolute timeline time.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["step"]>[2]} [options] - Warmup and physics toggles.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["step"]>} Frame and timeline state.
		*/
	step( deltaSeconds = 1 / 60, timeSec = this._time + deltaSeconds, options = {} ) {

		this._assertLive();
		const dt = Math.max( 0, finite( deltaSeconds, 0 ) );
		if ( options.isWarmup === true ) {

			this._evaluateCurrentPose();
			return { frame: this._frame, timeSec: this._time, warmup: true };

		}

		this._time = Math.max( this._time, finite( timeSec, this._time + dt ) );
		this._frame ++;
		if ( options.stepPhysics !== false ) {

			const fixed = Math.trunc( this._time * 60 ) - Math.trunc( ( this._time - dt ) * 60 );
			for ( let index = 0; index < Math.max( 1, fixed ); index ++ ) {

				this.physicsWorld.step( 1 / 60, 1 );

			}

		}

		this._applyAudioAtCurrentTime();
		if ( this.activeShot?.name === 'orbit' || this.activeShot?.name === 'tracking' ) {

			this._setShot( { ...this.activeShot, time: this._time } );

		}

		return { frame: this._frame, timeSec: this._time };

	}

	/**
		* Deterministically positions the stage at an absolute timeline time.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["seek"]>[0]} timeSec - Finite non-negative timeline position in seconds.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["seek"]>[1]} [options] - Frame-rate selection used for the derived frame index.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorStage').DirectorStage["seek"]>} This stage.
		* @throws {RangeError} When time or frame rate is invalid.
		*/
	seek( timeSec, options = {} ) {

		this._assertLive();
		const time = Number( timeSec );
		const fps = Number( options.fps ?? 60 );
		if ( ! Number.isFinite( time ) || time < 0 ) {

			throw new RangeError( 'DirectorStage.seek timeSec must be finite and non-negative' );

		}

		if ( ! Number.isFinite( fps ) || fps <= 0 ) {

			throw new RangeError( 'DirectorStage.seek fps must be positive and finite' );

		}

		this._time = time;
		this._frame = Math.round( time * fps );
		this._applyAudioAtCurrentTime();
		if ( this.activeShot ) this._setShot( { ...this.activeShot, time } );
		return this;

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
		if ( this._ownsPhysics ) this.physicsWorld.dispose?.();
		if ( globalThis.__casimirDirectorStage === this ) delete globalThis.__casimirDirectorStage;
		this._disposed = true;

	}

}

function setCharacterRig( entity, object ) {

	// Imported characters already carry the rig. Non-characters remain real meshes
	// and receive only deterministic transform metadata when animated.
	object.userData.animatable = true;
	return object;

}

export default DirectorStage;
