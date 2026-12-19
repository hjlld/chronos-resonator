import { BufferUsage, GpuTextureFormat, TextureUsage } from '@casimir-gpu/gpu';
import { waitNextFrame, waitShaderDiagnostic } from '../renderer/UniformPacker.mjs';

const RT_LIBRARY = `
cbuffer Params : register(b0) { uint4 gParams[16]; };
struct RayPayload { float4 color; };
struct HitPayload { float4 color; };
struct Attributes { float2 barycentrics; };
[shader("raygeneration")]
void RayGen() {
  RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> output = ResourceDescriptorHeap[gParams[0].y];
  uint2 id = DispatchRaysIndex().xy;
  float2 uv = (float2(id) + 0.5f) / float2(DispatchRaysDimensions().xy);
  RayDesc ray;
  ray.Origin = float3(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, -2.0f);
  ray.Direction = float3(0.0f, 0.0f, 1.0f);
  ray.TMin = 0.01f;
  ray.TMax = 10.0f;
  RayPayload payload; payload.color = float4(0.02f, 0.04f, 0.10f, 1.0f);
  TraceRay(tlas, RAY_FLAG_FORCE_OPAQUE, 0xFF, 0, 1, 0, ray, payload);
  output[id] = payload.color;
}
[shader("miss")] void Miss(inout RayPayload payload) {
  payload.color = float4(0.03f, 0.06f, 0.18f, 1.0f);
}
[shader("closesthit")] void ClosestHit(inout HitPayload payload, Attributes attributes) {
  float2 b = attributes.barycentrics;
  payload.color = float4(1.0f - b.x - b.y, b.x, b.y, 1.0f);
}`;

const RAYQUERY_SOURCE = `
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)]
void RayQueryMain(uint3 id : SV_DispatchThreadID) {
  uint2 size = gParams[0].zw;
  if (id.x >= size.x || id.y >= size.y) return;
  RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> output = ResourceDescriptorHeap[gParams[0].y];
  float2 uv = (float2(id.xy) + 0.5f) / float2(size);
  RayDesc ray;
  ray.Origin = float3(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, -2.0f);
  ray.Direction = float3(0.0f, 0.0f, 1.0f);
  ray.TMin = 0.01f; ray.TMax = 10.0f;
  RayQuery<RAY_FLAG_FORCE_OPAQUE> query;
  query.TraceRayInline(tlas, RAY_FLAG_NONE, 0xFF, ray);
  query.Proceed();
  if (query.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {
    float2 bary = query.CommittedTriangleBarycentrics();
    output[id.xy] = float4(1.0f - bary.x - bary.y, bary.x, bary.y, 1.0f);
  } else {
    output[id.xy] = float4(0.04f, 0.08f, 0.22f, 1.0f);
  }
}`;

const RT_BUFFER_LIBRARY = `
cbuffer Params : register(b0) { uint4 gParams[16]; };
struct GpuHit {
  uint hit; uint instanceId; uint primitiveIndex; float distance;
  float barycentric0; float barycentric1; uint reserved0; uint reserved1;
};
struct Payload { GpuHit hit; };
struct Attributes { float2 barycentrics; };
[shader("raygeneration")]
void RayGen() {
  RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[gParams[0].x];
  RWStructuredBuffer<GpuHit> output =
      ResourceDescriptorHeap[NonUniformResourceIndex(gParams[0].y)];
  uint2 id = DispatchRaysIndex().xy;
  uint2 size = DispatchRaysDimensions().xy;
  float2 uv = (float2(id) + 0.5f) / float2(size);
  RayDesc ray;
  ray.Origin = float3(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, -2.0f);
  ray.Direction = float3(0.0f, 0.0f, 1.0f);
  ray.TMin = 0.01f; ray.TMax = 10.0f;
  Payload payload = (Payload)0;
  TraceRay(tlas, RAY_FLAG_FORCE_OPAQUE, 0xFF, 0, 1, 0, ray, payload);
  output[id.y * size.x + id.x] = payload.hit;
}
[shader("miss")] void Miss(inout Payload payload) { payload.hit = (GpuHit)0; }
[shader("closesthit")]
void ClosestHit(inout Payload payload, Attributes attributes) {
  payload.hit.hit = 1u;
  payload.hit.instanceId = InstanceID();
  payload.hit.primitiveIndex = PrimitiveIndex();
  payload.hit.distance = RayTCurrent();
  payload.hit.barycentric0 = attributes.barycentrics.x;
  payload.hit.barycentric1 = attributes.barycentrics.y;
}`;

