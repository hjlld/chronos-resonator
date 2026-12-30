/**
 * Shared HLSL PBR BRDF, multi-scattering energy compensation, and physical light
 * evaluation helpers reused across BuiltinPipelineShaders, VirtualGeometry resolve,
 * and DXR / ReSTIR passes to guarantee 1:1 radiometric parity.
 */

export const PBR_COMMON_ENV_HLSL = `
float3 casimirSampleEnvDirection(uint index, uint isCube, float intensity, float3 direction, float level) {
		if ((isCube & 1u) != 0u) {
		TextureCube<float4> envCube = ResourceDescriptorHeap[index];
		return envCube.SampleLevel(CasimirLinearWrapSampler, direction, level).rgb * intensity;
		}
		float2 eqUv = float2(atan2(direction.z, direction.x) * 0.15915494f + 0.5f,
		acos(clamp(direction.y, -1.0f, 1.0f)) * 0.31830989f);
		Texture2D<float4> envTex = ResourceDescriptorHeap[index];
		return envTex.SampleLevel(CasimirLinearWrapSampler, eqUv, level).rgb * intensity;
}
`;

export const PBR_COMMON_LIGHT_HLSL = `
float2 casimirEnvBrdfSplitSum(float roughness, float noV) {
		const float4 c0 = float4(-1.0f, -0.0275f, -0.572f, 0.022f);
		const float4 c1 = float4(1.0f, 0.0425f, 1.04f, -0.04f);
		float4 r = roughness * c0 + c1;
		float a004 = min(r.x * r.x, exp2(-9.28f * saturate(noV))) * r.x + r.y;
		return clamp(float2(-1.04f, 1.04f) * a004 + r.zw, 0.0f, 1.0f);
}

float3 casimirEnvBrdfApprox2(float3 specularColor, float alpha, float noV) {
		noV = abs(noV);
		float4 x = float4(1.0f, noV, noV * noV, noV * noV * noV);
		float4 y = float4(1.0f, alpha, alpha * alpha, alpha * alpha * alpha);
		float3 vd = -0.0555f * x.xyz * y.y + 1.045f * y.xyz;
		float fd = -2.17f * x.w * y.w + 4.16f * y.w + 1.83f * y.z + 0.35f * y.y - 0.23f;
		return clamp(specularColor * vd + fd * (1.0f - specularColor), 0.0f, 1.0f);
}

void casimirEvaluateMultiScatterBrdf(
		float3 f0,
		float roughness,
		float noV,
		out float3 fssEss,
		out float3 fmsEms,
		out float3 directMsScale) {
		float2 fab = casimirEnvBrdfSplitSum(roughness, noV);
		float ess = clamp(fab.x + fab.y, 1.0e-4f, 1.0f);
		float ems = 1.0f - ess;
		fssEss = saturate(f0 * fab.x + fab.y);
		float3 fAvg = f0 + (1.0f - f0) * 0.04761905f;
		fmsEms = (fssEss * fAvg * ems) / max(1.0f - ems * fAvg, 1.0e-4f);
		directMsScale = 1.0f + f0 * ((1.0f / ess) - 1.0f);
}

float casimirEvaluateLightAttenuation(
		LightData light,
		float3 worldPosition,
		out float3 l,
		out float maxDist) {
		float3 dir = light.directionIntensity.xyz;
		float dirLen = length(dir);
		l = dirLen > 1.0e-6f ? (dir / dirLen) : float3(0.0f, 1.0f, 0.0f);
		maxDist = 10000.0f;
		float attenuation = max(light.directionIntensity.w, 0.0f);
		if (light.colorType.w > 0.5f) {
		float3 toLight = light.positionRange.xyz - worldPosition;
		float distSq = dot(toLight, toLight);
		float distance = sqrt(max(distSq, 1.0e-8f));
		l = toLight / max(distance, 1.0e-4f);
		maxDist = max(distance - 0.01f, 0.0f);
		float inverseSquare = 1.0f / max(distSq, 0.01f);
		float range = max(light.positionRange.w, 0.0f);
		if (range > 0.0f) {
			float rangeRatio = distance / range;
			float r2 = rangeRatio * rangeRatio;
			float rangeWindow = saturate(1.0f - r2 * r2);
			inverseSquare *= rangeWindow * rangeWindow;
		}
		attenuation *= inverseSquare;
		if (light.colorType.w > 1.5f) {
			float3 spotAxis = dirLen > 1.0e-6f ? (dir / dirLen) : float3(0.0f, -1.0f, 0.0f);
			float cone = dot(-l, spotAxis);
			float outerCos = light.spot.x;
			float innerCos = max(light.spot.y, outerCos + 1.0e-5f);
			attenuation *= smoothstep(outerCos, innerCos, cone);
		}
		}
		return attenuation;
}

float3 casimirEvaluateDirectBrdf(
		float3 base,
		float roughness,
		float metalness,
		float3 f0,
		float3 directMsScale,
		float3 n,
		float3 view,
		float3 l,
		float3 lightColor,
		float attenuation) {
		float ndl = saturate(dot(n, l));
		if (ndl <= 0.0f || attenuation <= 0.0f) return float3(0.0f, 0.0f, 0.0f);
		float ndv = max(dot(n, view), 1.0e-4f);
		float3 h = normalize(l + view);
		float ndh = saturate(dot(n, h));
		float a = max(roughness * roughness, 0.002025f);
		float a2 = a * a;
		float d = ndh * ndh * (a2 - 1.0f) + 1.0f;
		float distribution = a2 / (3.14159265f * d * d);
		float k = (roughness + 1.0f) * (roughness + 1.0f) * 0.125f;
		float geometry = (ndl / (ndl * (1.0f - k) + k)) * (ndv / (ndv * (1.0f - k) + k));
		float3 fresnel = f0 + (1.0f - f0) * pow(1.0f - saturate(dot(h, view)), 5.0f);
		float3 specular = (distribution * geometry * fresnel / max(4.0f * ndl * ndv, 1.0e-4f)) * directMsScale;
		float3 diffuse = base * (1.0f - metalness) / 3.14159265f;
		return (diffuse + specular) * (lightColor * attenuation * ndl);
}

float3 casimirSampleHemisphereLight(uint lightsIndex, float3 direction) {
		if (lightsIndex == 0u) return float3(0.0f, 0.0f, 0.0f);
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[NonUniformResourceIndex(lightsIndex)];
		uint numLights = 0u, stride = 0u;
		lights.GetDimensions(numLights, stride);
		if (numLights <= 128u) return float3(0.0f, 0.0f, 0.0f);
		LightData hemi = lights[128u];
		if (hemi.positionRange.w <= 0.5f) return float3(0.0f, 0.0f, 0.0f);
		float3 up = length(hemi.directionIntensity.xyz) > 1.0e-6f
			? normalize(hemi.directionIntensity.xyz) : float3(0.0f, 1.0f, 0.0f);
		float t = saturate(dot(normalize(direction), up) * 0.5f + 0.5f);
		return lerp(hemi.positionRange.rgb, hemi.colorType.rgb, t);
}
`;

