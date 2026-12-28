import { VG_COMMON_HLSL } from './VirtualGeometryCommonHlsl.mjs';

/**
 * Software Compute Rasterizer (cs_6_6) for micro-triangle clusters.
 * Enforces 24.8 fixed-point sub-pixel snapping, D3D12 Top-Left Fill Rule,
 * CCW backface culling, non-atomic early-Z rejection, and 64-bit InterlockedMax.
 * @type {string}
 */
export const VG_SW_RASTER_HLSL = `
${VG_COMMON_HLSL}

groupshared float4 sClip[64];
groupshared float3 sScreen[64]; // xy = pixel coords, z = depthRevZ
groupshared uint sPageBase;
groupshared uint sChunkSrv;
groupshared uint sTriOffset;
groupshared uint sTriCount;
groupshared uint sTriStart;
groupshared uint sClusterFlags;
groupshared uint sVisibleClusterId;

[numthreads(128, 1, 1)]
void SwRasterCS(uint3 groupId : SV_GroupID, uint tid : SV_GroupThreadID) {
	if (tid == 0u) {
		StructuredBuffer<uint> swQueue = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.x)];
		StructuredBuffer<VgVisibleCluster> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(buffers0.z)];
		uint visId = swQueue[groupId.x];
		sVisibleClusterId = visId;
		VgVisibleCluster vc = visibleClusters[visId];
		uint chunkSrv = 0u;
		uint pageBase = 0u;
		VgDecodePageBase(vc.pagePoolSlot, params0.z, chunkSrv, pageBase);
		sChunkSrv = chunkSrv;
		sPageBase = pageBase;
		ByteAddressBuffer pageBuf = ResourceDescriptorHeap[NonUniformResourceIndex(chunkSrv)];
		VgClusterHeader cl = VgLoadClusterHeader(pageBuf, pageBase, vc.localClusterIdx);
		sTriOffset = pageBuf.Load(pageBase + 32u);
		sTriCount = cl.triangleCount;
		sTriStart = cl.triangleStart;
		sClusterFlags = cl.flags;
	}
	GroupMemoryBarrierWithGroupSync();

	StructuredBuffer<VgVisibleCluster> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(buffers0.z)];
	VgVisibleCluster vc = visibleClusters[sVisibleClusterId];
	ByteAddressBuffer pageBuf = ResourceDescriptorHeap[NonUniformResourceIndex(sChunkSrv)];
	VgClusterHeader cl = VgLoadClusterHeader(pageBuf, sPageBase, vc.localClusterIdx);

	if (tid < cl.vertexCount) {
		StructuredBuffer<VgActiveInstance> activeInsts = ResourceDescriptorHeap[NonUniformResourceIndex(hzbAndQueues.y)];
		VgActiveInstance inst = activeInsts[vc.instanceId];
		uint pageFlags = pageBuf.Load(sPageBase + 16u);
		uint posOffset = pageBuf.Load(sPageBase + 24u);
		int3 gridBase = asint(pageBuf.Load3(sPageBase + 48u));
		precise float4 clip = VgEvalClusterVertexClip(
			pageBuf, sPageBase, pageFlags, posOffset, gridBase, cl.vertexStart + tid, inst);
		sClip[tid] = clip;
		float invW = 1.0f / max(clip.w, 1.0e-6f);
		float ndcX = clip.x * invW;
		float ndcY = clip.y * invW;
		float ndcZ = saturate(clip.z * invW);
		sScreen[tid] = float3(
			(ndcX * 0.5f + 0.5f) * viewportProj.x,
			(0.5f - ndcY * 0.5f) * viewportProj.y,
			ndcZ);
	}
	GroupMemoryBarrierWithGroupSync();

	if (tid >= sTriCount) return;

	uint packedTri = pageBuf.Load(sPageBase + sTriOffset + (sTriStart + tid) * 4u);
	uint i0 = packedTri & 0xffu;
	uint i1 = (packedTri >> 8u) & 0xffu;
	uint i2 = (packedTri >> 16u) & 0xffu;

	float4 c0 = sClip[i0];
	float4 c1 = sClip[i1];
	float4 c2 = sClip[i2];
	if (c0.w <= 0.0f || c1.w <= 0.0f || c2.w <= 0.0f) return;

	float3 p0 = sScreen[i0];
	float3 p1 = sScreen[i1];
	float3 p2 = sScreen[i2];

	// 24.8 fixed-point vertex snapping matching D3D12 hardware rasterizer sub-pixel grid.
	int2 fp0 = int2(round(p0.xy * 256.0f));
	int2 fp1 = int2(round(p1.xy * 256.0f));
	int2 fp2 = int2(round(p2.xy * 256.0f));

	// In screen space (+X right, +Y down), CCW front-facing triangles have negative det.
	int64_t det = int64_t(fp1.x - fp0.x) * int64_t(fp2.y - fp0.y) -
		int64_t(fp1.y - fp0.y) * int64_t(fp2.x - fp0.x);
	if (det == 0ll) return;
	if (det > 0ll) {
		if ((sClusterFlags & 4u) == 0u) return; // Backface culled
		int2 tmpFp = fp1; fp1 = fp2; fp2 = tmpFp;
		float3 tmpP = p1; p1 = p2; p2 = tmpP;
		det = -det;
	}

	int vw = int(viewportProj.x);
	int vh = int(viewportProj.y);
	int minX = max(0, (min(fp0.x, min(fp1.x, fp2.x)) + 127) >> 8);
	int maxX = min(vw - 1, (max(fp0.x, max(fp1.x, fp2.x)) - 128) >> 8);
	int minY = max(0, (min(fp0.y, min(fp1.y, fp2.y)) + 127) >> 8);
	int maxY = min(vh - 1, (max(fp0.y, max(fp1.y, fp2.y)) - 128) >> 8);
	if (minX > maxX || minY > maxY) return;

	// Guard against runaway screen-filling triangles in SW queue.
	if ((maxX - minX + 1) * (maxY - minY + 1) > 16384) return;

	// Edge equations E_ab(P) = (b.y - a.y)*(P.x - a.x) - (b.x - a.x)*(P.y - a.y) >= 0 inside.
	int64_t a01 = int64_t(fp1.y - fp0.y), b01 = int64_t(fp0.x - fp1.x);
	int64_t a12 = int64_t(fp2.y - fp1.y), b12 = int64_t(fp1.x - fp2.x);
	int64_t a20 = int64_t(fp0.y - fp2.y), b20 = int64_t(fp2.x - fp0.x);

	// D3D12 Top-Left Fill Rule for CW screen edges (interior right/below).
	int64_t bias01 = ((fp1.y > fp0.y) || (fp1.y == fp0.y && fp1.x < fp0.x)) ? 0ll : -1ll;
	int64_t bias12 = ((fp2.y > fp1.y) || (fp2.y == fp1.y && fp2.x < fp1.x)) ? 0ll : -1ll;
	int64_t bias20 = ((fp0.y > fp2.y) || (fp0.y == fp2.y && fp0.x < fp2.x)) ? 0ll : -1ll;

	float invArea = 1.0f / float(-det);
	uint payloadLow = ((sVisibleClusterId + 1u) << 7u) | (tid & 0x7fu);
	RWStructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.z)];

	for (int py = minY; py <= maxY; ++py) {
		int64_t cy = int64_t((py << 8) + 128);
		for (int px = minX; px <= maxX; ++px) {
			int64_t cx = int64_t((px << 8) + 128);
			int64_t e01 = a01 * (cx - int64_t(fp0.x)) + b01 * (cy - int64_t(fp0.y));
			int64_t e12 = a12 * (cx - int64_t(fp1.x)) + b12 * (cy - int64_t(fp1.y));
			int64_t e20 = a20 * (cx - int64_t(fp2.x)) + b20 * (cy - int64_t(fp2.y));
			if ((e01 + bias01) >= 0ll && (e12 + bias12) >= 0ll && (e20 + bias20) >= 0ll) {
				float w0 = float(e12) * invArea;
				float w1 = float(e20) * invArea;
				float w2 = 1.0f - w0 - w1;
				float depth = saturate(w0 * p0.z + w1 * p1.z + w2 * p2.z);
				uint64_t packed = (uint64_t(asuint(depth)) << 32u) | uint64_t(payloadLow);
				uint idx = VgVisBufIndex(uint2(uint(px), uint(py)), uint(vw));
				// Pre-atomic early depth reject slashes L2 atomic contention on sub-pixel overdraw.
				if (packed > visBuf[idx]) {
					InterlockedMax(visBuf[idx], packed);
				}
			}
		}
	}
}
`;

