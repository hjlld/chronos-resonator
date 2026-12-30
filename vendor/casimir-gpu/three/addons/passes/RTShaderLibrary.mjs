import {
	RAY_TRACING_COMMON_HLSL, RT_SURFACE_STRUCT,
} from '../../src/raytracing/RayTracingCommonHlsl.mjs';
import { RT_LIGHT_SAMPLING_HLSL } from '../../src/raytracing/RTLightSamplingHlsl.mjs';
import { PBR_COMMON_LIGHT_HLSL } from '../../src/renderer/PbrCommonHlsl.mjs';
import {
	RT_MODE_DENOISE_HLSL, RT_MODE_LIGHTING_HLSL, RT_MODE_PATH_HLSL,
} from './RTShaderModes.mjs';
import { WORLD_RADIANCE_CACHE_QUERY_HLSL } from './WorldRadianceCacheShader.mjs';

/**
		* Shared HLSL declarations for ray-tracing passes.
		* @type {string}
		*/
export const RT_COMMON_HEADER = `
#define CASIMIR_RT_WRAP_SAMPLER_DECLARED 1
SamplerState CasimirLinearWrapSampler : register(s0);
SamplerState CasimirLinearClampSampler : register(s1);
cbuffer Params : register(b0) {
		uint4 g0; uint4 g1; uint4 g2; uint4 g3;
		float4 config;
		float4 configPadding;
		float4x4 invViewProj;
		float4x4 previousViewProj;
		float4 cameraPosition;
		float4 jitter;
};
${RT_SURFACE_STRUCT}
${RAY_TRACING_COMMON_HLSL}
struct RTHit { RTSurface surface; float distance; bool hit; bool emissiveMapped; };
struct LightData {
		float4 positionRange; float4 directionIntensity;
		float4 colorType; float4 spot;
};
${PBR_COMMON_LIGHT_HLSL}
${WORLD_RADIANCE_CACHE_QUERY_HLSL}
float RTLoadDepth(uint index, int2 pixel) {
		Texture2D<float> texture = ResourceDescriptorHeap[index];
		return texture.Load(int3(pixel, 0));
}
float4 RTLoad4(uint index, int2 pixel) {
		Texture2D<float4> texture = ResourceDescriptorHeap[index];
		return texture.Load(int3(pixel, 0));
}
float2 RTLoad2(uint index, int2 pixel) {
		Texture2D<float2> texture = ResourceDescriptorHeap[index];
		return texture.Load(int3(pixel, 0));
}
void RTStore(uint index, uint2 pixel, float4 value) {
		RWTexture2D<float4> texture = ResourceDescriptorHeap[index];
		texture[pixel] = value;
}

uint RTHash(uint value) {
		value ^= value >> 16u; value *= 0x7feb352du; value ^= value >> 15u;
		value *= 0x846ca68bu; return value ^ (value >> 16u);
}
float RTUnit(uint value) { return (RTHash(value) & 0x00ffffffu) / 16777216.0f; }
float3 RTUnit3(uint seed) {
		return float3(RTUnit(seed), RTUnit(seed + 0x9e3779b9u),
		RTUnit(seed + 0x85ebca6bu));
}
float3 RTReconstruct(float depth, float2 uv) {
		float4 worldPoint = mul(invViewProj,
		float4(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, depth, 1.0f));
		return worldPoint.xyz / max(abs(worldPoint.w), 1.0e-6f);
}
bool RTIsReversedZ() { return (asuint(configPadding.z) & 8u) != 0u; }
bool RTIsSkyDepth(float depth) { return RTIsReversedZ() ? (depth <= 1.0e-5f) : (depth >= 0.99999f); }
float RTNearClipZ() { return RTIsReversedZ() ? 1.0f : 0.0f; }
float RTFarClipZ() { return RTIsReversedZ() ? 0.0f : 1.0f; }
int2 RTGBufferPixel(uint2 pixel) {
		uint packed = asuint(configPadding.w);
		uint gW = packed & 0xffffu;
		uint gH = packed >> 16u;
		if (gW == 0u || gH == 0u || (gW == g2.z && gH == g2.w)) return int2(pixel);
		float2 uv = (float2(pixel) + 0.5f) / float2(max(g2.z, 1u), max(g2.w, 1u));
		return clamp(int2(uv * float2(gW, gH)), int2(0, 0), int2(int(gW) - 1, int(gH) - 1));
}
bool RTTraceVisibility(RaytracingAccelerationStructure tlas, StructuredBuffer<RTSceneRecord> table,
		float3 origin, float3 direction, float maximum, uint mask) {
		RayDesc ray = {origin, 0.002f, normalize(direction), maximum};
		if ((asuint(configPadding.z) & 1u) != 0u) {
		RayQuery<RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;
		q.TraceRayInline(tlas, RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH, mask, ray);
		q.Proceed(); return q.CommittedStatus() == COMMITTED_TRIANGLE_HIT;
		}
		RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;
		q.TraceRayInline(tlas, RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH, mask, ray);
		while (q.Proceed()) {
		if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE && RTAcceptHit(table,
			q.CandidateInstanceID(), q.CandidatePrimitiveIndex(), q.CandidateTriangleBarycentrics())) q.CommitNonOpaqueTriangleHit();
		}
		return q.CommittedStatus() == COMMITTED_TRIANGLE_HIT;
}
float RTTraceBlockerDistance(RaytracingAccelerationStructure tlas, StructuredBuffer<RTSceneRecord> table,
		float3 origin, float3 direction, float maximum, uint mask) {
		RayDesc ray = {origin, 0.002f, normalize(direction), maximum};
		if ((asuint(configPadding.z) & 1u) != 0u) {
		RayQuery<RAY_FLAG_FORCE_OPAQUE> q;
		q.TraceRayInline(tlas, RAY_FLAG_FORCE_OPAQUE, mask, ray);
		q.Proceed();
		return q.CommittedStatus() == COMMITTED_TRIANGLE_HIT ? q.CommittedRayT() : -1.0f;
		}
		RayQuery<RAY_FLAG_NONE> q;
		q.TraceRayInline(tlas, RAY_FLAG_NONE, mask, ray);
		while (q.Proceed()) {
		if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE && RTAcceptHit(table,
			q.CandidateInstanceID(), q.CandidatePrimitiveIndex(), q.CandidateTriangleBarycentrics())) q.CommitNonOpaqueTriangleHit();
		}
		return q.CommittedStatus() == COMMITTED_TRIANGLE_HIT ? q.CommittedRayT() : -1.0f;
}
RTHit RTTraceCone(RaytracingAccelerationStructure tlas, StructuredBuffer<RTSceneRecord> table,
		float3 origin, float3 direction, float maximum, uint mask, float coneSpread);
RTHit RTTrace(RaytracingAccelerationStructure tlas, StructuredBuffer<RTSceneRecord> table,
		float3 origin, float3 direction, float maximum, uint mask) {
		return RTTraceCone(tlas, table, origin, direction, maximum, mask, 0.015f);
}
RTHit RTTraceCone(RaytracingAccelerationStructure tlas, StructuredBuffer<RTSceneRecord> table,
		float3 origin, float3 direction, float maximum, uint mask, float coneSpread) {
		RTHit result = (RTHit)0;
		RayDesc ray = {origin, 0.002f, normalize(direction), maximum};
		if ((asuint(configPadding.z) & 1u) != 0u) {
		RayQuery<RAY_FLAG_FORCE_OPAQUE> q;
		q.TraceRayInline(tlas, RAY_FLAG_FORCE_OPAQUE, mask, ray); q.Proceed();
		if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {
		uint hitInstId = q.CommittedInstanceID();
		result.hit = true; result.distance = q.CommittedRayT();
		result.emissiveMapped = table[hitInstId].emissiveMapIndex != 0u;
		result.surface = RTEvaluateSurfaceCone(table, hitInstId, q.CommittedPrimitiveIndex(),
			q.CommittedTriangleBarycentrics(), coneSpread > 0.0f ? max(result.distance * coneSpread, 1.0e-4f) : 0.0f, 0.5f);
		if (dot(result.surface.normal, ray.Direction) > 0.0f) result.surface.normal = -result.surface.normal;
		}
		return result;
		}
		RayQuery<RAY_FLAG_NONE> q;
		q.TraceRayInline(tlas, RAY_FLAG_NONE, mask, ray);
		while (q.Proceed()) {
		if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE && RTAcceptHit(table,
			q.CandidateInstanceID(), q.CandidatePrimitiveIndex(), q.CandidateTriangleBarycentrics())) q.CommitNonOpaqueTriangleHit();
		}
		if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {
		uint hitInstId = q.CommittedInstanceID();
		result.hit = true; result.distance = q.CommittedRayT();
		result.emissiveMapped = table[hitInstId].emissiveMapIndex != 0u;
		result.surface = RTEvaluateSurfaceCone(table, hitInstId, q.CommittedPrimitiveIndex(),
			q.CommittedTriangleBarycentrics(), max(result.distance * coneSpread, 1.0e-4f), 0.5f);
		if (dot(result.surface.normal, ray.Direction) > 0.0f) result.surface.normal = -result.surface.normal;
		}
		return result;
}
float3 RTBasis(float3 normal) {
		float3 helper = abs(normal.y) < 0.95f ? float3(0.0f, 1.0f, 0.0f) :
		float3(1.0f, 0.0f, 0.0f);
		float3 tangent = normalize(cross(helper, normal));
		return tangent + cross(normal, tangent) * 0.0f;
}
float3 RTCosineDirection(float3 normal, float2 random) {
		float phi = 6.28318530718f * random.x;
		float radius = sqrt(random.y);
		float3 tangent = RTBasis(normal);
		float3 bitangent = cross(normal, tangent);
		return normalize(tangent * cos(phi) * radius +
		bitangent * sin(phi) * radius + normal * sqrt(max(0.0f, 1.0f - random.y)));
}
float3 RTSky(float3 direction) {
		float t = saturate(direction.y * 0.5f + 0.5f);
		return lerp(float3(0.035f, 0.055f, 0.085f),
		float3(0.18f, 0.28f, 0.42f), t);
}
float3 RTGlossyEnvironment(float3 direction) {
		float3 color = RTSky(direction);
		float overhead = pow(saturate(direction.y), 8.0f);
		float azimuth = atan2(direction.z, direction.x);
		float3 ringColor = lerp(float3(1.0f, 0.16f, 0.06f),
			float3(0.08f, 0.35f, 1.0f), saturate(azimuth / 3.14159265f + 0.5f));
		color += ringColor * overhead *
			(0.35f + 0.65f * smoothstep(0.65f, 0.98f, direction.y));
		return color;
}
float3 RTEnvironmentRadiance(float3 direction, float roughness) {
		uint environmentIndex = asuint(configPadding.y);
		if (environmentIndex == 0xffffffffu) return RTGlossyEnvironment(direction);
		float intensity = max(configPadding.x, 0.0f);
		float mip = clamp(saturate(roughness) * 4.0f, 0.0f, 4.0f);
		if ((asuint(configPadding.z) & 2u) != 0u) {
		TextureCube<float4> environmentCube = ResourceDescriptorHeap[environmentIndex];
		return max(environmentCube.SampleLevel(CasimirLinearWrapSampler, direction, mip).rgb, 0.0f) * intensity;
		}
		float2 environmentUv = float2(atan2(direction.z, direction.x) * 0.15915494f + 0.5f,
		acos(clamp(direction.y, -1.0f, 1.0f)) * 0.31830989f);
		Texture2D<float4> environmentTexture = ResourceDescriptorHeap[environmentIndex];
		return max(environmentTexture.SampleLevel(CasimirLinearWrapSampler, environmentUv, mip).rgb, 0.0f) * intensity;
}
RTSurface RTScreenSurface(uint2 pixel, out float3 origin) {
		float2 size = float2(g2.z, g2.w);
		float2 uv = (float2(pixel) + 0.5f) / size;
		int2 gPixel = RTGBufferPixel(pixel);
		float depth = RTLoadDepth(g0.z, gPixel);
		origin = cameraPosition.xyz;
		RTSurface surface = (RTSurface)0;
		float4 nr = RTLoad4(g0.w, gPixel);
		float4 am = RTLoad4(g1.x, gPixel);
		surface.position = RTReconstruct(depth, uv);
		surface.normal = normalize(nr.xyz * 2.0f - 1.0f);
		surface.roughness = nr.a;
		surface.baseColor = am.rgb;
		surface.metalness = am.a;
		surface.alpha = (!RTIsSkyDepth(depth) && nr.a >= 0.0f) ? 1.0f : 0.0f;
		if (RTIsSkyDepth(depth) || nr.a < 0.0f) return (RTSurface)0;
		return surface;
}
float RTDiffuse(float3 normal, float3 lightDirection) {
		return saturate(dot(normal, normalize(lightDirection))) / 3.14159265f;
}
${RT_LIGHT_SAMPLING_HLSL}
`;

