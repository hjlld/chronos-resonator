import { RT_COMMON_HEADER } from './RTShaderLibrary.mjs';

/**
		* Builds the ReSTIR indirect-illumination shader.
		* @returns {string} HLSL source.
		*/
export function buildRestirGiShader() {

	return `${RT_COMMON_HEADER}
struct GIReservoir {
		float3 samplePosition;
		uint M;
		float3 sampleNormal;
		float weightSum;
		float3 radiance;
		float targetPdf;
};
float GILuminance(float3 value) {
		return dot(value, float3(0.2126f, 0.7152f, 0.0722f));
}
bool GIConsistent(uint2 pixel, uint2 otherPixel, float centerDepth,
		float3 centerNormal) {
		float otherDepth = RTLoadDepth(g0.z, otherPixel);
		float3 otherNormal = normalize(RTLoad4(g0.w, otherPixel).xyz *
		2.0f - 1.0f);
		return otherDepth < 0.999999f &&
		abs(otherDepth - centerDepth) <=
			max(0.05f, 0.1f * abs(centerDepth)) &&
		dot(centerNormal, otherNormal) >= 0.5f;
}
void MergeGI(inout GIReservoir current, GIReservoir old,
		RTSurface surface, float maximumM, uint seed) {
		uint oldM = min(old.M, (uint)maximumM);
		if (oldM == 0u || old.weightSum <= 0.0f ||
		old.targetPdf <= 1.0e-6f) return;
		float3 delta = old.samplePosition - surface.position;
		float distanceValue = length(delta);
		float3 direction = distanceValue > 1.0e-4f ?
		delta / distanceValue : surface.normal;
		float cosine = max(dot(surface.normal, direction), 0.0f);
		float targetPdf = GILuminance(old.radiance) * cosine;
		float oldW = old.weightSum /
		(float(max(old.M, 1u)) * old.targetPdf);
		float mergeWeight = targetPdf * oldW * float(oldM);
		float total = current.weightSum + mergeWeight;
		if (RTUnit(seed) * max(total, 1.0e-6f) < mergeWeight) {
		current.samplePosition = old.samplePosition;
		current.sampleNormal = old.sampleNormal;
		current.radiance = old.radiance;
		current.targetPdf = targetPdf;
		}
		current.weightSum = total;
		current.M += oldM;
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		uint2 size = g2.zw;
		float2 uv = (float2(id.xy) + 0.5f) / float2(size);
		float centerDepth = RTLoadDepth(g0.z, id.xy);
		float3 unusedOrigin;
		RTSurface surface = RTScreenSurface(id.xy, unusedOrigin);
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[g0.y];
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[g1.w];
		RWStructuredBuffer<GIReservoir> current =
		ResourceDescriptorHeap[NonUniformResourceIndex(g2.y)];
		StructuredBuffer<GIReservoir> previous =
		ResourceDescriptorHeap[NonUniformResourceIndex(g2.x)];
		uint seed = id.x + id.y * g2.z + g3.w * 2891336453u;
		GIReservoir reservoir = (GIReservoir)0;
		if (centerDepth < 0.999999f) {
		float3 bounce = RTCosineDirection(surface.normal, RTUnit3(seed).xy);
		float cosInit = max(dot(surface.normal, bounce), 0.0f);
		RTHit hit = RTTrace(tlas, table, surface.position +
			surface.normal * config.y, bounce, config.z, 0x01u);
		float3 radiance = RTSky(bounce);
		if (hit.hit) {
		radiance = hit.surface.emission;
		uint lightCount = g3.x;
		if (lightCount > 0u) {
			uint selected = min((uint)(RTUnit(seed + 31u) * lightCount),
				lightCount - 1u);
			LightData light = lights[selected];
			float3 delta = light.positionRange.xyz - hit.surface.position;
			float3 toLight = light.directionIntensity.xyz;
			float attenuation = 1.0f;
			float maxDist = 10000.0f;
			if (light.colorType.w > 0.5f) {
			float d2 = max(dot(delta, delta), 1.0e-4f);
			toLight = delta * rsqrt(d2);
			attenuation = 1.0f / (1.0f + d2);
			maxDist = max(sqrt(d2) - 0.01f, 0.0f);
			}
			if (!RTTraceVisibility(tlas, table, hit.surface.position +
				hit.surface.normal * config.y, normalize(toLight), maxDist, 0x02u)) {
			radiance += hit.surface.baseColor * light.colorType.rgb *
				light.directionIntensity.w * attenuation *
				max(dot(hit.surface.normal, normalize(toLight)), 0.0f) /
				3.14159265f * float(lightCount);
			}
		}
		}
		reservoir.samplePosition = hit.hit ? hit.surface.position :
			surface.position + bounce * max(config.z, 1.0f);
		reservoir.sampleNormal = hit.hit ? hit.surface.normal : -bounce;
		reservoir.radiance = radiance;
		reservoir.targetPdf = max(GILuminance(radiance) * cosInit, 0.0f);
		float sourcePdf = max(cosInit / 3.14159265f, 1.0e-4f);
		reservoir.weightSum = reservoir.targetPdf / sourcePdf;
		reservoir.M = 1u;
		if (g3.z != 0u) {
		float2 previousUv = uv - RTLoad2(g1.y, id.xy);
		if (all(previousUv >= 0.0f) && all(previousUv < 1.0f)) {
			int2 pixel = clamp(int2(previousUv * float2(size)),
				0, int2(size) - 1);
			if (GIConsistent(id.xy, (uint2)pixel, centerDepth, surface.normal)) {
			GIReservoir old = previous[pixel.y * (int)size.x + pixel.x];
			MergeGI(reservoir, old, surface, 20u, seed + 901u);
			}
		}
		for (uint j = 0u; j < 3u; ++j) {
			int radius = 12;
			int2 offset = int2(
				(int)(RTUnit(seed + j * 53u) * float(radius * 2 + 1)) - radius,
				(int)(RTUnit(seed + j * 71u + 9u) * float(radius * 2 + 1)) - radius);
			int2 pixel = clamp(int2(id.xy) + offset, 0, int2(size) - 1);
			if (GIConsistent(id.xy, (uint2)pixel, centerDepth, surface.normal)) {
			GIReservoir old = previous[pixel.y * (int)size.x + pixel.x];
			MergeGI(reservoir, old, surface, 10u, seed + 1000u + j);
			}
		}
		}
		float3 winnerDelta = reservoir.samplePosition - surface.position;
		float winnerDistance = length(winnerDelta);
		float3 winnerDirection = winnerDistance > 1.0e-4f ?
			winnerDelta / winnerDistance : surface.normal;
		if (winnerDistance > config.y * 4.0f &&
			RTTraceVisibility(tlas, table, surface.position +
				surface.normal * config.y, winnerDirection,
				max(winnerDistance - 0.02f, 0.0f), 0x01u)) {
		reservoir.weightSum = 0.0f;
		}
		}
		current[id.y * g2.z + id.x] = reservoir;
		float W = reservoir.targetPdf > 1.0e-6f
		? reservoir.weightSum /
			(float(max(reservoir.M, 1u)) * reservoir.targetPdf) : 0.0f;
		float winnerCos = max(dot(surface.normal, normalize(
		reservoir.samplePosition - surface.position + float3(1.0e-6f,0,0))), 0.0f);
		float3 shaded = reservoir.radiance * winnerCos * W / 3.14159265f;
		if (any(isnan(shaded)) || any(isinf(shaded))) shaded = 0.0f;
		RTStore(g1.z, id.xy, float4(shaded, 1.0f));
}`;

}
