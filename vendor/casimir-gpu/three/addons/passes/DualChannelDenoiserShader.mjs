/**
 * HLSL SM 6.6 shaders for NRD ReBLUR-inspired dual-channel demodulated denoising:
 * - Diffuse irradiance variance-guided temporal accumulation + hitT-adaptive ATrous
 * - Specular radiance virtual hit-point reprojection + GGX lobe-adaptive filtering
 * - Primary shadow contact-hardening blocker-distance filtering.
 * @type {string}
 */
export const DUAL_CHANNEL_TEMPORAL_HLSL = `
SamplerState CasimirLinearClampSampler : register(s1);

cbuffer DualTemporalParams : register(b0) {
	uint4 srvs0;          // x = depthSrv, y = normalRoughSrv, z = motionSrv, w = rawDiffuseSrv
	uint4 srvs1;          // x = rawSpecularSrv, y = rawShadowSrv, z = contactGiShadowSrv, w = prevDiffuseSrv
	uint4 srvs2;          // x = prevSpecularSrv, y = prevShadowSrv, z = prevMomentsSrv, w = flagsAndHistory
	uint4 uavs;           // x = outDiffuseUav, y = outSpecularUav, z = outShadowUav, w = outMomentsUav
	uint4 dims;           // x = width, y = height, z = gWidth, w = gHeight
	float4 tuning;        // x = diffuseMaxFrames, y = specularMaxFrames, z = colorBoxSigma, w = lightRadius
	float4 cameraPosPad;  // xyz = cameraPos, w = unused
	float4x4 invViewProj;
	float4x4 prevViewProj;
};

float Luma3(float3 c) {
	return dot(c, float3(0.2126f, 0.7152f, 0.0722f));
}

int2 MapGBufferPx(uint2 px) {
	if (dims.z == dims.x && dims.w == dims.y) return int2(px);
	float2 uv = (float2(px) + 0.5f) / float2(max(dims.x, 1u), max(dims.y, 1u));
	return clamp(int2(uv * float2(dims.z, dims.w)), int2(0, 0), int2(int(dims.z) - 1, int(dims.w) - 1));
}

float3 ReconstructPos(float2 uv, float depthStd) {
	float4 wp = mul(invViewProj, float4(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, depthStd, 1.0f));
	return wp.xyz / max(abs(wp.w), 1.0e-6f);
}

float4 SampleOrDefault(uint srv, float2 uv, float4 fallback) {
	if (srv == 0u) return fallback;
	Texture2D<float4> tex = ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
	return tex.SampleLevel(CasimirLinearClampSampler, uv, 0);
}

float4 LoadOrDefault(uint srv, int2 px, uint2 limit, float4 fallback) {
	if (srv == 0u) return fallback;
	Texture2D<float4> tex = ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
	uint tw = limit.x, th = limit.y;
	tex.GetDimensions(tw, th);
	if (tw == limit.x && th == limit.y) {
		return tex.Load(int3(clamp(px, int2(0, 0), int2(int(tw) - 1, int(th) - 1)), 0));
	}
	float2 uv = (float2(px) + 0.5f) / float2(max(limit.x, 1u), max(limit.y, 1u));
	return tex.SampleLevel(CasimirLinearClampSampler, uv, 0);
}

[numthreads(8, 8, 1)]
void TemporalDualCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= dims.x || tid.y >= dims.y) return;

	RWTexture2D<float4> outDiff = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.x)];
	RWTexture2D<float4> outSpec = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.y)];
	RWTexture2D<float4> outShad = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.z)];
	RWTexture2D<float4> outMom  = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.w)];

	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.x)];
	Texture2D<float4> nrTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.y)];

	int2 gPx = MapGBufferPx(tid.xy);
	float depth = depthTex.Load(int3(gPx, 0));
	float4 nr = nrTex.Load(int3(gPx, 0));
	bool isRevZ = (srvs2.w & 2u) != 0u;
	bool isSky = isRevZ ? (depth <= 1.0e-5f) : (depth >= 0.99999f);
	if (isSky || nr.w < 0.0f) {
		outDiff[tid.xy] = float4(0.0f, 0.0f, 0.0f, 0.0f);
		outSpec[tid.xy] = float4(0.0f, 0.0f, 0.0f, 0.0f);
		outShad[tid.xy] = float4(1.0f, 1.0f, 1.0f, 0.0f);
		outMom[tid.xy] = float4(0.0f, 0.0f, 0.0f, 0.0f);
		return;
	}

	float2 invSize = 1.0f / float2(max(dims.x, 1u), max(dims.y, 1u));
	float2 uv = (float2(tid.xy) + 0.5f) * invSize;
	float3 normal = normalize(nr.xyz * 2.0f - 1.0f);
	float roughness = clamp(nr.w, 0.01f, 1.0f);
	float3 worldPos = ReconstructPos(uv, depth);

	float4 currDiff = LoadOrDefault(srvs0.w, int2(tid.xy), dims.xy, float4(0.0f, 0.0f, 0.0f, 0.0f));
	float4 currSpec = LoadOrDefault(srvs1.x, int2(tid.xy), dims.xy, float4(0.0f, 0.0f, 0.0f, 0.0f));
	float4 currShad = LoadOrDefault(srvs1.y, int2(tid.xy), dims.xy, float4(1.0f, 1.0f, 1.0f, 0.0f));
	if (srvs1.z != 0u) {
		float contactShadow = SampleOrDefault(srvs1.z, uv, float4(0.0f, 0.0f, 0.0f, 1.0f)).w;
		currShad.xyz = min(currShad.xyz, contactShadow);
	}

	// Compute 3x3 neighborhood moments & color bounds for fast disocclusion / light-change clamping.
	float3 diffMean = float3(0.0f, 0.0f, 0.0f);
	float3 diffM2 = float3(0.0f, 0.0f, 0.0f);
	float3 specMean = float3(0.0f, 0.0f, 0.0f);
	float3 specM2 = float3(0.0f, 0.0f, 0.0f);
	float shadMin = 1.0f, shadMax = 0.0f;

	[unroll]
	for (int dy = -1; dy <= 1; ++dy) {
		[unroll]
		for (int dx = -1; dx <= 1; ++dx) {
			int2 np = int2(tid.xy) + int2(dx, dy);
			float3 dS = LoadOrDefault(srvs0.w, np, dims.xy, currDiff).rgb;
			float3 sS = LoadOrDefault(srvs1.x, np, dims.xy, currSpec).rgb;
			float shS = LoadOrDefault(srvs1.y, np, dims.xy, currShad).x;
			diffMean += dS;
			diffM2 += dS * dS;
			specMean += sS;
			specM2 += sS * sS;
			shadMin = min(shadMin, shS);
			shadMax = max(shadMax, shS);
		}
	}
	diffMean *= (1.0f / 9.0f);
	specMean *= (1.0f / 9.0f);
	float3 diffStd = sqrt(max(diffM2 * (1.0f / 9.0f) - diffMean * diffMean, 0.0f));
	float3 specStd = sqrt(max(specM2 * (1.0f / 9.0f) - specMean * specMean, 0.0f));
	float sigmaScale = max(tuning.z, 1.0f);

	bool hasHistory = (srvs2.w & 1u) != 0u;
	float2 surfaceMv = float2(0.0f, 0.0f);
	if (srvs0.z != 0u) {
		Texture2D<float2> mvTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.z)];
		surfaceMv = mvTex.Load(int3(gPx, 0));
	}
	float2 surfacePrevUv = uv + surfaceMv;

	float lumaCurr = Luma3(currDiff.rgb);
	float4 outMoments = float4(lumaCurr, lumaCurr * lumaCurr, max(diffStd.x + diffStd.y + diffStd.z, 1.0e-4f), 1.0f);

	// 1. Diffuse + Shadow surface-motion temporal accumulation.
	if (hasHistory && all(surfacePrevUv >= 0.0f) && all(surfacePrevUv < 1.0f)) {
		int2 prevGPx = clamp(int2(surfacePrevUv * float2(dims.z, dims.w)), int2(0, 0), int2(int(dims.z) - 1, int(dims.w) - 1));
		float prevDepth = depthTex.Load(int3(prevGPx, 0));
		float4 prevNr = nrTex.Load(int3(prevGPx, 0));
		float3 prevNormal = normalize(prevNr.xyz * 2.0f - 1.0f);
		bool prevValid = isRevZ ? (prevDepth > 1.0e-5f) : (prevDepth < 0.99999f);
		bool surfaceConsistent = prevValid && prevNr.w >= 0.0f &&
			abs(prevDepth - depth) <= max(0.01f, 0.03f * abs(depth)) &&
			dot(prevNormal, normal) >= 0.88f;

		if (surfaceConsistent) {
			float4 histDiff = SampleOrDefault(srvs1.w, surfacePrevUv, currDiff);
			float4 histMom = SampleOrDefault(srvs2.z, surfacePrevUv, outMoments);
			float histCount = min(histMom.w + 1.0f, max(tuning.x, 4.0f));
			float alphaDiff = 1.0f / histCount;

			float3 clampedHistDiff = clamp(histDiff.rgb,
				max(diffMean - diffStd * (sigmaScale * 1.5f), 0.0f),
				diffMean + diffStd * (sigmaScale * 1.5f) + 0.05f);
			currDiff.rgb = lerp(clampedHistDiff, currDiff.rgb, alphaDiff);
			currDiff.w = lerp(histDiff.w, currDiff.w, alphaDiff);

			float m1 = lerp(histMom.x, lumaCurr, alphaDiff);
			float m2 = lerp(histMom.y, lumaCurr * lumaCurr, alphaDiff);
			float temporalVar = max(m2 - m1 * m1, 0.0f);
			outMoments = float4(m1, m2, temporalVar, histCount);

			if (srvs1.y != 0u && srvs2.y != 0u) {
				float4 histShad = SampleOrDefault(srvs2.y, surfacePrevUv, currShad);
				float clampedShad = clamp(histShad.x, max(shadMin - 0.12f, 0.0f), min(shadMax + 0.12f, 1.0f));
				float vis = lerp(clampedShad, currShad.x, max(alphaDiff, 0.12f));
				currShad = float4(vis, vis, vis, lerp(histShad.w, currShad.w, 0.25f));
			}
		}
	}

	// 2. Specular Virtual Hit-Point Reprojection (ReBLUR principle).
	if (hasHistory && srvs1.x != 0u && srvs2.x != 0u) {
		float hitDist = max(currSpec.w, 0.0f);
		float3 eyeToSurf = worldPos - cameraPosPad.xyz;
		float viewDist = max(length(eyeToSurf), 1.0e-4f);
		float3 primaryDir = eyeToSurf / viewDist;
		float3 virtualWorldPos = worldPos + primaryDir * hitDist;
		float4 virtClip = mul(prevViewProj, float4(virtualWorldPos, 1.0f));
		float2 virtualPrevUv = virtClip.w > 1.0e-5f
			? (virtClip.xy / virtClip.w) * float2(0.5f, -0.5f) + 0.5f
			: surfacePrevUv;

		float virtualWeight = hitDist > 0.001f ? saturate(1.0f - roughness * 2.5f) : 0.0f;
		float2 specPrevUv = lerp(surfacePrevUv, virtualPrevUv, virtualWeight);

		if (all(specPrevUv >= 0.0f) && all(specPrevUv < 1.0f)) {
			int2 checkGPx = clamp(int2(surfacePrevUv * float2(dims.z, dims.w)), int2(0, 0), int2(int(dims.z) - 1, int(dims.w) - 1));
			float prevDepth = depthTex.Load(int3(checkGPx, 0));
			float4 prevNr = nrTex.Load(int3(checkGPx, 0));
			float3 prevNormal = normalize(prevNr.xyz * 2.0f - 1.0f);
			bool specPrevValid = isRevZ ? (prevDepth > 1.0e-5f) : (prevDepth < 0.99999f);
			bool specConsistent = specPrevValid && prevNr.w >= 0.0f &&
				abs(prevNr.w - roughness) <= 0.12f &&
				dot(prevNormal, normal) >= lerp(0.985f, 0.88f, saturate(roughness * 2.0f));

			if (specConsistent) {
				float4 histSpec = SampleOrDefault(srvs2.x, specPrevUv, currSpec);
				float boxScale = lerp(0.85f, 2.2f, saturate(roughness * 1.5f)) * sigmaScale;
				float3 clampedSpec = clamp(histSpec.rgb,
					max(specMean - specStd * boxScale, 0.0f),
					specMean + specStd * boxScale + 0.05f);
				float maxSpecFrames = lerp(6.0f, max(tuning.y, 8.0f), saturate(roughness * 2.0f));
				float specAlpha = 1.0f / maxSpecFrames;
				currSpec.rgb = lerp(clampedSpec, currSpec.rgb, specAlpha);
				currSpec.w = lerp(histSpec.w, currSpec.w, 0.25f);
			}
		}
	}

	outDiff[tid.xy] = currDiff;
	outSpec[tid.xy] = currSpec;
	outShad[tid.xy] = currShad;
	outMom[tid.xy] = outMoments;
}
`;

