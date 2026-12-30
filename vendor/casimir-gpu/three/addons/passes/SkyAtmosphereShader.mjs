/**
 * HLSL SM 6.6 physical Earth atmosphere LUT and sky composition shaders
 * based on Sebastien Hillaire (EGSR 2020), including:
 * - TransmittanceCS (256x64 horizon-concentrated optical depth LUT)
 * - MultiScatterCS (32x32 closed-form infinite multiple-scattering LUT)
 * - SkyViewCS (192x108 non-linear horizon latitude sky radiance LUT)
 * - SkyPrefilterCubeCS (6-mip 128x128x6 GGX + diffuse irradiance TextureCube)
 * - SkyCompositeCS (far-plane physical sky + limb-darkened solar disc composite).
 * @type {string}
 */
export const SKY_ATMOSPHERE_HLSL = `
SamplerState CasimirLinearWrapSampler : register(s0);
SamplerState CasimirLinearClampSampler : register(s1);

cbuffer SkyAtmosphereParams : register(b0) {
	uint4 lutIds;         // x = transmittanceSrvOrUav, y = multiScatterSrvOrUav, z = skyViewSrvOrUav, w = auxUavOrDepthSrv
	uint4 targetIds;      // x = inColorSrv, y = outColorUav, z = widthOrFaceSize, w = heightOrMipLevel
	float4 sunDirIllum;   // xyz = normalized sunDir, w = sunIlluminance
	float4 atmoParams;    // x = turbidity, y = ozoneScale, z = cameraAltitudeKm, w = sunAngularRadiusRad
	float4 groundAlbedo;  // xyz = groundAlbedoRgb, w = solarDiscIntensityScale
	float4 cameraPosPad;  // xyz = cameraPosWorld, w = unused
	float4x4 invViewProj;
};

static const float kPi = 3.14159265359f;
static const float kBottomRadiusKm = 6360.0f;
static const float kTopRadiusKm = 6460.0f;
static const float3 kRayleighScatteringBase = float3(0.005802f, 0.013558f, 0.033100f);
static const float3 kOzoneAbsorptionBase = float3(0.000650f, 0.001881f, 0.000085f);

float RaySphereNearest(float3 ro, float3 rd, float radius) {
	float b = dot(ro, rd);
	float c = dot(ro, ro) - radius * radius;
	float det = b * b - c;
	if (det < 0.0f) return -1.0f;
	float s = sqrt(det);
	float t0 = -b - s;
	float t1 = -b + s;
	if (t0 >= 0.0f) return t0;
	return t1 >= 0.0f ? t1 : -1.0f;
}

void EvaluateMedium(float altitudeKm, out float3 rayleighScat, out float mieScat, out float3 extinction) {
	float h = max(altitudeKm, 0.0f);
	float aerosol = max(atmoParams.x, 0.1f) * 0.5f;
	float rhoR = exp(-h / 8.0f);
	float rhoM = exp(-h / 1.2f);
	float rhoO = max(0.0f, 1.0f - abs(h - 25.0f) / 15.0f);
	rayleighScat = kRayleighScatteringBase * rhoR;
	mieScat = 0.003996f * aerosol * rhoM;
	float mieExt = (0.003996f + 0.004400f) * aerosol * rhoM;
	float3 ozoneAbs = kOzoneAbsorptionBase * max(atmoParams.y, 0.0f) * rhoO;
	extinction = rayleighScat + mieExt + ozoneAbs;
}

float RayleighPhase(float cosTheta) {
	return (3.0f / (16.0f * kPi)) * (1.0f + cosTheta * cosTheta);
}

float CornetteShanksMiePhase(float cosTheta, float g) {
	float g2 = g * g;
	float num = 3.0f * (1.0f - g2) * (1.0f + cosTheta * cosTheta);
	float denom = (8.0f * kPi) * (2.0f + g2) * pow(max(1.0f + g2 - 2.0f * g * cosTheta, 1.0e-4f), 1.5f);
	return num / max(denom, 1.0e-6f);
}

void UvToTransmittanceParams(float2 uv, out float r, out float mu) {
	float H = sqrt(kTopRadiusKm * kTopRadiusKm - kBottomRadiusKm * kBottomRadiusKm);
	float rho = H * saturate(uv.y);
	r = sqrt(rho * rho + kBottomRadiusKm * kBottomRadiusKm);
	float dMin = kTopRadiusKm - r;
	float dMax = rho + H;
	float d = dMin + saturate(uv.x) * (dMax - dMin);
	mu = d <= 1.0e-5f ? 1.0f : clamp((H * H - rho * rho - d * d) / max(2.0f * r * d, 1.0e-5f), -1.0f, 1.0f);
}

float2 TransmittanceParamsToUv(float r, float mu) {
	float H = sqrt(kTopRadiusKm * kTopRadiusKm - kBottomRadiusKm * kBottomRadiusKm);
	float rho = sqrt(max(0.0f, r * r - kBottomRadiusKm * kBottomRadiusKm));
	float discrim = max(0.0f, r * r * (mu * mu - 1.0f) + kTopRadiusKm * kTopRadiusKm);
	float d = max(0.0f, -r * mu + sqrt(discrim));
	float dMin = kTopRadiusKm - r;
	float dMax = rho + H;
	float xMu = saturate((d - dMin) / max(dMax - dMin, 1.0e-5f));
	float xR = saturate(rho / H);
	return float2(xMu, xR);
}

float3 SampleTransmittanceLut(Texture2D<float4> transTex, float r, float mu) {
	float2 uv = TransmittanceParamsToUv(clamp(r, kBottomRadiusKm, kTopRadiusKm), clamp(mu, -1.0f, 1.0f));
	return transTex.SampleLevel(CasimirLinearClampSampler, uv, 0.0f).rgb;
}

float2 DirectionToSkyViewUv(float3 dir) {
	float u = atan2(dir.z, dir.x) * 0.15915494309f + 0.5f;
	float v = dir.y >= 0.0f
		? (0.5f - 0.5f * sqrt(saturate(dir.y)))
		: (0.5f + 0.5f * sqrt(saturate(-dir.y)));
	return float2(u, saturate(v));
}

float3 SkyViewUvToDirection(float2 uv) {
	float phi = (uv.x - 0.5f) * 6.28318530718f;
	float sinLat;
	if (uv.y < 0.5f) {
		float t = 1.0f - 2.0f * uv.y;
		sinLat = t * t;
	} else {
		float t = 2.0f * uv.y - 1.0f;
		sinLat = -t * t;
	}
	float cosLat = sqrt(max(0.0f, 1.0f - sinLat * sinLat));
	return normalize(float3(cos(phi) * cosLat, sinLat, sin(phi) * cosLat));
}

[numthreads(8, 8, 1)]
void TransmittanceCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= 256u || tid.y >= 64u) return;
	RWTexture2D<float4> outLut = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.x)];
	float2 uv = (float2(tid.xy) + 0.5f) / float2(256.0f, 64.0f);
	float r, mu;
	UvToTransmittanceParams(uv, r, mu);
	float3 ro = float3(0.0f, r, 0.0f);
	float3 rd = float3(sqrt(max(0.0f, 1.0f - mu * mu)), mu, 0.0f);
	float tMax = RaySphereNearest(ro, rd, kTopRadiusKm);
	if (tMax <= 0.0f) {
		outLut[tid.xy] = float4(1.0f, 1.0f, 1.0f, 1.0f);
		return;
	}
	const uint kSteps = 40u;
	float dt = tMax / float(kSteps);
	float3 opticalDepth = 0.0f;
	for (uint i = 0u; i < kSteps; ++i) {
		float3 p = ro + rd * ((float(i) + 0.5f) * dt);
		float3 rScat, ext; float mScat;
		EvaluateMedium(length(p) - kBottomRadiusKm, rScat, mScat, ext);
		opticalDepth += ext * dt;
	}
	outLut[tid.xy] = float4(exp(-opticalDepth), 1.0f);
}

[numthreads(8, 8, 1)]
void MultiScatterCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= 32u || tid.y >= 32u) return;
	Texture2D<float4> transTex = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.x)];
	RWTexture2D<float4> outMs = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.y)];
	float2 uv = (float2(tid.xy) + 0.5f) / 32.0f;
	float cosSunZenith = uv.x * 2.0f - 1.0f;
	float r = lerp(kBottomRadiusKm + 0.005f, kTopRadiusKm - 0.01f, uv.y);
	float3 ro = float3(0.0f, r, 0.0f);
	float3 sunDir = normalize(float3(sqrt(max(0.0f, 1.0f - cosSunZenith * cosSunZenith)), cosSunZenith, 0.0f));

	float3 lumTotal = 0.0f;
	float3 fmsTotal = 0.0f;
	const uint kDirs = 32u;
	const uint kSteps = 16u;
	const float kUniformPhase = 1.0f / (4.0f * kPi);
	for (uint d = 0u; d < kDirs; ++d) {
		float z = 1.0f - (2.0f * (float(d) + 0.5f)) / float(kDirs);
		float xy = sqrt(max(0.0f, 1.0f - z * z));
		float phi = float(d) * 2.39996323f;
		float3 rd = float3(cos(phi) * xy, z, sin(phi) * xy);

		float tGround = RaySphereNearest(ro, rd, kBottomRadiusKm);
		float tTop = RaySphereNearest(ro, rd, kTopRadiusKm);
		float tMax = tGround > 0.0f ? tGround : max(tTop, 0.0f);
		if (tMax <= 0.0f) continue;

		float dt = tMax / float(kSteps);
		float3 throughput = 1.0f;
		float3 lum = 0.0f;
		float3 fms = 0.0f;
		for (uint s = 0u; s < kSteps; ++s) {
			float3 p = ro + rd * ((float(s) + 0.5f) * dt);
			float rp = length(p);
			float3 up = p / max(rp, 1.0e-4f);
			float3 rScat, ext; float mScat;
			EvaluateMedium(rp - kBottomRadiusKm, rScat, mScat, ext);
			float3 sampleT = exp(-ext * dt);
			float3 scat = rScat + mScat;
			float3 integ = (1.0f - sampleT) / max(ext, 1.0e-6f);

			float muSun = dot(up, sunDir);
			float earthHit = RaySphereNearest(p, sunDir, kBottomRadiusKm);
			float3 sunTrans = earthHit > 0.0f ? float3(0.0f, 0.0f, 0.0f) : SampleTransmittanceLut(transTex, rp, muSun);

			fms += throughput * scat * kUniformPhase * integ;
			lum += throughput * scat * kUniformPhase * sunTrans * integ;
			throughput *= sampleT;
		}
		if (tGround > 0.0f) {
			float3 pG = ro + rd * tGround;
			float3 nG = normalize(pG);
			float ndl = saturate(dot(nG, sunDir));
			if (ndl > 0.0f) {
				lum += throughput * SampleTransmittanceLut(transTex, kBottomRadiusKm + 0.005f, ndl) *
					(groundAlbedo.rgb / kPi) * ndl;
			}
		}
		lumTotal += lum * (1.0f / float(kDirs));
		fmsTotal += fms * (1.0f / float(kDirs));
	}
	float3 psi = lumTotal / max(1.0f - fmsTotal, float3(0.05f, 0.05f, 0.05f));
	outMs[tid.xy] = float4(max(psi, 0.0f), 1.0f);
}

[numthreads(8, 8, 1)]
void SkyViewCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= 192u || tid.y >= 108u) return;
	Texture2D<float4> transTex = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.x)];
	Texture2D<float4> msTex = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.y)];
	RWTexture2D<float4> outSky = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.z)];

	float2 uv = (float2(tid.xy) + 0.5f) / float2(192.0f, 108.0f);
	float3 rd = SkyViewUvToDirection(uv);
	float camR = kBottomRadiusKm + clamp(atmoParams.z, 0.002f, 95.0f);
	float3 ro = float3(0.0f, camR, 0.0f);
	float3 sunDir = normalize(sunDirIllum.xyz);

	float tGround = RaySphereNearest(ro, rd, kBottomRadiusKm);
	float tTop = RaySphereNearest(ro, rd, kTopRadiusKm);
	float tMax = tGround > 0.0f ? tGround : max(tTop, 0.0f);
	if (tMax <= 0.0f) {
		outSky[tid.xy] = float4(0.0f, 0.0f, 0.0f, 1.0f);
		return;
	}

	const uint kSteps = 32u;
	float dt = tMax / float(kSteps);
	float cosTheta = dot(rd, sunDir);
	float phaseR = RayleighPhase(cosTheta);
	float phaseM = CornetteShanksMiePhase(cosTheta, 0.80f);
	float3 throughput = 1.0f;
	float3 radiance = 0.0f;

	for (uint s = 0u; s < kSteps; ++s) {
		float3 p = ro + rd * ((float(s) + 0.5f) * dt);
		float rp = length(p);
		float3 up = p / max(rp, 1.0e-4f);
		float3 rScat, ext; float mScat;
		EvaluateMedium(rp - kBottomRadiusKm, rScat, mScat, ext);
		float3 sampleT = exp(-ext * dt);
		float3 integ = (1.0f - sampleT) / max(ext, 1.0e-6f);

		float muSun = dot(up, sunDir);
		float earthShadow = RaySphereNearest(p, sunDir, kBottomRadiusKm) > 0.0f ? 0.0f : 1.0f;
		float3 sunTrans = earthShadow > 0.0f ? SampleTransmittanceLut(transTex, rp, muSun) : float3(0.0f, 0.0f, 0.0f);

		float2 msUv = float2( saturate(muSun * 0.5f + 0.5f),
			saturate((rp - kBottomRadiusKm) / (kTopRadiusKm - kBottomRadiusKm)) );
		float3 psiMs = msTex.SampleLevel(CasimirLinearClampSampler, msUv, 0.0f).rgb;

		float3 inScat = (rScat * phaseR + mScat * phaseM) * sunTrans + (rScat + mScat) * psiMs;
		radiance += throughput * inScat * integ;
		throughput *= sampleT;
	}

	if (tGround > 0.0f) {
		float3 pG = ro + rd * tGround;
		float3 nG = normalize(pG);
		float ndl = saturate(dot(nG, sunDir));
		float2 msUvG = float2(saturate(dot(nG, sunDir) * 0.5f + 0.5f), 0.0f);
		float3 groundIrr = msTex.SampleLevel(CasimirLinearClampSampler, msUvG, 0.0f).rgb * kPi;
		if (ndl > 0.0f) {
			groundIrr += SampleTransmittanceLut(transTex, kBottomRadiusKm + 0.005f, ndl) * ndl;
		}
		radiance += throughput * (groundAlbedo.rgb / kPi) * groundIrr;
	}

	radiance *= max(sunDirIllum.w, 0.0f);
	if (any(isnan(radiance)) || any(isinf(radiance))) radiance = 0.0f;
	outSky[tid.xy] = float4(max(radiance, 0.0f), 1.0f);
}

float RadicalInverseVdC(uint bits) {
	bits = (bits << 16u) | (bits >> 16u);
	bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
	bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
	return float(reversebits(bits)) * 2.3283064365386963e-10f;
}

float3 CubeFaceDirection(uint face, float u, float v) {
	if (face == 0u) return normalize(float3( 1.0f, -v, -u));
	if (face == 1u) return normalize(float3(-1.0f, -v,  u));
	if (face == 2u) return normalize(float3( u,  1.0f,  v));
	if (face == 3u) return normalize(float3( u, -1.0f, -v));
	if (face == 4u) return normalize(float3( u, -v,  1.0f));
	return normalize(float3(-u, -v, -1.0f));
}

void BuildOrthonormalBasis(float3 n, out float3 t, out float3 b) {
	float3 up = abs(n.y) < 0.999f ? float3(0.0f, 1.0f, 0.0f) : float3(1.0f, 0.0f, 0.0f);
	t = normalize(cross(up, n));
	b = cross(n, t);
}

[numthreads(8, 8, 1)]
void SkyPrefilterCubeCS(uint3 tid : SV_DispatchThreadID) {
	uint faceSize = targetIds.z;
	uint level = targetIds.w;
	if (tid.x >= faceSize || tid.y >= faceSize || tid.z >= 6u) return;

	Texture2D<float4> skyTex = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.z)];
	RWTexture2DArray<float4> outCube = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.w)];

	float u = ((float(tid.x) + 0.5f) / float(faceSize)) * 2.0f - 1.0f;
	float v = ((float(tid.y) + 0.5f) / float(faceSize)) * 2.0f - 1.0f;
	float3 normal = CubeFaceDirection(tid.z, u, v);

	float3 color = 0.0f;
	if (level == 0u) {
		color = skyTex.SampleLevel(CasimirLinearWrapSampler, DirectionToSkyViewUv(normal), 0.0f).rgb;
	} else if (level < 5u) {
		float roughness = float(level) * 0.25f;
		float alpha = max(roughness * roughness, 0.0025f);
		float alpha2 = alpha * alpha;
		float3 t, b; BuildOrthonormalBasis(normal, t, b);
		float3 sum = 0.0f; float weight = 0.0f;
		for (uint i = 0u; i < 48u; ++i) {
			float xi = (float(i) + 0.5f) / 48.0f;
			float yi = RadicalInverseVdC(i);
			float phi = 6.28318530718f * yi;
			float cosT = sqrt(max(0.0f, (1.0f - xi) / max(1.0f + (alpha2 - 1.0f) * xi, 1.0e-6f)));
			float sinT = sqrt(max(0.0f, 1.0f - cosT * cosT));
			float3 hLocal = float3(cos(phi) * sinT, sin(phi) * sinT, cosT);
			float3 lLocal = float3(2.0f * hLocal.z * hLocal.x, 2.0f * hLocal.z * hLocal.y, 2.0f * hLocal.z * hLocal.z - 1.0f);
			float3 l = normalize(t * lLocal.x + b * lLocal.y + normal * lLocal.z);
			float ndl = saturate(dot(normal, l));
			if (ndl > 0.0f) {
				sum += skyTex.SampleLevel(CasimirLinearWrapSampler, DirectionToSkyViewUv(l), 0.0f).rgb * ndl;
				weight += ndl;
			}
		}
		color = sum / max(weight, 1.0e-5f);
	} else {
		float3 t, b; BuildOrthonormalBasis(normal, t, b);
		float3 sum = 0.0f;
		for (uint i = 0u; i < 48u; ++i) {
			float xi = (float(i) + 0.5f) / 48.0f;
			float yi = RadicalInverseVdC(i);
			float phi = 6.28318530718f * yi;
			float rad = sqrt(xi), z = sqrt(max(0.0f, 1.0f - xi));
			float3 l = normalize(t * (cos(phi) * rad) + b * (sin(phi) * rad) + normal * z);
			sum += skyTex.SampleLevel(CasimirLinearWrapSampler, DirectionToSkyViewUv(l), 0.0f).rgb;
		}
		color = sum / 48.0f;
	}
	outCube[tid] = float4(max(color, 0.0f), 1.0f);
}

[numthreads(8, 8, 1)]
void SkyCompositeCS(uint3 tid : SV_DispatchThreadID) {
	uint width = targetIds.z;
	uint height = targetIds.w;
	if (tid.x >= width || tid.y >= height) return;

	Texture2D<float4> inColor = ResourceDescriptorHeap[NonUniformResourceIndex(targetIds.x)];
	RWTexture2D<float4> outColor = ResourceDescriptorHeap[NonUniformResourceIndex(targetIds.y)];
	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.w)];

	int2 px = int2(tid.xy);
	float depth = depthTex.Load(int3(px, 0));
	float4 src = inColor.Load(int3(px, 0));
	bool isRevZ = cameraPosPad.w > 0.5f;
	bool isSky = isRevZ ? (depth <= 1.0e-5f) : (depth >= 0.99999f);
	if (!isSky) {
		outColor[tid.xy] = src;
		return;
	}

	Texture2D<float4> transTex = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.x)];
	Texture2D<float4> skyTex = ResourceDescriptorHeap[NonUniformResourceIndex(lutIds.z)];

	float2 uv = (float2(tid.xy) + 0.5f) / float2(max(width, 1u), max(height, 1u));
	float farClipZ = isRevZ ? 0.0f : 1.0f;
	float4 farH = mul(invViewProj, float4(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, farClipZ, 1.0f));
	float3 farPos = farH.xyz / max(abs(farH.w), 1.0e-6f);
	float3 rd = normalize(farPos - cameraPosPad.xyz);

	float3 sky = skyTex.SampleLevel(CasimirLinearWrapSampler, DirectionToSkyViewUv(rd), 0.0f).rgb;

	// Physical solar disc with Eddington limb darkening when visible above planet horizon.
	float3 sunDir = normalize(sunDirIllum.xyz);
	float sunRadius = max(atmoParams.w, 0.002f);
	float cosRadius = cos(sunRadius);
	float cosAngle = dot(rd, sunDir);
	if (cosAngle > cosRadius * 0.9995f) {
		float camR = kBottomRadiusKm + clamp(atmoParams.z, 0.002f, 95.0f);
		float3 ro = float3(0.0f, camR, 0.0f);
		if (RaySphereNearest(ro, rd, kBottomRadiusKm) < 0.0f) {
			float sinAngle = sqrt(max(0.0f, 1.0f - cosAngle * cosAngle));
			float sinRadius = max(sin(sunRadius), 1.0e-4f);
			float normR = sinAngle / sinRadius;
			float edge = 1.0f - smoothstep(0.92f, 1.05f, normR);
			if (edge > 0.0f) {
				float muLimb = sqrt(max(0.0f, 1.0f - min(normR * normR, 1.0f)));
				float limb = 0.4f + 0.6f * muLimb;
				float3 sunTrans = SampleTransmittanceLut(transTex, camR, sunDir.y);
				sky += sunTrans * sunDirIllum.w * max(groundAlbedo.w, 0.0f) * limb * edge;
			}
		}
	}

	if (any(isnan(sky)) || any(isinf(sky))) sky = 0.0f;
	outColor[tid.xy] = float4(max(sky, 0.0f), 1.0f);
}
`;
