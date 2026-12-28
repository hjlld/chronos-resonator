import type { NativeGpuDevice } from '@casimir-gpu/gpu';
import type { Material, Matrix4, Skeleton } from '../../index.d.ts';
import type { VirtualGeometryAsset } from './VirtualGeometryAsset.js';
import { VirtualGeometryMesh } from './VirtualGeometryMesh.js';
import type { VirtualGeometryMeshOptions } from './VirtualGeometryMesh.js';

/** Options for SkinnedVirtualGeometryMesh. */
export interface SkinnedVirtualGeometryMeshOptions extends VirtualGeometryMeshOptions {
	/** Optional Three.js Skeleton bound to this skinned virtual geometry mesh. */
	skeleton?: Skeleton | null;
	/** Bone palette capacity when manually updating bone matrices without a Skeleton. */
	boneCount?: number;
}

/** GPU bone palette descriptors returned by syncBoneMatrices. */
export interface SyncedBoneBuffers {
	/** Bindless SRV index of current-frame bone skinning matrices. */
	currBonesSrv: number;
	/** Bindless SRV index of previous-frame bone skinning matrices (for motion vectors). */
	prevBonesSrv: number;
	/** Active bone palette count. */
	boneCount: number;
}

/**
 * Skinned Virtual Geometry mesh supporting visible-cut 4-bone Linear Blend Skinning,
 * dynamic bone-deformed cluster bounds, and exact dual-frame skeletal motion vectors.
 */
export class SkinnedVirtualGeometryMesh extends VirtualGeometryMesh {
	/** Runtime type guard flag. */
	readonly isSkinnedVirtualGeometryMesh: true;
	/** Bound Three.js Skeleton or null. */
	skeleton: Skeleton | null;
	/** Active bone count. */
	boneCount: number;
	/** CPU mirror of current-frame skinning matrices. */
	boneMatrices: Float32Array;
	/** CPU mirror of previous-frame skinning matrices. */
	prevBoneMatrices: Float32Array;

	/** Creates a SkinnedVirtualGeometryMesh. */
	constructor(
		asset: VirtualGeometryAsset,
		material?: Material | Material[],
		options?: SkinnedVirtualGeometryMeshOptions,
	);
	/** Binds a Three.js Skeleton for automatic per-frame bone palette synchronization. */
	bind( skeleton: Skeleton ): this;
	/** Writes one skinning palette matrix directly. */
	setBoneMatrixAt( boneIndex: number, matrix: Matrix4 ): void;
	/** Copies one skinning palette matrix into target. */
	getBoneMatrixAt( boneIndex: number, target: Matrix4 ): Matrix4;
	/** Uploads current and previous bone matrix palettes to GPU. */
	syncBoneMatrices( device: NativeGpuDevice ): SyncedBoneBuffers;
	/** Releases GPU bone palette buffers. */
	dispose(): void;
}