/**
 * Hardware Mesh Shader (ms_6_6) for larger and near-plane-clipped clusters.
 * Uses the exact same precise vertex decode/transform as SwRasterCS.
 * @type {string}
 */
export const VG_HW_MESH_HLSL = `
${VG_COMMON_HLSL}

struct HwVertOut {
	float4 position : SV_POSITION;
	nointerpolation uint visClusterId : TEXCOORD0;
};

struct HwPrimOut {
	nointerpolation uint triId : TEXCOORD1;
};

[outputtopology("triangle")]
[numthreads(64, 1, 1)]
void HwRasterMS(
	uint3 groupId : SV_GroupID,
	uint tid : SV_GroupThreadID,
	out vertices HwVertOut verts[64],
	out indices uint3 tris[124],
	out primitives HwPrimOut prims[124]) {
	StructuredBuffer<uint> hwQueue = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.y)];
	StructuredBuffer<VgVisibleCluster> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(buffers0.z)];
	uint visId = hwQueue[groupId.x];
	VgVisibleCluster vc = visibleClusters[visId];

	uint chunkSrv = 0u;
	uint pageBase = 0u;
	VgDecodePageBase(vc.pagePoolSlot, params0.z, chunkSrv, pageBase);
	ByteAddressBuffer pageBuf = ResourceDescriptorHeap[NonUniformResourceIndex(chunkSrv)];
	VgClusterHeader cl = VgLoadClusterHeader(pageBuf, pageBase, vc.localClusterIdx);

	SetMeshOutputCounts(cl.vertexCount, cl.triangleCount);

	if (tid < cl.vertexCount) {
		StructuredBuffer<VgActiveInstance> activeInsts = ResourceDescriptorHeap[NonUniformResourceIndex(hzbAndQueues.y)];
		VgActiveInstance inst = activeInsts[vc.instanceId];
		uint pageFlags = pageBuf.Load(pageBase + 16u);
		uint posOffset = pageBuf.Load(pageBase + 24u);
		int3 gridBase = asint(pageBuf.Load3(pageBase + 48u));
		HwVertOut vo;
		vo.position = VgEvalClusterVertexClip(
			pageBuf, pageBase, pageFlags, posOffset, gridBase, cl.vertexStart + tid, inst);
		vo.visClusterId = visId;
		verts[tid] = vo;
	}

	uint triOffset = pageBuf.Load(pageBase + 32u);
	for (uint ti = tid; ti < cl.triangleCount; ti += 64u) {
		uint packed = pageBuf.Load(pageBase + triOffset + (cl.triangleStart + ti) * 4u);
		tris[ti] = uint3(packed & 0xffu, (packed >> 8u) & 0xffu, (packed >> 16u) & 0xffu);
		HwPrimOut po;
		po.triId = ti;
		prims[ti] = po;
	}
}
`;

