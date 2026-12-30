import { RT_COMMON_HEADER } from './RTShaderLibrary.mjs';

/**
		* Builds the neutral multi-bounce path-tracing compute shader with:
		* - Register-only Streaming RIS over analytic lights (and optional WorldLightGrid)
		* - Explicit Walker-alias emissive triangle NEE + unbiased Power-Heuristic MIS
		* - Neutral environment/IBL sampling decoupled from local-light RIS
		* - Explicit primary visibility ('ray' | 'gbuffer'), accumulation ('progressive' | 'none'), and SHaRC tail query
		* @returns {string} HLSL source.
		*/
export function buildPathTracingShader() {

	return `${RT_COMMON_HEADER}
float PathLum(float3 value) {
		return dot(value, float3(0.2126f, 0.7152f, 0.0722f));
}
float D_GGX(float NoH, float alpha) {
		float a2 = alpha * alpha;
		float d = NoH * NoH * (a2 - 1.0f) + 1.0f;
		return a2 / (3.14159265f * d * d);
}
float G_Smith(float NoV, float NoL, float alpha) {
		float k = alpha * 0.5f;
		return NoV / (NoV * (1.0f - k) + k) *
		NoL / (NoL * (1.0f - k) + k);
}
float3 F_Schlick(float VoH, float3 F0) {
		return F0 + (1.0f - F0) * pow(1.0f - saturate(VoH), 5.0f);
}
float3 PathBSDF(RTSurface s, float3 N, float3 V, float3 L,
		float alpha, float3 F0) {
		float NoL = saturate(dot(N, L));
		float NoV = max(saturate(dot(N, V)), 0.001f);
		if (NoL <= 0.0f) return 0.0f;
		float3 H = normalize(V + L);
		float NoH = saturate(dot(N, H));
		float VoH = saturate(dot(V, H));
		float3 F = F_Schlick(VoH, F0);
		float3 diffuse = s.baseColor * (1.0f - s.metalness) / 3.14159265f;
		float3 specular = F * D_GGX(NoH, alpha) * G_Smith(NoV, NoL, alpha) /
		max(4.0f * NoV * NoL, 0.001f);
		return diffuse + specular;
}
float PathBsdfPdf(float3 N, float3 V, float3 L, float alpha, float pSpec) {
		float NoL = saturate(dot(N, L));
		if (NoL <= 0.0f) return 0.0f;
		float3 H = normalize(V + L);
		float NoH = saturate(dot(N, H));
		float VoH = saturate(dot(V, H));
		float pdfGGX = D_GGX(NoH, alpha) * NoH / max(4.0f * VoH, 0.001f);
		return pSpec * pdfGGX + (1.0f - pSpec) * NoL / 3.14159265f;
}
float3 SampleHalfVector(float3 N, float alpha, float2 random) {
		float phi = 6.28318530718f * random.x;
		float cosine = sqrt((1.0f - random.y) /
		max(1.0f + (alpha * alpha - 1.0f) * random.y, 1.0e-5f));
		float sine = sqrt(max(1.0f - cosine * cosine, 0.0f));
		float3 tangent = RTBasis(N);
		float3 bitangent = cross(N, tangent);
		return normalize(tangent * cos(phi) * sine +
		bitangent * sin(phi) * sine + N * cosine);
}
float3 EvalPathEnvironment(float3 direction, float roughness, bool hasEnvMap) {
		return hasEnvMap ? RTEnvironmentRadiance(direction, roughness) : RTSky(direction);
}
float3 TracePathSample(
		uint2 pixel,
		uint2 size,
		uint sampleSeed,
		bool useGBufferPrimary,
		bool useSharcTail,
		uint lightCandidates,
		uint emissiveSrv,
		uint lightGridSrv,
		bool hasEnvMap) {
		float2 sampleOffset = useGBufferPrimary
		? float2(0.5f, 0.5f)
		: (abs(jitter.x) + abs(jitter.y) > 1.0e-6f
			? float2(0.5f, 0.5f) + jitter.xy
			: float2(RTUnit(sampleSeed), RTUnit(sampleSeed + 17u)));
		float2 uv = (float2(pixel) + sampleOffset) / float2(size);
		float4 nearH = mul(invViewProj, float4(uv.x * 2.0f - 1.0f,
		1.0f - uv.y * 2.0f, RTNearClipZ(), 1.0f));
		float4 farH = mul(invViewProj, float4(uv.x * 2.0f - 1.0f,
		1.0f - uv.y * 2.0f, RTFarClipZ(), 1.0f));
		float3 origin = nearH.xyz / nearH.w;
		float3 direction = normalize(farH.xyz / farH.w - origin);
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[g0.y];
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[g1.w];
		float3 radiance = 0.0f;
		float3 throughput = float3(1.0f, 1.0f, 1.0f);
		uint lightCount = g3.x;
		uint maxBounces = max((uint)config.x, 1u);
		float prevBsdfPdf = 0.0f;
		float envRoughness = 0.0f;

		for (uint bounce = 0u; bounce < maxBounces; ++bounce) {
		RTSurface s;
		float hitDist = 0.0f;
		bool hitEmissiveMapped = false;
		if (bounce == 0u && useGBufferPrimary) {
			float3 unusedOrigin;
			s = RTScreenSurface(pixel, unusedOrigin);
			if (s.alpha <= 0.0f) {
				radiance += throughput * EvalPathEnvironment(direction, 0.0f, hasEnvMap);
				break;
			}
			hitDist = length(s.position - origin);
		} else {
			RTHit hit = RTTrace(tlas, table, origin, direction, 10000.0f, 0x01u);
			if (!hit.hit) {
				radiance += throughput * EvalPathEnvironment(direction, envRoughness, hasEnvMap);
				break;
			}
			s = hit.surface;
			hitDist = hit.distance;
			hitEmissiveMapped = hit.emissiveMapped;
		}

		if (RTLightLuminance(s.emission) > 1.0e-6f) {
			float emissionWeight = 1.0f;
			if (bounce > 0u && emissiveSrv != 0u && !hitEmissiveMapped && prevBsdfPdf > 1.0e-6f) {
				float absCosLight = abs(dot(s.normal, -direction));
				float neePdf = RTEmissiveHitSolidAnglePdf(emissiveSrv, s.emission, hitDist, absCosLight);
				emissionWeight = RTPowerHeuristic(prevBsdfPdf, neePdf);
			}
			radiance += throughput * s.emission * emissionWeight;
		}

		float3 N = dot(s.normal, -direction) < 0.0f ? -s.normal : s.normal;
		float3 V = -direction;
		float alpha = max(s.roughness * s.roughness, 0.004f);
		float3 F0 = lerp(float3(0.04f, 0.04f, 0.04f), s.baseColor,
			saturate(s.metalness));
		float3 metalRemainder = s.baseColor * (1.0f - s.metalness);
		float pSpec = s.metalness > 0.98f ? 1.0f :
			clamp(PathLum(F0) / max(PathLum(F0) +
			PathLum(metalRemainder), 1.0e-4f), 0.15f, 0.9f);

		// 1. Analytic Light Direct NEE via register-only Streaming RIS (+ optional WorldLightGrid)
		if (lightCount > 0u) {
			uint risSeed = sampleSeed + bounce * 199u + 31u;
			RTAnalyticRisResult ris = RTStreamingRisAnalytic(
				lights, lightCount, lightGridSrv,
				s.position, N, V, s.baseColor, s.roughness, s.metalness,
				lightCandidates, risSeed);
			if (ris.valid) {
				LightData light = lights[ris.lightIndex];
				float3 L;
				float maxDist;
				float attenuation = casimirEvaluateLightAttenuation(light, s.position, L, maxDist);
				float ndl = max(dot(N, L), 0.0f);
				if (ndl > 0.0f && attenuation > 0.0f &&
					!RTTraceVisibility(tlas, table, s.position + N * config.y,
						L, maxDist, 0x02u)) {
					float3 bsdf = PathBSDF(s, N, V, L, alpha, F0);
					radiance += throughput * bsdf * light.colorType.rgb *
						attenuation * ndl * ris.invPdf;
				}
			}
		}

		// 2. Emissive Mesh Direct NEE via O(1) Walker Alias Table + unbiased Power-Heuristic MIS
		if (emissiveSrv != 0u) {
			uint emSeed = sampleSeed + bounce * 409u + 89u;
			float4 u4 = float4(
				RTUnit(emSeed + 1u),
				RTUnit(emSeed + 7u),
				RTUnit(emSeed + 19u),
				RTUnit(emSeed + 43u));
			RTEmissiveSample em = RTSampleEmissiveAlias(emissiveSrv, u4);
			if (em.valid) {
				float3 toEm = em.position - s.position;
				float dist2 = dot(toEm, toEm);
				float dist = sqrt(max(dist2, 1.0e-8f));
				float3 L = toEm / dist;
				float ndl = dot(N, L);
				float absCosLight = abs(dot(em.normal, -L));
				if (dist > config.y * 2.5f && ndl > 1.0e-4f && absCosLight > 1.0e-4f) {
					float neePdf = em.areaPdf * dist2 / absCosLight;
					float visMax = max(dist - config.y * 2.0f, 0.0f);
					if (neePdf > 1.0e-6f && !RTTraceVisibility(tlas, table,
						s.position + N * config.y, L, visMax, 0x02u)) {
						float bsdfPdf = PathBsdfPdf(N, V, L, alpha, pSpec);
						float misW = RTPowerHeuristic(neePdf, bsdfPdf);
						float3 bsdf = PathBSDF(s, N, V, L, alpha, F0);
						radiance += throughput * bsdf * em.emission * ndl * misW / neePdf;
					}
				}
			}
		}

		// Optional SHaRC multi-bounce tail query when terminating at maxBounces
		if (useSharcTail && (bounce + 1u) >= maxBounces && SharcIsActive()) {
			radiance += throughput * metalRemainder * SHARCQuery(s.position, N, cameraPosition.xyz);
			break;
		}

		uint seed = sampleSeed + bounce * 313u + 73u;
		float lobeRandom = RTUnit(seed + 5u);
		float3 nextDirection;
		if (lobeRandom < pSpec) {
			float3 H = SampleHalfVector(N, alpha, RTUnit3(seed + 11u).xy);
			nextDirection = reflect(-V, H);
			envRoughness = s.roughness;
		} else {
			nextDirection = RTCosineDirection(N, RTUnit3(seed + 23u).xy);
			envRoughness = 1.0f;
		}
		float NoL = max(dot(N, nextDirection), 0.0f);
		float pdf = PathBsdfPdf(N, V, nextDirection, alpha, pSpec);
		float3 bsdf = PathBSDF(s, N, V, nextDirection, alpha, F0);
		if (NoL <= 0.0f || pdf <= 1.0e-5f || dot(N, V) <= 0.0f) break;
		throughput *= bsdf * NoL / max(pdf, 1.0e-5f);
		throughput = min(throughput, float3(16.0f, 16.0f, 16.0f));
		origin = s.position + N * config.y;
		direction = normalize(nextDirection);
		prevBsdfPdf = pdf;

		if (bounce >= 2u) {
			float survive = clamp(max(throughput.r, max(throughput.g,
				throughput.b)), 0.05f, 0.95f);
			if (RTUnit(sampleSeed + bounce * 911u + 19u) > survive) break;
			throughput /= survive;
		}
		}
		return radiance;
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		uint2 size = g2.zw;
		uint samples = clamp(g3.z & 7u, 1u, 8u);
		bool useGBufferPrimary = (g3.z & 16u) != 0u;
		bool disableAccum = (g3.z & 32u) != 0u;
		bool useSharcTail = (g3.z & 64u) != 0u;
		uint lightCandidates = clamp((g3.z >> 8u) & 63u, 1u, 32u);
		uint emissiveSrv = g3.z >> 16u;
		uint lightGridSrv = asuint(configPadding.z) >> 16u;
		bool hasEnvMap = asuint(configPadding.y) != 0xffffffffu;
		uint frameSeed = id.x + id.y * size.x + g3.w * 1973u;
		float3 frameRadiance = 0.0f;
		for (uint i = 0u; i < samples; ++i) {
		frameRadiance += TracePathSample(
			id.xy, size, frameSeed + i * 104729u,
			useGBufferPrimary, useSharcTail, lightCandidates,
			emissiveSrv, lightGridSrv, hasEnvMap);
		}
		frameRadiance /= float(samples);
		frameRadiance = min(frameRadiance,
		float3(config.z, config.z, config.z));
		if (any(isnan(frameRadiance)) || any(isinf(frameRadiance))) {
		frameRadiance = 0.0f;
		}
		float count = disableAccum ? 1.0f : max(config.w, 1.0f);
		float3 previous = (!disableAccum && g2.x != 0u) ? RTLoad4(g2.x, id.xy).rgb : 0.0f;
		float3 accumulated = count > 1.0f
		? (previous * (count - 1.0f) + frameRadiance) / count
		: frameRadiance;
		RTStore(g1.z, id.xy, float4(accumulated, count));
		if (g2.y != 0u) {
		RWTexture2D<float4> target =
			ResourceDescriptorHeap[NonUniformResourceIndex(g2.y)];
		target[id.xy] = float4(accumulated, 1.0f);
		}
}`;

}
