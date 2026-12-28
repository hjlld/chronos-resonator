import { CVG_PROXY_VERTEX_BYTES } from './CvgFormat.mjs';

/**
 * Watertight Proxy BLAS acceleration-structure backend for VirtualGeometryMesh.
 * Compatible with Retail Agility SDK 1.621 across NVIDIA, AMD, and Intel GPUs
 * via the generic VG-0 getRayTracingGeometry() protocol.
 */
export class ProxyBlasBackend {

	/**
	 * Creates a ProxyBlasBackend instance.
	 */
	constructor() {

		this.backendName = 'proxy-blas';
		this.supportsClusterBlas = false;

	}

	/**
	 * Builds a ray-tracing geometry descriptor from a VirtualGeometryAsset's embedded proxy mesh.
	 * @param {import('./VirtualGeometryAsset.mjs').VirtualGeometryAsset} asset - Uploaded VirtualGeometryAsset.
	 * @returns {import('./VirtualGeometryMesh.d.ts').RayTracingProxyGeometry | null} Proxy geometry descriptor or null.
	 */
	getGeometryDescriptor( asset ) {

		const vBuf = asset?.gpu?.proxyVertices;
		const iBuf = asset?.gpu?.proxyIndices;
		const h = asset?.header;
		if ( ! vBuf?.handle || ! iBuf?.handle || ! h?.proxyVertexCount || ! h?.proxyIndexCount ) {

			return null;

		}

		return {
			source: asset,
			vertexBuffer: vBuf,
			vertexCount: h.proxyVertexCount,
			vertexStride: CVG_PROXY_VERTEX_BYTES,
			vertexByteOffset: 0,
			normalByteOffset: 16,
			uvByteOffset: 32,
			indexBuffer: iBuf,
			indexCount: h.proxyIndexCount,
			indexByteOffset: 0,
			indexFormat: 'uint32',
			allowUpdate: false,
			version: asset.version,
		};

	}

}

/**
 * Shared singleton ProxyBlasBackend instance used by VirtualGeometryMesh by default.
 * @type {ProxyBlasBackend}
 */
export const DEFAULT_PROXY_BLAS_BACKEND = new ProxyBlasBackend();

/**
 * Probes adapter capabilities and returns the strongest supported cluster ray-tracing backend.
 * Currently returns ProxyBlasBackend (Agility SDK 1.621 retail) and reserves clean upgrade
 * detection for future Retail Agility SDK 1.722+ Cluster Acceleration Structures (CLAS).
 * @param {import('@casimir-gpu/gpu').NativeGpuDevice | null} [device=null] - Optional native GPU device.
 * @returns {import('./VirtualGeometryRayTracing.d.ts').IClusterAccelerationBackend} Selected acceleration backend.
 */
export function probeClusterAccelerationBackend( device = null ) {

	const info = device?.getAdapterInfo?.();
	void info;
	return DEFAULT_PROXY_BLAS_BACKEND;

}