/**
 * Hardware 0-RTV Pixel Shader (ps_6_6) writing to the unified 64-bit Atomic VisBuffer.
 * @type {string}
 */
export const VG_HW_PS_INT64_HLSL = `
${VG_COMMON_HLSL}

struct HwPsIn {
	float4 position : SV_POSITION;
	nointerpolation uint visClusterId : TEXCOORD0;
	nointerpolation uint triId : TEXCOORD1;
};

void HwRasterInt64PS(HwPsIn input) {
	uint vw = uint(viewportProj.x);
	uint vh = uint(viewportProj.y);
	uint2 px = uint2(input.position.xy);
	if (px.x >= vw || px.y >= vh) return;
	float depth = saturate(input.position.z);
	uint payloadLow = ((input.visClusterId + 1u) << 7u) | (input.triId & 0x7fu);
	uint64_t packed = (uint64_t(asuint(depth)) << 32u) | uint64_t(payloadLow);
	RWStructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.z)];
	uint idx = VgVisBufIndex(px, vw);
	if (packed > visBuf[idx]) {
		InterlockedMax(visBuf[idx], packed);
	}
}
`;

/**
 * Hardware Fallback Pixel Shader (ps_6_6) writing R32_UINT VisID alongside D32_FLOAT Reversed-Z.
 * Automatically selected when Options11 descriptor-heap 64-bit atomics are unavailable.
 * @type {string}
 */
