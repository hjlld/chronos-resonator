/**
 * Neutral, reusable HLSL SM 6.6 light-sampling primitives:
 * - Scalar proxy BSDF weighting for low-register Streaming RIS candidate selection
 * - Unbiased Power-Heuristic Multiple Importance Sampling (MIS)
 * - O(1) Walker alias sampling for world-space emissive triangles (EmissiveLightTable)
 * - Wave-scalarized world-space 3D light-grid lookup (WorldLightGridPass)
 * @type {string}
 */
export const RT_LIGHT_SAMPLING_HLSL = `
static const float RT_PI = 3.14159265f;

float RTLightLuminance(float3 color) {
		return dot(color, float3(0.2126f, 0.7152f, 0.0722f));
}

float RTPowerHeuristic(float pdfA, float pdfB) {
		float a = max(pdfA, 0.0f);
		float b = max(pdfB, 0.0f);
		float a2 = a * a;
		float b2 = b * b;
		float denom = a2 + b2;
		return denom > 1.0e-12f ? (a2 / denom) : 0.0f;
}

float RTProxyBrdfWeight(
		float3 baseColor,
		float roughness,
		float metalness,
		float3 N,
		float3 V,
		float3 L) {
		float ndl = saturate(dot(N, L));
		if (ndl <= 1.0e-5f) return 0.0f;
		float m = saturate(metalness);
		float r = clamp(roughness, 0.04f, 1.0f);
		float a = max(r * r, 0.004f);
		float a2 = a * a;
		float albedoLum = max(RTLightLuminance(baseColor), 0.02f);
		float diffuseW = albedoLum * (1.0f - m) / RT_PI;
		float3 H = normalize(V + L);
		float ndh = saturate(dot(N, H));
		float denom = ndh * ndh * (a2 - 1.0f) + 1.0f;
		float specNdf = a2 / max(RT_PI * denom * denom, 1.0e-4f);
		float f0Lum = lerp(0.04f, albedoLum, m);
		float specW = min(f0Lum * specNdf * 0.25f, 16.0f);
		return (diffuseW + specW) * ndl;
}

uint4 RTBuildFullLightMask(uint lightCount) {
		uint4 mask = uint4(0u, 0u, 0u, 0u);
		uint capped = min(lightCount, 128u);
		if (capped > 0u) mask.x = capped >= 32u ? 0xffffffffu : ((1u << capped) - 1u);
		if (capped > 32u) mask.y = capped >= 64u ? 0xffffffffu : ((1u << (capped - 32u)) - 1u);
		if (capped > 64u) mask.z = capped >= 96u ? 0xffffffffu : ((1u << (capped - 64u)) - 1u);
		if (capped > 96u) mask.w = capped >= 128u ? 0xffffffffu : ((1u << (capped - 96u)) - 1u);
		return mask;
}

uint4 RTQueryWorldLightGrid(uint gridSrv, float3 worldPos, uint lightCount) {
		uint4 fullMask = RTBuildFullLightMask(lightCount);
		if (gridSrv == 0u || lightCount == 0u) return fullMask;
		StructuredBuffer<uint4> grid = ResourceDescriptorHeap[NonUniformResourceIndex(gridSrv)];
		uint4 h0 = grid[0];
		uint4 h1 = grid[1];
		uint4 globalMask = grid[2];
		float3 origin = float3(asfloat(h0.x), asfloat(h0.y), asfloat(h0.z));
		float3 invCell = float3(asfloat(h0.w), asfloat(h1.x), asfloat(h1.y));
		uint dimX = h1.z & 0xffffu;
		uint dimY = h1.z >> 16u;
		uint dimZ = h1.w;
		if (dimX == 0u || dimY == 0u || dimZ == 0u) return fullMask;
		int3 coord = int3(floor((worldPos - origin) * invCell));
		bool inside = coord.x >= 0 && coord.y >= 0 && coord.z >= 0 &&
			coord.x < int(dimX) && coord.y < int(dimY) && coord.z < int(dimZ);
		uint4 cellMask = fullMask;
		if (inside) {
			uint cellIndex = uint(coord.x) + uint(coord.y) * dimX + uint(coord.z) * (dimX * dimY);
			cellMask = (grid[3u + cellIndex] | globalMask) & fullMask;
		}
		cellMask.x = WaveActiveBitOr(cellMask.x);
		cellMask.y = WaveActiveBitOr(cellMask.y);
		cellMask.z = WaveActiveBitOr(cellMask.z);
		cellMask.w = WaveActiveBitOr(cellMask.w);
		return cellMask;
}

uint RTCountMaskBits(uint4 mask) {
		return countbits(mask.x) + countbits(mask.y) + countbits(mask.z) + countbits(mask.w);
}

uint RTSelectMaskBit(uint4 mask, uint rank) {
		uint words[4] = { mask.x, mask.y, mask.z, mask.w };
		uint remaining = rank;
		[unroll]
		for (uint w = 0u; w < 4u; ++w) {
			uint bits = words[w];
			uint c = countbits(bits);
			if (remaining < c) {
				[loop]
				for (uint iter = 0u; iter < 32u; ++iter) {
					uint bit = firstbitlow(bits);
					if (remaining == 0u) return w * 32u + bit;
					bits &= ~(1u << bit);
					remaining -= 1u;
				}
			}
			remaining -= c;
		}
		return 0u;
}

struct RTAnalyticRisResult {
		uint lightIndex;
		float invPdf;
		bool valid;
};

RTAnalyticRisResult RTStreamingRisAnalytic(
		StructuredBuffer<LightData> lights,
		uint lightCount,
		uint gridSrv,
		float3 worldPos,
		float3 normal,
		float3 viewDir,
		float3 baseColor,
		float roughness,
		float metalness,
		uint candidateBudget,
		uint seed) {
		RTAnalyticRisResult res;
		res.lightIndex = 0u;
		res.invPdf = 0.0f;
		res.valid = false;
		if (lightCount == 0u) return res;

		uint4 activeMask = RTQueryWorldLightGrid(gridSrv, worldPos, lightCount);
		uint activeCount = RTCountMaskBits(activeMask);
		if (activeCount == 0u) return res;

		uint candidates = clamp(candidateBudget, 1u, min(activeCount, 32u));
		float invSourcePdf = float(activeCount);
		float weightSum = 0.0f;
		float chosenTarget = 0.0f;
		uint chosenIndex = 0u;
		uint validM = 0u;

		[loop]
		for (uint c = 0u; c < candidates; ++c) {
			uint rank = min((uint)(RTUnit(seed + c * 97u + 13u) * float(activeCount)), activeCount - 1u);
			uint idx = RTSelectMaskBit(activeMask, rank);
			LightData light = lights[idx];
			float3 L;
			float maxDist;
			float attenuation = casimirEvaluateLightAttenuation(light, worldPos, L, maxDist);
			float lightLum = RTLightLuminance(light.colorType.rgb) * attenuation;
			float proxy = lightLum * RTProxyBrdfWeight(baseColor, roughness, metalness, normal, viewDir, L);
			float risWeight = proxy * invSourcePdf;
			weightSum += risWeight;
			validM += 1u;
			if (risWeight > 0.0f && RTUnit(seed + c * 193u + 29u) * weightSum < risWeight) {
				chosenIndex = idx;
				chosenTarget = proxy;
			}
		}

		if (chosenTarget > 1.0e-7f && validM > 0u) {
			res.lightIndex = chosenIndex;
			res.invPdf = weightSum / (float(validM) * chosenTarget);
			res.valid = true;
		}
		return res;
}

struct RTEmissiveSample {
		float3 position;
		float3 normal;
		float3 emission;
		float areaPdf;
		bool valid;
};

void RTEmissiveTableHeader(uint emissiveSrv, out uint triCount, out float totalFlux) {
		triCount = 0u;
		totalFlux = 0.0f;
		if (emissiveSrv == 0u) return;
		StructuredBuffer<float4> buf = ResourceDescriptorHeap[NonUniformResourceIndex(emissiveSrv)];
		float4 h0 = buf[0];
		triCount = asuint(h0.x);
		totalFlux = h0.y;
}

RTEmissiveSample RTSampleEmissiveAlias(uint emissiveSrv, float4 u4) {
		RTEmissiveSample sampleOut = (RTEmissiveSample)0;
		if (emissiveSrv == 0u) return sampleOut;
		StructuredBuffer<float4> buf = ResourceDescriptorHeap[NonUniformResourceIndex(emissiveSrv)];
		float4 h0 = buf[0];
		uint triCount = asuint(h0.x);
		float totalFlux = h0.y;
		if (triCount == 0u || totalFlux <= 1.0e-7f) return sampleOut;

		uint bucket = min((uint)(saturate(u4.x) * float(triCount)), triCount - 1u);
		uint base = (bucket + 1u) * 4u;
		float prob = buf[base + 1u].w;
		uint idx = (u4.y < prob) ? bucket : min(asuint(buf[base + 2u].w), triCount - 1u);
		uint triBase = (idx + 1u) * 4u;

		float4 v0Flux = buf[triBase + 0u];
		float4 e1Prob = buf[triBase + 1u];
		float4 e2Alias = buf[triBase + 2u];
		float4 emArea = buf[triBase + 3u];

		float su = sqrt(saturate(u4.z));
		float b1 = u4.w * su;
		float b2 = 1.0f - su;
		sampleOut.position = v0Flux.xyz + e1Prob.xyz * b1 + e2Alias.xyz * b2;
		float3 crossN = cross(e1Prob.xyz, e2Alias.xyz);
		float crossLen = length(crossN);
		sampleOut.normal = crossLen > 1.0e-8f ? (crossN / crossLen) : float3(0.0f, 1.0f, 0.0f);
		sampleOut.emission = emArea.rgb;
		sampleOut.areaPdf = v0Flux.w / max(totalFlux * emArea.w, 1.0e-9f);
		sampleOut.valid = emArea.w > 1.0e-9f && sampleOut.areaPdf > 0.0f;
		return sampleOut;
}

float RTEmissiveHitSolidAnglePdf(uint emissiveSrv, float3 emission, float hitDist, float absCosLight) {
		uint triCount;
		float totalFlux;
		RTEmissiveTableHeader(emissiveSrv, triCount, totalFlux);
		if (triCount == 0u || totalFlux <= 1.0e-7f || absCosLight <= 1.0e-5f) return 0.0f;
		float areaPdf = (RTLightLuminance(emission) * RT_PI) / totalFlux;
		return areaPdf * (hitDist * hitDist) / absCosLight;
}
`;
