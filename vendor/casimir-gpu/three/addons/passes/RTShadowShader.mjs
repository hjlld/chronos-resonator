import {
	RAY_TRACING_COMMON_HLSL, RT_SURFACE_STRUCT,
} from '../../src/raytracing/RayTracingCommonHlsl.mjs';

/**
		* HLSL source for ray-traced directional shadows.
		* @type {string}
		*/
export const RT_SHADOW_SHADER = `
cbuffer Params : register(b0) {
		uint4 g0; uint4 g1; uint4 g2; uint4 g3;
		float4 config; float4 configPadding;
		float4x4 invViewProj; float4x4 previousViewProj; float4 cameraPosition;
};
${RT_SURFACE_STRUCT}
${RAY_TRACING_COMMON_HLSL}
struct ShadowPayload { float4 value; };
struct ShadowAttributes { float2 barycentrics; };
struct LightData {
		float4 positionRange; float4 directionIntensity;
		float4 colorType; float4 spot;
};
uint ShadowHash(uint value) {
		value ^= value >> 16u; value *= 0x7feb352du; value ^= value >> 15u;
		value *= 0x846ca68bu; return value ^ (value >> 16u);
}
float ShadowUnit(uint value) {
		return (ShadowHash(value) & 0x00ffffffu) / 16777216.0f;
}
float3 ShadowBasis(float3 normal) {
		float3 helper = abs(normal.y) < 0.95f ?
		float3(0.0f, 1.0f, 0.0f) : float3(1.0f, 0.0f, 0.0f);
		return normalize(cross(helper, normal));
}
[shader("raygeneration")]
void RayGen() {
		uint2 pixel = DispatchRaysIndex().xy;
		if (pixel.x >= g2.z || pixel.y >= g2.w) return;
		RWTexture2D<float4> output =
		ResourceDescriptorHeap[NonUniformResourceIndex(g1.z)];
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[g1.w];
		float2 uv = (float2(pixel) + 0.5f) / float2(g2.z, g2.w);
		Texture2D<float> depthTexture = ResourceDescriptorHeap[g0.z];
		float depth = depthTexture.Load(int3(pixel, 0));
		Texture2D<float4> normalTexture = ResourceDescriptorHeap[g0.w];
		bool isRevZ = (asuint(configPadding.z) & 8u) != 0u;
		bool isSky = isRevZ ? (depth <= 1.0e-5f) : (depth >= 0.999999f);
		if (isSky || g3.x == 0u) {
		output[pixel] = float4(1.0f, 1.0f, 1.0f, 1.0f);
		return;
		}
		float4 worldPoint = mul(invViewProj,
		float4(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, depth, 1.0f));
		float3 origin = worldPoint.xyz / max(abs(worldPoint.w), 1.0e-6f);
		float3 normal = normalize(
		normalTexture.Load(int3(pixel, 0)).xyz * 2.0f - 1.0f);
		uint seed = pixel.x + pixel.y * g2.z + g3.w * 1973u;
		uint lightIndex = g3.z < g3.x ? g3.z :
		min((uint)(ShadowUnit(seed) * g3.x), g3.x - 1u);
		LightData light = lights[lightIndex];
		float3 toLight = light.directionIntensity.xyz;
		float maximum = 10000.0f;
		if (light.colorType.w > 0.5f) {
		toLight = light.positionRange.xyz - origin;
		maximum = max(length(toLight) - 0.01f, 0.0f);
		}
		float3 axis = normalize(toLight);
		float3 basis = ShadowBasis(axis);
		float visible = 0.0f;
		uint samples = clamp(g3.y, 1u, 8u);
		for (uint sampleIndex = 0u; sampleIndex < samples; ++sampleIndex) {
		float radius = config.x * sqrt(ShadowUnit(seed + sampleIndex * 17u + 1u));
		float angle = 6.28318530718f *
			ShadowUnit(seed + sampleIndex * 31u + 2u);
		float3 direction = normalize(axis +
			(basis * cos(angle) + cross(axis, basis) * sin(angle)) * radius);
		RayDesc ray = {origin + normal * config.y, 0.002f, direction, maximum};
		ShadowPayload payload = (ShadowPayload)0;
		TraceRay(tlas, RAY_FLAG_NONE, 0x02u, 0, 1, 0, ray, payload);
		visible += payload.value.x;
		}
		visible /= float(samples);
		output[pixel] = float4(visible, visible, visible, 1.0f);
}
[shader("miss")]
void Miss(inout ShadowPayload payload) { payload.value = float4(1.0f,1.0f,1.0f,1.0f); }
[shader("closesthit")]
void ClosestHit(inout ShadowPayload payload,
					in BuiltInTriangleIntersectionAttributes attributes) {
		payload.value = float4(0.0f, 0.0f, 0.0f, 1.0f);
}
[shader("anyhit")]
void AnyHit(inout ShadowPayload payload,
				in BuiltInTriangleIntersectionAttributes attributes) {
		StructuredBuffer<RTSceneRecord> table =
		ResourceDescriptorHeap[g0.y];
		if (!RTAcceptHit(table, InstanceID(), PrimitiveIndex(),
		attributes.barycentrics)) IgnoreHit();
}
`;
