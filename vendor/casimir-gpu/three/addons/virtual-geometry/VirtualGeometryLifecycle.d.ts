import type { PageStreamingStats } from './PageStreamingManager.d.ts';

/** Event names supported by VirtualGeometryPass lifecycle hooks. */
export type VirtualGeometryLifecycleEventType = 'firstPaint' | 'streamingProgress' | 'detailReady';

/** High-level streaming convergence phase of a VirtualGeometryPass. */
export type VirtualGeometryLifecyclePhase = 'idle' | 'firstPaint' | 'streaming' | 'ready';

/** Immutable telemetry snapshot delivered to lifecycle callbacks and Promises. */
export interface VirtualGeometryLifecycleEvent {
	/** Specific lifecycle event being delivered. */
	type: VirtualGeometryLifecycleEventType;
	/** Current convergence phase. */
	phase: VirtualGeometryLifecyclePhase;
	/** True during the initial scene load before the first detailReady completion. */
	isInitial: boolean;
	/** Monotonic renderer frame counter when the event was produced. */
	frame: number;
	/** Elapsed milliseconds since VirtualGeometryPass creation. */
	elapsedMs: number;
	/** Elapsed milliseconds since firstPaint (0 before firstPaint). */
	sinceFirstPaintMs: number;
	/** Active visible VirtualGeometryMesh count in the scene. */
	meshCount: number;
	/** Total always-resident root pages across active meshes. */
	rootPages: number;
	/** Currently resident streaming pages across active meshes. */
	residentStreamingPages: number;
	/** Total streaming pages declared across active meshes. */
	totalStreamingPages: number;
	/** Queued missing page requests waiting for transfer slots. */
	pendingRequests: number;
	/** Currently active async HTTP/VFS page fetches. */
	inFlightFetches: number;
	/** Raw missing page count reported by the most recent completed GPU readback. */
	lastReadbackRequestCount: number;
	/** Cumulative completed GPU streaming feedback readbacks. */
	readbacksCompleted: number;
	/** Consecutive zero-request GPU readbacks observed after the latest page upload. */
	consecutiveIdleReadbacks: number;
	/** Required consecutive idle readbacks for detailReady convergence. */
	requiredStableReadbacks: number;
	/** Normalized [0..1] convergence progress for the current view's working set. */
	progress: number;
}

/** Callback signature for VirtualGeometry lifecycle events. */
export type VirtualGeometryLifecycleCallback = ( event: VirtualGeometryLifecycleEvent ) => void;

/** Option-based lifecycle configuration accepted by VirtualGeometryPass. */
export interface VirtualGeometryLifecycleOptions {
	/** Consecutive zero-request GPU readbacks required before detailReady fires (default 3). */
	detailStableReadbacks?: number;
	/** Callback invoked once after the first Virtual Geometry frame (root LOD) is recorded. */
	onFirstPaint?: VirtualGeometryLifecycleCallback | null;
	/** Callback invoked whenever streaming residency or convergence progress changes. */
	onStreamingProgress?: VirtualGeometryLifecycleCallback | null;
	/** Callback invoked whenever LOD streaming converges for the active view. */
	onDetailReady?: VirtualGeometryLifecycleCallback | null;
}

/** Base Promise wait options supporting optional timeout and AbortSignal cancellation. */
export interface VirtualGeometryWaitOptions {
	/** Rejects the returned Promise if the event has not occurred within timeoutMs milliseconds. */
	timeoutMs?: number;
	/** Optional AbortSignal to cancel waiting cleanly. */
	signal?: AbortSignal;
}

/** Promise wait options for whenDetailReady(). */
export interface VirtualGeometryDetailWaitOptions extends VirtualGeometryWaitOptions {
	/** Override required consecutive zero-request readbacks (defaults to pass.detailStableReadbacks). */
	stableReadbacks?: number;
	/** When true, waits for a fresh convergence cycle even if currently in 'ready' state. */
	waitForNextCycle?: boolean;
}

/** Internal frame-record summary forwarded into VirtualGeometryLifecycle. */
export interface VirtualGeometryFrameRecordInfo {
	/** Current renderer monotonic frame number. */
	frame: number;
	/** Count of active visible VirtualGeometryMesh instances. */
	meshCount: number;
	/** Total pinned root pages across active meshes. */
	rootPages: number;
	/** Total streaming pages declared across active meshes. */
	totalStreamingPages: number;
	/** True when streaming is enabled and at least one active asset streams out-of-core pages. */
	hasStreamingAssets: boolean;
	/** Current streaming manager telemetry snapshot. */
	streamingStats?: PageStreamingStats | null;
}

/** Internal streaming activity notification forwarded from PageStreamingManager. */
export interface VirtualGeometryStreamingActivity {
	/** Activity kind: GPU feedback readback ingestion or newly committed page upload. */
	kind: 'readback' | 'commit';
	/** Frame index associated with the readback or commit. */
	frameIndex?: number;
	/** Raw missing page count reported by the GPU PageRequestRing header. */
	rawRequestCount?: number;
	/** Updated streaming telemetry snapshot. */
	stats: PageStreamingStats;
}

/**
 * Tracks Virtual Geometry first-paint and LOD streaming convergence milestones,
 * supporting both option-based callbacks and Promise-based waiters.
 */
export class VirtualGeometryLifecycle {
	/** Required consecutive zero-request GPU readbacks before detailReady fires. */
	detailStableReadbacks: number;
	/** Option callback invoked once on firstPaint. */
	onFirstPaint: VirtualGeometryLifecycleCallback | null;
	/** Option callback invoked whenever streaming progress changes. */
	onStreamingProgress: VirtualGeometryLifecycleCallback | null;
	/** Option callback invoked whenever LOD streaming converges for the current view. */
	onDetailReady: VirtualGeometryLifecycleCallback | null;

	/** Creates a lifecycle tracker. */
	constructor( options?: VirtualGeometryLifecycleOptions );
	/** Returns an immutable snapshot of the current lifecycle state. */
	getState(): VirtualGeometryLifecycleEvent;
	/** Subscribes a listener and returns an unsubscribe function. */
	on( eventType: VirtualGeometryLifecycleEventType, listener: VirtualGeometryLifecycleCallback ): () => void;
	/** Resolves once the first Virtual Geometry frame (root LOD) has been recorded. */
	whenFirstPaint( options?: VirtualGeometryWaitOptions ): Promise<VirtualGeometryLifecycleEvent>;
	/** Resolves once LOD streaming converges for the current view. */
	whenDetailReady( options?: VirtualGeometryDetailWaitOptions ): Promise<VirtualGeometryLifecycleEvent>;
	/** Resets convergence counters so subsequent frames re-verify LOD settlement. */
	resetDetailState(): void;
	/** Records a rendered frame and emits firstPaint / resident detailReady. */
	onFrameRecorded( info: VirtualGeometryFrameRecordInfo ): void;
	/** Ingests asynchronous streaming readback or page-commit activity. */
	onStreamingActivity( activity: VirtualGeometryStreamingActivity ): void;
	/** Rejects pending waiters, clears timers, and removes all listeners. */
	dispose(): void;
}
