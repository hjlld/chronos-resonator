/**
 * Shared HLSL SM 6.6 data structures, 64-DWORD root constants, and bit-exact
 * cluster vertex decode/projection helpers for Casimir Virtual Geometry.
 * @type {string}
 */
export const VG_COMMON_HLSL = `
cbuffer VgFrameUniforms : register(b0) {
	float4x4 viewProjRevZ;     // 0..15: current-frame Reversed-Z viewProj
	float4 cameraPosNear;      // 16..19: xyz = camera world pos, w = nearPlane
	float4 viewportProj;       // 20..23: x = W, y = H, z = projY, w = errorThresholdPx
	float4 swAndClear;         // 24..27: x = swClusterThresholdPx, yzw = clearColorRGB
	uint4 buffers0;            // 28..31: x = drawBatchSrv, y = poolSrvTableSrv, z = visibleClustersIdx, w = countersUav
	uint4 buffers1;            // 32..35: x = swQueueIdx, y = hwQueueIdx, z = visBufOrSeenIdx, w = outputOrArgsOrReqUav
	uint4 params0;             // 36..39: x = batchCount, y = activeOrVisCap, z = slotSizeBytes, w = flags
	uint4 fallbackSrvs;        // 40..43: x = fallbackVisIdOrMaskedQ, y = fallbackDepthOrMatSrv, z = hzbBufSrv, w = hzbMipInfoSrv
	uint4 hzbAndQueues;        // 44..47: x = hzbMipCount|(maxGroupTilesY<<16), y = activeInstancesIdx, z = postClustersOrMatSrv, w = occludedInstancesIdx
	float4x4 hzbViewProjRevZ;  // 48..63: MainPass = prevViewProjRevZ, PostPass = currViewProjRevZ
};

// 224-byte draw batch describing one VirtualGeometryMesh or InstancedVirtualGeometryMesh.
struct VgDrawBatch {
	float4x4 worldMatrix;
	float4x4 prevWorldMatrix;
	float4 quantOriginStep;         // xyz = boundsMin, w = quantStep
	uint groupTableSrv;
	uint pageTableSrv;
	uint groupCount;
	uint instanceFlags;             // bit0 = frustumCull, bit1 = coneCull, upper16 = assetStreamId
	uint instanceMatricesSrv;       // 0 for single VirtualGeometryMesh, >0 for InstancedVirtualGeometryMesh
	uint prevInstanceMatricesSrv;   // 0 for single mesh, >0 for instanced previous-frame matrices
	uint instanceStart;             // global linear start index across all batches
	uint instanceCount;             // 1 for single mesh, N for instanced mesh
	float4 boundsSphere;            // xyz = local center, w = local radius
	uint errorScaleBits;            // asfloat(errorScaleBits)
	uint materialBase;              // starting index in VgMaterialRecord[]
	uint materialCount;             // material slot count for this batch
	float maxWpoDisplacement;       // conservative WPO padding in local meters
	uint instanceColorsSrv;         // 0 when unused, >0 for per-instance float3 RGB StructuredBuffer
	uint padB0;
	uint padB1;
	uint padB2;
};

// 192-byte GPU-culled active instance with pre-composed current and previous world transforms.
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
	uint skinBonesSrvs;        // low16 = currBonesSrv, high16 = prevBonesSrv (0 = static)
	float4 instanceColor;      // xyz = linear RGB tint (1,1,1 when unused), w = 1
};

struct VgGroupDesc {
	float3 simplifiedCenter;
	float simplifiedRadius;
	float simplifiedError;
	uint depth;
	uint pageId;
	uint localClusterStart;
	uint clusterCount;
	uint materialSlot;
	uint flags;
	uint reserved;
};

struct VgVisibleCluster {
	uint instanceId;           // index into activeInstances[]
	uint pagePoolSlot;
	uint localClusterIdx;
	uint depthAndFlags;        // bits 0..7 = depth, bit 8 = isSw, bit 9 = isMasked, bits 16..31 = materialSlot
	uint globalClusterId;
	uint pad0;
	uint pad1;
	uint pad2;
};

struct VgClusterHeader {
	float3 boundsCenter;
	float boundsRadius;
	float3 coneAxis;
	float coneCutoff;
	int refinedGroup;
	uint groupIndex;
	uint materialSlot;
	uint vertexCount;
	uint triangleCount;
	uint vertexStart;
	uint triangleStart;
	uint flags;
};

struct VgMaterialRecord {
	float4 baseColor;
	float4 emissiveAndCutoff;
	float4 pbrParams;
	uint4 texMaps0;
	uint4 texMaps1;
};

uint VgVisBufIndex(uint2 px, uint viewportW) {
	uint tilesX = (viewportW + 7u) >> 3u;
	uint tileX = px.x >> 3u;
	uint tileY = px.y >> 3u;
	return ((tileY * tilesX + tileX) << 6u) | ((px.y & 7u) << 3u) | (px.x & 7u);
}

void VgDecodePageBase(uint pagePoolSlot, uint slotSizeBytes, out uint chunkSrv, out uint pageBaseOffset) {
	StructuredBuffer<uint> poolTable = ResourceDescriptorHeap[NonUniformResourceIndex(buffers0.y)];
	uint chunkIdx = pagePoolSlot >> 20u;
	uint slotInChunk = pagePoolSlot & 0xfffffu;
	chunkSrv = poolTable[chunkIdx];
	pageBaseOffset = slotInChunk * slotSizeBytes;
}

VgClusterHeader VgLoadClusterHeader(ByteAddressBuffer pageBuf, uint pageBase, uint localClusterIdx) {
	uint clustersOffset = pageBuf.Load(pageBase + 20u);
	uint off = pageBase + clustersOffset + localClusterIdx * 64u;
	uint4 w0 = pageBuf.Load4(off + 0u);
	uint4 w1 = pageBuf.Load4(off + 16u);
	uint4 w2 = pageBuf.Load4(off + 32u);
	uint4 w3 = pageBuf.Load4(off + 48u);
	VgClusterHeader h;
	h.boundsCenter = asfloat(w0.xyz);
	h.boundsRadius = asfloat(w0.w);
	h.coneAxis = asfloat(w1.xyz);
	h.coneCutoff = asfloat(w1.w);
	h.refinedGroup = asint(w2.x);
	h.groupIndex = w2.y;
	h.materialSlot = w2.z;
	h.vertexCount = w2.w;
	h.triangleCount = w3.x;
	h.vertexStart = w3.y;
	h.triangleStart = w3.z;
	h.flags = w3.w;
	return h;
}

// Bit-exact 4-bone Linear Blend Skinning shared across SW Compute, HW Mesh Shader, and Resolve.
precise float3 VgEvalSkinnedLocalPos(
	ByteAddressBuffer pageBuf,
	uint pageBase,
	uint skinOffset,
	uint vertexIndex,
	precise float3 restPos,
	uint bonesSrv) {
	if (skinOffset == 0u || bonesSrv == 0u) return restPos;
	uint clusterCount = pageBuf.Load(pageBase + 8u);
	uint vertSkinOff = pageBase + skinOffset + clusterCount * 16u + vertexIndex * 12u;
	uint3 raw = pageBuf.Load3(vertSkinOff);
	uint j0 = raw.x & 0xffffu;
	uint j1 = raw.x >> 16u;
	uint j2 = raw.y & 0xffffu;
	uint j3 = raw.y >> 16u;
	float w0 = float(raw.z & 0xffu) * (1.0f / 255.0f);
	float w1 = float((raw.z >> 8u) & 0xffu) * (1.0f / 255.0f);
	float w2 = float((raw.z >> 16u) & 0xffu) * (1.0f / 255.0f);
	float w3 = float((raw.z >> 24u) & 0xffu) * (1.0f / 255.0f);
	StructuredBuffer<float4x4> bones = ResourceDescriptorHeap[NonUniformResourceIndex(bonesSrv)];
	precise float4 p = float4(restPos, 1.0f);
	precise float3 outPos = mul(bones[j0], p).xyz * w0;
	if (w1 > 0.0f) outPos += mul(bones[j1], p).xyz * w1;
	if (w2 > 0.0f) outPos += mul(bones[j2], p).xyz * w2;
	if (w3 > 0.0f) outPos += mul(bones[j3], p).xyz * w3;
	return outPos;
}

// Conservative dynamic bone-deformed world bounding sphere from CvgClusterSkinBounds.
void VgComputeClusterWorldBounds(
	ByteAddressBuffer pageBuf,
	uint pageBase,
	uint localClusterIdx,
	VgClusterHeader cl,
	VgActiveInstance inst,
	out float3 worldCenter,
	out float worldRadius) {
	uint currBonesSrv = inst.skinBonesSrvs & 0xffffu;
	uint skinOffset = pageBuf.Load(pageBase + 36u);
	if (currBonesSrv == 0u || skinOffset == 0u) {
		worldCenter = mul(inst.model, float4(cl.boundsCenter, 1.0f)).xyz;
		worldRadius = (cl.boundsRadius + inst.maxWpoDisplacement) * inst.worldMaxScale;
		return;
	}
	uint4 sb = pageBuf.Load4(pageBase + skinOffset + localClusterIdx * 16u);
	uint bCount = max(1u, min(sb.z & 0x7fffu, 4u));
	float maxBoneRad = max(cl.boundsRadius, asfloat(sb.w));
	uint bIdx[4];
	bIdx[0] = sb.x & 0xffffu;
	bIdx[1] = sb.x >> 16u;
	bIdx[2] = sb.y & 0xffffu;
	bIdx[3] = sb.y >> 16u;
	StructuredBuffer<float4x4> bones = ResourceDescriptorHeap[NonUniformResourceIndex(currBonesSrv)];
	float3 bMin = float3(1.0e30f, 1.0e30f, 1.0e30f);
	float3 bMax = float3(-1.0e30f, -1.0e30f, -1.0e30f);
	float maxBoneScale = 1.0f;
	for (uint i = 0u; i < bCount; ++i) {
		float4x4 bm = bones[bIdx[i]];
		float3 tp = mul(bm, float4(cl.boundsCenter, 1.0f)).xyz;
		bMin = min(bMin, tp);
		bMax = max(bMax, tp);
		float sx = length(float3(bm[0].x, bm[1].x, bm[2].x));
		float sy = length(float3(bm[0].y, bm[1].y, bm[2].y));
		float sz = length(float3(bm[0].z, bm[1].z, bm[2].z));
		maxBoneScale = max(maxBoneScale, max(sx, max(sy, sz)));
	}
	float3 localCenter = 0.5f * (bMin + bMax);
	float spread = 0.5f * length(bMax - bMin);
	float localRadius = spread + maxBoneRad * maxBoneScale + inst.maxWpoDisplacement;
	worldCenter = mul(inst.model, float4(localCenter, 1.0f)).xyz;
	worldRadius = localRadius * inst.worldMaxScale;
}

// Bit-exact vertex decode + optional 4-bone LBS + transform shared by SW Compute and HW Mesh Shader.
precise float4 VgEvalClusterVertexClip(
	ByteAddressBuffer pageBuf,
	uint pageBase,
	uint pageFlags,
	uint positionsOffset,
	int3 pageGridBase,
	uint vertexIndex,
	VgActiveInstance inst) {
	precise float3 localPos;
	if ((pageFlags & 4u) != 0u) {
		uint3 raw = pageBuf.Load3(pageBase + positionsOffset + vertexIndex * 12u);
		localPos = asfloat(raw);
	} else {
		uint2 raw = pageBuf.Load2(pageBase + positionsOffset + vertexIndex * 8u);
		int3 q = int3(raw.x & 0xffffu, raw.x >> 16u, raw.y & 0xffffu);
		localPos = inst.quantOriginStep.xyz + float3(pageGridBase + q) * inst.quantOriginStep.w;
	}
	uint currBonesSrv = inst.skinBonesSrvs & 0xffffu;
	if (currBonesSrv != 0u) {
		uint skinOffset = pageBuf.Load(pageBase + 36u);
		localPos = VgEvalSkinnedLocalPos(pageBuf, pageBase, skinOffset, vertexIndex, localPos, currBonesSrv);
	}
	precise float4 worldPos = mul(inst.model, float4(localPos, 1.0f));
	precise float4 clipPos = mul(viewProjRevZ, worldPos);
	return clipPos;
}
`;

