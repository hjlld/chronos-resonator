import { Matrix4 } from '../../src/math.mjs';
import { MeshStandardMaterial } from '../../src/materials.mjs';
import { Object3D } from '../../src/scene.mjs';
import { DEFAULT_PROXY_BLAS_BACKEND } from './VirtualGeometryRayTracing.mjs';

/**
 * Scene graph object rendering a VirtualGeometryAsset through VirtualGeometryPass.
 * Extends Object3D without setting isMesh so NativeRenderer forward passes skip it cleanly.
 */
export class VirtualGeometryMesh extends Object3D {

	/**
	 * Creates a VirtualGeometryMesh.
	 * @param {import('./VirtualGeometryAsset.mjs').VirtualGeometryAsset} asset - Prepared VirtualGeometryAsset.
	 * @param {import('../../index.d.ts').Material | import('../../index.d.ts').Material[]} [material] - Single material or per-slot material array.
	 * @param {import('./VirtualGeometryMesh.d.ts').VirtualGeometryMeshOptions} [options] - Culling and LOD override options.
	 */
	constructor( asset, material = new MeshStandardMaterial(), options = {} ) {

		super();
		if ( asset?.isVirtualGeometryAsset !== true ) {

			throw new TypeError( 'VirtualGeometryMesh requires a VirtualGeometryAsset' );

		}

		this.isVirtualGeometryMesh = true;
		this.type = 'VirtualGeometryMesh';
		this.asset = asset;
		this.material = material;
		this.frustumCulled = options.frustumCulled !== false;
		this.coneCulling = options.coneCulling !== false;
		this.errorScale = Math.max( 0.01, Number( options.errorScale ) || 1.0 );
		this.castShadow = options.castShadow !== false;
		this.receiveShadow = options.receiveShadow !== false;
		this.rayTracingBackend = options.rayTracingBackend || DEFAULT_PROXY_BLAS_BACKEND;
		this._prevMatrixWorld = new Matrix4();
		this._hasPrevMatrixWorld = false;

	}

	/**
	 * Returns the previous frame's world transform matrix (or current matrixWorld on frame 0).
	 * @returns {import('../../index.d.ts').Matrix4} Previous frame world matrix.
	 */
	getPreviousWorldMatrix() {

		return this._hasPrevMatrixWorld ? this._prevMatrixWorld : this.matrixWorld;

	}

	/**
	 * Snapshots current matrixWorld as previous-frame transform for motion vector calculation.
	 * @returns {void}
	 */
	commitWorldMatrix() {

		this._prevMatrixWorld.copy( this.matrixWorld );
		this._hasPrevMatrixWorld = true;

	}

	/**
	 * Exposes the embedded watertight proxy mesh to AccelerationStructureManager (VG-0 protocol).
	 * @returns {import('./VirtualGeometryMesh.d.ts').RayTracingProxyGeometry | null} Proxy geometry descriptor or null if unavailable.
	 */
	getRayTracingGeometry() {

		return this.rayTracingBackend.getGeometryDescriptor( this.asset );

	}

}
