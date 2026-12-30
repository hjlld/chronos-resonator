import { RT_COMMON_HEADER } from './RTShaderLibrary.mjs';

/**
 * Builds the ReSTIR indirect-illumination shader with spatial Jacobian determinant,
 * Ray-Cone mip filtering, physical SpotLight evaluation, and SHaRC multi-bounce lookup.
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
		float3 visiblePosition;
		uint flags;
};
float GILuminance(float3 value) {
		return dot(value, float3(0.2126f, 0.7152f, 0.0722f));
}
bool GIConsistent(uint2 pixel, uint2 otherPixel, float centerDepth,
		float3 centerNormal) {
		int2 gOther = RTGBufferPixel(otherPixel);
		float otherDepth = RTLoadDepth(g0.z, gOther);
		float3 otherNormal = normalize(RTLoad4(g0.w, gOther).xyz * 2.0f - 1.0f);
		return !RTIsSkyDepth(otherDepth) &&
		abs(otherDepth - centerDepth) <= max(0.05f, 0.1f * abs(centerDepth)) &&
		dot(centerNormal, otherNormal) >= 0.5f;
}
float ComputeGiJacobian(float3 receiverPos, float3 neighborPos, float3 samplePos,
		float3 sampleNormal, uint sampleFlags) {
		if ((sampleFlags & 1u) != 0u) return 1.0f;
		float3 toP = receiverPos - samplePos;
		float3 toQ = neighborPos - samplePos;
		float distSqP = dot(toP, toP);
		float distSqQ = dot(toQ, toQ);
		if (distSqP <= 1.0e-6f || distSqQ <= 1.0e-6f) return 0.0f;
		float cosSampleP = dot(sampleNormal, toP * rsqrt(distSqP));
		float cosSampleQ = dot(sampleNormal, toQ * rsqrt(distSqQ));
		if (cosSampleP <= 1.0e-4f) return 0.0f;
		float jacobian = (cosSampleP / max(abs(cosSampleQ), 1.0e-3f)) * (distSqQ / distSqP);
		return clamp(jacobian, 0.1f, 10.0f);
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
		if (cosine <= 1.0e-5f) return;
		float jacobian = ComputeGiJacobian(surface.position, old.visiblePosition,
		old.samplePosition, old.sampleNormal, old.flags);
		if (jacobian <= 0.0f) return;
		float targetPdf = GILuminance(old.radiance) * cosine;
		float oldW = old.weightSum / (float(max(old.M, 1u)) * old.targetPdf);
		float mergeWeight = targetPdf * jacobian * oldW * float(oldM);
		float total = current.weightSum + mergeWeight;
		if (RTUnit(seed) * max(total, 1.0e-6f) < mergeWeight) {
		current.samplePosition = old.samplePosition;
		current.sampleNormal = old.sampleNormal;
		current.radiance = old.radiance;
		current.targetPdf = targetPdf;
		current.flags = old.flags;
		}
		current.weightSum = total;
		current.M += oldM;
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		uint2 size = g2.zw;
		float2 uv = (float2(id.xy) + 0.5f) / float2(size);
		int2 gPixel = RTGBufferPixel(id.xy);
		float centerDepth = RTLoadDepth(g0.z, gPixel);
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
		bool splitLighting = (asuint(configPadding.z) & 4u) != 0u;
		bool hasEnvMap = asuint(configPadding.y) != 0xffffffffu;
		GIReservoir reservoir = (GIReservoir)0;
		reservoir.visiblePosition = surface.position;
		float outHitDist = 0.0f;
		if (!RTIsSkyDepth(centerDepth) && surface.alpha > 0.0f) {
		float3 bounce = RTCosineDirection(surface.normal, RTUnit3(seed).xy);
		float cosInit = max(dot(surface.normal, bounce), 0.0f);
		RTHit hit = RTTraceCone(tlas, table, surface.position +
			surface.normal * config.y, bounce, config.z, 0x01u, 0.06f);
		float3 radiance = hasEnvMap
			? RTEnvironmentRadiance(bounce, 1.0f)
			: (splitLighting ? casimirSampleHemisphereLight(g1.w, bounce) : RTSky(bounce) * 0.25f);
		if (hit.hit) {
		radiance = hit.surface.emission;
		float3 bounceAlbedo = min(hit.surface.baseColor, 0.85f) * (1.0f - hit.surface.metalness);
		uint lightCount = g3.x;
		if (lightCount > 0u) {
			uint selected = min((uint)(RTUnit(seed + 31u) * lightCount), lightCount - 1u);
			LightData light = lights[selected];
			float3 lightDir;
			float maxDist;
			float attenuation = casimirEvaluateLightAttenuation(light, hit.surface.position, lightDir, maxDist);
			float ndl = max(dot(hit.surface.normal, lightDir), 0.0f);
			if (ndl > 0.0f && attenuation > 0.0f &&
				!RTTraceVisibility(tlas, table, hit.surface.position +
					hit.surface.normal * config.y, lightDir, maxDist, 0x02u)) {
			radiance += bounceAlbedo * light.colorType.rgb *
				attenuation * ndl / 3.14159265f * float(lightCount);
			}
		}
		float3 multiBounce = SHARCQuery(hit.surface.position, hit.surface.normal, cameraPosition.xyz);
		radiance += bounceAlbedo * multiBounce;
		if (((id.x + id.y + g3.w) & 3u) == 0u) {
			SHARCDeposit(hit.surface.position, hit.surface.normal, cameraPosition.xyz, radiance);
		}
		}
		reservoir.samplePosition = hit.hit ? hit.surface.position :
			surface.position + bounce * max(config.z, 1.0f);
		reservoir.sampleNormal = hit.hit ? hit.surface.normal : -bounce;
		reservoir.radiance = radiance;
		reservoir.flags = hit.hit ? 0u : 1u;
		reservoir.targetPdf = max(GILuminance(radiance) * cosInit, 0.0f);
		float sourcePdf = max(cosInit / 3.14159265f, 1.0e-4f);
		reservoir.weightSum = reservoir.targetPdf / sourcePdf;
		reservoir.M = 1u;
		if (g3.z != 0u) {
		float2 previousUv = uv + RTLoad2(g1.y, gPixel);
		if (all(previousUv >= 0.0f) && all(previousUv < 1.0f)) {
			int2 pixel = clamp(int2(previousUv * float2(size)), 0, int2(size) - 1);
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
		outHitDist = winnerDistance;
		float3 winnerDirection = winnerDistance > 1.0e-4f ?
			winnerDelta / winnerDistance : surface.normal;
		if ((reservoir.flags & 1u) == 0u && winnerDistance > config.y * 4.0f &&
			RTTraceVisibility(tlas, table, surface.position +
				surface.normal * config.y, winnerDirection,
				max(winnerDistance - 0.02f, 0.0f), 0x01u)) {
		reservoir.weightSum = 0.0f;
		}
		}
		current[id.y * g2.z + id.x] = reservoir;
		float W = reservoir.targetPdf > 1.0e-6f
		? min(reservoir.weightSum / (float(max(reservoir.M, 1u)) * reservoir.targetPdf), 12.0f) : 0.0f;
		float winnerCos = max(dot(surface.normal, normalize(
		reservoir.samplePosition - surface.position + float3(1.0e-6f,0,0))), 0.0f);
		float3 shaded = reservoir.radiance * winnerCos * W / 3.14159265f;
		if (any(isnan(shaded)) || any(isinf(shaded))) shaded = 0.0f;
		RTStore(g1.z, id.xy, float4(shaded, clamp(outHitDist, 0.0f, 64.0f)));
}`;

}
