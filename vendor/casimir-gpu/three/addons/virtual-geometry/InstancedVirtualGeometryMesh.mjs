import { BufferUsage } from '@casimir-gpu/gpu';
import { InstancedBufferAttribute } from '../../src/geometry.mjs';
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
 * Massive GPU-instanced virtual geometry mesh supporting hundreds of thousands
 * of instances culled on the GPU via Frustum + Two-Pass HZB occlusion.
 */
export class InstancedVirtualGeometryMesh extends VirtualGeometryMesh {

	/**
	 * Creates an InstancedVirtualGeometryMesh with identity-initialized instance transforms.
	 * @param {import('./VirtualGeometryAsset.mjs').VirtualGeometryAsset} asset - Prepared VirtualGeometryAsset.
	 * @param {import('../../index.d.ts').Material | import('../../index.d.ts').Material[]} [material] - Material or per-slot material array.
	 * @param {number} [count=1] - Maximum instance capacity.
	 * @param {import('./VirtualGeometryMesh.d.ts').VirtualGeometryMeshOptions} [options] - Culling and LOD options.
	 */
	constructor( asset, material = new MeshStandardMaterial(), count = 1, options = {} ) {

		super( asset, material, options );
		const safeCount = Math.max( 1, Math.trunc( Number( count ) || 1 ) );
		this.isInstancedVirtualGeometryMesh = true;
		this.isInstancedMesh = true;
		this.type = 'InstancedVirtualGeometryMesh';
		this.count = safeCount;
		this.maxCount = safeCount;

		const matrices = new Float32Array( safeCount * 16 );
		for ( let i = 0; i < safeCount; i ++ ) {

			const o = i * 16;
			matrices[ o ] = 1;
			matrices[ o + 5 ] = 1;
			matrices[ o + 10 ] = 1;
			matrices[ o + 15 ] = 1;

		}

		this.instanceMatrix = new InstancedBufferAttribute( matrices, 16 );
		this.prevInstanceMatrices = new Float32Array( matrices );
		this._gpuMatrices = null;
		this._gpuPrevMatrices = null;
		this._device = null;
		this._uploadedVersion = - 1;
		this._hasPrevSnapshot = false;

	}

	/**
	 * Writes a 4x4 local transform matrix for one instance.
	 * @param {number} index - Zero-based instance index.
	 * @param {import('../../index.d.ts').Matrix4} matrix - Source transform matrix.
	 * @returns {void}
	 */
	setMatrixAt( index, matrix ) {

		const i = Math.trunc( index );
		if ( i < 0 || i >= this.maxCount ) return;
		this.instanceMatrix.array.set( matrix.elements, i * 16 );
		this.instanceMatrix.needsUpdate = true;

	}

	/**
	 * Copies one instance's 4x4 local transform matrix into target.
	 * @param {number} index - Zero-based instance index.
	 * @param {import('../../index.d.ts').Matrix4} target - Destination Matrix4.
	 * @returns {import('../../index.d.ts').Matrix4} The populated target matrix.
	 */
	getMatrixAt( index, target ) {

		const i = Math.trunc( index );
		if ( i >= 0 && i < this.maxCount ) {

			target.fromArray( this.instanceMatrix.array, i * 16 );

		}

		return target;

	}

	/**
	 * Ensures current and previous instance matrix buffers are allocated and synced on GPU.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @returns {{ currSrv: number, prevSrv: number, count: number }} Bindless SRV indices and active count.
	 */
	syncInstanceBuffers( device ) {

		this._device = device;
		const activeCount = Math.max( 0, Math.min( this.count, this.maxCount ) );
		const byteLength = Math.max( 64, this.maxCount * 64 );

		if ( ! this._gpuMatrices ) {

			this._gpuMatrices = device.createBuffer( {
				sizeBytes: byteLength,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				structureStride: 64,
				bindless: true,
				label: `VG Instanced Matrices (${this.maxCount})`,
			} );
			this._gpuPrevMatrices = device.createBuffer( {
				sizeBytes: byteLength,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				structureStride: 64,
				bindless: true,
				label: `VG Instanced PrevMatrices (${this.maxCount})`,
			} );
			if ( ! this._gpuMatrices?.handle || ! this._gpuPrevMatrices?.handle ) {

				throw new Error( 'InstancedVirtualGeometryMesh failed allocating GPU matrix buffers' );

			}

		}

		if ( this._uploadedVersion !== this.instanceMatrix.version ) {

			const currArr = this.instanceMatrix.array;
			const currBytes = new Uint8Array( currArr.buffer, currArr.byteOffset, currArr.byteLength );
			if ( ! this._hasPrevSnapshot ) {

				this.prevInstanceMatrices.set( currArr );
				this._hasPrevSnapshot = true;

			}

			const prevBytes = new Uint8Array(
				this.prevInstanceMatrices.buffer,
				this.prevInstanceMatrices.byteOffset,
				this.prevInstanceMatrices.byteLength,
			);
			writeChunked( device, this._gpuPrevMatrices, prevBytes );
			writeChunked( device, this._gpuMatrices, currBytes );
			this.prevInstanceMatrices.set( currArr );
			this._uploadedVersion = this.instanceMatrix.version;

		}

		return {
			currSrv: device.getDescriptorIndex( this._gpuMatrices, 'srv' ),
			prevSrv: device.getDescriptorIndex( this._gpuPrevMatrices, 'srv' ),
			count: activeCount,
		};

	}

	/**
	 * Releases GPU instance matrix buffers owned by this mesh.
	 * @returns {void}
	 */
	dispose() {

		if ( this._device ) {

			if ( this._gpuMatrices ) this._device.destroy( this._gpuMatrices );
			if ( this._gpuPrevMatrices ) this._device.destroy( this._gpuPrevMatrices );

		}

		this._gpuMatrices = null;
		this._gpuPrevMatrices = null;
		this._device = null;

	}

}
