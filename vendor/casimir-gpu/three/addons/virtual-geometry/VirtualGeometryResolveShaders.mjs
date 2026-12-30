import { PBR_COMMON_BRDF_HLSL, PBR_COMMON_ENV_HLSL } from '../../src/renderer/PbrCommonHlsl.mjs';

/**
 * Fullscreen-triangle Mesh Shader (ms_6_6) driving Depth Export to NativeRenderer._depthTarget
 * via bindless dispatchMesh(1, 1, 1) with zero vertex buffers or CBVs.
 * @type {string}
 */
export const VG_DEPTH_EXPORT_MS_HLSL = `
struct VgDepthExportMsOut {
	float4 position : SV_POSITION;
};

[outputtopology("triangle")]
[numthreads(1, 1, 1)]
void DepthExportMS(out vertices VgDepthExportMsOut verts[3], out indices uint3 tris[1]) {
	SetMeshOutputCounts(3u, 1u);
	verts[0].position = float4(-1.0f, -1.0f, 0.0f, 1.0f);
	verts[1].position = float4( 3.0f, -1.0f, 0.0f, 1.0f);
	verts[2].position = float4(-1.0f,  3.0f, 0.0f, 1.0f);
	tris[0] = uint3(0u, 1u, 2u);
}
`;

/**
 * Fullscreen Pixel Shader (ps_6_6) converting internal Reversed-Z [1..0] VisBuffer depth
 * to Standard-Z [0..1] (1.0 - z_rev) for seamless NativeRenderer / DXR / DLSS depth integration.
 * @type {string}
 */
export const VG_DEPTH_EXPORT_PS_HLSL = `
cbuffer VgDepthExportUniforms : register(b0) {
	uint4 params; // x = visBufOrDepthSrv, y = viewportW, z = viewportH, w = useInt64
};

uint VgVisBufIdx(uint2 px, uint viewportW) {
	uint tilesX = (viewportW + 7u) >> 3u;
	return (((px.y >> 3u) * tilesX + (px.x >> 3u)) << 6u) | ((px.y & 7u) << 3u) | (px.x & 7u);
}

struct VgDepthExportPsIn {
	float4 position : SV_POSITION;
};

float DepthExportPS(VgDepthExportPsIn input) : SV_Depth {
	bool exportStandardZ = (params.w & 2u) != 0u;
	uint2 px = uint2(input.position.xy);
	if (px.x >= params.y || px.y >= params.z) return exportStandardZ ? 1.0f : 0.0f;
	float depthRevZ = 0.0f;
	#if defined(VG_USE_INT64_VISBUF) && (VG_USE_INT64_VISBUF != 0)
	StructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(params.x)];
	uint64_t packed = visBuf[VgVisBufIdx(px, params.y)];
	depthRevZ = asfloat(uint(packed >> 32u));
	#else
	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(params.x)];
	depthRevZ = depthTex.Load(int3(int(px.x), int(px.y), 0));
	#endif
	if (!exportStandardZ) return saturate(depthRevZ);
	return (depthRevZ > 0.0f) ? saturate(1.0f - depthRevZ) : 1.0f;
}
`;

/**
 * Bin 0 Bindless Uber-PBR Deferred Material Resolve Compute Shader (cs_6_6).
 * Features:
 * - Analytic screen-space perspective-correct barycentric coordinates & derivatives (SampleGrad)
 * - Exact octahedral normal + half2 UV decode from .cvg Geometry Pages
 * - Shared PbrCommonHlsl BRDF + IBL lighting for 1:1 visual parity with BuiltinPipelineShaders
 * - Simultaneous HDR Color + Standard Casimir G-Buffer (normalRoughness, albedoMetallic, motionVectors).
 * @type {string}
 */