/**
 * HLSL SM 6.6 shader for variance-guided Diffuse, GGX-lobe-adaptive Specular,
 * and contact-hardening Shadow spatial ATrous filtering.
 * @type {string}
 */
export const DUAL_CHANNEL_SPATIAL_HLSL = `
cbuffer DualSpatialParams : register(b0) {
	uint4 srvs0;       // x = depthSrv, y = normalRoughSrv, z = inDiffuseSrv, w = inSpecularSrv
	uint4 srvs1;       // x = inShadowSrv, y = momentsSrv, z = stepSize, w = activeChannelMask
	uint4 uavs;        // x = outDiffuseUav, y = outSpecularUav, z = outShadowUav, w = packedGDims
	uint4 dims;        // x = width, y = height, z = unused, w = unused
	float4 tuning;     // x = phiColorScale, y = phiDepthScale, z = lightRadius, w = normalPower
	float4x4 invViewProj;
};

float Luma3(float3 c) {
	return dot(c, float3(0.2126f, 0.7152f, 0.0722f));
}

int2 MapGPx(uint2 px, uint2 size, uint packedGDims) {
	uint gW = packedGDims & 0xffffu;
	uint gH = packedGDims >> 16u;
	if (gW == 0u || gH == 0u || (gW == size.x && gH == size.y)) return int2(px);
	float2 uv = (float2(px) + 0.5f) / float2(max(size.x, 1u), max(size.y, 1u));
	return clamp(int2(uv * float2(gW, gH)), int2(0, 0), int2(int(gW) - 1, int(gH) - 1));
}

float3 ReconstructP(float2 uv, float depthStd) {
	float4 wp = mul(invViewProj, float4(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, depthStd, 1.0f));
	return wp.xyz / max(abs(wp.w), 1.0e-6f);
}

[numthreads(8, 8, 1)]
void SpatialATrousDualCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= dims.x || tid.y >= dims.y) return;

	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.x)];
	Texture2D<float4> nrTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.y)];
	Texture2D<float4> inDiff = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.z)];
	Texture2D<float4> inSpec = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.w)];
	Texture2D<float4> inShad = ResourceDescriptorHeap[NonUniformResourceIndex(srvs1.x)];
	Texture2D<float4> momTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs1.y)];

	RWTexture2D<float4> outDiff = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.x)];
	RWTexture2D<float4> outSpec = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.y)];
	RWTexture2D<float4> outShad = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.z)];

	int2 centerPx = int2(tid.xy);
	int2 gCenter = MapGPx(tid.xy, dims.xy, uavs.w);
	float depthC = depthTex.Load(int3(gCenter, 0));
	float4 nrC = nrTex.Load(int3(gCenter, 0));

	float4 diffC = inDiff.Load(int3(centerPx, 0));
	float4 specC = inSpec.Load(int3(centerPx, 0));
	float4 shadC = inShad.Load(int3(centerPx, 0));

	bool isRevZ = (srvs1.w & 8u) != 0u;
	bool centerSky = isRevZ ? (depthC <= 1.0e-5f) : (depthC >= 0.99999f);
	if (centerSky || nrC.w < 0.0f) {
		outDiff[tid.xy] = diffC;
		outSpec[tid.xy] = specC;
		outShad[tid.xy] = shadC;
		return;
	}

	float2 invSize = 1.0f / float2(max(dims.x, 1u), max(dims.y, 1u));
	float2 uvC = (float2(tid.xy) + 0.5f) * invSize;
	float3 posC = ReconstructP(uvC, depthC);
	float3 normC = normalize(nrC.xyz * 2.0f - 1.0f);
	float roughC = clamp(nrC.w, 0.01f, 1.0f);
	float4 momC = momTex.Load(int3(centerPx, 0));

	int baseStep = max(1, int(srvs1.z));
	uint mask = srvs1.w;

	// Hit-distance adaptive step scaling (sharp contact bleeding & sharp mirror reflections).
	float diffHitFactor = diffC.w > 0.0f ? clamp(diffC.w * 2.5f, 0.35f, 1.0f) : 1.0f;
	int diffStep = max(1, int(round(float(baseStep) * diffHitFactor)));

	float specLobeScale = saturate((roughC - 0.04f) * 2.2f);
	int specStep = roughC < 0.05f ? 0 : max(1, int(round(float(baseStep) * specLobeScale)));

	float penumbraRadius = saturate(shadC.w * max(tuning.z, 0.01f) * 18.0f);
	int shadStep = penumbraRadius < 0.05f ? 0 : max(1, int(round(float(baseStep) * penumbraRadius)));

	float phiLuma = max(tuning.x, 1.0f) * sqrt(max(momC.z, 1.0e-5f)) + 0.015f;
	float lumaDiffC = Luma3(diffC.rgb);
	float lumaSpecC = Luma3(specC.rgb);

	float4 sumDiff = float4(0.0f, 0.0f, 0.0f, 0.0f);
	float wSumDiff = 0.0f;
	float4 sumSpec = specStep == 0 ? specC : float4(0.0f, 0.0f, 0.0f, 0.0f);
	float wSumSpec = specStep == 0 ? 1.0f : 0.0f;
	float sumShad = shadStep == 0 ? shadC.x : 0.0f;
	float wSumShad = shadStep == 0 ? 1.0f : 0.0f;

	static const float kW[3] = { 0.25f, 0.5f, 0.25f };

	[unroll]
	for (int ky = -1; ky <= 1; ++ky) {
		[unroll]
		for (int kx = -1; kx <= 1; ++kx) {
			float kw = kW[kx + 1] * kW[ky + 1];

			if ((mask & 1u) != 0u) {
				int2 p = clamp(centerPx + int2(kx, ky) * diffStep, int2(0, 0), int2(dims.xy) - 1);
				int2 gp = MapGPx(uint2(p), dims.xy, uavs.w);
				float dS = depthTex.Load(int3(gp, 0));
				float4 nrS = nrTex.Load(int3(gp, 0));
				if ((isRevZ ? (dS > 1.0e-5f) : (dS < 0.99999f)) && nrS.w >= 0.0f) {
					float3 posS = ReconstructP((float2(p) + 0.5f) * invSize, dS);
					float planeDist = abs(dot(normC, posS - posC));
					float3 normS = normalize(nrS.xyz * 2.0f - 1.0f);
					float4 valS = inDiff.Load(int3(p, 0));
					float wZ = exp(-planeDist * max(tuning.y, 8.0f));
					float wN = pow(saturate(dot(normC, normS)), max(tuning.w, 16.0f));
					float wL = exp(-abs(Luma3(valS.rgb) - lumaDiffC) / phiLuma);
					float w = kw * wZ * wN * wL;
					sumDiff += valS * w;
					wSumDiff += w;
				}
			}

			if ((mask & 2u) != 0u && specStep > 0) {
				int2 p = clamp(centerPx + int2(kx, ky) * specStep, int2(0, 0), int2(dims.xy) - 1);
				int2 gp = MapGPx(uint2(p), dims.xy, uavs.w);
				float dS = depthTex.Load(int3(gp, 0));
				float4 nrS = nrTex.Load(int3(gp, 0));
				if ((isRevZ ? (dS > 1.0e-5f) : (dS < 0.99999f)) && nrS.w >= 0.0f) {
					float3 posS = ReconstructP((float2(p) + 0.5f) * invSize, dS);
					float planeDist = abs(dot(normC, posS - posC));
					float3 normS = normalize(nrS.xyz * 2.0f - 1.0f);
					float4 valS = inSpec.Load(int3(p, 0));
					float normExp = lerp(128.0f, 16.0f, saturate(roughC * 1.5f));
					float wZ = exp(-planeDist * (max(tuning.y, 8.0f) * 1.5f));
					float wN = pow(saturate(dot(normC, normS)), normExp);
					float wR = exp(-abs(nrS.w - roughC) * 14.0f);
					float wL = exp(-abs(Luma3(valS.rgb) - lumaSpecC) / max(0.15f + roughC * 2.0f, 0.05f));
					float w = kw * wZ * wN * wR * wL;
					sumSpec += valS * w;
					wSumSpec += w;
				}
			}

			if ((mask & 4u) != 0u && shadStep > 0) {
				int2 p = clamp(centerPx + int2(kx, ky) * shadStep, int2(0, 0), int2(dims.xy) - 1);
				int2 gp = MapGPx(uint2(p), dims.xy, uavs.w);
				float dS = depthTex.Load(int3(gp, 0));
				float4 nrS = nrTex.Load(int3(gp, 0));
				if ((isRevZ ? (dS > 1.0e-5f) : (dS < 0.99999f)) && nrS.w >= 0.0f) {
					float3 posS = ReconstructP((float2(p) + 0.5f) * invSize, dS);
					float planeDist = abs(dot(normC, posS - posC));
					float3 normS = normalize(nrS.xyz * 2.0f - 1.0f);
					float valS = inShad.Load(int3(p, 0)).x;
					float w = kw * exp(-planeDist * max(tuning.y, 8.0f)) *
						pow(saturate(dot(normC, normS)), 24.0f);
					sumShad += valS * w;
					wSumShad += w;
				}
			}
		}
	}

	outDiff[tid.xy] = (mask & 1u) != 0u && wSumDiff > 1.0e-5f ? (sumDiff / wSumDiff) : diffC;
	outSpec[tid.xy] = (mask & 2u) != 0u && wSumSpec > 1.0e-5f ? (sumSpec / wSumSpec) : specC;
	float finalShad = (mask & 4u) != 0u && wSumShad > 1.0e-5f ? (sumShad / wSumShad) : shadC.x;
	outShad[tid.xy] = float4(finalShad, finalShad, finalShad, shadC.w);
}
`;