const SHADOWS = `
uint RTSelectPrimaryLight(StructuredBuffer<LightData> lights, uint lightCount) {
		uint bestIdx = 0u;
		float bestScore = -1.0f;
		[loop] for (uint i = 0u; i < min(lightCount, 32u); ++i) {
		LightData l = lights[i];
		float lum = dot(l.colorType.rgb, float3(0.2126f, 0.7152f, 0.0722f)) * max(l.directionIntensity.w, 0.0f);
		float score = l.colorType.w < 0.5f ? (lum * 100.0f + 1.0f) : lum;
		if (score > bestScore) { bestScore = score; bestIdx = i; }
		}
		return bestIdx;
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		int2 gPixel = RTGBufferPixel(id.xy);
		float depth = RTLoadDepth(g0.z, gPixel);
		float4 nrSample = RTLoad4(g0.w, gPixel);
		uint lightCount = g3.x;
		if (RTIsSkyDepth(depth) || nrSample.a < 0.0f || lightCount == 0u) {
		RTStore(g1.z, id.xy, float4(1.0f, 1.0f, 1.0f, 0.0f));
		return;
		}
		float2 size = float2(g2.z, g2.w), uv = (float2(id.xy) + 0.5f) / size;
		float3 origin = RTReconstruct(depth, uv);
		float3 normal = normalize(nrSample.xyz * 2.0f - 1.0f);
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[g0.y];
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[g1.w];
		uint seed = id.x + id.y * g2.z + g3.w * 1973u;
		uint selected = g3.z < lightCount ? g3.z : RTSelectPrimaryLight(lights, lightCount);
		LightData light = lights[selected];
		float3 axis;
		float maximum;
		float atten = casimirEvaluateLightAttenuation(light, origin, axis, maximum);
		if (atten <= 0.0f && light.colorType.w > 1.5f) {
		RTStore(g1.z, id.xy, float4(0.0f, 0.0f, 0.0f, 0.0f));
		return;
		}
		float3 basis = RTBasis(axis);
		float visible = 0.0f;
		float blockerSum = 0.0f;
		float occludedCount = 0.0f;
		uint samples = clamp(g3.y, 1u, 8u);
		for (uint sampleIndex = 0u; sampleIndex < samples; ++sampleIndex) {
		float radius = config.x * sqrt(RTUnit(seed + sampleIndex * 17u + 1u));
		float angle = 6.28318530718f * RTUnit(seed + sampleIndex * 31u + 2u);
		float3 direction = normalize(axis +
			(basis * cos(angle) + cross(axis, basis) * sin(angle)) * radius);
		float hitDist = RTTraceBlockerDistance(tlas, table,
			origin + normal * config.y, direction, maximum, 0x02u);
		if (hitDist < 0.0f) {
			visible += 1.0f;
		} else {
			blockerSum += hitDist;
			occludedCount += 1.0f;
		}
		}
		float visibility = visible / float(samples);
		float avgBlocker = occludedCount > 0.0f ? (blockerSum / occludedCount) : 0.0f;
		RTStore(g1.z, id.xy, float4(visibility, visibility, visibility, avgBlocker));
}`;

