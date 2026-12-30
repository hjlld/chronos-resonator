import { RT_COMMON_HEADER } from './RTShaderLibrary.mjs';

/**
		* Builds the ReSTIR direct-illumination shader.
		* @returns {string} HLSL source.
		*/
export function buildRestirDiShader() {

	return `${RT_COMMON_HEADER}
struct DIReservoir {
		uint lightIndex, M;
		float weightSum, targetPdf;
		float3 cachedContribution;
		float pad;
};
float DILuminance(float3 value) {
		return dot(value, float3(0.2126f, 0.7152f, 0.0722f));
}
float3 EvaluateDirectLight(RTSurface surface, LightData light,
		float3 viewDirection, out float targetPdf) {
		float3 L;
		float maxDist;
		float attenuation = casimirEvaluateLightAttenuation(light, surface.position, L, maxDist);
		float roughness = clamp(surface.roughness, 0.04f, 1.0f);
		float metalness = saturate(surface.metalness);
		float3 f0 = lerp(float3(0.04f, 0.04f, 0.04f), surface.baseColor, metalness);
		float noV = max(dot(surface.normal, viewDirection), 1.0e-4f);
		float3 fssEss, fmsEms, directMsScale;
		casimirEvaluateMultiScatterBrdf(f0, roughness, noV, fssEss, fmsEms, directMsScale);
		float3 rgb = casimirEvaluateDirectBrdf(surface.baseColor, roughness, metalness,
			f0, directMsScale, surface.normal, viewDirection, L, light.colorType.rgb, attenuation);
		if (any(isnan(rgb)) || any(isinf(rgb))) rgb = 0.0f;
		targetPdf = max(DILuminance(rgb), 0.0f);
		return rgb;
}
void MergeDI(inout DIReservoir current, DIReservoir old,
		RTSurface surface, StructuredBuffer<LightData> lights,
		float3 viewDirection, float maximumM, uint seed) {
		uint oldM = min(old.M, (uint)maximumM);
		if (oldM == 0u || old.lightIndex >= 128u || old.targetPdf <= 1.0e-6f ||
		old.weightSum <= 0.0f) return;
		float targetPdf;
		float3 contribution = EvaluateDirectLight(surface, lights[old.lightIndex],
		viewDirection, targetPdf);
		float oldW = old.weightSum /
		(float(max(old.M, 1u)) * old.targetPdf);
		float mergeWeight = targetPdf * oldW * float(oldM);
		float total = current.weightSum + mergeWeight;
		if (RTUnit(seed) * max(total, 1.0e-6f) < mergeWeight) {
		current.lightIndex = old.lightIndex;
		current.targetPdf = targetPdf;
		current.cachedContribution = contribution;
		}
		current.weightSum = total;
		current.M += oldM;
}
bool DIConsistent(uint2 pixel, uint2 otherPixel, float centerDepth,
		float3 centerNormal) {
		float otherDepth = RTLoadDepth(g0.z, otherPixel);
		float3 otherNormal = normalize(RTLoad4(g0.w, otherPixel).xyz *
		2.0f - 1.0f);
		return !RTIsSkyDepth(otherDepth) &&
		abs(otherDepth - centerDepth) <=
			max(0.05f, 0.1f * abs(centerDepth)) &&
		dot(centerNormal, otherNormal) >= 0.5f;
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
		RWStructuredBuffer<DIReservoir> current =
		ResourceDescriptorHeap[NonUniformResourceIndex(g2.y)];
		StructuredBuffer<DIReservoir> previous =
		ResourceDescriptorHeap[NonUniformResourceIndex(g2.x)];
		uint lightCount = g3.x;
		uint seed = id.x + id.y * g2.z + g3.w * 747796405u;
		DIReservoir reservoir = (DIReservoir)0;
		uint excludedPlusOne = asuint(jitter.z) >> 16u;
		uint activeLightCount = (excludedPlusOne > 0u && lightCount > 1u) ? (lightCount - 1u) : lightCount;
		if (!RTIsSkyDepth(centerDepth) && surface.alpha > 0.0f && lightCount > 0u && !(excludedPlusOne == 1u && lightCount == 1u)) {
		float3 viewDirection = normalize(cameraPosition.xyz - surface.position);
		float targetPdf = 0.0f;
		uint candidates = min(8u, activeLightCount);
		for (uint i = 0u; i < candidates; ++i) {
		uint rawPick = min((uint)(RTUnit(seed + i * 97u) * float(activeLightCount)), activeLightCount - 1u);
		uint lightIndex = (excludedPlusOne > 0u && rawPick >= (excludedPlusOne - 1u)) ? (rawPick + 1u) : rawPick;
		lightIndex = min(lightIndex, lightCount - 1u);
		float candidatePdf;
		float3 contribution = EvaluateDirectLight(surface, lights[lightIndex],
			viewDirection, candidatePdf);
		float weight = candidatePdf * float(activeLightCount);
		float total = reservoir.weightSum + weight;
		if (RTUnit(seed + i * 193u + 7u) * max(total, 1.0e-6f) < weight) {
			reservoir.lightIndex = lightIndex;
			reservoir.targetPdf = candidatePdf;
			reservoir.cachedContribution = contribution;
		}
		reservoir.weightSum = total;
		reservoir.M++;
		}
		if (g3.z != 0u) {
		float2 previousUv = uv + RTLoad4(g1.y, id.xy).xy;
		if (all(previousUv >= 0.0f) && all(previousUv < 1.0f)) {
			int2 pixel = clamp(int2(previousUv * float2(size)),
				0, int2(size) - 1);
			if (DIConsistent(id.xy, (uint2)pixel, centerDepth, surface.normal)) {
			DIReservoir old = previous[pixel.y * (int)size.x + pixel.x];
			if (old.lightIndex < lightCount && (excludedPlusOne == 0u || old.lightIndex != (excludedPlusOne - 1u))) {
				MergeDI(reservoir, old, surface, lights, viewDirection, 20u,
					seed + 9001u);
			}
			}
		}
		for (uint j = 0u; j < 3u; ++j) {
			int radius = 12;
			int2 offset = int2(
				(int)(RTUnit(seed + j * 53u) * float(radius * 2 + 1)) - radius,
				(int)(RTUnit(seed + j * 71u + 9u) * float(radius * 2 + 1)) - radius);
			int2 pixel = clamp(int2(id.xy) + offset, 0, int2(size) - 1);
			if (DIConsistent(id.xy, (uint2)pixel, centerDepth, surface.normal)) {
			DIReservoir old = previous[pixel.y * (int)size.x + pixel.x];
			if (old.lightIndex < lightCount && (excludedPlusOne == 0u || old.lightIndex != (excludedPlusOne - 1u))) {
				MergeDI(reservoir, old, surface, lights, viewDirection, 10u,
					seed + 9100u + j);
			}
			}
		}
		}
		if (reservoir.lightIndex < lightCount) {
		LightData light = lights[reservoir.lightIndex];
		float3 toLight = light.directionIntensity.xyz;
		float maximum = 10000.0f;
		if (light.colorType.w > 0.5f) {
			toLight = light.positionRange.xyz - surface.position;
			maximum = max(length(toLight) - 0.01f, 0.0f);
		}
		if (RTTraceVisibility(tlas, table, surface.position +
			surface.normal * config.y, normalize(toLight), maximum, 0x02u)) {
			reservoir.weightSum = 0.0f;
		}
		}
		}
		current[id.y * g2.z + id.x] = reservoir;
		float W = reservoir.targetPdf > 1.0e-6f
		? reservoir.weightSum /
			(float(max(reservoir.M, 1u)) * reservoir.targetPdf) : 0.0f;
		float3 shaded = reservoir.cachedContribution * W;
		if (any(isnan(shaded)) || any(isinf(shaded))) shaded = 0.0f;
		RTStore(g1.z, id.xy, float4(shaded, 1.0f));
}`;

}
