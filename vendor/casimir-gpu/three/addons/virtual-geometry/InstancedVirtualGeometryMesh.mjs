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
		this.instanceColor = null;
		this._gpuMatrices = null;
		this._gpuPrevMatrices = null;
		this._gpuColors = null;
		this._device = null;
		this._uploadedVersion = - 1;
		this._uploadedColorVersion = - 1;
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
	 * Writes an RGB instance color tint for one instance.
	 * @param {number} index - Zero-based instance index.
	 * @param {import('../../index.d.ts').Color} color - Linear RGB color value.
	 * @returns {void}
	 */
	setColorAt( index, color ) {

		const i = Math.trunc( index );
		if ( i < 0 || i >= this.maxCount ) return;
		if ( this.instanceColor === null ) {

			const colors = new Float32Array( this.maxCount * 3 );
			colors.fill( 1 );
			this.instanceColor = new InstancedBufferAttribute( colors, 3 );

		}

		const o = i * 3;
		this.instanceColor.array[ o ] = Number( color?.r ?? 1 );
		this.instanceColor.array[ o + 1 ] = Number( color?.g ?? 1 );
		this.instanceColor.array[ o + 2 ] = Number( color?.b ?? 1 );
		this.instanceColor.needsUpdate = true;

	}

	/**
	 * Copies one instance's RGB color tint into target.
	 * @param {number} index - Zero-based instance index.
	 * @param {import('../../index.d.ts').Color} target - Destination Color.
	 * @returns {import('../../index.d.ts').Color} Populated target color.
	 */
	getColorAt( index, target ) {

		const i = Math.trunc( index );
		const o = i * 3;
		const r = this.instanceColor && i >= 0 && i < this.maxCount ? this.instanceColor.array[ o ] : 1;
		const g = this.instanceColor && i >= 0 && i < this.maxCount ? this.instanceColor.array[ o + 1 ] : 1;
		const b = this.instanceColor && i >= 0 && i < this.maxCount ? this.instanceColor.array[ o + 2 ] : 1;
		if ( typeof target?.setRGB === 'function' ) return target.setRGB( r, g, b );
		if ( target ) { target.r = r; target.g = g; target.b = b; }
		return target;

	}

	/**
	 * Ensures current and previous instance matrix buffers are allocated and synced on GPU.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @returns {{ currSrv: number, prevSrv: number, colorSrv: number, count: number }} Bindless SRV indices and active count.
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

		let colorSrv = 0;
		if ( this.instanceColor !== null ) {

			if ( ! this._gpuColors ) {

				this._gpuColors = device.createBuffer( {
					sizeBytes: Math.max( 12, this.maxCount * 12 ),
					usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
					structureStride: 12,
					bindless: true,
					label: `VG Instanced Colors (${this.maxCount})`,
				} );
				if ( ! this._gpuColors?.handle ) {

					throw new Error( 'InstancedVirtualGeometryMesh failed allocating GPU color buffer' );

				}

			}

			if ( this._uploadedColorVersion !== this.instanceColor.version ) {

				const cArr = this.instanceColor.array;
				const cBytes = new Uint8Array( cArr.buffer, cArr.byteOffset, cArr.byteLength );
				writeChunked( device, this._gpuColors, cBytes );
				this._uploadedColorVersion = this.instanceColor.version;

			}

			colorSrv = device.getDescriptorIndex( this._gpuColors, 'srv' );

		}

		return {
			currSrv: device.getDescriptorIndex( this._gpuMatrices, 'srv' ),
			prevSrv: device.getDescriptorIndex( this._gpuPrevMatrices, 'srv' ),
			colorSrv,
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
			if ( this._gpuColors ) this._device.destroy( this._gpuColors );

		}

		this._gpuMatrices = null;
		this._gpuPrevMatrices = null;
		this._gpuColors = null;
		this._device = null;

	}

}
