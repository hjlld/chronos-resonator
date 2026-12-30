import {
	PBR_COMMON_ENV_HLSL,
	PBR_COMMON_LIGHT_HLSL,
} from '../../src/renderer/PbrCommonHlsl.mjs';
import { SPECULAR_OCCLUSION_HELPER_HLSL } from './ScreenSpaceBentNormalShader.mjs';

/**
 * HLSL SM 6.6 Split-Lighting energy-conserving radiance composition shader
 * combining unmodulated emission, deterministic key-light contact-hardening shadows,
 * multi-light ReSTIR DI, multi-bounce SHaRC + ReSTIR GI, Visibility-Bitmask Bent Normal
 * micro-GI, all-roughness specular reflections, Fdez-Aguera/Turquin multiple-scattering
 * GGX compensation, and Streamline DLSS Ray Reconstruction guide buffer export.
 * @type {string}
 */
export const RADIANCE_RESOLVE_HLSL = `
SamplerState CasimirLinearWrapSampler : register(s0);
SamplerState CasimirLinearClampSampler : register(s1);

cbuffer RadianceResolveParams : register(b0) {
	uint4 srvs0;          // x = emissiveOrPrelitSrv, y = depthSrv, z = normalRoughSrv, w = albedoMetalSrv
	uint4 srvs1;          // x = diffuseGiSrv, y = specularGiSrv, z = shadowSrv, w = restirDiSrv
	uint4 srvs2;          // x = bentNormalAoSrv, y = contactGiShadowSrv, z = lightsSrv, w = envMapSrv
	uint4 uavs;           // x = outColorUav, y = outDiffAlbedoUav, z = outSpecAlbedoUav, w = outSpecHitDistUav
	uint4 countsAndFlags; // x = width, y = height, z = lightCount, w = primaryLightPlusOne | (envIsCube<<16) | (debugMode<<17) | (hasDi<<24)
	float4 ambientAndEnv; // xyz = explicitAmbientRgb, w = envIntensity
	float4 intensities;   // x = giIntensity, y = reflectionIntensity, z = aoIntensity, w = contactGiIntensity
	float4 cameraPosPad;  // xyz = cameraPos, w = unused
	float4x4 invViewProj;
};

struct LightData {
	float4 positionRange;
	float4 directionIntensity;
	float4 colorType;
	float4 spot;
};

${PBR_COMMON_ENV_HLSL}
${PBR_COMMON_LIGHT_HLSL}
${SPECULAR_OCCLUSION_HELPER_HLSL}

float4 SampleTex(uint srv, float2 uv, float4 fallback) {
	if (srv == 0u) return fallback;
	Texture2D<float4> tex = ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
	return tex.SampleLevel(CasimirLinearClampSampler, uv, 0);
}

[numthreads(8, 8, 1)]
void RadianceResolveCS(uint3 tid : SV_DispatchThreadID) {
	uint width = countsAndFlags.x;
	uint height = countsAndFlags.y;
	if (tid.x >= width || tid.y >= height) return;

	RWTexture2D<float4> outColor = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.x)];
	Texture2D<float4> baseTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.x)];
	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.y)];
	Texture2D<float4> nrTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.z)];
	Texture2D<float4> amTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.w)];

	int2 px = int2(tid.xy);
	float4 base = baseTex.Load(int3(px, 0));
	float depth = depthTex.Load(int3(px, 0));
	float4 nr = nrTex.Load(int3(px, 0));

	bool exportGuides = uavs.y != 0u && uavs.z != 0u && uavs.w != 0u;
	bool isRevZ = ((countsAndFlags.w >> 25u) & 1u) != 0u;
	bool isSky = isRevZ ? (depth <= 1.0e-5f) : (depth >= 0.99999f);
	if (isSky || nr.w < 0.0f) {
		outColor[tid.xy] = base;
		if (exportGuides) {
			RWTexture2D<float4> outDiffAlb = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.y)];
			RWTexture2D<float4> outSpecAlb = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.z)];
			RWTexture2D<float> outHitDist = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.w)];
			// Sanitize DLSS-RR guide buffers on passthrough / sky / non-MRT forward geometry so
			// Streamline demodulation does not divide by zero or smear forward terrain/sky pixels.
			outDiffAlb[tid.xy] = float4(saturate(max(base.rgb, 0.0f)), 1.0f);
			outSpecAlb[tid.xy] = float4(0.04f, 0.04f, 0.04f, 1.0f);
			outHitDist[tid.xy] = 10000.0f;
		}
		return;
	}

	float2 uv = (float2(tid.xy) + 0.5f) / float2(max(width, 1u), max(height, 1u));
	float4 am = amTex.Load(int3(px, 0));
	float3 albedo = saturate(am.rgb);
	float metalness = saturate(am.w);
	float3 normal = normalize(nr.xyz * 2.0f - 1.0f);
	float roughness = clamp(nr.w, 0.04f, 1.0f);
	float3 emission = max(base.rgb, 0.0f);

	float4 worldH = mul(invViewProj, float4(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, depth, 1.0f));
	float3 worldPos = worldH.xyz / max(abs(worldH.w), 1.0e-6f);
	float3 view = normalize(cameraPosPad.xyz - worldPos);
	float noV = max(dot(normal, view), 1.0e-4f);

	float3 f0 = lerp(float3(0.04f, 0.04f, 0.04f), albedo, metalness);
	float3 fssEss, fmsEms, directMsScale;
	casimirEvaluateMultiScatterBrdf(f0, roughness, noV, fssEss, fmsEms, directMsScale);
	float3 kD = saturate(1.0f - fssEss - fmsEms) * (1.0f - metalness);

	float4 bentAoSample = SampleTex(srvs2.x, uv, float4(normal * 0.5f + 0.5f, 1.0f));
	float3 bentNormal = normalize(bentAoSample.xyz * 2.0f - 1.0f);
	float ao = lerp(1.0f, saturate(bentAoSample.w), saturate(intensities.z));

	float4 contactSample = SampleTex(srvs2.y, uv, float4(0.0f, 0.0f, 0.0f, 1.0f));
	float3 contactGi = max(contactSample.rgb, 0.0f) * max(intensities.w, 0.0f);
	float contactShadow = saturate(contactSample.w);

	uint flagsWord = countsAndFlags.w;
	uint primaryPlusOne = flagsWord & 0xffffu;
	uint envIsCube = (flagsWord >> 16u) & 1u;
	uint debugMode = (flagsWord >> 17u) & 0x7fu;
	bool hasStochasticDi = ((flagsWord >> 24u) & 1u) != 0u && srvs1.w != 0u;

	float primaryShadowVis = contactShadow;
	if (srvs1.z != 0u) {
		primaryShadowVis = min(saturate(SampleTex(srvs1.z, uv, float4(1.0f, 1.0f, 1.0f, 0.0f)).x), contactShadow);
	}

	// 1. Direct lighting (strict physical visibility, zero ambient shadow floor, zero AO-on-direct error).
	float3 directLight = float3(0.0f, 0.0f, 0.0f);
	uint lightCount = min(countsAndFlags.z, 128u);
	if (lightCount > 0u && srvs2.z != 0u) {
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[NonUniformResourceIndex(srvs2.z)];
		if (hasStochasticDi) {
			if (primaryPlusOne > 0u && (primaryPlusOne - 1u) < lightCount) {
				LightData keyLight = lights[primaryPlusOne - 1u];
				float3 l; float maxDist;
				float atten = casimirEvaluateLightAttenuation(keyLight, worldPos, l, maxDist);
				directLight += casimirEvaluateDirectBrdf(albedo, roughness, metalness, f0, directMsScale,
					normal, view, l, keyLight.colorType.rgb, atten) * primaryShadowVis;
			}
			directLight += max(SampleTex(srvs1.w, uv, float4(0.0f, 0.0f, 0.0f, 0.0f)).rgb, 0.0f);
		} else {
			[loop]
			for (uint i = 0u; i < lightCount; ++i) {
				LightData light = lights[i];
				float3 l; float maxDist;
				float atten = casimirEvaluateLightAttenuation(light, worldPos, l, maxDist);
				float vis = (primaryPlusOne > 0u && i == (primaryPlusOne - 1u)) ? primaryShadowVis : 1.0f;
				directLight += casimirEvaluateDirectBrdf(albedo, roughness, metalness, f0, directMsScale,
					normal, view, l, light.colorType.rgb, atten) * vis;
			}
		}
	}

	// 2. Indirect diffuse irradiance (ReSTIR GI + SHaRC multi-bounce + Visibility-Bitmask micro Contact GI).
	bool hasEnvMap = srvs2.w != 0xffffu && srvs2.w != 0u;
	float3 hemiDiffuse = casimirSampleHemisphereLight(srvs2.z, bentNormal);
	float3 diffuseIrradiance = (ambientAndEnv.xyz + hemiDiffuse) * ao + contactGi;
	if (srvs1.x != 0u) {
		float3 giIrradiance = max(SampleTex(srvs1.x, uv, float4(0.0f, 0.0f, 0.0f, 0.0f)).rgb, 0.0f);
		diffuseIrradiance += giIrradiance * max(intensities.x, 0.0f);
	} else if (hasEnvMap) {
		float3 envDiff = casimirSampleEnvDirection(srvs2.w, envIsCube, ambientAndEnv.w, bentNormal, 5.0f);
		diffuseIrradiance += envDiff * ao;
	}
	float3 indirectDiffuse = kD * albedo * diffuseIrradiance;

	// 3. Indirect specular + Fdez-Aguera multiple-scattering energy recovery.
	float specOcc = casimirComputeSpecularOcclusion(noV, ao, roughness);
	float3 indirectSpecular = diffuseIrradiance * fmsEms;
	float specHitDist = 10000.0f;
	if (srvs1.y != 0u) {
		float4 specSample = SampleTex(srvs1.y, uv, float4(0.0f, 0.0f, 0.0f, 0.0f));
		specHitDist = specSample.w > 0.0f ? specSample.w : 10000.0f;
		float3 specRad = max(specSample.rgb, 0.0f) * max(intensities.y, 0.0f);
		indirectSpecular += specRad * fssEss * lerp(1.0f, specOcc, saturate(roughness * 1.25f));
	} else if (hasEnvMap) {
		float3 steeredN = normalize(lerp(normal, bentNormal, roughness * 0.6f));
		float3 reflDir = reflect(-view, steeredN);
		float3 envSpec = casimirSampleEnvDirection(srvs2.w, envIsCube, ambientAndEnv.w,
			reflDir, clamp(roughness * 4.0f, 0.0f, 4.0f));
		indirectSpecular += envSpec * fssEss * specOcc;
	} else {
		float3 steeredN = normalize(lerp(normal, bentNormal, roughness * 0.6f));
		float3 reflDir = reflect(-view, steeredN);
		float3 hemiSpec = casimirSampleHemisphereLight(srvs2.z, reflDir);
		indirectSpecular += hemiSpec * fssEss * specOcc;
	}

	float3 color = emission + directLight + indirectDiffuse + indirectSpecular;
	if (debugMode == 1u) color = bentNormal * 0.5f + 0.5f;
	else if (debugMode == 2u) color = float3(ao, ao, ao);
	else if (debugMode == 3u) color = float3(primaryShadowVis, primaryShadowVis, primaryShadowVis);
	else if (debugMode == 4u) color = diffuseIrradiance;
	else if (debugMode == 5u) color = indirectSpecular;
	else if (debugMode == 6u) color = diffuseIrradiance * fmsEms * 4.0f;

	if (any(isnan(color)) || any(isinf(color))) color = float3(0.0f, 0.0f, 0.0f);
	outColor[tid.xy] = float4(color, base.a);

	if (exportGuides) {
		RWTexture2D<float4> outDiffAlb = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.y)];
		RWTexture2D<float4> outSpecAlb = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.z)];
		RWTexture2D<float> outHitDist = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.w)];
		outDiffAlb[tid.xy] = float4(albedo * (1.0f - metalness), 1.0f);
		outSpecAlb[tid.xy] = float4(casimirEnvBrdfApprox2(f0, roughness * roughness, noV), 1.0f);
		outHitDist[tid.xy] = specHitDist;
	}
}
`;