const REFLECTION = `
float3 RTSampleGgxVndf(float3 Ve, float alpha, float2 u) {
		float3 Vh = normalize(float3(alpha * Ve.x, alpha * Ve.y, Ve.z));
		float lensq = Vh.x * Vh.x + Vh.y * Vh.y;
		float3 T1 = lensq > 0.0f ? float3(-Vh.y, Vh.x, 0.0f) * rsqrt(lensq) : float3(1.0f, 0.0f, 0.0f);
		float3 T2 = cross(Vh, T1);
		float r = sqrt(u.x);
		float phi = 6.28318530718f * u.y;
		float t1 = r * cos(phi);
		float t2 = r * sin(phi);
		float s = 0.5f * (1.0f + Vh.z);
		t2 = (1.0f - s) * sqrt(max(0.0f, 1.0f - t1 * t1)) + s * t2;
		float3 Nh = t1 * T1 + t2 * T2 + sqrt(max(0.0f, 1.0f - t1 * t1 - t2 * t2)) * Vh;
		return normalize(float3(alpha * Nh.x, alpha * Nh.y, max(0.0f, Nh.z)));
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		int2 gPixel = RTGBufferPixel(id.xy);
		float depth = RTLoadDepth(g0.z, gPixel);
		float4 nr = RTLoad4(g0.w, gPixel);
		if (RTIsSkyDepth(depth) || nr.a < 0.0f || nr.a > config.x) {
		RTStore(g1.z, id.xy, float4(0.0f, 0.0f, 0.0f, 0.0f));
		return;
		}
		float2 uv = (float2(id.xy) + 0.5f) / float2(g2.z, g2.w);
		float3 normal = normalize(nr.xyz * 2.0f - 1.0f);
		float3 position = RTReconstruct(depth, uv);
		float3 viewDirection = normalize(cameraPosition.xyz - position);
		float roughness = clamp(nr.a, 0.01f, 1.0f);
		bool splitLighting = (asuint(configPadding.z) & 4u) != 0u;
		bool hasEnvMap = asuint(configPadding.y) != 0xffffffffu;
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[g0.y];
		float3 helper = abs(normal.y) < 0.95f ? float3(0.0f, 1.0f, 0.0f) : float3(1.0f, 0.0f, 0.0f);
		float3 tangent = normalize(cross(helper, normal));
		float3 bitangent = cross(normal, tangent);
		float alpha = max(roughness * roughness, 1.0e-4f);
		float alpha2 = alpha * alpha;
		float coneSpread = max(0.002f, sqrt(alpha2) * 0.35f);
		if (splitLighting && roughness > 0.78f && SharcIsActive()) {
			float3 reflDir = reflect(-viewDirection, normal);
			float3 cacheSpec = SHARCQuery(position, reflDir, cameraPosition.xyz);
			if (hasEnvMap) cacheSpec += RTEnvironmentRadiance(reflDir, roughness) * 0.25f;
			RTStore(g1.z, id.xy, float4(cacheSpec, 4.0f));
			return;
		}
		float3 viewLocal = float3(dot(viewDirection, tangent), dot(viewDirection, bitangent), max(dot(viewDirection, normal), 1.0e-4f));
		float3 accumulated = float3(0.0f, 0.0f, 0.0f);
		float nearestDistance = 10000.0f;
		uint reflectionSamples = clamp((asuint(configPadding.z) >> 8u) & 0xffu, 1u, 4u);
		uint baseSeed = id.x + id.y * g2.z + g3.w * 1973u + 17u;
		for (uint sampleIndex = 0u; sampleIndex < reflectionSamples; sampleIndex++) {
			uint seed = baseSeed + sampleIndex * 0x9e3779b9u;
			float2 u = float2(RTUnit(seed), RTUnit(seed + 19u));
			float3 hLocal = RTSampleGgxVndf(viewLocal, alpha, u);
			float3 halfDirection = normalize(tangent * hLocal.x + bitangent * hLocal.y + normal * hLocal.z);
			float3 direction = reflect(-viewDirection, halfDirection);
			if (dot(direction, normal) <= 0.0f) direction = reflect(-viewDirection, normal);
			RTHit hit = RTTraceCone(tlas, table, position + normal * config.y, direction, 10000.0f, 0x01u, coneSpread);
			float3 color = (splitLighting && !hasEnvMap)
				? casimirSampleHemisphereLight(g1.w, direction)
				: RTEnvironmentRadiance(direction, roughness);
			if (hit.hit) {
			color = hit.surface.emission;
			if (g3.x > 0u && g1.w != 0u) {
			StructuredBuffer<LightData> lights = ResourceDescriptorHeap[g1.w];
			uint count = min(g3.x, 8u);
			uint shadowPick = min((uint)(RTUnit(seed + 71u) * float(count)), count - 1u);
			for (uint i = 0u; i < count; i++) {
			LightData light = lights[i];
			float3 L;
			float maxDist;
			float attenuation = casimirEvaluateLightAttenuation(light, hit.surface.position, L, maxDist);
			float ndl = saturate(dot(hit.surface.normal, L));
			if (ndl > 0.0f && attenuation > 0.0f) {
			bool occluded = (i == shadowPick) && RTTraceVisibility(tlas, table,
				hit.surface.position + hit.surface.normal * config.y, L, maxDist, 0x02u);
			if (!occluded) {
			color += hit.surface.baseColor * (1.0f - hit.surface.metalness) / 3.14159265f *
				light.colorType.rgb * attenuation * ndl;
			}
			}
			}
			} else if (!splitLighting) {
			color += hit.surface.baseColor * max(dot(hit.surface.normal, -direction), 0.0f)
				/ 3.14159265f + RTEnvironmentRadiance(direction, roughness) * 0.08f;
			}
			float3 bounceAlbedo = min(hit.surface.baseColor, 0.85f) * (1.0f - hit.surface.metalness);
			color += bounceAlbedo * SHARCQuery(hit.surface.position, hit.surface.normal, cameraPosition.xyz);
			}
			accumulated += color;
			if (hit.hit) nearestDistance = min(nearestDistance, hit.distance);
		}
		float3 colorValue = accumulated / float(reflectionSamples);
		if (splitLighting && roughness > 0.55f && SharcIsActive()) {
			float tailBlend = smoothstep(0.55f, 0.80f, roughness);
			float3 reflDir = reflect(-viewDirection, normal);
			colorValue = lerp(colorValue, SHARCQuery(position, reflDir, cameraPosition.xyz), tailBlend);
		}
		if (!splitLighting && g2.x != 0u && g3.y > 1u && roughness > 0.06f) {
			float2 motion = RTLoad2(g1.y, gPixel);
			float2 previousUv = uv + motion;
			if (all(previousUv >= 0.0f) && all(previousUv < 1.0f)) {
			int2 prevPix = clamp(int2(previousUv * float2(g2.z, g2.w)), int2(0, 0), int2(g2.z, g2.w) - 1);
			int2 prevGPix = RTGBufferPixel(uint2(prevPix));
			float prevDepth = RTLoadDepth(g0.z, prevGPix);
			float3 prevNormal = normalize(RTLoad4(g0.w, prevGPix).xyz * 2.0f - 1.0f);
			if (!RTIsSkyDepth(prevDepth) && abs(prevDepth - depth) <= max(0.01f, 0.03f * abs(depth)) &&
				dot(prevNormal, normal) >= 0.92f) {
			float3 old = RTLoad4(g2.x, prevPix).rgb;
			colorValue = lerp(colorValue, old, 0.65f);
			}
			}
		}
		RTStore(g1.z, id.xy, float4(colorValue, nearestDistance < 9999.0f ? nearestDistance : 0.0f));
}`;

