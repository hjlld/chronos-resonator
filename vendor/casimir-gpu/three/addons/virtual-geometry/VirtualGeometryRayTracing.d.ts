import type { NativeGpuDevice } from '@casimir-gpu/gpu';
import type { VirtualGeometryAsset } from './VirtualGeometryAsset.d.ts';
import type { RayTracingProxyGeometry } from './VirtualGeometryMesh.d.ts';

/** Vendor-neutral acceleration-structure backend contract (Proxy BLAS today, CLAS future). */
export interface IClusterAccelerationBackend {
	/** Active backend identifier ('proxy-blas' or future 'cluster-blas'). */
	readonly backendName: 'proxy-blas' | 'cluster-blas';
	/** True when native hardware Cluster Acceleration Structures (CLAS) are active. */
	readonly supportsClusterBlas: boolean;
	/** Builds a ray-tracing geometry descriptor for an uploaded VirtualGeometryAsset. */
	getGeometryDescriptor( asset: VirtualGeometryAsset ): RayTracingProxyGeometry | null;
}

/** Retail Agility SDK 1.621 watertight Proxy BLAS backend. */
export class ProxyBlasBackend implements IClusterAccelerationBackend {
	/** Backend identifier ('proxy-blas'). */
	readonly backendName: 'proxy-blas';
	/** False for proxy BLAS backend. */
	readonly supportsClusterBlas: false;
	/** Creates a ProxyBlasBackend. */
	constructor();
	/** Builds a ray-tracing geometry descriptor from an asset's embedded proxy mesh. */
	getGeometryDescriptor( asset: VirtualGeometryAsset ): RayTracingProxyGeometry | null;
}

/** Shared default ProxyBlasBackend singleton. */
export const DEFAULT_PROXY_BLAS_BACKEND: ProxyBlasBackend;

/** Probes adapter features and selects the strongest available cluster RT backend. */
export function probeClusterAccelerationBackend( device?: NativeGpuDevice | null ): IClusterAccelerationBackend;
