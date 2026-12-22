export const CULL_CS = `
cbuffer CullParams : register(b0) {
	uint drawTableSrv;
	uint argsUav;
	uint countUav;
	uint drawCount;
	float4 planes[6];
};
struct BatchDrawItem {
	float4x4 model;
	float4x4 prevModel;
	float4 boundSphere;
	float4 baseColor;
	float4 materialParams;
	float4 emissive;
	float4 extendedParams;
	uint4 texSlots0;
	uint4 texSlots1;
};
struct IndirectDrawCmd {
	uint drawId;
	uint indexCount;
	uint instanceCount;
	uint firstIndex;
	int baseVertex;
	uint firstInstance;
};
[numthreads(64, 1, 1)]
void CSMain(uint3 id : SV_DispatchThreadID) {
	uint idx = id.x;
	if (idx >= drawCount) return;
	StructuredBuffer<BatchDrawItem> items = ResourceDescriptorHeap[drawTableSrv];
	BatchDrawItem item = items[idx];
	if (item.texSlots1.y == 0u) return;
	float3 center = mul(item.model, float4(item.boundSphere.xyz, 1.0f)).xyz;
	float sx = length(float3(item.model._11, item.model._21, item.model._31));
	float sy = length(float3(item.model._12, item.model._22, item.model._32));
	float sz = length(float3(item.model._13, item.model._23, item.model._33));
	float radius = item.boundSphere.w * max(sx, max(sy, sz));
	bool visible = true;
	[unroll]
	for (uint p = 0u; p < 6u; ++p) {
		if (dot(planes[p].xyz, center) + planes[p].w < -radius) visible = false;
	}
	if (!visible) return;
	RWByteAddressBuffer countBuf = ResourceDescriptorHeap[countUav];
	uint slot = 0u;
	countBuf.InterlockedAdd(0u, 1u, slot);
	RWStructuredBuffer<IndirectDrawCmd> args = ResourceDescriptorHeap[argsUav];
	IndirectDrawCmd cmd;
	cmd.drawId = idx;
	cmd.indexCount = item.texSlots1.y;
	cmd.instanceCount = 1u;
	cmd.firstIndex = item.texSlots1.z;
	cmd.baseVertex = (int)item.texSlots1.w;
	cmd.firstInstance = 0u;
	args[slot] = cmd;
}`;

