import type {
  CameraPreset, CameraShotSpec,
} from './DirectorCamera.js';
import type {
  CharacterLookOptions, CharacterLookTarget, CharacterPoseSpec, CharacterRigState,
} from './DirectorCharacter.js';
import type {
  DirectorAnchor as NormalizedDirectorAnchor, DirectorAnchorFilter, DirectorAnchorInput,
  DirectorAssetDescriptor,
} from './DirectorAssets.js';
import type { DirectorAudioTrackRecord, DirectorTelemetryStage } from './DirectorTelemetry.js';
import type { VisemeEnvelope, VisemeWeights } from '../exporters/AudioLipsync.js';
import type {
  OfflineExportResult, OfflineExporterOptions, OfflineRenderRangeOptions,
} from '../exporters/OfflineExporter.js';
import type { PhysicsWorld, PhysicsWorldOptions } from '../physics/PhysicsWorld.js';
import type { PhysicsBodyEntry, PhysicsBodyOptions } from '../physics/PhysicsWorld.js';
import type { AutoExposurePass } from '../passes/AutoExposurePass.js';
import type { CasimirRadiancePass, CasimirRadiancePassOptions } from '../passes/CasimirRadiancePass.js';
import type { PostCompositePass } from '../passes/PostCompositePass.js';
import type { SkyAtmospherePass } from '../passes/SkyAtmospherePass.js';
import type {
  JsonObject, NativeRenderer, Object3D, PerspectiveCamera, RenderGraphDiagnosticSnapshot, Scene,
} from '@casimir-gpu/three';

/** Registered Director asset. */
export interface DirectorAsset extends DirectorAssetDescriptor {}

/** Anchor input accepted by the stage registry. */
export interface DirectorAnchor extends DirectorAnchorInput {
  /** Required normalized identifier. */
  id: string;
}

/** Construction parameters for a Director scene and its simulation owners. */
export interface DirectorStageOptions {
  /** Existing scene, or a new scene when omitted. */
  scene?: Scene;
  /** Existing perspective camera, or a new camera when omitted. */
  camera?: PerspectiveCamera;
  /** Native renderer used by graph inspection and offline export. */
  renderer?: NativeRenderer | null;
  /** Existing physics adapter. The stage does not dispose a supplied world. */
  physicsWorld?: PhysicsWorld | null;
  /** Alternate existing physics adapter field. */
  physics?: PhysicsWorld | null;
  /** Options used when the stage creates and owns its physics adapter. */
  physicsOptions?: PhysicsWorldOptions;
  /** Publish the stage as `globalThis.__casimirDirectorStage` for browser automation. */
  exposeGlobal?: boolean;
  /** Stage lighting rig preset (`'classic'` three-point default or `'physical-sky'` Hillaire atmosphere + CasimirRadiancePass + AgX). */
  lightingPreset?: 'classic' | 'physical-sky';
  /** Initial solar elevation angle in degrees when `lightingPreset` is `'physical-sky'`. */
  sunElevation?: number;
  /** Initial solar azimuth angle in degrees when `lightingPreset` is `'physical-sky'`. */
  sunAzimuth?: number;
  /** Atmospheric turbidity in `[1, 10]` when `lightingPreset` is `'physical-sky'`. */
  turbidity?: number;
  /** Optional multi-scale global illumination settings forwarded to CasimirRadiancePass. */
  radianceOptions?: CasimirRadiancePassOptions;
}

/** Transform and appearance values used to spawn a stage entity. */
export interface DirectorSpawnSpec {
  /** Unique entity identifier. */
  id?: string;
  /** Asset identifier. */
  asset?: string;
  /** Alternate asset identifier. */
  assetId?: string;
  /** Entity category. */
  kind?: string;
  /** Material color override. */
  color?: number | string;
  /** World position in scene units. */
  position?: ArrayLike<number>;
  /** Euler rotation in radians. */
  rotation?: ArrayLike<number>;
  /** Uniform scale or per-axis scale values. */
  scale?: number | ArrayLike<number>;
  /** Metadata copied to the scene object. */
  userData?: JsonObject;
}

/** Identity returned after spawning an entity. */
export interface DirectorEntityIdentity {
  /** Entity identifier. */
  readonly id: string;
  /** Identifier alias retained for automation compatibility. */
  readonly entityId: string;
  /** Resolved asset identifier. */
  readonly asset: string;
  /** Resolved entity category. */
  readonly kind: string;
}

/** Public snapshot of one live stage entity. */
export interface DirectorEntity extends DirectorEntityIdentity {
  /** Local position in scene units. */
  readonly position: readonly number[];
  /** Local Euler rotation in radians. */
  readonly rotation: readonly number[];
  /** Current character pose state, or null. */
  readonly pose: CharacterRigState | null;
  /** Current gaze target, or null. */
  readonly lookTarget: readonly [number, number, number] | null;
  /** Current named speech weights. */
  readonly visemeWeights: Readonly<Record<string, number>>;
  /** Whether the entity currently has a native physics body. */
  readonly hasPhysics: boolean;
}

