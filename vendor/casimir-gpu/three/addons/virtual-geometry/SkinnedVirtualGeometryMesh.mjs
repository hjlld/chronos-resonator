import { BufferUsage } from '@casimir-gpu/gpu';
import { MeshStandardMaterial } from '../../src/materials.mjs';
import { VirtualGeometryMesh } from './VirtualGeometryMesh.mjs';

const MAX_UPLOAD_SLICE_BYTES = 4 * 1024 * 1024;

function writeChunked( device, buffer, bytes ) {

	for ( let offset = 0; offset < bytes.byteLength; offset += MAX_UPLOAD_SLICE_BYTES ) {

		const slice = bytes.subarray( offset, Math.min( bytes.byteLength, offset + MAX_UPLOAD_SLICE_BYTES ) );
		if ( ! device.writeBuffer( buffer, offset, slice ) ) return false;

	}

	return true;

}

/**
 * Skinned Virtual Geometry mesh supporting visible-cut 4-bone Linear Blend Skinning (LBS),
 * per-cluster bone-deformed conservative culling bounds, and dual-frame skeletal motion vectors.
 * Static assets pay 0-byte and 0-branch overhead.
 */
export class SkinnedVirtualGeometryMesh extends VirtualGeometryMesh {

	/**
	 * Creates a SkinnedVirtualGeometryMesh.
	 * @param {import('./VirtualGeometryAsset.mjs').VirtualGeometryAsset} asset - Skinned .cvg VirtualGeometryAsset.
	 * @param {import('../../index.d.ts').Material | import('../../index.d.ts').Material[]} [material] - Material or per-slot material array.
	 * @param {import('./SkinnedVirtualGeometryMesh.d.ts').SkinnedVirtualGeometryMeshOptions} [options] - Skeleton, boneCount, and culling options.
	 */
	constructor( asset, material = new MeshStandardMaterial(), options = {} ) {

		super( asset, material, options );
		this.isSkinnedVirtualGeometryMesh = true;
		this.type = 'SkinnedVirtualGeometryMesh';
		this.skeleton = options.skeleton || null;
		const initialBones = Math.max(
			1,
			Math.trunc( Number( options.boneCount ) || this.skeleton?.bones?.length || 1 ),
		);
		this.boneCount = initialBones;
		this.boneMatrices = new Float32Array( initialBones * 16 );
		this.prevBoneMatrices = new Float32Array( initialBones * 16 );
		for ( let i = 0; i < initialBones; i ++ ) {

			const o = i * 16;
			this.boneMatrices[ o ] = this.prevBoneMatrices[ o ] = 1;
			this.boneMatrices[ o + 5 ] = this.prevBoneMatrices[ o + 5 ] = 1;
			this.boneMatrices[ o + 10 ] = this.prevBoneMatrices[ o + 10 ] = 1;
			this.boneMatrices[ o + 15 ] = this.prevBoneMatrices[ o + 15 ] = 1;

		}

		this._bonesDirty = true;
		this._hasPrevBones = false;
		this._device = null;
		this._gpuCurrBones = null;
		this._gpuPrevBones = null;
		this._gpuBoneCapacity = 0;

	}

	/**
	 * Binds a Three.js Skeleton whose boneMatrices will be synced automatically every frame.
	 * @param {import('../../index.d.ts').Skeleton} skeleton - Three.js Skeleton instance.
	 * @returns {this} This mesh.
	 */
	bind( skeleton ) {

		this.skeleton = skeleton;
		const count = Math.max( 1, skeleton?.bones?.length || 1 );
		if ( count > this.boneCount ) {

			this.boneCount = count;
			this.boneMatrices = new Float32Array( count * 16 );
			this.prevBoneMatrices = new Float32Array( count * 16 );

		}

		this._bonesDirty = true;
		return this;

	}