export const DRAW_COMMON = `
SamplerState CasimirLinearWrapSampler : register(s0);
SamplerState CasimirLinearClampSampler : register(s1);
SamplerState CasimirAnisoWrapSampler : register(s3);
cbuffer BatchFrameParams : register(b0) {
	float4x4 viewProj;
	float4x4 unjitteredViewProj;
	float4x4 prevUnjitteredViewProj;
	float4 cameraPos;
	float4 ambient;
	uint vertexSrv;
	uint drawTableSrv;
	uint lightsSrv;
	uint lightCount;
	uint envSrv;
	uint envFlags;
	uint _pad0;
	uint gDrawId;
};
struct BatchVertex {
	float3 position; float pad0;
	float3 normal; float pad1;
	float2 uv; float2 pad2;
};
struct BatchDrawItem {
	float4x4 model;
	float4x4 prevModel;
	float4 boundSphere;
	float4 baseColor;
	float4 materialParams;
	float4 emissive;
	float4 extendedParams;
	uint4 texSlots0;
	uint4 texSlots1;
};
struct LightData {
	float4 positionRange;
	float4 directionIntensity;
	float4 colorType;
	float4 spot;
};
struct VSOut {
	float4 position : SV_POSITION;
	float3 worldPosition : TEXCOORD0;
	float3 worldNormal : TEXCOORD1;
	float2 uv : TEXCOORD2;
	nointerpolation uint drawId : TEXCOORD3;
	#if defined(BATCH_MRT)
	float4 stableClip : TEXCOORD4;
	float4 prevStableClip : TEXCOORD5;
	#endif
};
VSOut VSMain(uint vertexId : SV_VertexID) {
	StructuredBuffer<BatchVertex> verts = ResourceDescriptorHeap[vertexSrv];
	StructuredBuffer<BatchDrawItem> items = ResourceDescriptorHeap[drawTableSrv];
	BatchVertex v = verts[vertexId];
	BatchDrawItem item = items[gDrawId];
	float4 worldPos = mul(item.model, float4(v.position, 1.0f));
	VSOut o;
	o.position = mul(viewProj, worldPos);
	o.worldPosition = worldPos.xyz;
	o.worldNormal = normalize(mul((float3x3)item.model, v.normal));
	o.uv = v.uv;
	o.drawId = gDrawId;
	#if defined(BATCH_MRT)
	o.stableClip = mul(unjitteredViewProj, worldPos);
	o.prevStableClip = mul(prevUnjitteredViewProj, mul(item.prevModel, float4(v.position, 1.0f)));
	#endif
	return o;
}
float4 sampleTex(uint idx, float2 uv, float2 dx, float2 dy) {
	Texture2D<float4> t = ResourceDescriptorHeap[NonUniformResourceIndex(idx)];
	return t.SampleGrad(CasimirAnisoWrapSampler, uv, dx, dy);
}
float3 sampleEnv(float3 dir, float level, float envInt) {
	if (envSrv == 0xffffffffu) {
		float skyT = saturate(dir.y * 0.5f + 0.5f);
		return (lerp(float3(0.06f, 0.07f, 0.09f), float3(0.38f, 0.44f, 0.54f), skyT) +
			max(ambient.rgb, float3(0.08f, 0.09f, 0.11f)) * 0.6f) * envInt;
	}
	if ((envFlags & 1u) != 0u) {
		TextureCube<float4> cube = ResourceDescriptorHeap[NonUniformResourceIndex(envSrv)];
		return cube.SampleLevel(CasimirLinearWrapSampler, dir, level).rgb * envInt;
	}
	float2 eqUv = float2(atan2(dir.z, dir.x) * 0.15915494f + 0.5f,
		acos(clamp(dir.y, -1.0f, 1.0f)) * 0.31830989f);
	Texture2D<float4> eq = ResourceDescriptorHeap[NonUniformResourceIndex(envSrv)];
	return eq.SampleLevel(CasimirLinearWrapSampler, eqUv, level).rgb * envInt;
}
float3 evalBatchPbr(VSOut input, BatchDrawItem item, out float3 outBase, out float3 outNormal,
	out float outRoughness, out float outMetalness) {
	float2 uvFlip = float2(input.uv.x, 1.0f - input.uv.y);
	float2 uvDx = ddx(uvFlip), uvDy = ddy(uvFlip);
	float3 base = item.baseColor.rgb;
	float alpha = item.baseColor.a;
	if (item.texSlots0.x != 0u) {
		float4 s = sampleTex(item.texSlots0.x, uvFlip, uvDx, uvDy);
		base *= s.rgb; alpha *= s.a;
	}
	clip(alpha - item.materialParams.w);
	float roughness = saturate(item.materialParams.x);
	float metalness = saturate(item.materialParams.y);
	if (item.texSlots0.z != 0u) roughness *= sampleTex(item.texSlots0.z, uvFlip, uvDx, uvDy).r;
	if (item.texSlots0.w != 0u) metalness *= sampleTex(item.texSlots0.w, uvFlip, uvDx, uvDy).r;
	float3 emission = item.emissive.rgb;
	if (item.texSlots1.x != 0u) emission *= sampleTex(item.texSlots1.x, uvFlip, uvDx, uvDy).rgb;
	float3 n = normalize(input.worldNormal);
	if (item.texSlots0.y != 0u) {
		uint bits = asuint(item.materialParams.z);
		float2 nScale = float2((float(bits & 0xffffu) - 32768.0f) * 0.000244140625f,
			(float(bits >> 16u) - 32768.0f) * 0.000244140625f);
		float3 sampled = sampleTex(item.texSlots0.y, uvFlip, uvDx, uvDy).xyz * 2.0f - 1.0f;
		sampled.xy *= nScale;
		float3 wDx = ddx(input.worldPosition), wDy = ddy(input.worldPosition);
		float3 dp2 = cross(wDy, n), dp1 = cross(n, wDx);
		float3 T = dp2 * uvDx.x + dp1 * uvDy.x;
		float3 B = dp2 * uvDx.y + dp1 * uvDy.y;
		float det = max(dot(T, T), dot(B, B));
		if (det > 1.0e-6f) n = normalize(T * sampled.x + B * sampled.y + n * sampled.z);
	}
	roughness = max(roughness, 0.04f);
	outBase = base; outNormal = n; outRoughness = roughness; outMetalness = metalness;
	float3 view = normalize(cameraPos.xyz - input.worldPosition);
	float ndv = max(dot(n, view), 0.0001f);
	float3 f0 = lerp(float3(0.04f, 0.04f, 0.04f), base, metalness);
	float3 iblF = f0 + (max(float3(1.0f - roughness, 1.0f - roughness, 1.0f - roughness), f0) - f0) *
		pow(1.0f - ndv, 5.0f);
	float3 refl = reflect(-view, n);
	float envInt = item.extendedParams.w;
	float3 result = emission + ambient.rgb * base * (1.0f - metalness * 0.75f);
	if (envSrv == 0xffffffffu) {
		result += sampleEnv(refl, 0.0f, envInt) * iblF * (1.0f - 0.55f * roughness);
	} else {
		float3 envSpec = sampleEnv(refl, clamp(roughness * 4.0f, 0.0f, 4.0f), envInt);
		float3 envDiff = sampleEnv(n, 5.0f, envInt);
		result += (1.0f - iblF) * (1.0f - metalness) * base * envDiff +
			iblF * envSpec * (1.0f - 0.5f * roughness);
	}
	uint cnt = min(lightCount, 128u);
	if (cnt > 0u && lightsSrv != 0u) {
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[NonUniformResourceIndex(lightsSrv)];
		[loop] for (uint i = 0u; i < cnt; ++i) {
			LightData light = lights[i];
			float3 toLight = light.positionRange.xyz - input.worldPosition;
			float dist = length(toLight);
			float3 l = light.directionIntensity.xyz;
			float att = light.directionIntensity.w;
			if (light.colorType.w > 0.5f) {
				l = toLight / max(dist, 0.0001f);
				float invSq = 1.0f / max(dot(toLight, toLight), 0.01f);
				float range = max(light.positionRange.w, 0.0f);
				if (range > 0.0f) {
					float rr = dist / range;
					float rw = saturate(1.0f - rr * rr * rr * rr);
					invSq *= rw * rw;
				}
				att *= invSq;
				if (light.colorType.w > 1.5f) {
					float cone = dot(-l, normalize(light.spot.xyz));
					att *= smoothstep(light.spot.z, light.spot.y, cone);
				}
			}
			float ndl = saturate(dot(n, l));
			float3 h = normalize(l + view);
			float ndh = saturate(dot(n, h));
			float a = max(roughness * roughness, 0.0025f), a2 = a * a;
			float d = ndh * ndh * (a2 - 1.0f) + 1.0f;
			float D = a2 / (3.14159265f * d * d);
			float k = (roughness + 1.0f) * (roughness + 1.0f) * 0.125f;
			float G = (ndl / (ndl * (1.0f - k) + k)) * (ndv / (ndv * (1.0f - k) + k));
			float3 F = f0 + (1.0f - f0) * pow(1.0f - saturate(dot(h, view)), 5.0f);
			float3 diff = base * (1.0f - metalness) / 3.14159265f;
			result += (diff + D * G * F / max(4.0f * ndv, 0.0001f)) * (light.colorType.rgb * att * ndl);
		}
	}
	float clearcoat = saturate(item.extendedParams.x);
	if (clearcoat > 0.0f) {
		float ior = max(item.extendedParams.z, 1.0f);
		float cf0 = pow((ior - 1.0f) / (ior + 1.0f), 2.0f);
		float coatR = saturate(item.extendedParams.y);
		float coatF = cf0 + (1.0f - cf0) * pow(1.0f - ndv, 5.0f);
		result += clearcoat * coatF * (0.35f + 0.65f * (1.0f - coatR)) *
			sampleEnv(refl, clamp(coatR * 4.0f, 0.0f, 4.0f), envInt);
	}
	return result;
}
`;