/** Internal entity record exposed to telemetry and serialization. */
export interface DirectorEntityRecord {
  /** Entity identifier. */
  readonly id: string;
  /** Resolved asset identifier. */
  readonly asset: string;
  /** Entity category. */
  readonly kind: string;
  /** Scene object controlled by the entity. */
  readonly object: Object3D;
  /** Attached native body, or null. */
  readonly body: PhysicsBodyEntry | null;
  /** Current character pose, or null. */
  readonly pose: CharacterRigState | null;
  /** Current gaze target, or null. */
  readonly lookTarget: readonly [number, number, number] | null;
  /** Current speech weights. */
  readonly visemeWeights: Readonly<Record<string, number>>;
}

/** Result of attaching or reusing a Jolt body. */
export interface DirectorBodyAttachment {
  /** Whether the request succeeded. */
  readonly ok: true;
  /** Whether an existing body was reused. */
  readonly reused: boolean;
  /** Native motion category. */
  readonly bodyType: 'static' | 'kinematic' | 'dynamic';
}

/** Inputs for adding a speech-driven audio track. */
export interface DirectorAudioLipsyncSpec extends DirectorAudioTrackRecord {
  /** Identifier of the entity driven by the track. */
  entityId?: string;
  /** Alternate target identifier. */
  targetEntityId?: string;
  /** Stable audio-track identifier. */
  id?: string;
  /** Standard relative or HTTP(S) audio URL used to fetch WAV bytes. */
  uri?: string;
  /** Inline WAV bytes. */
  wav?: ArrayBuffer | ArrayBufferView;
  /** Precomputed viseme envelope. */
  envelope?: VisemeEnvelope;
  /** Function used to sample weights from a supplied envelope. */
  sampleVisemeWeights?: (envelope: VisemeEnvelope, timeSec: number) => VisemeWeights;
}

/** Result of registering an audio-lipsync track. */
export interface DirectorAudioLipsyncResult {
  /** Audio-track identifier. */
  readonly id: string;
  /** Entity driven by the track. */
  readonly entityId: string;
  /** Whether a viseme envelope was accepted. */
  readonly hasVisemeEnvelope: true;
}

/** Stored audio track including its decoded lipsync data. */
export interface DirectorAudioTrack {
  /** Audio-track identifier. */
  readonly id: string;
  /** Entity driven by the track. */
  readonly entityId: string;
  /** Standard relative or HTTP(S) source URL, or null. */
  readonly uri: string | null;
  /** Start offset in seconds. */
  readonly startSec: number;
  /** Playback volume multiplier. */
  readonly volume: number;
  /** Whether playback repeats. */
  readonly loop: boolean;
  /** Viseme envelope sampled for each frame. */
  readonly envelope: VisemeEnvelope;
  /** Optional weight sampler. */
  readonly sampleVisemeWeights?: (envelope: VisemeEnvelope, timeSec: number) => VisemeWeights;
}

/** Resolved active camera shot with obstruction state. */
export interface DirectorActiveShot extends CameraPreset {
  /** Whether physics geometry intersects the camera-to-target segment. */
  readonly obstructed: boolean;
}

/** Controls for advancing the Director timeline. */
export interface DirectorStepOptions {
  /** Evaluate existing state without advancing time or stepping physics. */
  isWarmup?: boolean;
  /** Disable physics steps for this update. */
  stepPhysics?: boolean;
}

/** Options controlling the derived frame index during a deterministic seek. */
export interface DirectorSeekOptions {
  /** Positive frame rate used by `frame = Math.round(timeSec * fps)`. */
  fps?: number;
}

/** Timeline state after one step. */
export interface DirectorStepResult {
  /** Advanced frame count. */
  readonly frame: number;
  /** Current timeline time in seconds. */
  readonly timeSec: number;
  /** Present when this was a warmup evaluation. */
  readonly warmup?: true;
}

/** Structured stage, physics, render-graph, and export telemetry. */
export interface DirectorTelemetry {
  /** Snapshot schema version. */
  readonly schemaVersion: '2.0.0';
  /** Whether the stage has been disposed. */
  readonly disposed: boolean;
  /** Rendered timeline frame. */
  readonly frame: number;
  /** Timeline position in seconds. */
  readonly timeSec: number;
  /** Number of live entities. */
  readonly entityCount: number;
  /** Current public entity snapshots. */
  readonly entities: readonly (DirectorEntity | null)[];
  /** Active camera shot or null. */
  readonly activeShot: DirectorActiveShot | null;
  /** Audio-track metadata. */
  readonly audioTracks: readonly DirectorAudioTrackRecord[];
  /** Native physics counts. */
  readonly physics: Readonly<{ native: boolean; bodies: number }>;
  /** Renderer diagnostic snapshot, or null without an attached renderer. */
  readonly renderGraph: RenderGraphDiagnosticSnapshot | null;
  /** Last completed export, or null. */
  readonly lastExport: OfflineExportResult | null;
  /** Count of recorded stage errors. */
  readonly errorSeq: number;
}

