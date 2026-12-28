import type { BufferResource, NativeGpuDevice } from '@casimir-gpu/gpu';
import type { VirtualGeometryMesh } from './VirtualGeometryMesh.d.ts';

/** Byte stride of one GPU VgMaterialRecord entry (80 bytes). */
export const VG_MATERIAL_RECORD_BYTES: number;

/** Material record flag bitmask constants. */
export const VgMaterialFlag: Readonly<{
	/** Alpha-test masked material requiring hardware discard rasterization. */
	ALPHA_MASKED: number;
	/** Double-sided material disabling backface culling. */
	DOUBLE_SIDED: number;
	/** glTF combined metallic-roughness texture layout (.g roughness, .b metalness). */
	PACKED_MR_GB: number;
}>;

/** Per-mesh material range descriptor returned by VirtualGeometryMaterialTable.sync. */
export interface VirtualGeometryBatchMaterialSpan {
	/** Starting index in the flat GPU VgMaterialRecord buffer. */
	materialBase: number;
	/** Number of material slots owned by this mesh. */
	materialCount: number;
	/** True when any slot on this mesh uses alpha-test masking. */
	hasMasked: boolean;
	/** True when any slot on this mesh resolves through a custom TSL/HLSL material bin (1..31). */
	hasCustomBin: boolean;
	/** Conservative maximum WPO displacement in local meters across this mesh's materials. */
	maxWpoDisplacement: number;
}

/** GPU material record table supporting Bin 0 Uber-PBR resolve and Alpha-Test masking. */
export class VirtualGeometryMaterialTable {
	/** Owning native GPU device. */
	readonly device: NativeGpuDevice;
	/** Underlying GPU StructuredBuffer<VgMaterialRecord>. */
	buffer: BufferResource | null;
	/** Bindless SRV descriptor index of the material table buffer. */
	srvIndex: number;
	/** Allocated material record capacity. */
	capacity: number;
	/** Active material records uploaded this frame. */
	count: number;

	/** Creates a VirtualGeometryMaterialTable. */
	constructor( device: NativeGpuDevice );
	/** Packs and uploads materials for all visible virtual geometry meshes. */
	sync(
		meshes: VirtualGeometryMesh[],
		textureIndexer?: ( ( texture: unknown ) => number ) | null,
		binResolver?: ( ( material: unknown ) => number ) | null,
	): VirtualGeometryBatchMaterialSpan[];
	/** Releases the GPU material table buffer. */
	dispose(): void;
}