export const COLOR_PS = `
float4 PSMain(VSOut input) : SV_TARGET {
	StructuredBuffer<BatchDrawItem> items = ResourceDescriptorHeap[drawTableSrv];
	BatchDrawItem item = items[input.drawId];
	float3 base, n; float r, m;
	float3 color = evalBatchPbr(input, item, base, n, r, m);
	return float4(color, item.baseColor.a);
}`;

export const MRT_PS = `
struct MrtOut {
	float4 color : SV_TARGET0;
	float4 normalRoughness : SV_TARGET1;
	float4 albedoMetallic : SV_TARGET2;
	float2 motion : SV_TARGET3;
};
MrtOut PSMain(VSOut input) {
	StructuredBuffer<BatchDrawItem> items = ResourceDescriptorHeap[drawTableSrv];
	BatchDrawItem item = items[input.drawId];
	float3 base, n; float r, m;
	float3 color = evalBatchPbr(input, item, base, n, r, m);
	float2 currUv = input.stableClip.xy / max(input.stableClip.w, 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
	float2 prevUv = input.prevStableClip.xy / max(input.prevStableClip.w, 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
	MrtOut o;
	o.color = float4(color, item.baseColor.a);
	o.normalRoughness = float4(n * 0.5f + 0.5f, r);
	o.albedoMetallic = float4(saturate(base), m);
	o.motion = prevUv - currUv;
	return o;
}`;
