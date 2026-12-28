import type { NativeGpuDevice } from '@casimir-gpu/gpu';
import type { InstancedBufferAttribute, Material, Matrix4 } from '../../index.d.ts';
import type { VirtualGeometryAsset } from './VirtualGeometryAsset.js';
import { VirtualGeometryMesh } from './VirtualGeometryMesh.js';
import type { VirtualGeometryMeshOptions } from './VirtualGeometryMesh.js';

/** Bindless SRV handles for synced GPU instance transform buffers. */
export interface SyncedInstanceBuffers {
  /** Bindless SRV index of current-frame float4x4 instance transforms. */
  currSrv: number;
  /** Bindless SRV index of previous-frame float4x4 instance transforms. */
  prevSrv: number;
  /** Active rendered instance count. */
  count: number;
}

/**
 * Massive GPU-instanced virtual geometry mesh supporting hundreds of thousands
 * of instances culled on the GPU via Frustum + Two-Pass HZB occlusion.
 */
export class InstancedVirtualGeometryMesh extends VirtualGeometryMesh {
  /** Runtime type guard flag. */
  readonly isInstancedVirtualGeometryMesh: true;
  /** Compatibility flag allowing AccelerationStructureManager to instance proxy BLAS. */
  readonly isInstancedMesh: true;
  /** Active instance count rendered each frame. */
  count: number;
  /** Allocated maximum instance capacity. */
  readonly maxCount: number;
  /** Current-frame local 4x4 transform matrix attribute. */
  instanceMatrix: InstancedBufferAttribute;
  /** Previous-frame local 4x4 transform snapshot for motion vectors. */
  readonly prevInstanceMatrices: Float32Array;

  /**
   * Creates an InstancedVirtualGeometryMesh with identity-initialized instance transforms.
   * @param {VirtualGeometryAsset} asset - Prepared VirtualGeometryAsset.
   * @param {Material | Material[]} [material] - Material or per-slot material array.
   * @param {number} [count] - Maximum instance capacity.
   * @param {VirtualGeometryMeshOptions} [options] - Culling and LOD options.
   */
  constructor(
    asset: VirtualGeometryAsset,
    material?: Material | Material[],
    count?: number,
    options?: VirtualGeometryMeshOptions,
  );
  /** Writes a 4x4 local transform matrix for one instance. */
  setMatrixAt( index: number, matrix: Matrix4 ): void;
  /** Copies one instance's 4x4 local transform matrix into target. */
  getMatrixAt( index: number, target: Matrix4 ): Matrix4;
  /** Ensures current and previous instance matrix buffers are allocated and synced on GPU. */
  syncInstanceBuffers( device: NativeGpuDevice ): SyncedInstanceBuffers;
  /** Releases GPU instance matrix buffers owned by this mesh. */
  dispose(): void;
}