export const VG_PBR_RESOLVE_HLSL = `
cbuffer VgResolveUniforms : register(b0) {
	float4x4 viewProjRevZ;      // 0..15: current-frame Reversed-Z viewProj
	float4x4 prevViewProj;      // 16..31: previous-frame unjittered viewProj
	float4 cameraPosEnv;        // 32..35: xyz = cameraPos, w = envIntensity
	float4 ambientClear;        // 36..39: xyz = ambientRGB, w = clearR
	float4 clearViewport;       // 40..43: x = clearG, y = clearB, z = W, w = H
	uint4 srvs0;                // 44..47: x = visBufOrIdSrv, y = fallbackDepthSrv, z = visibleClustersSrv, w = activeInstancesSrv
	uint4 srvs1;                // 48..51: x = poolSrvTableSrv, y = materialsSrv, z = lightsSrv, w = slotSizeBytes
	uint4 targets;              // 52..55: x = colorOutUav, y = normalRoughnessUav, z = albedoMetallicUav, w = motionVectorsUav
	uint4 lighting;             // 56..59: x = lightCount, y = envMapSrv, z = envIsCube, w = flags
	float4 jitterParams;        // 60..63: xy = currJitterUv, zw = prevJitterUv
};

SamplerState CasimirLinearWrapSampler : register(s0);

struct LightData {
	float4 positionRange;
	float4 directionIntensity;
	float4 colorType;
	float4 spot;
};

struct VgActiveInstance {
	float4x4 model;
	float4x4 prevModel;
	float4 quantOriginStep;
	uint batchId;
	uint localInstanceIdx;
	float worldMaxScale;
	float errorScale;
	uint materialBase;
	uint materialCount;
	float maxWpoDisplacement;
	uint skinBonesSrvs;
	float4 instanceColor;
};

struct VgVisibleCluster {
	uint instanceId;
	uint pagePoolSlot;
	uint localClusterIdx;
	uint depthAndFlags;
	uint globalClusterId;
	uint pad0;
	uint pad1;
	uint pad2;
};

struct VgMaterialRecord {
	float4 baseColor;
	float4 emissiveAndCutoff;
	float4 pbrParams;
	uint4 texMaps0;
	uint4 texMaps1;
};

${PBR_COMMON_ENV_HLSL}
${PBR_COMMON_BRDF_HLSL}

uint VgVisBufIndex(uint2 px, uint viewportW) {
	uint tilesX = (viewportW + 7u) >> 3u;
	return (((px.y >> 3u) * tilesX + (px.x >> 3u)) << 6u) | ((px.y & 7u) << 3u) | (px.x & 7u);
}

float3 VgDecodeLocalPos(
	ByteAddressBuffer pageBuf, uint pageBase, uint pageFlags,
	uint posOffset, int3 gridBase, uint vertIdx, float4 quantOriginStep) {
	if ((pageFlags & 4u) != 0u) {
		return asfloat(pageBuf.Load3(pageBase + posOffset + vertIdx * 12u));
	}
	uint2 raw = pageBuf.Load2(pageBase + posOffset + vertIdx * 8u);
	int3 q = int3(raw.x & 0xffffu, raw.x >> 16u, raw.y & 0xffffu);
	return quantOriginStep.xyz + float3(gridBase + q) * quantOriginStep.w;
}

float3 VgDecodeOctNormal(uint packedOct) {
	int ox = (int(packedOct << 16u)) >> 16;
	int oy = (int(packedOct)) >> 16;
	float2 e = clamp(float2(ox, oy) * (1.0f / 32767.0f), -1.0f, 1.0f);
	float3 v = float3(e.x, e.y, 1.0f - abs(e.x) - abs(e.y));
	if (v.z < 0.0f) {
		float2 s = float2(v.x >= 0.0f ? 1.0f : -1.0f, v.y >= 0.0f ? 1.0f : -1.0f);
		v.xy = (1.0f - abs(v.yx)) * s;
	}
	return normalize(v);
}

void VgDecodeAttr(ByteAddressBuffer pageBuf, uint pageBase, uint attrOffset, uint vertIdx, out float3 n, out float2 uv) {
	uint2 raw = pageBuf.Load2(pageBase + attrOffset + vertIdx * 8u);
	n = VgDecodeOctNormal(raw.x);
	uv = float2(f16tof32(raw.y & 0xffffu), f16tof32(raw.y >> 16u));
}

void VgApplySkin4(
	ByteAddressBuffer pageBuf, uint pageBase, uint skinOffset, uint vertIdx, uint bonesSrv,
	inout float3 pos, inout float3 norm) {
	if (skinOffset == 0u || bonesSrv == 0u) return;
	uint clusterCount = pageBuf.Load(pageBase + 8u);
	uint3 raw = pageBuf.Load3(pageBase + skinOffset + clusterCount * 16u + vertIdx * 12u);
	uint j0 = raw.x & 0xffffu, j1 = raw.x >> 16u, j2 = raw.y & 0xffffu, j3 = raw.y >> 16u;
	float w0 = float(raw.z & 0xffu) * (1.0f / 255.0f);
	float w1 = float((raw.z >> 8u) & 0xffu) * (1.0f / 255.0f);
	float w2 = float((raw.z >> 16u) & 0xffu) * (1.0f / 255.0f);
	float w3 = float((raw.z >> 24u) & 0xffu) * (1.0f / 255.0f);
	StructuredBuffer<float4x4> bones = ResourceDescriptorHeap[NonUniformResourceIndex(bonesSrv)];
	float4 p = float4(pos, 1.0f);
	float3 outP = mul(bones[j0], p).xyz * w0;
	float3 outN = mul((float3x3)bones[j0], norm) * w0;
	if (w1 > 0.0f) { outP += mul(bones[j1], p).xyz * w1; outN += mul((float3x3)bones[j1], norm) * w1; }
	if (w2 > 0.0f) { outP += mul(bones[j2], p).xyz * w2; outN += mul((float3x3)bones[j2], norm) * w2; }
	if (w3 > 0.0f) { outP += mul(bones[j3], p).xyz * w3; outN += mul((float3x3)bones[j3], norm) * w3; }
	pos = outP;
	float nLen = length(outN);
	if (nLen > 1.0e-6f) norm = outN / nLen;
}

float3 VgTransformNormal3(float4x4 m, float3 n) {
	float3 m0 = float3(m[0].x, m[0].y, m[0].z);
	float3 m1 = float3(m[1].x, m[1].y, m[1].z);
	float3 m2 = float3(m[2].x, m[2].y, m[2].z);
	float3 c0 = cross(m1, m2);
	float3 c1 = cross(m2, m0);
	float3 c2 = cross(m0, m1);
	float det = dot(m0, c0);
	float3 t = float3(dot(c0, n), dot(c1, n), dot(c2, n));
	if (det < 0.0f) t = -t;
	float len = length(t);
	return len > 1.0e-7f ? (t / len) : float3(0.0f, 1.0f, 0.0f);
}

// Computes exact perspective-correct barycentric coordinates and screen-space partial derivatives
// for artifact-free SampleGrad mip selection across micro-triangles and cluster boundaries.
void VgAnalyticBarycentrics(
	float4 c0, float4 c1, float4 c2, float2 pixelCenterNdc, float2 invViewport,
	out float3 lambda, out float3 dLambdaDx, out float3 dLambdaDy) {
	float3 invW = float3(
		1.0f / max(abs(c0.w), 1.0e-6f),
		1.0f / max(abs(c1.w), 1.0e-6f),
		1.0f / max(abs(c2.w), 1.0e-6f));
	float2 p0 = c0.xy * invW.x;
	float2 p1 = c1.xy * invW.y;
	float2 p2 = c2.xy * invW.z;
	float2 e1 = p1 - p0;
	float2 e2 = p2 - p0;
	float det = e1.x * e2.y - e1.y * e2.x;
	float invDet = abs(det) > 1.0e-12f ? (1.0f / det) : 0.0f;

	float2 d = pixelCenterNdc - p0;
	float s1 = (d.x * e2.y - d.y * e2.x) * invDet;
	float s2 = (e1.x * d.y - e1.y * d.x) * invDet;
	float3 s = float3(1.0f - s1 - s2, s1, s2);

	float2 ds1dNdc = float2(e2.y, -e2.x) * invDet;
	float2 ds2dNdc = float2(-e1.y, e1.x) * invDet;
	float2 ds0dNdc = -ds1dNdc - ds2dNdc;

	float dNdcX = 2.0f * invViewport.x;
	float dNdcY = -2.0f * invViewport.y;
	float3 dsDx = float3(ds0dNdc.x, ds1dNdc.x, ds2dNdc.x) * dNdcX;
	float3 dsDy = float3(ds0dNdc.y, ds1dNdc.y, ds2dNdc.y) * dNdcY;

	float3 sw = s * invW;
	float denom = max(sw.x + sw.y + sw.z, 1.0e-12f);
	float invDenom = 1.0f / denom;
	lambda = sw * invDenom;

	float dDenomDx = dot(dsDx, invW);
	float dDenomDy = dot(dsDy, invW);
	dLambdaDx = (dsDx * invW - lambda * dDenomDx) * invDenom;
	dLambdaDy = (dsDy * invW - lambda * dDenomDy) * invDenom;
}

float3 VgPerturbNormal(
	uint normalMapIdx, float2 uvFlip, float2 uvDx, float2 uvDy,
	float3 worldDx, float3 worldDy, float3 geometricNormal, float2 scale) {
	Texture2D<float4> tex = ResourceDescriptorHeap[NonUniformResourceIndex(normalMapIdx)];
	float3 sampled = tex.SampleGrad(CasimirLinearWrapSampler, uvFlip, uvDx, uvDy).xyz * 2.0f - 1.0f;
	sampled.xy *= scale;
	float3 dp2perp = cross(worldDy, geometricNormal);
	float3 dp1perp = cross(geometricNormal, worldDx);
	float3 tangent = dp2perp * uvDx.x + dp1perp * uvDy.x;
	float3 bitangent = dp2perp * uvDx.y + dp1perp * uvDy.y;
	float determinant = max(dot(tangent, tangent), dot(bitangent, bitangent));
	if (determinant <= 1.0e-6f) return geometricNormal;
	return normalize(tangent * sampled.x + bitangent * sampled.y + geometricNormal * sampled.z);
}

[numthreads(8, 8, 1)]
void PbrResolveCS(uint3 tid : SV_DispatchThreadID) {
	uint vw = uint(clearViewport.z);
	uint vh = uint(clearViewport.w);
	if (tid.x >= vw || tid.y >= vh) return;

	RWTexture2D<float4> outColor = ResourceDescriptorHeap[NonUniformResourceIndex(targets.x)];
	uint visPayload = 0u;
	float depthRevZ = 0.0f;
	#if defined(VG_USE_INT64_VISBUF) && (VG_USE_INT64_VISBUF != 0)
	StructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.x)];
	uint64_t packed = visBuf[VgVisBufIndex(tid.xy, vw)];
	visPayload = uint(packed & 0xffffffffull);
	depthRevZ = asfloat(uint(packed >> 32u));
	#else
	Texture2D<uint> visIdTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.x)];
	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.y)];
	visPayload = visIdTex.Load(int3(tid.xy, 0));
	depthRevZ = depthTex.Load(int3(tid.xy, 0));
	#endif

	if (visPayload == 0u || depthRevZ <= 0.0f) {
		outColor[tid.xy] = float4(ambientClear.w, clearViewport.x, clearViewport.y, 1.0f);
		if (targets.y != 0u) {
			RWTexture2D<float4> outNR = ResourceDescriptorHeap[NonUniformResourceIndex(targets.y)];
			outNR[tid.xy] = float4(0.5f, 0.5f, 1.0f, ((lighting.z & 2u) != 0u) ? -1.0f : 1.0f);
		}
		if (targets.z != 0u) {
			RWTexture2D<float4> outAM = ResourceDescriptorHeap[NonUniformResourceIndex(targets.z)];
			outAM[tid.xy] = float4(0.0f, 0.0f, 0.0f, 0.0f);
		}
		if (targets.w != 0u) {
			RWTexture2D<float2> outMV = ResourceDescriptorHeap[NonUniformResourceIndex(targets.w)];
			outMV[tid.xy] = float2(0.0f, 0.0f);
		}
		return;
	}

	uint visClusterId = (visPayload >> 7u) - 1u;
	uint triId = visPayload & 0x7fu;

	StructuredBuffer<VgVisibleCluster> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.z)];
	StructuredBuffer<VgActiveInstance> activeInsts = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.w)];
	StructuredBuffer<uint> poolTable = ResourceDescriptorHeap[NonUniformResourceIndex(srvs1.x)];
	StructuredBuffer<VgMaterialRecord> materials = ResourceDescriptorHeap[NonUniformResourceIndex(srvs1.y)];

	VgVisibleCluster vc = visibleClusters[visClusterId];
	VgActiveInstance inst = activeInsts[vc.instanceId];

	uint chunkIdx = vc.pagePoolSlot >> 20u;
	uint slotInChunk = vc.pagePoolSlot & 0xfffffu;
	uint pageBase = slotInChunk * srvs1.w;
	ByteAddressBuffer pageBuf = ResourceDescriptorHeap[NonUniformResourceIndex(poolTable[chunkIdx])];

	uint pageFlags = pageBuf.Load(pageBase + 16u);
	uint clustersOffset = pageBuf.Load(pageBase + 20u);
	uint posOffset = pageBuf.Load(pageBase + 24u);
	uint attrOffset = pageBuf.Load(pageBase + 28u);
	uint triOffset = pageBuf.Load(pageBase + 32u);
	uint skinOffset = pageBuf.Load(pageBase + 36u);
	int3 gridBase = asint(pageBuf.Load3(pageBase + 48u));

	uint clOff = pageBase + clustersOffset + vc.localClusterIdx * 64u;
	uint4 clW2 = pageBuf.Load4(clOff + 32u);
	uint4 clW3 = pageBuf.Load4(clOff + 48u);
	uint matSlot = clW2.z;
	uint vertStart = clW3.y;
	uint triStart = clW3.z;

	uint packedTri = pageBuf.Load(pageBase + triOffset + (triStart + triId) * 4u);
	uint vertA = vertStart + (packedTri & 0xffu);
	uint vertB = vertStart + ((packedTri >> 8u) & 0xffu);
	uint vertC = vertStart + ((packedTri >> 16u) & 0xffu);

	float3 n0, n1, n2;
	float2 uv0, uv1, uv2;
	VgDecodeAttr(pageBuf, pageBase, attrOffset, vertA, n0, uv0);
	VgDecodeAttr(pageBuf, pageBase, attrOffset, vertB, n1, uv1);
	VgDecodeAttr(pageBuf, pageBase, attrOffset, vertC, n2, uv2);

	float3 restLp0 = VgDecodeLocalPos(pageBuf, pageBase, pageFlags, posOffset, gridBase, vertA, inst.quantOriginStep);
	float3 restLp1 = VgDecodeLocalPos(pageBuf, pageBase, pageFlags, posOffset, gridBase, vertB, inst.quantOriginStep);
	float3 restLp2 = VgDecodeLocalPos(pageBuf, pageBase, pageFlags, posOffset, gridBase, vertC, inst.quantOriginStep);
	float3 lp0 = restLp0, lp1 = restLp1, lp2 = restLp2;
	uint currBonesSrv = inst.skinBonesSrvs & 0xffffu;
	if (currBonesSrv != 0u && skinOffset != 0u) {
		VgApplySkin4(pageBuf, pageBase, skinOffset, vertA, currBonesSrv, lp0, n0);
		VgApplySkin4(pageBuf, pageBase, skinOffset, vertB, currBonesSrv, lp1, n1);
		VgApplySkin4(pageBuf, pageBase, skinOffset, vertC, currBonesSrv, lp2, n2);
	}

	float3 wp0 = mul(inst.model, float4(lp0, 1.0f)).xyz;
	float3 wp1 = mul(inst.model, float4(lp1, 1.0f)).xyz;
	float3 wp2 = mul(inst.model, float4(lp2, 1.0f)).xyz;

	float4 c0 = mul(viewProjRevZ, float4(wp0, 1.0f));
	float4 c1 = mul(viewProjRevZ, float4(wp1, 1.0f));
	float4 c2 = mul(viewProjRevZ, float4(wp2, 1.0f));

	float2 invVp = float2(1.0f / clearViewport.z, 1.0f / clearViewport.w);
	float2 currUv = (float2(tid.xy) + 0.5f) * invVp;
	float2 pxNdc = float2(currUv.x * 2.0f - 1.0f, 1.0f - currUv.y * 2.0f);

	float3 bary, dBaryDx, dBaryDy;
	VgAnalyticBarycentrics(c0, c1, c2, pxNdc, invVp, bary, dBaryDx, dBaryDy);

	float3 worldPos = wp0 * bary.x + wp1 * bary.y + wp2 * bary.z;
	float3 worldDx = wp0 * dBaryDx.x + wp1 * dBaryDx.y + wp2 * dBaryDx.z;
	float3 worldDy = wp0 * dBaryDy.x + wp1 * dBaryDy.y + wp2 * dBaryDy.z;

	float2 uv = uv0 * bary.x + uv1 * bary.y + uv2 * bary.z;
	float2 uvDxRaw = uv0 * dBaryDx.x + uv1 * dBaryDx.y + uv2 * dBaryDx.z;
	float2 uvDyRaw = uv0 * dBaryDy.x + uv1 * dBaryDy.y + uv2 * dBaryDy.z;
	float2 uvFlip = uv;
	float2 uvDx = uvDxRaw;
	float2 uvDy = uvDyRaw;

	float3 localN = normalize(n0 * bary.x + n1 * bary.y + n2 * bary.z);
	float3 worldNormal = VgTransformNormal3(inst.model, localN);

	uint matIdx = inst.materialBase + min(matSlot, max(1u, inst.materialCount) - 1u);
	VgMaterialRecord mat = materials[matIdx];

	float3 base = mat.baseColor.rgb * inst.instanceColor.rgb;
	if (mat.texMaps0.x != 0u) {
		Texture2D<float4> baseTex = ResourceDescriptorHeap[NonUniformResourceIndex(mat.texMaps0.x)];
		base *= baseTex.SampleGrad(CasimirLinearWrapSampler, uvFlip, uvDx, uvDy).rgb;
	}

	float roughness = saturate(mat.pbrParams.x);
	float metalness = saturate(mat.pbrParams.y);
	bool packedMrGb = (mat.texMaps1.y & 4u) != 0u;
	if (mat.texMaps0.z != 0u) {
		Texture2D<float4> rTex = ResourceDescriptorHeap[NonUniformResourceIndex(mat.texMaps0.z)];
		float4 rSample = rTex.SampleGrad(CasimirLinearWrapSampler, uvFlip, uvDx, uvDy);
		roughness *= packedMrGb ? rSample.g : rSample.r;
	}
	if (mat.texMaps0.w != 0u) {
		Texture2D<float4> mTex = ResourceDescriptorHeap[NonUniformResourceIndex(mat.texMaps0.w)];
		float4 mSample = mTex.SampleGrad(CasimirLinearWrapSampler, uvFlip, uvDx, uvDy);
		metalness *= packedMrGb ? mSample.b : mSample.r;
	}

	float3 emission = mat.emissiveAndCutoff.rgb;
	if (mat.texMaps1.x != 0u) {
		Texture2D<float4> eTex = ResourceDescriptorHeap[NonUniformResourceIndex(mat.texMaps1.x)];
		emission *= eTex.SampleGrad(CasimirLinearWrapSampler, uvFlip, uvDx, uvDy).rgb;
	}

	if (mat.texMaps0.y != 0u) {
		worldNormal = VgPerturbNormal(
			mat.texMaps0.y, uvFlip, uvDx, uvDy, worldDx, worldDy, worldNormal, mat.pbrParams.zw);
	}

	float effRoughness = max(roughness, 0.04f);
	float3 lit = (lighting.z & 2u) != 0u
		? emission
		: casimirEvaluatePbrSurface(
			worldPos, cameraPosEnv.xyz, base, effRoughness, metalness, emission, worldNormal,
			ambientClear.rgb, lighting.y, lighting.z & 1u, cameraPosEnv.w,
			srvs1.z, lighting.x);

	outColor[tid.xy] = float4(lit, mat.baseColor.a);

	if (targets.y != 0u) {
		RWTexture2D<float4> outNR = ResourceDescriptorHeap[NonUniformResourceIndex(targets.y)];
		outNR[tid.xy] = float4(worldNormal * 0.5f + 0.5f, effRoughness);
	}
	if (targets.z != 0u) {
		RWTexture2D<float4> outAM = ResourceDescriptorHeap[NonUniformResourceIndex(targets.z)];
		outAM[tid.xy] = float4(saturate(base), metalness);
	}
	if (targets.w != 0u) {
		float3 prevLp0 = restLp0, prevLp1 = restLp1, prevLp2 = restLp2;
		uint prevBonesSrv = inst.skinBonesSrvs >> 16u;
		if (prevBonesSrv != 0u && skinOffset != 0u) {
			float3 dn0 = n0, dn1 = n1, dn2 = n2;
			VgApplySkin4(pageBuf, pageBase, skinOffset, vertA, prevBonesSrv, prevLp0, dn0);
			VgApplySkin4(pageBuf, pageBase, skinOffset, vertB, prevBonesSrv, prevLp1, dn1);
			VgApplySkin4(pageBuf, pageBase, skinOffset, vertC, prevBonesSrv, prevLp2, dn2);
		}
		float3 localPos = prevLp0 * bary.x + prevLp1 * bary.y + prevLp2 * bary.z;
		float4 prevWorld = mul(inst.prevModel, float4(localPos, 1.0f));
		float4 prevClip = mul(prevViewProj, prevWorld);
		float2 prevUv = prevClip.xy / max(abs(prevClip.w), 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
		float2 stableCurrUv = currUv - jitterParams.xy;
		float2 stablePrevUv = prevUv - jitterParams.zw;
		RWTexture2D<float2> outMV = ResourceDescriptorHeap[NonUniformResourceIndex(targets.w)];
		outMV[tid.xy] = stablePrevUv - stableCurrUv;
	}
}
`;