export const PBR_COMMON_BRDF_HLSL = `
${PBR_COMMON_LIGHT_HLSL}
float3 casimirEvaluatePbrSurface(
		float3 worldPosition,
		float3 cameraPosition,
		float3 base,
		float roughness,
		float metalness,
		float3 emission,
		float3 n,
		float3 ambientColor,
		uint envMapIndex,
		uint envIsCube,
		float envIntensity,
		uint lightsIndex,
		uint lightCount ) {
		float3 view = normalize(cameraPosition - worldPosition);
		float normalVisibility = max(dot(n, view), 0.0001f);
		float3 f0 = lerp(float3(0.04f, 0.04f, 0.04f), base, metalness);
		float3 fssEss, fmsEms, directMsScale;
		casimirEvaluateMultiScatterBrdf(f0, roughness, normalVisibility, fssEss, fmsEms, directMsScale);
		float3 kD = saturate(1.0f - fssEss - fmsEms) * (1.0f - metalness);
		float3 reflection = reflect(-view, n);
		float3 result = emission;
		float3 hemiDiffuse = casimirSampleHemisphereLight(lightsIndex, n);
		if (envMapIndex == 0xffffu) {
		float skyT = saturate(reflection.y * 0.5f + 0.5f);
		float3 hemiSpec = casimirSampleHemisphereLight(lightsIndex, reflection);
		float3 envSpecular = ambientColor * lerp(0.55f, 1.35f, skyT) + hemiSpec;
		result += kD * base * (ambientColor + hemiDiffuse) + fssEss * envSpecular + fmsEms * (ambientColor + hemiDiffuse);
		} else {
		float3 envSpecular = casimirSampleEnvDirection(envMapIndex, envIsCube, envIntensity, reflection, clamp(roughness * 4.0f, 0.0f, 4.0f));
		float3 envDiffuse = casimirSampleEnvDirection(envMapIndex, envIsCube, envIntensity, n, 5.0f);
		result += kD * base * (ambientColor + hemiDiffuse + envDiffuse) + fssEss * envSpecular + fmsEms * (hemiDiffuse + envDiffuse);
		}
		uint count = min(lightCount, 128u);
		if (count == 0u || lightsIndex == 0u) return result;
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[lightsIndex];
		[loop] for (uint i = 0u; i < count; ++i) {
		LightData light = lights[i];
		float3 l;
		float maxDist;
		float attenuation = casimirEvaluateLightAttenuation(light, worldPosition, l, maxDist);
		result += casimirEvaluateDirectBrdf(base, roughness, metalness, f0, directMsScale,
			n, view, l, light.colorType.rgb, attenuation);
		}
		return result;
}
`;