const RAYQUERY_BUFFER_SOURCE = `
cbuffer Params : register(b0) { uint4 gParams[16]; };
struct GpuHit {
  uint hit; uint instanceId; uint primitiveIndex; float distance;
  float barycentric0; float barycentric1; uint reserved0; uint reserved1;
};
[numthreads(8, 8, 1)]
void RayQueryMain(uint3 id : SV_DispatchThreadID) {
  uint2 size = gParams[0].zw;
  if (id.x >= size.x || id.y >= size.y) return;
  RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[gParams[0].x];
  RWStructuredBuffer<GpuHit> output =
      ResourceDescriptorHeap[NonUniformResourceIndex(gParams[0].y)];
  float2 uv = (float2(id.xy) + 0.5f) / float2(size);
  RayDesc ray;
  ray.Origin = float3(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, -2.0f);
  ray.Direction = float3(0.0f, 0.0f, 1.0f);
  ray.TMin = 0.01f; ray.TMax = 10.0f;
  RayQuery<RAY_FLAG_FORCE_OPAQUE> query;
  query.TraceRayInline(tlas, RAY_FLAG_NONE, 0xFF, ray);
  query.Proceed();
  GpuHit result = (GpuHit)0;
  if (query.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {
    float2 bary = query.CommittedTriangleBarycentrics();
    result.hit = 1u;
    result.instanceId = query.CommittedInstanceID();
    result.primitiveIndex = query.CommittedPrimitiveIndex();
    result.distance = query.CommittedRayT();
    result.barycentric0 = bary.x; result.barycentric1 = bary.y;
  }
  output[id.y * size.x + id.x] = result;
}`;

function resourceOf( value, device = null ) {

	if ( value?.isStorageBuffer ) return value.ensure( device );
	if ( value?.isTexture && value.gpuResource ) return value.gpuResource;
	return value?.handle ? value : null;

}

function isBufferOutput( value ) {

	return value?.isStorageBuffer === true || value?.kind === 'buffer';

}

/** DXR 1.1 ray-tracing pass using ray-tracing pipeline state objects or inline RayQuery. */
export class RayTracingPass {

	/**
     * Creates a ray-tracing pass.
     * @param {ConstructorParameters<typeof import('@casimir-gpu/three').RayTracingPass>[0]} [options] - Mode, dimensions, shader entries, output, constants, and acceleration-structure manager.
     */
	constructor( options = {} ) {

		this.isRayTracingPass = true;
		this.isRenderPass = true;
		this.type = 'RayTracingPass';
		this.id = options.id || options.name || 'RayTracingPass';
		this.name = options.name || this.id;
		this.mode = options.mode === 'rayquery' ? 'rayquery' : 'rtpso';
		this.asyncCompute = options.asyncCompute === true;
		this.width = Math.max( 1, Math.trunc( Number( options.width ) || 256 ) );
		this.height = Math.max( 1, Math.trunc( Number( options.height ) || 256 ) );
		this.hlslSource = options.hlslSource || null;
		this.rayGenEntry = options.rayGenEntry || 'RayGen';
		this.missEntry = options.missEntry || 'Miss';
		this.closestHitEntry = options.closestHitEntry || 'ClosestHit';
		this.entryPoint = options.entryPoint || 'RayQueryMain';
		this.output = options.output ?? null;
		this.constants = options.constants || null;
		this.accelerationStructures = options.accelerationStructures || null;
		this._device = null;
		this._cache = null;
		this._ownedOutput = null;
		this._compiled = null;

	}