/** Staged scene controller for camera shots, entities, physics, audio, and export. */
export declare class DirectorStage implements DirectorTelemetryStage {
  /** Creates a scene and may create and own a native physics adapter. */
  constructor(options?: DirectorStageOptions);
  /** Whether the stage has released its resources. */
  readonly disposed: boolean;
  /** Current timeline position in seconds. */
  readonly timeSec: number;
  /** Number of advanced timeline frames. */
  readonly frame: number;
  /** Number of live entities. */
  readonly entityCount: number;
  /** Stored audio and lipsync tracks. */
  readonly audioTracks: readonly DirectorAudioTrack[];
  /** Active camera shot, or null. */
  readonly activeShot: DirectorActiveShot | null;
  /** Active stage lighting rig preset (`'classic'` or `'physical-sky'`). */
  readonly lightingPreset: 'classic' | 'physical-sky';
  /** Physical atmosphere pass owned by `'physical-sky'` preset, or null. */
  readonly skyPass: SkyAtmospherePass | null;
  /** Unified global illumination orchestrator owned by `'physical-sky'` preset, or null. */
  readonly radiancePass: CasimirRadiancePass | null;
  /** Histogram auto-exposure pass owned by `'physical-sky'` preset, or null. */
  readonly autoExposurePass: AutoExposurePass | null;
  /** AgX fused post-composite pass owned by `'physical-sky'` preset, or null. */
  readonly postCompositePass: PostCompositePass | null;
  /** Registers one unique asset and returns its frozen descriptor. */
  registerAsset(asset: DirectorAsset): Readonly<DirectorAsset>;
  /** Returns descriptors of all registered assets. */
  listAssets(): DirectorAsset[];
  /** Normalizes and registers one unique anchor. */
  registerAnchor(anchor: DirectorAnchor): Readonly<NormalizedDirectorAnchor>;
  /** Returns anchors satisfying all supplied filters. */
  queryAnchors(filter?: DirectorAnchorFilter): NormalizedDirectorAnchor[];
  /** Creates a renderable entity from an asset or the procedural character rig. */
  spawnEntity(spec?: DirectorSpawnSpec): DirectorEntityIdentity;
  /** Removes an entity, its attached body, and its scene object. */
  removeEntity(entityId: string): boolean;
  /** Returns a public entity snapshot, or null when absent. */
  getEntity(entityId: string): DirectorEntity | null;
  /** Attaches or reuses one native Jolt body for an entity. */
  attachJoltBody(entityId: string, description?: PhysicsBodyOptions): DirectorBodyAttachment;
  /** Applies and records a procedural character pose. */
  setAnimPose(entityId: string, spec?: CharacterPoseSpec): CharacterRigState;
  /** Aims a character at a world point and records the gaze state. */
  setLookAt(entityId: string, target: CharacterLookTarget, options?: CharacterLookOptions): CharacterRigState;
  /** Adds WAV, URI, or precomputed envelope data that drives character visemes. */
  addAudioLipsync(spec?: DirectorAudioLipsyncSpec): Promise<DirectorAudioLipsyncResult>;
  /** Applies a named camera composition and returns its resolved state. */
  setCameraShot(spec?: CameraShotSpec): DirectorActiveShot;
  /** Records a stage range through the native offline exporter. */
  renderOffscreen(options?: OfflineExporterOptions & OfflineRenderRangeOptions): Promise<OfflineExportResult>;
  /** Advances time, physics, speech weights, and animated camera shots. */
  step(deltaSeconds?: number, timeSec?: number, options?: DirectorStepOptions): DirectorStepResult;
  /**
   * Deterministically positions the timeline, viseme weights, and camera/rig
   * state at an absolute time and returns this stage for chaining.
   * @param timeSec - Finite, non-negative timeline position in seconds.
   * @param options - Optional frame-rate selection for the derived frame index.
   */
  seek(timeSec: number, options?: DirectorSeekOptions): this;
  /** Returns live entity records used by telemetry and serialization. */
  listEntityRecords(): readonly DirectorEntityRecord[];
  /** Returns structured stage, physics, graph, and export telemetry. */
  getTelemetry(): DirectorTelemetry;
  /** Computes the deterministic FNV-1a hash of serialized public stage state. */
  computeStateHash(): string;
  /** Releases entities, audio, and owned physics resources. */
  dispose(): void;
}

export default DirectorStage;