export const VG_HW_PS_FALLBACK_HLSL = `
${VG_COMMON_HLSL}

struct HwPsIn {
	float4 position : SV_POSITION;
	nointerpolation uint visClusterId : TEXCOORD0;
	nointerpolation uint triId : TEXCOORD1;
};

uint HwRasterFallbackPS(HwPsIn input) : SV_TARGET0 {
	return ((input.visClusterId + 1u) << 7u) | (input.triId & 0x7fu);
}
`;

/**
 * Hardware Alpha-Test Masked Mesh Shader (ms_6_6) forwarding UV0 and material index
 * for hardware pixel-shader alpha cutout before VisBuffer commitment.
 * @type {string}
 */
export const VG_HW_MASKED_MESH_HLSL = `
${VG_COMMON_HLSL}

struct HwMaskedVert {
	float4 position : SV_POSITION;
	float2 uv : TEXCOORD0;
};

struct HwMaskedPrim {
	nointerpolation uint visClusterId : TEXCOORD1;
	nointerpolation uint triId : TEXCOORD2;
	nointerpolation uint matIdx : TEXCOORD3;
};

[outputtopology("triangle")]
[numthreads(128, 1, 1)]
void HwRasterMaskedMS(
	uint3 groupId : SV_GroupID,
	uint tid : SV_GroupThreadID,
	out vertices HwMaskedVert verts[64],
	out primitives HwMaskedPrim prims[124],
	out indices uint3 tris[124]) {
	StructuredBuffer<uint> maskedQueue = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.y)];
	StructuredBuffer<VgVisibleCluster> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(buffers0.z)];
	StructuredBuffer<VgActiveInstance> activeInsts = ResourceDescriptorHeap[NonUniformResourceIndex(hzbAndQueues.y)];

	uint visId = maskedQueue[groupId.x];
	VgVisibleCluster vc = visibleClusters[visId];
	VgActiveInstance inst = activeInsts[vc.instanceId];

	uint chunkSrv = 0u;
	uint pageBase = 0u;
	VgDecodePageBase(vc.pagePoolSlot, params0.z, chunkSrv, pageBase);
	ByteAddressBuffer pageBuf = ResourceDescriptorHeap[NonUniformResourceIndex(chunkSrv)];
	VgClusterHeader cl = VgLoadClusterHeader(pageBuf, pageBase, vc.localClusterIdx);

	uint vCount = min(cl.vertexCount, 64u);
	uint tCount = min(cl.triangleCount, 124u);
	SetMeshOutputCounts(vCount, tCount);

	if (tid < vCount) {
		uint pageFlags = pageBuf.Load(pageBase + 16u);
		uint posOffset = pageBuf.Load(pageBase + 24u);
		uint attrOffset = pageBuf.Load(pageBase + 28u);
		int3 gridBase = asint(pageBuf.Load3(pageBase + 48u));
		uint vIdx = cl.vertexStart + tid;
		verts[tid].position = VgEvalClusterVertexClip(
			pageBuf, pageBase, pageFlags, posOffset, gridBase, vIdx, inst);
		uint2 attr = pageBuf.Load2(pageBase + attrOffset + vIdx * 8u);
		verts[tid].uv = float2(f16tof32(attr.y & 0xffffu), f16tof32(attr.y >> 16u));
	}

	if (tid < tCount) {
		uint triOffset = pageBuf.Load(pageBase + 32u);
		uint packedTri = pageBuf.Load(pageBase + triOffset + (cl.triangleStart + tid) * 4u);
		tris[tid] = uint3(packedTri & 0xffu, (packedTri >> 8u) & 0xffu, (packedTri >> 16u) & 0xffu);
		prims[tid].visClusterId = visId;
		prims[tid].triId = tid;
		prims[tid].matIdx = inst.materialBase + min(cl.materialSlot, max(1u, inst.materialCount) - 1u);
	}
}
`;

