import { BufferUsage } from '@casimir-gpu/gpu';

/**
 * Byte stride of one GPU VgMaterialRecord entry (5 x float4/uint4 = 80 bytes).
 * @type {number}
 */
export const VG_MATERIAL_RECORD_BYTES = 80;
const MATERIAL_RECORD_WORDS = VG_MATERIAL_RECORD_BYTES / 4;

/**
 * Material record bit flags shared between JS packer and HLSL Resolve / Masked shaders.
 * @type {Readonly<{ ALPHA_MASKED: number, DOUBLE_SIDED: number, PACKED_MR_GB: number }>}
 */
export const VgMaterialFlag = Object.freeze( {
	ALPHA_MASKED: 1,
	DOUBLE_SIDED: 2,
	PACKED_MR_GB: 4,
} );

function readColorRgb( color, fallback ) {

	if ( typeof color === 'number' ) {

		return [ ( ( color >> 16 ) & 255 ) / 255, ( ( color >> 8 ) & 255 ) / 255, ( color & 255 ) / 255 ];

	}

	if ( color && typeof color.r === 'number' ) {

		return [ color.r, color.g, color.b ];

	}

	return fallback;

}

function resolveTexIndex( texture, textureIndexer ) {

	if ( ! texture ) return 0;
	if ( typeof texture === 'number' && texture > 0 ) return Math.trunc( texture );
	if ( typeof texture.bindlessSrvIndex === 'number' && texture.bindlessSrvIndex > 0 ) {

		return Math.trunc( texture.bindlessSrvIndex );

	}

	if ( typeof textureIndexer === 'function' ) {

		return Math.max( 0, Math.trunc( Number( textureIndexer( texture ) ) || 0 ) );

	}

	return 0;

}

/**
 * Packs per-mesh and per-slot materials from active VirtualGeometryMesh objects
 * into a single bindless GPU StructuredBuffer<VgMaterialRecord> for Bin 0 Uber-PBR
 * deferred resolve and Alpha-Test Masked HW rasterization.
 */
export class VirtualGeometryMaterialTable {

	/**
	 * Creates a VirtualGeometryMaterialTable.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 */
	constructor( device ) {

		this.device = device;
		this.buffer = null;
		this.srvIndex = 0;
		this.capacity = 0;
		this.count = 0;
		this._f32 = null;
		this._u32 = null;

	}

	_ensureCapacity( required ) {

		const needed = Math.max( 16, required );
		if ( this.capacity >= needed && this.buffer ) return;
		const nextCap = 1 << Math.ceil( Math.log2( needed ) );
		if ( this.buffer ) this.device.destroy( this.buffer );
		this.buffer = this.device.createBuffer( {
			sizeBytes: nextCap * VG_MATERIAL_RECORD_BYTES,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			structureStride: VG_MATERIAL_RECORD_BYTES,
			bindless: true,
			label: 'VG Material Table',
		} );
		if ( ! this.buffer?.handle ) throw new Error( 'VirtualGeometryMaterialTable failed allocating GPU buffer' );
		this.srvIndex = this.device.getDescriptorIndex( this.buffer, 'srv' );
		this.capacity = nextCap;
		this._f32 = new Float32Array( nextCap * MATERIAL_RECORD_WORDS );
		this._u32 = new Uint32Array( this._f32.buffer );

	}

