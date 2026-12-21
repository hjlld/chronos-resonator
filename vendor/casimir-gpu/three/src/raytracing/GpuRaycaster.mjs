import { BufferUsage } from '@casimir-gpu/gpu';
import { Quaternion, Vector3 } from '../math.mjs';
import { Layers } from '../scene.mjs';
import { waitShaderDiagnostic } from '../renderer/UniformPacker.mjs';

const RESULT_BYTES = 32;
const RAY_BYTES = 48;
function floatBits( value ) {

	const scalar = new Float32Array( [ value ] );
	return new Uint32Array( scalar.buffer )[ 0 ];

}

const RAYCAST_HLSL = `
cbuffer RaycastParams : register(b0) {
		uint tlasIndex;
		uint rayIndex;
		uint outputIndex;
		uint rayCount;
		float nearPlane;
		float farPlane;
		uint layerMask;
		uint padding;
};
struct GpuRay { float4 origin; float4 direction; float4 limits; };
struct GpuHit {
		uint hit;
		uint instanceId;
		uint primitiveIndex;
		float distance;
		float barycentric0;
		float barycentric1;
		uint reserved0;
		uint reserved1;
};
[numthreads(64, 1, 1)]
void RaycastMain(uint id : SV_DispatchThreadID) {
		if (id >= rayCount) return;
		RaytracingAccelerationStructure scene =
		ResourceDescriptorHeap[NonUniformResourceIndex(tlasIndex)];
		StructuredBuffer<GpuRay> rays = ResourceDescriptorHeap[NonUniformResourceIndex(rayIndex)];
		RWStructuredBuffer<GpuHit> hits = ResourceDescriptorHeap[NonUniformResourceIndex(outputIndex)];
		GpuRay source = rays[id];
		RayDesc ray;
		ray.Origin = source.origin.xyz;
		ray.Direction = normalize(source.direction.xyz);
		ray.TMin = max(nearPlane, source.limits.x);
		ray.TMax = min(farPlane, source.limits.y);
		RayQuery<RAY_FLAG_FORCE_OPAQUE> query;
		query.TraceRayInline(scene, RAY_FLAG_NONE, layerMask, ray);
		query.Proceed();
		GpuHit result = (GpuHit)0;
		result.instanceId = 0xffffffffu;
		result.primitiveIndex = 0xffffffffu;
		if (query.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {
		float2 bary = query.CommittedTriangleBarycentrics();
		result.hit = 1u;
		result.instanceId = query.CommittedInstanceID();
		result.primitiveIndex = query.CommittedPrimitiveIndex();
		result.distance = query.CommittedRayT();
		result.barycentric0 = bary.x;
		result.barycentric1 = bary.y;
		}
		hits[id] = result;
}`;

function directionFromCamera( camera, ndc ) {

	camera.updateMatrixWorld?.();
	const elements = camera.matrixWorld?.elements ?? camera.matrix?.elements;
	const quaternion = camera.getWorldQuaternion?.( new Quaternion() );
	let local;
	if ( camera.isOrthographicCamera ) {

		const x = camera.left + ( ndc.x + 1 ) * 0.5 * ( camera.right - camera.left );
		const y = camera.bottom + ( ndc.y + 1 ) * 0.5 * ( camera.top - camera.bottom );
		local = new Vector3( x, y, - 1 );

	} else {

		const tan = Math.tan( ( Number( camera.fov ) || 50 ) * Math.PI / 360 ) / ( camera.zoom || 1 );
		local = new Vector3( ndc.x * tan * ( camera.aspect || 1 ), ndc.y * tan, - 1 );

	}

	if ( quaternion ) return local.applyQuaternion( quaternion ).normalize();
	const x = elements[ 0 ] * local.x + elements[ 4 ] * local.y + elements[ 8 ] * local.z;
	const y = elements[ 1 ] * local.x + elements[ 5 ] * local.y + elements[ 9 ] * local.z;
	const z = elements[ 2 ] * local.x + elements[ 6 ] * local.y + elements[ 10 ] * local.z;
	return new Vector3( x, y, z ).normalize();

}

/** GPU ray-query tool for scene picking, using hardware DXR 1.1 RayQuery support. */
export class GpuRaycaster {

	/** Creates a raycaster with origin, default forward direction, depth limits, and layer mask. */
	constructor() {

		this.isGpuRaycaster = true;
		this.origin = new Vector3();
		this.direction = new Vector3( 0, 0, - 1 );
		this.near = 0;
		this.far = Infinity;
		this.layers = new Layers();
		this.mask = 0xff;
		this._compiled = null;
		this._rayBuffer = null; this._hitBuffer = null;
		this._rayBufferDevice = null; this._hitBufferDevice = null;
		this._rayCapacity = 0; this._hitCapacity = 0;

	}