/**
 * Hardware Alpha-Test Masked 0-RTV Pixel Shader (ps_6_6) sampling baseColor alpha
 * and discarding cutout pixels before atomic 64-bit VisBuffer write.
 * @type {string}
 */
export const VG_HW_MASKED_PS_INT64_HLSL = `
${VG_COMMON_HLSL}
SamplerState CasimirLinearWrapSampler : register(s0);

struct HwMaskedPsIn {
	float4 position : SV_POSITION;
	float2 uv : TEXCOORD0;
	nointerpolation uint visClusterId : TEXCOORD1;
	nointerpolation uint triId : TEXCOORD2;
	nointerpolation uint matIdx : TEXCOORD3;
};

void HwRasterMaskedInt64PS(HwMaskedPsIn input) {
	if (hzbAndQueues.z != 0u) {
		StructuredBuffer<VgMaterialRecord> mats = ResourceDescriptorHeap[NonUniformResourceIndex(hzbAndQueues.z)];
		VgMaterialRecord mat = mats[input.matIdx];
		float alpha = mat.baseColor.a;
		if (mat.texMaps0.x != 0u) {
			Texture2D<float4> baseTex = ResourceDescriptorHeap[NonUniformResourceIndex(mat.texMaps0.x)];
			alpha *= baseTex.Sample(CasimirLinearWrapSampler, float2(input.uv.x, 1.0f - input.uv.y)).a;
		}
		if (alpha < mat.emissiveAndCutoff.w) discard;
	}
	uint vw = uint(viewportProj.x);
	uint vh = uint(viewportProj.y);
	uint2 px = uint2(input.position.xy);
	if (px.x >= vw || px.y >= vh) return;
	float depthRevZ = saturate(input.position.z);
	if (depthRevZ <= 0.0f) return;
	uint visPayload = ((input.visClusterId + 1u) << 7u) | (input.triId & 0x7fu);
	uint64_t packed = (uint64_t(asuint(depthRevZ)) << 32u) | uint64_t(visPayload);
	RWStructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.z)];
	uint idx = VgVisBufIndex(px, vw);
	if (visBuf[idx] < packed) {
		InterlockedMax(visBuf[idx], packed);
	}
}
`;

/**
 * Hardware Alpha-Test Masked Fallback Pixel Shader (ps_6_6) writing R32_UINT VisID + D32_FLOAT.
 * @type {string}
 */
export const VG_HW_MASKED_PS_FALLBACK_HLSL = `
${VG_COMMON_HLSL}
SamplerState CasimirLinearWrapSampler : register(s0);

struct HwMaskedPsIn {
	float4 position : SV_POSITION;
	float2 uv : TEXCOORD0;
	nointerpolation uint visClusterId : TEXCOORD1;
	nointerpolation uint triId : TEXCOORD2;
	nointerpolation uint matIdx : TEXCOORD3;
};

uint HwRasterMaskedFallbackPS(HwMaskedPsIn input) : SV_TARGET0 {
	if (hzbAndQueues.z != 0u) {
		StructuredBuffer<VgMaterialRecord> mats = ResourceDescriptorHeap[NonUniformResourceIndex(hzbAndQueues.z)];
		VgMaterialRecord mat = mats[input.matIdx];
		float alpha = mat.baseColor.a;
		if (mat.texMaps0.x != 0u) {
			Texture2D<float4> baseTex = ResourceDescriptorHeap[NonUniformResourceIndex(mat.texMaps0.x)];
			alpha *= baseTex.Sample(CasimirLinearWrapSampler, float2(input.uv.x, 1.0f - input.uv.y)).a;
		}
		if (alpha < mat.emissiveAndCutoff.w) discard;
	}
	return ((input.visClusterId + 1u) << 7u) | (input.triId & 0x7fu);
}
`;