	/**
	 * Packs materials for all visible virtual geometry meshes and uploads them to GPU.
	 * Returns per-mesh material span descriptors `{ materialBase, materialCount, hasMasked, hasCustomBin, maxWpoDisplacement }`.
	 * @param {import('./VirtualGeometryMesh.mjs').VirtualGeometryMesh[]} meshes - Visible virtual geometry meshes.
	 * @param {((texture: unknown) => number) | null} [textureIndexer=null] - Bindless texture SRV resolver.
	 * @param {((material: unknown) => number) | null} [binResolver=null] - Optional custom material bin ID resolver.
	 * @returns {import('./VirtualGeometryMaterialTable.d.ts').VirtualGeometryBatchMaterialSpan[]} Per-mesh material spans.
	 */
	sync( meshes, textureIndexer = null, binResolver = null ) {

		let totalSlots = 0;
		const spans = [];
		for ( const mesh of meshes ) {

			const slotCount = Math.max(
				1,
				mesh.asset?.header?.materialSlotCount || 1,
				Array.isArray( mesh.material ) ? mesh.material.length : 1,
			);
			spans.push( {
				materialBase: totalSlots,
				materialCount: slotCount,
				hasMasked: false,
				hasCustomBin: false,
				maxWpoDisplacement: 0,
			} );
			totalSlots += slotCount;

		}

		this._ensureCapacity( totalSlots );
		const f32 = this._f32;
		const u32 = this._u32;

		for ( let m = 0; m < meshes.length; m ++ ) {

			const mesh = meshes[ m ];
			const span = spans[ m ];
			const matList = Array.isArray( mesh.material ) ? mesh.material : [ mesh.material ];
			const cvgSlots = mesh.asset?.materials || [];

			for ( let s = 0; s < span.materialCount; s ++ ) {

				const mat = matList[ Math.min( s, matList.length - 1 ) ] || {};
				const cvgSlot = cvgSlots[ s ] || null;
				const base = ( span.materialBase + s ) * MATERIAL_RECORD_WORDS;

				const col = readColorRgb( mat.color, [ 0.8, 0.8, 0.8 ] );
				const opacity = typeof mat.opacity === 'number' ? mat.opacity : 1.0;
				const emi = readColorRgb( mat.emissive, [ 0, 0, 0 ] );
				const emiInt = typeof mat.emissiveIntensity === 'number' ? mat.emissiveIntensity : 1.0;
				const alphaCutoff = Math.max(
					Number( mat.alphaTest ) || 0,
					cvgSlot?.alphaMode === 1 ? ( Number( cvgSlot.alphaCutoff ) || 0.5 ) : 0,
				);
				const roughness = typeof mat.roughness === 'number' ? mat.roughness : 0.7;
				const metalness = typeof mat.metalness === 'number' ? mat.metalness : 0.0;
				const nScaleX = typeof mat.normalScale?.x === 'number' ? mat.normalScale.x : 1.0;
				const nScaleY = typeof mat.normalScale?.y === 'number' ? mat.normalScale.y : 1.0;

				const baseMap = resolveTexIndex( mat.map, textureIndexer );
				const normalMap = resolveTexIndex( mat.normalMap, textureIndexer );
				const roughMap = resolveTexIndex( mat.roughnessMap, textureIndexer );
				const metalMap = resolveTexIndex( mat.metalnessMap, textureIndexer );
				const emissiveMap = resolveTexIndex( mat.emissiveMap, textureIndexer );

				const isMasked = alphaCutoff > 0.0;
				const isDoubleSided = mat.side === 2 || Boolean( ( cvgSlot?.flags ?? 0 ) & 1 );
				const packedMrGb = Boolean( mat.roughnessMap && mat.roughnessMap === mat.metalnessMap );
				const flags = ( isMasked ? VgMaterialFlag.ALPHA_MASKED : 0 ) |
					( isDoubleSided ? VgMaterialFlag.DOUBLE_SIDED : 0 ) |
					( packedMrGb ? VgMaterialFlag.PACKED_MR_GB : 0 );
				if ( isMasked ) span.hasMasked = true;

				f32[ base + 0 ] = col[ 0 ];
				f32[ base + 1 ] = col[ 1 ];
				f32[ base + 2 ] = col[ 2 ];
				f32[ base + 3 ] = opacity;
				f32[ base + 4 ] = emi[ 0 ] * emiInt;
				f32[ base + 5 ] = emi[ 1 ] * emiInt;
				f32[ base + 6 ] = emi[ 2 ] * emiInt;
				f32[ base + 7 ] = alphaCutoff;
				f32[ base + 8 ] = roughness;
				f32[ base + 9 ] = metalness;
				f32[ base + 10 ] = nScaleX;
				f32[ base + 11 ] = nScaleY;
				u32[ base + 12 ] = baseMap;
				u32[ base + 13 ] = normalMap;
				u32[ base + 14 ] = roughMap;
				u32[ base + 15 ] = metalMap;
				const resolvedBin = typeof binResolver === 'function'
					? Math.max( 0, Math.trunc( Number( binResolver( mat ) ) || 0 ) )
					: Math.max( 0, Math.trunc( Number( mat.virtualGeometryBinId ) || 0 ) );
				const wpoDisp = Math.max( 0, Number( mat.maxWpoDisplacement ) || 0 );
				if ( resolvedBin > 0 ) span.hasCustomBin = true;
				if ( wpoDisp > span.maxWpoDisplacement ) span.maxWpoDisplacement = wpoDisp;

				u32[ base + 16 ] = emissiveMap;
				u32[ base + 17 ] = flags;
				u32[ base + 18 ] = resolvedBin;
				u32[ base + 19 ] = 0;

			}

		}

		this.count = totalSlots;
		if ( totalSlots > 0 ) {

			this.device.writeBuffer(
				this.buffer, 0,
				new Uint8Array( this._f32.buffer, 0, totalSlots * VG_MATERIAL_RECORD_BYTES ),
			);

		}

		return spans;

	}

	/**
	 * Releases the GPU material table buffer.
	 * @returns {void}
	 */
	dispose() {

		if ( this.buffer ) this.device.destroy( this.buffer );
		this.buffer = null;
		this.srvIndex = 0;
		this.capacity = 0;
		this.count = 0;

	}

}
