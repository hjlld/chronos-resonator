/**
 * HLSL SM 6.6 shaders for 32-bit Visibility Bitmask (Therrien et al. 2023)
 * screen-space Bent Normal, Directional AO, 1-bounce micro Contact GI, and
 * HZB-accelerated primary-light micro Contact Shadows.
 * @type {string}
 */
export const SCREEN_BENT_NORMAL_HLSL = `
SamplerState CasimirLinearClampSampler : register(s1);

cbuffer BentNormalParams : register(b0) {
	uint4 srvs0;          // x = depthSrv, y = normalRoughSrv, z = motionSrv, w = directColorSrv
	uint4 srvs1;          // x = hzbBufSrv, y = hzbMipInfoSrv, z = lightsSrv, w = prevBentAoSrv
	uint4 uavsAndDims;    // x = outBentAoUav, y = outContactUav, z = width, w = height
	uint4 extraSrvs;      // x = prevContactSrv, y = hzbMipCount, z = lightCount, w = frameAndFlags
	float4 tuning;        // x = radius, y = thickness, z = contactShadowLen, w = temporalBlend
	float4 cameraPosInt;  // xyz = cameraPos, w = giIntensity
	float4x4 viewProj;
	float4x4 invViewProj;
};

struct HzbMipDesc {
	uint offset;
	uint width;
	uint height;
	uint pad;
};

struct LightData {
	float4 positionRange;
	float4 directionIntensity;
	float4 colorType;
	float4 spot;
};

uint BitmaskRange(uint startBit, uint bitCount) {
	if (bitCount == 0u || startBit >= 32u) return 0u;
	uint safeCount = min(bitCount, 32u - startBit);
	uint lowMask = safeCount >= 32u ? 0xffffffffu : ((1u << safeCount) - 1u);
	return lowMask << startBit;
}

float IgnPhi(uint2 px, uint frame) {
	float2 p = float2(px) + float(frame & 63u) * float2(5.588238f, 3.141592f);
	return frac(52.9829189f * frac(dot(p, float2(0.06711056f, 0.00583715f))));
}

float3 ReconstructWorldPos(float2 uv, float depthStd) {
	float4 clip = float4(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, depthStd, 1.0f);
	float4 wp = mul(invViewProj, clip);
	return wp.xyz / max(abs(wp.w), 1.0e-6f);
}

float SampleHzbRevZ(uint hzbSrv, uint mipInfoSrv, uint mipCount, float2 uv, uint mip) {
	if (hzbSrv == 0u || mipInfoSrv == 0u || mipCount == 0u) return 0.0f;
	StructuredBuffer<HzbMipDesc> mips = ResourceDescriptorHeap[NonUniformResourceIndex(mipInfoSrv)];
	StructuredBuffer<float> hzb = ResourceDescriptorHeap[NonUniformResourceIndex(hzbSrv)];
	uint m = min(mip, mipCount - 1u);
	HzbMipDesc info = mips[m];
	uint x = min(uint(saturate(uv.x) * float(info.width)), info.width - 1u);
	uint y = min(uint(saturate(uv.y) * float(info.height)), info.height - 1u);
	return hzb[info.offset + y * info.width + x];
}

[numthreads(8, 8, 1)]
void VisibilityBitmaskCS(uint3 tid : SV_DispatchThreadID) {
	uint width = uavsAndDims.z;
	uint height = uavsAndDims.w;
	if (tid.x >= width || tid.y >= height) return;

	RWTexture2D<float4> outBentAo = ResourceDescriptorHeap[NonUniformResourceIndex(uavsAndDims.x)];
	RWTexture2D<float4> outContact = ResourceDescriptorHeap[NonUniformResourceIndex(uavsAndDims.y)];
	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.x)];
	Texture2D<float4> nrTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.y)];

	uint gW = width, gH = height;
	depthTex.GetDimensions(gW, gH);
	float2 invSize = 1.0f / float2(max(width, 1u), max(height, 1u));
	float2 uv = (float2(tid.xy) + 0.5f) * invSize;
	int2 gPx = clamp(int2(uv * float2(gW, gH)), int2(0, 0), int2(int(gW) - 1, int(gH) - 1));

	float depthStd = depthTex.Load(int3(gPx, 0));
	float4 nr = nrTex.Load(int3(gPx, 0));
	bool isRevZ = (extraSrvs.w & 0x20000u) != 0u;
	bool isSky = isRevZ ? (depthStd <= 1.0e-5f) : (depthStd >= 0.99999f);
	if (isSky || nr.w < 0.0f) {
		outBentAo[tid.xy] = float4(0.5f, 0.5f, 1.0f, 1.0f);
		outContact[tid.xy] = float4(0.0f, 0.0f, 0.0f, 1.0f);
		return;
	}

	float3 worldPos = ReconstructWorldPos(uv, depthStd);
	float3 worldNormal = normalize(nr.xyz * 2.0f - 1.0f);
	float3 toCam = cameraPosInt.xyz - worldPos;
	float camDist = max(length(toCam), 1.0e-4f);
	float3 viewDir = toCam / camDist;

	uint frameIdx = extraSrvs.w & 0xffffu;
	bool hasHistory = (extraSrvs.w & 0x10000u) != 0u;
	float noise = IgnPhi(tid.xy, frameIdx);
	float jitterStep = IgnPhi(tid.yx + uint2(17u, 31u), frameIdx * 3u + 1u);

	float worldRadius = max(tuning.x, 0.05f);
	float thickness = max(tuning.y, 0.02f);
	float4 projOffset = mul(viewProj, float4(worldPos + normalize(cross(viewDir,
		abs(viewDir.y) < 0.95f ? float3(0.0f, 1.0f, 0.0f) : float3(1.0f, 0.0f, 0.0f))) * worldRadius, 1.0f));
	float2 offsetUv = (projOffset.xy / max(abs(projOffset.w), 1.0e-6f)) * float2(0.5f, -0.5f) + 0.5f;
	float screenRadiusUv = clamp(length(offsetUv - uv), 2.0f * max(invSize.x, invSize.y), 0.22f);

	float3 camRight = normalize(cross(float3(0.0f, 1.0f, 0.0f), -viewDir + float3(1.0e-5f, 0.0f, 1.0e-5f)));
	float3 camUp = normalize(cross(-viewDir, camRight));

	float aoAccum = 0.0f;
	float3 bentAccum = float3(0.0f, 0.0f, 0.0f);
	float3 contactGi = float3(0.0f, 0.0f, 0.0f);
	const uint sliceCount = 3u;
	const uint stepCount = 5u;

	[unroll]
	for (uint slice = 0u; slice < sliceCount; ++slice) {
		float phi = (3.14159265f / float(sliceCount)) * (float(slice) + noise);
		float2 dir2D = float2(cos(phi), sin(phi));
		float3 sliceWorldT = normalize(camRight * dir2D.x + camUp * (-dir2D.y));
		float3 sliceAxis = normalize(cross(sliceWorldT, viewDir));
		float3 projN = worldNormal - sliceAxis * dot(worldNormal, sliceAxis);
		float projNLen = max(length(projN), 1.0e-4f);
		float3 unitProjN = projN / projNLen;
		float cosN = clamp(dot(unitProjN, viewDir), -1.0f, 1.0f);
		float signN = dot(unitProjN, sliceWorldT) >= 0.0f ? 1.0f : -1.0f;
		float thetaN = signN * acos(cosN);

		uint bitmask = 0u;

		[unroll]
		for (int side = -1; side <= 1; side += 2) {
			[unroll]
			for (uint stepIdx = 0u; stepIdx < stepCount; ++stepIdx) {
				float fracStep = (float(stepIdx) + 0.25f + 0.75f * jitterStep) / float(stepCount);
				float uvDist = screenRadiusUv * (fracStep * fracStep * 0.75f + fracStep * 0.25f);
				float2 sampleUv = uv + dir2D * (float(side) * uvDist);
				if (any(sampleUv <= 0.001f) || any(sampleUv >= 0.999f)) continue;

				float stepPx = uvDist * float(max(width, height));
				uint mip = uint(clamp(floor(log2(max(stepPx, 1.0f))) - 1.0f, 0.0f, float(max(extraSrvs.y, 1u) - 1u)));
				float dRev = SampleHzbRevZ(srvs1.x, srvs1.y, extraSrvs.y, sampleUv, mip);
				if (dRev <= 1.0e-6f) continue;

				float3 frontPos = ReconstructWorldPos(sampleUv, isRevZ ? dRev : saturate(1.0f - dRev));
				float3 deltaFront = frontPos - worldPos;
				float distFront = length(deltaFront);
				if (distFront <= 1.0e-4f || distFront > worldRadius * 1.35f) continue;

				float3 backPos = frontPos - viewDir * (thickness * (1.0f + distFront * 0.35f));
				float3 dirFront = deltaFront / distFront;
				float3 dirBack = normalize(backPos - worldPos);

				float angFront = float(side) * acos(clamp(dot(dirFront, viewDir), -1.0f, 1.0f));
				float angBack = float(side) * acos(clamp(dot(dirBack, viewDir), -1.0f, 1.0f));
				float minAng = min(angFront, angBack);
				float maxAng = max(angFront, angBack);

				float n0 = saturate((minAng - thetaN + 1.5707963f) * 0.31830989f);
				float n1 = saturate((maxAng - thetaN + 1.5707963f) * 0.31830989f);
				float rangeFade = 1.0f - smoothstep(worldRadius * 0.75f, worldRadius * 1.35f, distFront);
				n1 = lerp(n0, n1, rangeFade);

				uint b0 = min(uint(floor(n0 * 32.0f)), 31u);
				uint b1 = min(uint(ceil(n1 * 32.0f)), 32u);
				uint sectorMask = b1 > b0 ? BitmaskRange(b0, b1 - b0) : 0u;
				uint newlyHit = sectorMask & (~bitmask);

				if (newlyHit != 0u && srvs0.w != 0u && cameraPosInt.w > 0.0f) {
					Texture2D<float4> directTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.w)];
					int2 sPx = clamp(int2(sampleUv * float2(gW, gH)), int2(0, 0), int2(int(gW) - 1, int(gH) - 1));
					float3 sNormal = normalize(nrTex.Load(int3(sPx, 0)).xyz * 2.0f - 1.0f);
					float facing = saturate(dot(sNormal, -dirFront)) * saturate(dot(worldNormal, dirFront));
					if (facing > 0.0f) {
						float3 litSample = min(directTex.SampleLevel(CasimirLinearClampSampler, sampleUv, 0).rgb, 8.0f);
						contactGi += litSample * (float(countbits(newlyHit)) * (1.0f / 32.0f)) * facing * rangeFade;
					}
				}
				bitmask |= sectorMask;
			}
		}

		float sliceVis = 1.0f - float(countbits(bitmask)) * (1.0f / 32.0f);
		aoAccum += sliceVis * projNLen + (1.0f - projNLen);

		uint openMask = ~bitmask;
		float negOpen = float(countbits(openMask & 0x0000ffffu)) * (1.0f / 16.0f);
		float posOpen = float(countbits(openMask >> 16u)) * (1.0f / 16.0f);
		float tiltAngle = thetaN + (posOpen - negOpen) * 0.785398f;
		float3 sliceBent = viewDir * cos(tiltAngle) + sliceWorldT * sin(tiltAngle);
		bentAccum += sliceBent * max(sliceVis, 0.05f);
	}

	float ao = saturate(aoAccum / float(sliceCount));
	float3 bentNormal = length(bentAccum) > 1.0e-4f ? normalize(bentAccum + worldNormal * 0.25f) : worldNormal;
	contactGi = (contactGi / float(sliceCount)) * cameraPosInt.w;

	// Primary-light HZB micro contact shadow (bridges .cvg 32k ProxyBlas vs 5M cluster micro-crevices).
	float contactShadow = 1.0f;
	if (extraSrvs.z > 0u && srvs1.z != 0u && tuning.z > 0.0f) {
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[NonUniformResourceIndex(srvs1.z)];
		LightData keyLight = lights[0];
		float3 L = normalize(keyLight.directionIntensity.xyz);
		float maxLightDist = 10000.0f;
		if (keyLight.colorType.w > 0.5f) {
			float3 toL = keyLight.positionRange.xyz - worldPos;
			maxLightDist = length(toL);
			L = toL / max(maxLightDist, 1.0e-4f);
		}
		float ndl = dot(worldNormal, L);
		if (ndl > 0.01f) {
			float traceLen = min(tuning.z * max(0.25f, camDist * 0.12f), maxLightDist);
			float maxThickWorld = traceLen * 0.35f;
			[unroll]
			for (uint cs = 1u; cs <= 6u; ++cs) {
				float t = traceLen * ((float(cs) - 0.5f + jitterStep * 0.5f) / 6.0f);
				float3 rayPos = worldPos + worldNormal * (0.002f * camDist) + L * t;
				float4 rayClip = mul(viewProj, float4(rayPos, 1.0f));
				if (rayClip.w <= 1.0e-5f) break;
				float2 rayUv = (rayClip.xy / rayClip.w) * float2(0.5f, -0.5f) + 0.5f;
				float rayDepthStd = rayClip.z / rayClip.w;
				if (any(rayUv <= 0.001f) || any(rayUv >= 0.999f) || rayDepthStd <= 0.0f || rayDepthStd >= 1.0f) break;
				float hzbRev = SampleHzbRevZ(srvs1.x, srvs1.y, extraSrvs.y, rayUv, 0u);
				if (hzbRev <= 1.0e-6f) continue;
				float surfDepth = isRevZ ? hzbRev : saturate(1.0f - hzbRev);
				bool occluded = isRevZ ? (rayDepthStd < surfDepth - 1.0e-5f) : (rayDepthStd > surfDepth + 1.0e-5f);
				if (occluded) {
					float3 surfPos = ReconstructWorldPos(rayUv, surfDepth);
					float blockerGap = length(rayPos - surfPos);
					if (blockerGap < maxThickWorld) {
						contactShadow = min(contactShadow, smoothstep(0.0f, maxThickWorld, blockerGap) * 0.25f);
					}
				}
			}
		}
	}

	float4 currBentAo = float4(bentNormal * 0.5f + 0.5f, ao);
	float4 currContact = float4(contactGi, contactShadow);

	if (hasHistory && srvs0.z != 0u && srvs1.w != 0u && extraSrvs.x != 0u) {
		Texture2D<float2> mvTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.z)];
		float2 prevUv = uv + mvTex.Load(int3(gPx, 0));
		if (all(prevUv >= 0.0f) && all(prevUv < 1.0f)) {
			int2 prevGPx = clamp(int2(prevUv * float2(gW, gH)), int2(0, 0), int2(int(gW) - 1, int(gH) - 1));
			float prevDepth = depthTex.Load(int3(prevGPx, 0));
			float3 prevNormal = normalize(nrTex.Load(int3(prevGPx, 0)).xyz * 2.0f - 1.0f);
			bool prevValid = isRevZ ? (prevDepth > 1.0e-5f) : (prevDepth < 0.99999f);
			if (prevValid &&
				abs(prevDepth - depthStd) <= max(0.008f, 0.025f * abs(depthStd)) &&
				dot(prevNormal, worldNormal) >= 0.88f) {
				Texture2D<float4> prevBentTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs1.w)];
				Texture2D<float4> prevContactTex = ResourceDescriptorHeap[NonUniformResourceIndex(extraSrvs.x)];
				float4 histBent = prevBentTex.SampleLevel(CasimirLinearClampSampler, prevUv, 0);
				float4 histContact = prevContactTex.SampleLevel(CasimirLinearClampSampler, prevUv, 0);
				float blend = saturate(tuning.w);
				float3 blendedN = normalize(lerp(bentNormal, histBent.xyz * 2.0f - 1.0f, blend));
				currBentAo = float4(blendedN * 0.5f + 0.5f, lerp(ao, histBent.w, blend));
				currContact = lerp(currContact, histContact, blend * 0.85f);
			}
		}
	}

	outBentAo[tid.xy] = currBentAo;
	outContact[tid.xy] = currContact;
}
`;

/**
 * HLSL helper snippet computing Lagarde/Jimenez directional specular occlusion
 * from NdotV, visibility-bitmask ambient occlusion, and perceptual roughness.
 * @type {string}
 */
export const SPECULAR_OCCLUSION_HELPER_HLSL = `
float casimirComputeSpecularOcclusion(float noV, float ao, float roughness) {
	return saturate(pow(max(noV + ao, 1.0e-4f), exp2(-16.0f * roughness - 1.0f)) - 1.0f + ao);
}
`;