/**
 * Diagnostic Visualization Compute Shader (cs_6_6) rendering ClusterID, TriangleID,
 * SW-vs-HW raster routing split, or DAG LOD level directly to the output color target.
 * @type {string}
 */
export const VG_DEBUG_VISUALIZE_HLSL = `
${VG_COMMON_HLSL}

float3 VgHashColor(uint h) {
	h ^= h >> 16u;
	h *= 0x7feb352du;
	h ^= h >> 15u;
	h *= 0x846ca68bu;
	h ^= h >> 16u;
	return float3(
		float((h >> 0u) & 0xffu) / 255.0f,
		float((h >> 8u) & 0xffu) / 255.0f,
		float((h >> 16u) & 0xffu) / 255.0f) * 0.85f + 0.12f;
}

[numthreads(8, 8, 1)]
void DebugVisualizeCS(uint3 tid : SV_DispatchThreadID) {
	uint vw = uint(viewportProj.x);
	uint vh = uint(viewportProj.y);
	if (tid.x >= vw || tid.y >= vh) return;

	RWTexture2D<float4> outTex = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.w)];
	uint visPayload = 0u;
	float depthRevZ = 0.0f;

	#if defined(VG_USE_INT64_VISBUF) && (VG_USE_INT64_VISBUF != 0)
	StructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.z)];
	uint64_t packed = visBuf[VgVisBufIndex(tid.xy, vw)];
	visPayload = uint(packed & 0xffffffffull);
	depthRevZ = asfloat(uint(packed >> 32u));
	#else
	Texture2D<uint> visIdTex = ResourceDescriptorHeap[NonUniformResourceIndex(fallbackSrvs.x)];
	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(fallbackSrvs.y)];
	visPayload = visIdTex.Load(int3(tid.xy, 0));
	depthRevZ = depthTex.Load(int3(tid.xy, 0));
	#endif

	if (visPayload == 0u || depthRevZ <= 0.0f) {
		outTex[tid.xy] = float4(swAndClear.yzw, 1.0f);
		return;
	}

	uint visClusterId = (visPayload >> 7u) - 1u;
	uint triId = visPayload & 0x7fu;
	StructuredBuffer<VgVisibleCluster> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(buffers0.z)];
	VgVisibleCluster vc = visibleClusters[visClusterId];

	uint mode = (params0.w >> 1u) & 3u;
	float3 color = float3(1.0f, 1.0f, 1.0f);
	if (mode == 0u) {
		// Cluster ID visualization
		color = VgHashColor(vc.globalClusterId);
	} else if (mode == 1u) {
		// Triangle ID visualization
		color = VgHashColor((vc.globalClusterId * 131u) ^ (triId * 16777619u));
	} else if (mode == 2u) {
		// SW (cyan) vs HW (amber) hybrid routing visualization
		bool isSw = (vc.depthAndFlags & 0x100u) != 0u;
		color = isSw ? float3(0.12f, 0.78f, 0.96f) : float3(0.96f, 0.58f, 0.10f);
	} else {
		// DAG LOD level visualization (green=fine -> yellow -> red=coarse)
		uint depthLvl = vc.depthAndFlags & 0xffu;
		float t = saturate(float(depthLvl) / 8.0f);
		color = float3(saturate(t * 2.0f), saturate(1.0f - abs(t - 0.5f) * 1.5f), saturate(1.0f - t * 2.0f));
	}
	outTex[tid.xy] = float4(color, 1.0f);
}
`;