/**
 * Single-thread compute shader synchronizing UAV counters into the dedicated
 * INDIRECT_ARGUMENT dispatchArgs buffer (zero D3D12 UAV/INDIRECT state overlap).
 * @type {string}
 */
export const VG_SYNC_ARGS_HLSL = `
${VG_COMMON_HLSL}
[numthreads(1, 1, 1)]
void SyncArgsCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x != 0u) return;
	RWByteAddressBuffer counters = ResourceDescriptorHeap[NonUniformResourceIndex(buffers0.w)];
	RWByteAddressBuffer args = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.w)];
	uint mode = (params0.w >> 5u) & 7u;
	uint maxGroupTilesY = max(1u, hzbAndQueues.x >> 16u);

	if (mode == 0u) {
		counters.Store4(0u, uint4(0u, 0u, 0u, 0u));
		counters.Store4(16u, uint4(0u, 0u, 0u, 0u));
		counters.Store4(32u, uint4(0u, 0u, 0u, 0u));
		counters.Store4(48u, uint4(0u, 0u, 0u, 0u));
		args.Store4(0u, uint4(0u, 1u, 1u, 0u));
		args.Store4(16u, uint4(0u, 1u, 1u, 0u));
		args.Store4(32u, uint4(0u, maxGroupTilesY, 1u, 0u));
		args.Store4(48u, uint4(0u, 1u, 1u, 0u));
		args.Store4(64u, uint4(0u, maxGroupTilesY, 1u, 0u));
		args.Store4(80u, uint4(0u, 1u, 1u, 0u));
		args.Store4(96u, uint4(0u, 1u, 1u, 0u));
	} else if (mode == 1u) {
		uint mainInst = min(counters.Load(12u), 65535u);
		args.Store4(32u, uint4(mainInst, maxGroupTilesY, 1u, 0u));
	} else if (mode == 2u) {
		args.Store4(0u, uint4(counters.Load(0u), 1u, 1u, 0u));
		args.Store4(16u, uint4(counters.Load(4u), 1u, 1u, 0u));
		args.Store4(96u, uint4(counters.Load(28u), 1u, 1u, 0u));
	} else if (mode == 3u) {
		uint mainSw = counters.Load(0u);
		uint mainHw = counters.Load(4u) + counters.Load(28u);
		uint totalVis = counters.Load(8u);
		uint mainInst = counters.Load(12u);
		uint occInst = counters.Load(20u);
		uint occClust = counters.Load(24u);
		counters.Store4(32u, uint4(mainSw, mainHw, 0u, 0u));
		counters.Store4(48u, uint4(totalVis, occInst, occClust, mainInst));
		args.Store4(48u, uint4((occInst + 63u) >> 6u, 1u, 1u, 0u));
		args.Store4(80u, uint4((occClust + 63u) >> 6u, 1u, 1u, 0u));
		counters.Store(0u, 0u);
		counters.Store(4u, 0u);
		counters.Store(28u, 0u);
	} else if (mode == 4u) {
		uint postInst = min(counters.Load(16u), 65535u);
		args.Store4(64u, uint4(postInst, maxGroupTilesY, 1u, 0u));
	} else if (mode == 5u) {
		bool isPostDone = (params0.w & 16u) != 0u;
		if (isPostDone) {
			counters.Store(40u, counters.Load(0u));
			counters.Store(44u, counters.Load(4u) + counters.Load(28u));
			counters.Store(48u, counters.Load(8u));
		} else {
			counters.Store4(32u, uint4(counters.Load(0u), counters.Load(4u) + counters.Load(28u), 0u, 0u));
			counters.Store4(48u, uint4(counters.Load(8u), 0u, 0u, counters.Load(12u)));
		}
	}
}
`;