const AO = `
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		int2 gPixel = RTGBufferPixel(id.xy);
		float depth = RTLoadDepth(g0.z, gPixel);
		if (RTIsSkyDepth(depth)) {
		RTStore(g1.z, id.xy, float4(1.0f, 1.0f, 1.0f, 1.0f));
		return;
		}
		float2 uv = (float2(id.xy) + 0.5f) / float2(g2.z, g2.w);
		float3 normal = normalize(RTLoad4(g0.w, gPixel).xyz * 2.0f - 1.0f);
		float3 position = RTReconstruct(depth, uv);
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[g0.y];
		uint seed = id.x + id.y * g2.z + g3.w * 1664525u;
		float occlusion = 0.0f;
		uint samples = clamp((asuint(configPadding.z) >> 8u) & 0xffu, 1u, 8u);
		for (uint i = 0u; i < samples; i++) {
		float3 direction = RTCosineDirection(normal, RTUnit3(seed + i * 73u).xy);
		if (RTTraceVisibility(tlas, table, position + normal * config.y, direction,
			config.x, 0x01u)) occlusion += 1.0f;
		}
		float ao = 1.0f - saturate(occlusion / float(samples) * config.z);
		float4 value = float4(ao, ao, ao, 1.0f);
		if (g2.x != 0u && g3.y > 1u) {
		float2 motion = RTLoad2(g1.y, gPixel);
		float2 previousUv = uv + motion;
		if (all(previousUv >= 0.0f) && all(previousUv < 1.0f)) {
		int2 previousPixel = clamp(int2(previousUv * float2(g2.z, g2.w)),
			0, int2(g2.z, g2.w) - 1);
		int2 prevGPixel = RTGBufferPixel(uint2(previousPixel));
		float previousDepth = RTLoadDepth(g0.z, prevGPixel);
		float3 previousNormal = normalize(RTLoad4(g0.w, prevGPixel).xyz * 2.0f - 1.0f);
		bool consistent = !RTIsSkyDepth(previousDepth) &&
			abs(previousDepth - depth) <= max(0.01f, 0.03f * abs(depth)) &&
			dot(previousNormal, normal) >= 0.9f;
		if (consistent) {
		float4 old = RTLoad4(g2.x, previousPixel);
		value = lerp(value, old, config.w);
		}
		}
		}
		RTStore(g1.z, id.xy, value);
}`;

/**
		* Builds the HLSL source for a ray-tracing pass mode.
		* @param {string} mode - Shadow, reflection, AO, ReSTIR, GI, path, or denoise mode.
		* @returns {string} Complete compute-shader source.
		*/
export function buildRTShader( mode ) {

	const definitions = {
		shadow: [ 'RT_MODE_SHADOW', SHADOWS ], reflection: [ 'RT_MODE_REFLECTION', REFLECTION ],
		ao: [ 'RT_MODE_AO', AO ], di: [ 'RT_MODE_DI', RT_MODE_LIGHTING_HLSL ],
		gi: [ 'RT_MODE_GI', RT_MODE_LIGHTING_HLSL ], denoise: [ 'RT_MODE_DENOISE', RT_MODE_DENOISE_HLSL ],
		path: [ 'RT_MODE_PATH', RT_MODE_PATH_HLSL ],
	};
	const [ name, body ] = definitions[ mode ] || definitions.shadow;
	return `#define ${name} 1\n${RT_COMMON_HEADER}\n${body}`;

}