	/**
     * Compiles ray-tracing or RayQuery pipelines and optional output storage.
     * @param {Parameters<import('@casimir-gpu/three').RayTracingPass["compile"]>[0]} device - Native graphics device.
     * @param {Parameters<import('@casimir-gpu/three').RayTracingPass["compile"]>[1]} [rendererOrCache=null] - Renderer or resource cache.
     * @returns {ReturnType<import('@casimir-gpu/three').RayTracingPass["compile"]>} Compiled pipeline state.
     * @throws {Error} When pipeline creation fails.
     */
	async compile( device, rendererOrCache = null ) {

		if ( this._compiled?.device === device ) return this._compiled;
		if ( ! device?.isNative ) throw new Error( 'RayTracingPass.compile requires a native GPU device' );
		this._device = device;
		this._cache = rendererOrCache?.cache ?? rendererOrCache;
		this.accelerationStructures ??= rendererOrCache?.accelerationStructures ?? null;
		const rawOutput = resourceOf( this.output, device );
		const bufferOutput = isBufferOutput( this.output ) || isBufferOutput( rawOutput );
		if ( ! rawOutput && ! bufferOutput ) {

			const existing = this.output?.isTexture && this._cache?.ensureTexture
				? this._cache.ensureTexture( this.output ) : null;
			const output = existing || device.createTexture( {
				width: this.width, height: this.height, format: GpuTextureFormat.RGBA16_FLOAT,
				usage: TextureUsage.STORAGE | TextureUsage.SAMPLED | TextureUsage.COPY_DST,
				bindless: true, label: `${this.name} output`,
			} );
			if ( ! output?.handle ) throw new Error( 'RayTracingPass output allocation failed' );
			this._ownedOutput = this.output?.isTexture ? null : output;
			if ( this.output?.isTexture ) this.output.gpuResource = output;

		}

		const source = this.hlslSource || ( this.mode === 'rtpso'
			? ( bufferOutput ? RT_BUFFER_LIBRARY : RT_LIBRARY )
			: ( bufferOutput ? RAYQUERY_BUFFER_SOURCE : RAYQUERY_SOURCE ) );
		if ( this.mode === 'rtpso' ) {

			const entries = [
				[ this.rayGenEntry, 'raygen', 'rayGenShader' ],
				[ this.missEntry, 'miss', 'missShader' ],
				[ this.closestHitEntry, 'closesthit', 'closestHitShader' ],
			];
			const shaders = {};
			for ( const [ entryPoint, stage, key ] of entries ) {

				const shader = device.createShaderModule( {
					source, stage, entryPoint, target: 'lib_6_6',
				} );
				await waitShaderDiagnostic( device, shader, `${this.name} ${entryPoint}` );
				shaders[ key ] = shader;

			}

			const pipeline = device.createRayTracingPipeline( {
				...shaders,
				rayGenExport: this.rayGenEntry, missExport: this.missEntry,
				closestHitExport: this.closestHitEntry, hitGroupName: 'HitGroup',
				maxPayloadBytes: bufferOutput ? 32 : 16,
				maxAttributeBytes: 8, maxTraceRecursionDepth: 1,
			} );
			await waitNextFrame( device );
			if ( ! pipeline?.handle ) throw new Error( 'RayTracingPass failed to create its RTPSO' );
			this._compiled = { device, pipeline, shaders };

		} else {

			const shader = device.createShaderModule( {
				source, stage: 'compute', entryPoint: this.entryPoint, target: 'cs_6_6',
			} );
			await waitShaderDiagnostic( device, shader, `${this.name} RayQuery` );
			const pipeline = device.createComputePipeline( { shader, bindless: true } );
			await waitNextFrame( device );
			if ( ! pipeline?.handle ) throw new Error( 'RayTracingPass failed to create its RayQuery pipeline' );
			this._compiled = { device, pipeline, shader };

		}

		return this._compiled;

	}

	_outputResource() {

		return resourceOf( this.output, this._device ) || this._ownedOutput;

	}

	/**
     * Native output texture or buffer.
     * @type {import('@casimir-gpu/gpu').TextureResource | import('@casimir-gpu/gpu').BufferResource | null}
     */
	get outputResource() {

		return this._outputResource();

	}

	/**
     * Records ray dispatch against the scene acceleration structure.
     * @param {Parameters<import('@casimir-gpu/three').RayTracingPass["record"]>[0]} encoder - Command encoder.
     * @param {Parameters<import('@casimir-gpu/three').RayTracingPass["record"]>[1]} [context] - Scene and acceleration resources.
     * @returns {this} This pass.
     * @throws {Error} When compilation, TLAS, or output is unavailable.
     */
	record( encoder, context = {} ) {

		if ( ! this._compiled ) throw new Error( 'RayTracingPass must be compiled before recording' );
		const acceleration = this.accelerationStructures?.ensure( context.scene, { encoder } );
		if ( ! acceleration?.tlas ) throw new Error( 'RayTracingPass has no TLAS' );
		const output = this._outputResource();
		if ( ! output ) throw new Error( 'RayTracingPass has no output resource' );
		const outputIndex = this._compiled.device.getDescriptorIndex( output, 'uav' );
		const constants = this.constants || [ acceleration.srvIndex, outputIndex, this.width, this.height ];
		if ( this.mode === 'rtpso' ) {

			const descriptor = {
				pipeline: this._compiled.pipeline, width: this.width, height: this.height,
				depth: 1, constants,
			};
			if ( ! isBufferOutput( this.output ) && ! isBufferOutput( output ) ) descriptor.output = output;
			encoder.dispatchRays( descriptor );

		} else {

			const descriptor = {
				pipeline: this._compiled.pipeline,
				workgroups: [ Math.ceil( this.width / 8 ), Math.ceil( this.height / 8 ), 1 ],
				constants,
			};
			if ( this.asyncCompute ) encoder.dispatchAsyncCompute( descriptor );
			else encoder.dispatchCompute( descriptor );

		}

		return this;

	}

	/** Destroys pipelines, shaders, and owned output resources. */
	dispose() {

		if ( ! this._compiled ) return;
		this._device?.destroy( this._compiled.pipeline );
		for ( const shader of Object.values( this._compiled.shaders || {} ) ) this._device?.destroy( shader );
		if ( this._compiled.shader ) this._device?.destroy( this._compiled.shader );
		if ( this._ownedOutput ) this._device?.destroy( this._ownedOutput );
		this._ownedOutput = null;
		this._compiled = null;

	}

}