	/**
	 * Writes one skinning palette matrix (boneWorld * bindInverse) directly.
	 * @param {number} boneIndex - Zero-based bone index.
	 * @param {import('../../index.d.ts').Matrix4} matrix - Skinning matrix.
	 * @returns {void}
	 */
	setBoneMatrixAt( boneIndex, matrix ) {

		const i = Math.trunc( boneIndex );
		if ( i < 0 || i >= this.boneCount ) return;
		this.boneMatrices.set( matrix.elements, i * 16 );
		this._bonesDirty = true;

	}

	/**
	 * Copies one skinning palette matrix into target.
	 * @param {number} boneIndex - Zero-based bone index.
	 * @param {import('../../index.d.ts').Matrix4} target - Destination Matrix4.
	 * @returns {import('../../index.d.ts').Matrix4} Populated target matrix.
	 */
	getBoneMatrixAt( boneIndex, target ) {

		const i = Math.trunc( boneIndex );
		if ( i >= 0 && i < this.boneCount ) {

			target.fromArray( this.boneMatrices, i * 16 );

		}

		return target;

	}

	/**
	 * Uploads current and previous frame bone matrix palettes to GPU for LBS and motion vectors.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @returns {import('./SkinnedVirtualGeometryMesh.d.ts').SyncedBoneBuffers} Bindless bone palette SRV indices.
	 */
	syncBoneMatrices( device ) {

		this._device = device;
		let source = this.boneMatrices;
		if ( this.skeleton ) {

			this.skeleton.update?.();
			if ( this.skeleton.boneMatrices && this.skeleton.boneMatrices.length >= 16 ) {

				source = this.skeleton.boneMatrices;
				this.boneCount = Math.floor( source.length / 16 );
				if ( this.prevBoneMatrices.length !== source.length ) {

					this.prevBoneMatrices = new Float32Array( source );
					this._hasPrevBones = false;

				}

				this._bonesDirty = true;

			}

		}

		const count = Math.max( 1, this.boneCount );
		if ( ! this._gpuCurrBones || this._gpuBoneCapacity < count ) {

			if ( this._gpuCurrBones ) device.destroy( this._gpuCurrBones );
			if ( this._gpuPrevBones ) device.destroy( this._gpuPrevBones );
			const byteLength = Math.max( 64, count * 64 );
			this._gpuCurrBones = device.createBuffer( {
				sizeBytes: byteLength,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				structureStride: 64, bindless: true, label: `VG CurrBones (${count})`,
			} );
			this._gpuPrevBones = device.createBuffer( {
				sizeBytes: byteLength,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				structureStride: 64, bindless: true, label: `VG PrevBones (${count})`,
			} );
			this._gpuBoneCapacity = count;
			this._bonesDirty = true;

		}

		if ( this._bonesDirty ) {

			if ( ! this._hasPrevBones ) {

				this.prevBoneMatrices.set( source );
				this._hasPrevBones = true;

			}

			writeChunked(
				device, this._gpuPrevBones,
				new Uint8Array( this.prevBoneMatrices.buffer, this.prevBoneMatrices.byteOffset, count * 64 ),
			);
			writeChunked(
				device, this._gpuCurrBones,
				new Uint8Array( source.buffer, source.byteOffset, count * 64 ),
			);
			this.prevBoneMatrices.set( source );
			this._bonesDirty = false;

		}

		return {
			currBonesSrv: device.getDescriptorIndex( this._gpuCurrBones, 'srv' ),
			prevBonesSrv: device.getDescriptorIndex( this._gpuPrevBones, 'srv' ),
			boneCount: count,
		};

	}

	/**
	 * Releases GPU bone palette buffers owned by this skinned mesh.
	 * @returns {void}
	 */
	dispose() {

		if ( this._device ) {

			if ( this._gpuCurrBones ) this._device.destroy( this._gpuCurrBones );
			if ( this._gpuPrevBones ) this._device.destroy( this._gpuPrevBones );

		}

		this._gpuCurrBones = this._gpuPrevBones = null;
		this._gpuBoneCapacity = 0;
		this._device = null;

	}

}
