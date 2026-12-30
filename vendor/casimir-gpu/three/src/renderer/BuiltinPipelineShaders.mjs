import { PBR_COMMON_BRDF_HLSL, PBR_COMMON_ENV_HLSL } from './PbrCommonHlsl.mjs';

export const COMMON = `
cbuffer DrawUniforms : register(b0) {
		float4x4 model;
		float4x4 viewProj;
		float4 baseColor;
		float4 materialParams; // roughness, metalness, packed normal scale, instanceMatrixIndex bits
		float4 emissive;
		float4 ambient;
		float4 cameraPos;
		float4 extendedParams; // phong shininess, clearcoat, clearcoatRoughness, ior
		uint baseMapIndex;
		uint normalMapIndex;
		uint roughnessMapIndex;
		uint metalnessMapIndex;
		uint emissiveMapIndex;
		uint lightsIndex;
		uint lightCount; // low 16: count, high 16: environment intensity * 256
		uint flags; // bits 0..14: vertex flags, bit 15: envIsCube, high 16: environment map descriptor index
};
#if defined(BUILTIN_MRT)
cbuffer CameraMotionUniforms : register(b1) {
		float4x4 unjitteredViewProj;
		float4x4 previousUnjitteredViewProj;
};
cbuffer PrevModelUniforms : register(b2) {
		float4x4 previousModel;
		uint previousInstanceMatrixIndex;
		uint previousInstanceBaseOffset;
		uint _prevPad0;
		uint _prevPad1;
};
#endif
struct LightData {
		float4 positionRange;
		float4 directionIntensity;
		float4 colorType; // rgb, type: 0 directional, 1 point, 2 spot
		float4 spot;
};
struct VertexInput {
		#if defined(BUILTIN_POSITION_FLOAT4)
		float4 position : POSITION;
		#else
		float3 position : POSITION;
		#endif
		#if defined(BUILTIN_HAS_NORMAL)
		float3 normal : NORMAL;
		#endif
		#if defined(BUILTIN_HAS_UV)
		float2 uv : TEXCOORD0;
		#endif
		#if defined(BUILTIN_HAS_COLOR)
		#if defined(BUILTIN_COLOR_FLOAT3)
		float3 color : COLOR0;
		#else
		float4 color : COLOR0;
		#endif
		#endif
		#if defined(BUILTIN_HAS_SKIN)
		uint4 blendIndices : BLENDINDICES0;
		float4 blendWeights : BLENDWEIGHTS0;
		#endif
};
struct VertexOutput {
		float4 position : SV_POSITION;
		float3 worldPosition : TEXCOORD0;
		float3 worldNormal : TEXCOORD1;
		float2 uv : TEXCOORD2;
		float4 color : COLOR0;
		#if defined(BUILTIN_MRT)
		float4 stableClip : TEXCOORD3;
		float4 prevStableClip : TEXCOORD4;
		#endif
};
VertexOutput VSMain(VertexInput input, uint instanceId : SV_InstanceID) {
		#if defined(BUILTIN_POSITION_FLOAT4)
		float4 local = input.position;
		#else
		float4 local = float4(input.position, 1.0f);
		#endif
		float3 localNormal = float3(0.0f, 0.0f, 1.0f);
		#if defined(BUILTIN_HAS_NORMAL)
		localNormal = input.normal;
		#endif
		#if defined(BUILTIN_HAS_SKIN)
		uint skinIndex = asuint(ambient.w);
		if (skinIndex != 0u) {
		StructuredBuffer<float4x4> bones = ResourceDescriptorHeap[skinIndex];
		float4 skinned = float4(0.0f, 0.0f, 0.0f, 0.0f);
		float4 skinnedNormal = float4(0.0f, 0.0f, 0.0f, 0.0f);
		[unroll] for (uint i = 0u; i < 4u; ++i) {
		float w = input.blendWeights[i];
		float4x4 bone = bones[input.blendIndices[i]];
		skinned += w * mul(bone, local);
		skinnedNormal += w * mul(bone, float4(localNormal, 0.0f));
		}
		local = float4(skinned.xyz, local.w);
		localNormal = skinnedNormal.xyz;
		}
		#endif
		float4x4 world = model;
		#if defined(BUILTIN_MRT)
		float4x4 prevWorld = previousModel;
		#endif
		uint instanceIndex = asuint(materialParams.w);
		if (instanceIndex != 0u) {
		StructuredBuffer<float4x4> instances = ResourceDescriptorHeap[instanceIndex];
		float4x4 instM = instances[instanceId];
		world = mul(instM, world);
		#if defined(BUILTIN_MRT)
		if (previousInstanceMatrixIndex != 0u) {
		StructuredBuffer<float4x4> prevInstances = ResourceDescriptorHeap[previousInstanceMatrixIndex];
		prevWorld = prevInstances[previousInstanceBaseOffset + instanceId];
		} else {
		prevWorld = mul(instM, prevWorld);
		}
		#endif
		}
		float4 worldPosition = mul(world, local);
		VertexOutput output;
		output.position = mul(viewProj, worldPosition);
		output.worldPosition = worldPosition.xyz;
		output.worldNormal = normalize(mul((float3x3)world, localNormal));
		#if defined(BUILTIN_MRT)
		output.stableClip = mul(unjitteredViewProj, worldPosition);
		output.prevStableClip = mul(previousUnjitteredViewProj, mul(prevWorld, local));
		#endif
		float2 localUv = float2(0.0f, 0.0f);
		#if defined(BUILTIN_HAS_UV)
		localUv = input.uv;
		#endif
		float4 inputColor = float4(1.0f, 1.0f, 1.0f, 1.0f);
		#if defined(BUILTIN_HAS_COLOR)
		#if defined(BUILTIN_COLOR_FLOAT3)
		inputColor = float4(input.color, 1.0f);
		#else
		inputColor = input.color;
		#endif
		#endif
		uint instanceColorIndex = asuint(cameraPos.w);
		if (instanceColorIndex != 0u) {
		ByteAddressBuffer instanceColors = ResourceDescriptorHeap[instanceColorIndex];
		uint colorOffset = instanceId * 12u;
		inputColor.rgb *= float3(asfloat(instanceColors.Load(colorOffset)), asfloat(instanceColors.Load(colorOffset + 4u)), asfloat(instanceColors.Load(colorOffset + 8u)));
		}
		output.uv = localUv;
		output.color = inputColor;
		return output;
}
`;
export const PBR_HELPER = `
SamplerState CasimirLinearWrapSampler : register(s0);
float4 sampleTextureGrad(uint index, float2 uvFlip, float2 uvDx, float2 uvDy) {
		Texture2D<float4> texture = ResourceDescriptorHeap[index];
		return texture.SampleGrad(CasimirLinearWrapSampler, uvFlip, uvDx, uvDy);
}
float3 loadRgbGrad(uint index, float2 uvFlip, float2 uvDx, float2 uvDy, float3 fallback) {
		if (index == 0u) return fallback;
		return sampleTextureGrad(index, uvFlip, uvDx, uvDy).rgb;
}
float4 loadRgbaGrad(uint index, float2 uvFlip, float2 uvDx, float2 uvDy, float4 fallback) {
		if (index == 0u) return fallback;
		return sampleTextureGrad(index, uvFlip, uvDx, uvDy);
}
float3 perturbNormal(float2 uvFlip, float2 uvDx, float2 uvDy, float3 worldDx, float3 worldDy,
		float3 geometricNormal, float2 scale) {
		float3 sampled = sampleTextureGrad(normalMapIndex, uvFlip, uvDx, uvDy).xyz * 2.0f - 1.0f;
		sampled.xy *= scale;
		float3 dp2perp = cross(worldDy, geometricNormal);
		float3 dp1perp = cross(geometricNormal, worldDx);
		float3 tangent = dp2perp * uvDx.x + dp1perp * uvDy.x;
		float3 bitangent = dp2perp * uvDx.y + dp1perp * uvDy.y;
		float determinant = max(dot(tangent, tangent), dot(bitangent, bitangent));
		if (determinant <= 1.0e-6f) return geometricNormal;
		return normalize(tangent * sampled.x + bitangent * sampled.y + geometricNormal * sampled.z);
}
float2 packedNormalScale() {
		uint bits = asuint(materialParams.z);
		return float2(
		(float((bits & 0xffffu)) - 32768.0f) * 0.000244140625f,
		(float((bits >> 16u)) - 32768.0f) * 0.000244140625f);
}
float packedEnvironmentIntensity() {
		return float(lightCount >> 16u) * 0.00390625f;
}
${PBR_COMMON_ENV_HLSL}
float3 sampleEnvironmentDirection(uint index, float3 direction, float level) {
		return casimirSampleEnvDirection(index, flags & 0x8000u, packedEnvironmentIntensity(), direction, level);
}
${PBR_COMMON_BRDF_HLSL}
float3 shadePbr(VertexOutput input, float3 base, float roughness, float metalness, float3 emission, float3 n) {
		return casimirEvaluatePbrSurface(
		input.worldPosition, cameraPos.xyz, base, roughness, metalness, emission, n,
		ambient.rgb, flags >> 16u, flags & 0x8000u, packedEnvironmentIntensity(),
		lightsIndex, lightCount & 0xffffu);
}
`;
export const BASIC_PS = `
float4 PSMain(VertexOutput input) : SV_TARGET {
		float2 uvSample = (flags & 0x2000u) != 0u ? float2(input.uv.x, 1.0f - input.uv.y) : input.uv;
		float2 uvDx = ddx(uvSample);
		float2 uvDy = ddy(uvSample);
		float4 color = baseColor * input.color;
		if (baseMapIndex != 0u) {
		color *= loadRgbaGrad(baseMapIndex, uvSample, uvDx, uvDy, float4(1.0f, 1.0f, 1.0f, 1.0f));
		}
		clip(color.a - emissive.w);
		return color;
}`;
export const STANDARD_PS = `
float4 PSMain(VertexOutput input) : SV_TARGET {
		float2 uvSample = (flags & 0x2000u) != 0u ? float2(input.uv.x, 1.0f - input.uv.y) : input.uv;
		float2 uvDx = ddx(uvSample);
		float2 uvDy = ddy(uvSample);
		float3 worldDx = ddx(input.worldPosition);
		float3 worldDy = ddy(input.worldPosition);
		float3 base = baseColor.rgb * input.color.rgb;
		float4 baseSample = loadRgbaGrad(baseMapIndex, uvSample, uvDx, uvDy,
		float4(1.0f, 1.0f, 1.0f, 1.0f));
		base *= baseSample.rgb;
		clip(baseColor.a * input.color.a * baseSample.a - emissive.w);
		float roughness = saturate(materialParams.x);
		float metalness = saturate(materialParams.y);
		if (roughnessMapIndex != 0u) roughness *= loadRgbGrad(roughnessMapIndex, uvSample, uvDx, uvDy,
		float3(1.0f, 1.0f, 1.0f)).r;
		if (metalnessMapIndex != 0u) metalness *= loadRgbGrad(metalnessMapIndex, uvSample, uvDx, uvDy,
		float3(1.0f, 1.0f, 1.0f)).r;
		float3 emission = emissive.rgb;
		if (emissiveMapIndex != 0u) emission *= loadRgbGrad(emissiveMapIndex, uvSample, uvDx, uvDy,
		float3(1.0f, 1.0f, 1.0f));
		float3 normal = normalize(input.worldNormal);
		if (normalMapIndex != 0u) normal = perturbNormal(uvSample, uvDx, uvDy, worldDx, worldDy,
		normal, packedNormalScale());
		float3 color = shadePbr(input, base, max(roughness, 0.04f), metalness, emission, normal);
		float clearcoat = saturate(extendedParams.y);
		if (clearcoat > 0.0f) {
		float ior = max(extendedParams.w, 1.0f);
		float f0 = pow((ior - 1.0f) / (ior + 1.0f), 2.0f);
		float ndv = saturate(dot(normal, normalize(cameraPos.xyz - input.worldPosition)));
		float coatRoughness = saturate(extendedParams.z);
		float coat = f0 + (1.0f - f0) * pow(1.0f - ndv, 5.0f);
		float3 view = normalize(cameraPos.xyz - input.worldPosition);
		float3 coatRefl = reflect(-view, normal);
		float3 coatEnv = (flags >> 16u) == 0xffffu ? ambient.rgb * 1.25f :
		sampleEnvironmentDirection(flags >> 16u, coatRefl,
		clamp(coatRoughness * 4.0f, 0.0f, 4.0f));
		color += clearcoat * coat * (0.35f + 0.65f * (1.0f - coatRoughness)) * coatEnv;
		}
		return float4(color, baseColor.a * input.color.a);
}`;
export const NORMAL_PS = `
struct VertexOutput {
		float4 position : SV_POSITION;
		float3 worldPosition : TEXCOORD0;
		float3 worldNormal : TEXCOORD1;
		float2 uv : TEXCOORD2;
		float4 color : COLOR0;
		#if defined(BUILTIN_MRT)
		float4 stableClip : TEXCOORD3;
		float4 prevStableClip : TEXCOORD4;
		#endif
};
float4 PSMain(VertexOutput input) : SV_TARGET {
		return float4(normalize(input.worldNormal) * 0.5f + 0.5f, input.color.a);
}`;
export const DEPTH_PS = `
struct VertexOutput {
		float4 position : SV_POSITION;
		float3 worldPosition : TEXCOORD0;
		float3 worldNormal : TEXCOORD1;
		float2 uv : TEXCOORD2;
		float4 color : COLOR0;
		#if defined(BUILTIN_MRT)
		float4 stableClip : TEXCOORD3;
		float4 prevStableClip : TEXCOORD4;
		#endif
};
float4 PSMain(VertexOutput input) : SV_TARGET {
		float depth = saturate(input.position.z);
		return float4(depth, depth, depth, input.color.a);
}`;
export const BASIC_MRT_PS = `
struct MrtOutput {
		float4 color : SV_TARGET0;
		float4 normalRoughness : SV_TARGET1;
		float4 albedoMetallic : SV_TARGET2;
		float2 motion : SV_TARGET3;
};
MrtOutput PSMain(VertexOutput input) {
		float2 uvSample = (flags & 0x2000u) != 0u ? float2(input.uv.x, 1.0f - input.uv.y) : input.uv;
		float2 uvDx = ddx(uvSample);
		float2 uvDy = ddy(uvSample);
		float4 color = baseColor * input.color;
		if (baseMapIndex != 0u) {
		color *= loadRgbaGrad(baseMapIndex, uvSample, uvDx, uvDy, float4(1.0f, 1.0f, 1.0f, 1.0f));
		}
		clip(color.a - emissive.w);
		float3 normal = normalize(input.worldNormal);
		float2 currUv = input.stableClip.xy / max(input.stableClip.w, 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
		float2 prevUv = input.prevStableClip.xy / max(input.prevStableClip.w, 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
		MrtOutput o;
		o.color = color;
		o.normalRoughness = float4(normal * 0.5f + 0.5f, (flags & 0x4000u) != 0u ? -1.0f : 1.0f);
		o.albedoMetallic = float4(saturate(color.rgb), 0.0f);
		o.motion = prevUv - currUv;
		return o;
}`;
export const STANDARD_MRT_PS = `
struct MrtOutput {
		float4 color : SV_TARGET0;
		float4 normalRoughness : SV_TARGET1;
		float4 albedoMetallic : SV_TARGET2;
		float2 motion : SV_TARGET3;
};
MrtOutput PSMain(VertexOutput input) {
		float2 uvFlip = (flags & 0x2000u) != 0u ? float2(input.uv.x, 1.0f - input.uv.y) : input.uv;
		float2 uvDx = ddx(uvFlip);
		float2 uvDy = ddy(uvFlip);
		float3 worldDx = ddx(input.worldPosition);
		float3 worldDy = ddy(input.worldPosition);
		float3 base = baseColor.rgb * input.color.rgb;
		float4 baseSample = loadRgbaGrad(baseMapIndex, uvFlip, uvDx, uvDy,
		float4(1.0f, 1.0f, 1.0f, 1.0f));
		base *= baseSample.rgb;
		clip(baseColor.a * input.color.a * baseSample.a - emissive.w);
		float roughness = saturate(materialParams.x);
		float metalness = saturate(materialParams.y);
		if (roughnessMapIndex != 0u) roughness *= loadRgbGrad(roughnessMapIndex, uvFlip, uvDx, uvDy,
		float3(1.0f, 1.0f, 1.0f)).r;
		if (metalnessMapIndex != 0u) metalness *= loadRgbGrad(metalnessMapIndex, uvFlip, uvDx, uvDy,
		float3(1.0f, 1.0f, 1.0f)).r;
		float3 emission = emissive.rgb;
		if (emissiveMapIndex != 0u) emission *= loadRgbGrad(emissiveMapIndex, uvFlip, uvDx, uvDy,
		float3(1.0f, 1.0f, 1.0f));
		float3 normal = normalize(input.worldNormal);
		if (normalMapIndex != 0u) normal = perturbNormal(uvFlip, uvDx, uvDy, worldDx, worldDy,
		normal, packedNormalScale());
		float effRoughness = max(roughness, 0.04f);
		float3 color = emission;
		if ((flags & 0x4000u) == 0u) {
		color = shadePbr(input, base, effRoughness, metalness, emission, normal);
		float clearcoat = saturate(extendedParams.y);
		if (clearcoat > 0.0f) {
		float ior = max(extendedParams.w, 1.0f);
		float f0 = pow((ior - 1.0f) / (ior + 1.0f), 2.0f);
		float ndv = saturate(dot(normal, normalize(cameraPos.xyz - input.worldPosition)));
		float coatRoughness = saturate(extendedParams.z);
		float coat = f0 + (1.0f - f0) * pow(1.0f - ndv, 5.0f);
		float3 view = normalize(cameraPos.xyz - input.worldPosition);
		float3 coatRefl = reflect(-view, normal);
		float3 coatEnv = (flags >> 16u) == 0xffffu ? ambient.rgb * 1.25f :
		sampleEnvironmentDirection(flags >> 16u, coatRefl,
		clamp(coatRoughness * 4.0f, 0.0f, 4.0f));
		color += clearcoat * coat * (0.35f + 0.65f * (1.0f - coatRoughness)) * coatEnv;
		}
		}
		float2 currUv = input.stableClip.xy / max(input.stableClip.w, 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
		float2 prevUv = input.prevStableClip.xy / max(input.prevStableClip.w, 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
		MrtOutput o;
		o.color = float4(color, baseColor.a * input.color.a);
		o.normalRoughness = float4(normal * 0.5f + 0.5f, effRoughness);
		o.albedoMetallic = float4(saturate(base), metalness);
		o.motion = prevUv - currUv;
		return o;
}`;
export const BASIC_WITH_HELPER = COMMON.replace( 'VertexOutput VSMain', PBR_HELPER + '\nVertexOutput VSMain' );
export const STANDARD_WITH_HELPER = COMMON.replace( 'VertexOutput VSMain', PBR_HELPER + '\nVertexOutput VSMain' );
export const MRT_PRELUDE = '#define BUILTIN_MRT 1\n';
export const BASIC_MRT_WITH_HELPER = MRT_PRELUDE + BASIC_WITH_HELPER;
export const STANDARD_MRT_WITH_HELPER = MRT_PRELUDE + STANDARD_WITH_HELPER;
