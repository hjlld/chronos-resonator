import type { BufferResource } from '@casimir-gpu/gpu';
import type { Material, Matrix4, Object3D } from '../../index.d.ts';
import type { VirtualGeometryAsset } from './VirtualGeometryAsset.d.ts';
import type { IClusterAccelerationBackend } from './VirtualGeometryRayTracing.d.ts';

/** Configuration options for VirtualGeometryMesh. */
export interface VirtualGeometryMeshOptions {
	/** Enable GPU frustum sphere culling (default true). */
	frustumCulled?: boolean;
	/** Enable GPU backface normal-cone culling (default true). */
	coneCulling?: boolean;
	/** Multiplier applied to screen-space LOD error threshold (default 1.0). */
	errorScale?: number;
	/** Whether the proxy BLAS casts ray-traced shadows (default true). */
	castShadow?: boolean;
	/** Whether the surface receives shadows (default true). */
	receiveShadow?: boolean;
	/** Optional ray-tracing acceleration backend override. */
	rayTracingBackend?: IClusterAccelerationBackend;
}

/** Watertight proxy geometry descriptor consumed by AccelerationStructureManager. */
export interface RayTracingProxyGeometry {
	/** Owning VirtualGeometryAsset used for BLAS caching. */
	source: VirtualGeometryAsset;
	/** Interleaved 48-byte proxy vertex buffer. */
	vertexBuffer: BufferResource;
	/** Number of proxy vertices. */
	vertexCount: number;
	/** Vertex byte stride (48). */
	vertexStride: number;
	/** Position byte offset (0). */
	vertexByteOffset: number;
	/** Normal byte offset (16). */
	normalByteOffset: number;
	/** UV byte offset (32). */
	uvByteOffset: number;
	/** Uint32 proxy index buffer. */
	indexBuffer: BufferResource;
	/** Number of proxy indices. */
	indexCount: number;
	/** Index byte offset (0). */
	indexByteOffset: number;
	/** Index element format ('uint32'). */
	indexFormat: 'uint32';
	/** Static proxy BLAS update flag. */
	allowUpdate: boolean;
	/** Monotonic asset version number. */
	version: number;
}

/**
 * Scene graph object rendering a VirtualGeometryAsset through VirtualGeometryPass.
 * Extends Object3D without setting isMesh so NativeRenderer forward passes skip it cleanly.
 */
export class VirtualGeometryMesh extends Object3D {
	/** Runtime type guard flag. */
	readonly isVirtualGeometryMesh: true;
	/** Scene object type string. */
	readonly type: string;
	/** Bound VirtualGeometryAsset. */
	asset: VirtualGeometryAsset;
	/** Single material or per-slot material array. */
	material: Material | Material[];
	/** GPU frustum culling toggle. */
	frustumCulled: boolean;
	/** GPU normal-cone backface culling toggle. */
	coneCulling: boolean;
	/** Screen-space error multiplier. */
	errorScale: number;
	/** Ray-tracing shadow casting flag. */
	castShadow: boolean;
	/** Shadow receiving flag. */
	receiveShadow: boolean;
	/** Active ray-tracing acceleration backend. */
	rayTracingBackend: IClusterAccelerationBackend;

	/** Creates a VirtualGeometryMesh. */
	constructor(
		asset: VirtualGeometryAsset,
		material?: Material | Material[],
		options?: VirtualGeometryMeshOptions,
	);
	/** Returns the previous frame's world transform matrix for motion vector computation. */
	getPreviousWorldMatrix(): Matrix4;
	/** Snapshots current matrixWorld as previous-frame transform after frame recording. */
	commitWorldMatrix(): void;
	/** Exposes the embedded watertight proxy mesh to AccelerationStructureManager. */
	getRayTracingGeometry(): RayTracingProxyGeometry | null;
}