	/**
		* Sets a world-space ray.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["set"]>[0]} origin - Ray origin vector.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["set"]>[1]} direction - Direction vector.
		* @returns {this} This raycaster.
		*/
	set( origin, direction ) {

		this.origin.copy( origin );
		this.direction.copy( direction ).normalize();
		return this;

	}

	/**
		* Builds a ray through normalized device coordinates.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["setFromCamera"]>[0]} ndc - Screen position with x and y.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["setFromCamera"]>[1]} camera - Perspective or orthographic camera.
		* @returns {this} This raycaster.
		*/
	setFromCamera( ndc, camera ) {

		camera.updateWorldMatrix?.( true, false );
		this.origin.copy( camera.getWorldPosition?.( new Vector3() ) ?? camera.position );
		this.direction.copy( directionFromCamera( camera, ndc ) );
		return this;

	}

	async _compile( device ) {

		if ( this._compiled?.device === device ) return this._compiled;
		await device.ready?.();
		if ( device.getAdapterInfo?.()?.apiSupport?.dxrRayQuery === false ) {

			throw new Error( 'GpuRaycaster requires hardware DXR 1.1 RayQuery' );

		}

		const shader = device.createShaderModule( {
			source: RAYCAST_HLSL, stage: 'compute', entryPoint: 'RaycastMain', target: 'cs_6_6',
		} );
		await waitShaderDiagnostic( device, shader, 'GpuRaycaster RayQuery' );
		const pipeline = device.createComputePipeline( { shader, bindless: true } );
		if ( ! pipeline?.handle ) throw new Error( 'GpuRaycaster pipeline creation failed' );
		this._compiled = { device, shader, pipeline };
		return this._compiled;

	}

	_rayData( rays ) {

		const data = new Float32Array( rays.length * 12 );
		const normalized = [];
		rays.forEach( ( ray, index ) => {

			const origin = ray.origin;
			const direction = new Vector3().copy( ray.direction ).normalize();
			const offset = index * 12;
			data.set( [ origin.x, origin.y, origin.z, 1 ], offset );
			data.set( [ direction.x, direction.y, direction.z, 0 ], offset + 4 );
			data.set( [ Number.isFinite( ray.near ) ? ray.near : this.near,
				Number.isFinite( ray.far ) ? ray.far : this.far, 0, 0 ], offset + 8 );
			normalized.push( { origin: origin.clone(), direction } );

		} );
		return { data, normalized };

	}