/**
 * Compute shader clearing the 16KB PageSeenBitset, 4KB resident LRU touch bitset,
 * and PageRequestRing atomic counter at the start of each frame.
 * @type {string}
 */
export const VG_CLEAR_PAGE_SEEN_HLSL = `
${VG_COMMON_HLSL}
[numthreads(64, 1, 1)]
void ClearPageSeenCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x < 4096u && buffers1.z != 0u) {
		RWStructuredBuffer<uint> seenBuf = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.z)];
		seenBuf[tid.x] = 0u;
	}
	if (buffers1.w != 0u) {
		RWByteAddressBuffer reqRing = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.w)];
		if (tid.x == 0u) {
			reqRing.Store4(0u, uint4(0u, 0u, 0u, 0u));
		}
		if (tid.x < 1024u) {
			reqRing.Store(16400u + tid.x * 4u, 0u);
		}
	}
}
`;

/**
 * Compute shader clearing the 8x8-tiled 64-bit VisBuffer to 0ull.
 * @type {string}
 */
export const VG_CLEAR_VISBUF_HLSL = `
${VG_COMMON_HLSL}
[numthreads(8, 8, 1)]
void ClearVisBufCS(uint3 tid : SV_DispatchThreadID) {
	uint vw = uint(viewportProj.x);
	uint vh = uint(viewportProj.y);
	if (tid.x >= vw || tid.y >= vh) return;
	RWStructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.z)];
	visBuf[VgVisBufIndex(tid.xy, vw)] = 0ull;
}
`;