	/**
		* Traces multiple world-space rays against a scene.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["intersectRaysAsync"]>[0]} renderer - NativeRenderer with acceleration-structure support.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["intersectRaysAsync"]>[1]} scene - Scene to query.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["intersectRaysAsync"]>[2]} rays - Origin, direction, and optional depth limits.
		* @returns {ReturnType<import('@casimir-gpu/three').GpuRaycaster["intersectRaysAsync"]>} Hits sorted by distance.
		* @throws {Error} When DXR 1.1, shader compilation, or dispatch fails.
		*/
	async intersectRaysAsync( renderer, scene, rays ) {

		if ( ! renderer?.device?.isNative || ! rays?.length ) return [];
		const device = renderer.device;
		const compiled = await this._compile( device );
		const acceleration = renderer.accelerationStructures?.get?.( scene )?.tlas ?
			renderer.accelerationStructures.get( scene ) : renderer.updateRayTracingScene( scene );
		if ( ! acceleration?.tlas ) return [];
		const { data, normalized } = this._rayData( rays );
		if ( ! this._rayBuffer || this._rayBufferDevice !== device || this._rayCapacity < data.byteLength ) {

			if ( this._rayBuffer?.handle ) this._rayBufferDevice?.destroy?.( this._rayBuffer );
			this._rayBuffer = device.createBuffer( {
				sizeBytes: data.byteLength, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				structureStride: RAY_BYTES, bindless: true, label: 'GpuRaycaster rays',
			} );
			this._rayBufferDevice = device; this._rayCapacity = data.byteLength;

		}

		const resultBytes = rays.length * RESULT_BYTES;
		if ( ! this._hitBuffer || this._hitBufferDevice !== device || this._hitCapacity < resultBytes ) {

			if ( this._hitBuffer?.handle ) this._hitBufferDevice?.destroy?.( this._hitBuffer );
			this._hitBuffer = device.createBuffer( {
				sizeBytes: resultBytes, usage: BufferUsage.STORAGE | BufferUsage.COPY_SRC,
				bindless: true, label: 'GpuRaycaster hits', structureStride: RESULT_BYTES,
			} );
			this._hitBufferDevice = device; this._hitCapacity = resultBytes;

		}

		const rayBuffer = this._rayBuffer, hitBuffer = this._hitBuffer;
		try {

			if ( ! rayBuffer?.handle || ! hitBuffer?.handle ||
			! device.writeBuffer( rayBuffer, 0, data ) ) {

				throw new Error( 'GpuRaycaster failed to allocate its GPU ray buffers' );

			}

			const layerMask = Math.max( 1, Number( this.mask ?? this.layers.mask ?? 0xff ) ) & 0xff;
			const near = Number.isFinite( rays[ 0 ]?.near ) ? rays[ 0 ].near : this.near;
			const far = Number.isFinite( rays[ 0 ]?.far ) ? rays[ 0 ].far : this.far || 3.402823466e38;
			const requestId = ( ( Math.random() * 0xFFFFFFFF ) >>> 0 ) || 1;
			const frameTask = device._enqueueFrameTask( ( encoder ) => {

				encoder.dispatchCompute( {
					pipeline: compiled.pipeline,
					workgroups: [ Math.ceil( rays.length / 64 ), 1, 1 ],
					constants: [
						acceleration.srvIndex, device.getDescriptorIndex( rayBuffer, 'srv' ),
						device.getDescriptorIndex( hitBuffer, 'uav' ), rays.length,
						floatBits( near ), floatBits( far ), layerMask, 0,
					],
				} );
				encoder.readbackBuffer( hitBuffer, {
					offsetBytes: 0, dataBytes: resultBytes, requestId,
				} );

			} );
			const bytes = await device._waitBufferReadbackAsync( requestId, resultBytes, { frameTask } );
			const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
			const results = [];
			this.lastGpuHits = [];
			for ( let index = 0; index < rays.length; index ++ ) {

				const offset = index * RESULT_BYTES;
				const raw = {
					hit: view.getUint32( offset, true ),
					instanceId: view.getUint32( offset + 4, true ),
					primitiveIndex: view.getUint32( offset + 8, true ),
					distance: view.getFloat32( offset + 12, true ),
					barycentrics: [ view.getFloat32( offset + 16, true ), view.getFloat32( offset + 20, true ) ],
				};
				this.lastGpuHits.push( raw );
				if ( raw.hit === 0 ) continue;
				const t = view.getFloat32( offset + 12, true );
				const instanceId = view.getUint32( offset + 4, true );
				const mapping = renderer.accelerationStructures.resolveInstance( scene, instanceId );
				if ( ! mapping ) continue;
				results.push( {
					distance: t,
					point: normalized[ index ].origin.clone().addScaledVector( normalized[ index ].direction, t ),
					object: mapping.object,
					instanceId,
					faceIndex: view.getUint32( offset + 8, true ),
					barycentrics: [
						view.getFloat32( offset + 16, true ), view.getFloat32( offset + 20, true ),
					],
					rayIndex: index,
				} );

			}

			return results.sort( ( a, b ) => a.distance - b.distance );

		} catch ( error ) {

			throw error;

		}

	}

	/**
		* Traces the configured ray against a scene.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["intersectSceneAsync"]>[0]} renderer - NativeRenderer with acceleration-structure support.
		* @param {Parameters<import('@casimir-gpu/three').GpuRaycaster["intersectSceneAsync"]>[1]} scene - Scene to query.
		* @returns {ReturnType<import('@casimir-gpu/three').GpuRaycaster["intersectSceneAsync"]>} Closest hit or null.
		* @throws {Error} When GPU ray query setup fails.
		*/
	async intersectSceneAsync( renderer, scene ) {

		const hits = await this.intersectRaysAsync( renderer, scene, [ {
			origin: this.origin.clone(), direction: this.direction.clone(),
			near: this.near, far: this.far,
		} ] );
		return hits[ 0 ] ?? null;

	}

	/** Releases the compiled ray-query shader and pipeline. */
	dispose() {

		this._compiled?.device?.destroy( this._compiled.pipeline );
		this._compiled?.device?.destroy( this._compiled.shader );
		if ( this._rayBuffer?.handle ) this._rayBufferDevice?.destroy?.( this._rayBuffer );
		if ( this._hitBuffer?.handle ) this._hitBufferDevice?.destroy?.( this._hitBuffer );
		this._rayBuffer = null; this._hitBuffer = null;
		this._rayBufferDevice = null; this._hitBufferDevice = null;
		this._rayCapacity = 0; this._hitCapacity = 0;
		this._compiled = null;

	}

}
