import { VG_PBR_RESOLVE_HLSL } from './VirtualGeometryResolveShaders.mjs';

/**
 * Maximum number of material shading bins supported by the 32-bit tile bitmask
 * (Bin 0 = Bindless Uber-PBR, Bin 1..31 = custom TSL NodeMaterial / HLSLMaterial).
 * @type {number}
 */
export const VG_MAX_MATERIAL_BINS = 32;

/**
 * Compute shader resetting the 32-bin tile counters and indirect dispatch arguments.
 * @type {string}
 */
export const VG_RESET_BIN_ARGS_HLSL = `
cbuffer VgBinClassifyUniforms : register(b0) {
	uint4 dims;       // x = viewportW, y = viewportH, z = maxTilesPerBin, w = binCount
	uint4 srvs;       // x = visBufOrIdSrv, y = fallbackDepthSrv, z = visibleClustersSrv, w = activeInstancesSrv
	uint4 uavs;       // x = materialsSrv, y = binCountersUav, z = binTileListsUav, w = binArgsUav
	uint4 targets;    // x = colorOutUav, y = normalRoughnessUav, z = albedoMetallicUav, w = motionVectorsUav
	float4 clearRgb;  // xyz = clearColor, w = 1.0
};

[numthreads(32, 1, 1)]
void ResetBinArgsCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= 32u) return;
	RWStructuredBuffer<uint> binCounters = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.y)];
	RWByteAddressBuffer binArgs = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.w)];
	binCounters[tid.x] = 0u;
	binArgs.Store4(tid.x * 16u, uint4(0u, 1u, 1u, 0u));
}
`;

/**
 * Compute shader synchronizing per-bin UAV tile counters into the dedicated
 * INDIRECT_ARGUMENT binDispatchArgs buffer (zero D3D12 UAV/INDIRECT overlap).
 * @type {string}
 */
export const VG_SYNC_BIN_ARGS_HLSL = `
cbuffer VgBinClassifyUniforms : register(b0) {
	uint4 dims;
	uint4 srvs;
	uint4 uavs;
	uint4 targets;
	float4 clearRgb;
};

[numthreads(32, 1, 1)]
void SyncBinArgsCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= 32u) return;
	StructuredBuffer<uint> binCounters = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.y)];
	RWByteAddressBuffer binArgs = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.w)];
	uint count = min(binCounters[tid.x], dims.z);
	binArgs.Store4(tid.x * 16u, uint4(count, 1u, 1u, 0u));
}
`;

/**
 * 8x8 Tile Material Classifier Compute Shader (cs_6_6).
 * Uses WaveActiveBitOr + groupshared 32-bit bitmask to collect every material bin present
 * in each 8x8 screen tile with minimal atomic traffic, while clearing background pixels once.
 * @type {string}
 */
export const VG_CLASSIFY_TILES_HLSL = `
cbuffer VgBinClassifyUniforms : register(b0) {
	uint4 dims;       // x = viewportW, y = viewportH, z = maxTilesPerBin, w = binCount
	uint4 srvs;       // x = visBufOrIdSrv, y = fallbackDepthSrv, z = visibleClustersSrv, w = activeInstancesSrv
	uint4 uavs;       // x = materialsSrv, y = binCountersUav, z = binTileListsUav, w = binArgsUav
	uint4 targets;    // x = colorOutUav, y = normalRoughnessUav, z = albedoMetallicUav, w = motionVectorsUav
	float4 clearRgb;  // xyz = clearColor, w = 1.0
};

struct VgActiveInstanceHead {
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
	uint pad1;
	float4 instanceColor;
};

struct VgVisibleClusterHead {
	uint instanceId;
	uint pagePoolSlot;
	uint localClusterIdx;
	uint depthAndFlags;
	uint globalClusterId;
	uint pad0;
	uint pad1;
	uint pad2;
};

struct VgMaterialRecordHead {
	float4 baseColor;
	float4 emissiveAndCutoff;
	float4 pbrParams;
	uint4 texMaps0;
	uint4 texMaps1;
};

uint VgVisBufIdx(uint2 px, uint viewportW) {
	uint tilesX = (viewportW + 7u) >> 3u;
	return (((px.y >> 3u) * tilesX + (px.x >> 3u)) << 6u) | ((px.y & 7u) << 3u) | (px.x & 7u);
}

groupshared uint sTileBinMask;

[numthreads(8, 8, 1)]
void ClassifyMaterialTilesCS(uint3 groupId : SV_GroupID, uint3 gtid : SV_GroupThreadID, uint3 tid : SV_DispatchThreadID) {
	if (gtid.x == 0u && gtid.y == 0u) {
		sTileBinMask = 0u;
	}
	GroupMemoryBarrierWithGroupSync();

	uint localMask = 0u;
	if (tid.x < dims.x && tid.y < dims.y) {
		uint visPayload = 0u;
		float depthRevZ = 0.0f;
		#if defined(VG_USE_INT64_VISBUF) && (VG_USE_INT64_VISBUF != 0)
		StructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(srvs.x)];
		uint64_t packed = visBuf[VgVisBufIdx(tid.xy, dims.x)];
		visPayload = uint(packed & 0xffffffffull);
		depthRevZ = asfloat(uint(packed >> 32u));
		#else
		Texture2D<uint> visIdTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs.x)];
		Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs.y)];
		visPayload = visIdTex.Load(int3(tid.xy, 0));
		depthRevZ = depthTex.Load(int3(tid.xy, 0));
		#endif

		if (visPayload == 0u || depthRevZ <= 0.0f) {
			if (targets.x != 0u) {
				RWTexture2D<float4> outColor = ResourceDescriptorHeap[NonUniformResourceIndex(targets.x)];
				outColor[tid.xy] = float4(clearRgb.xyz, 1.0f);
			}
			if (targets.y != 0u) {
				RWTexture2D<float4> outNR = ResourceDescriptorHeap[NonUniformResourceIndex(targets.y)];
				outNR[tid.xy] = float4(0.5f, 0.5f, 1.0f, 1.0f);
			}
			if (targets.z != 0u) {
				RWTexture2D<float4> outAM = ResourceDescriptorHeap[NonUniformResourceIndex(targets.z)];
				outAM[tid.xy] = float4(0.0f, 0.0f, 0.0f, 0.0f);
			}
			if (targets.w != 0u) {
				RWTexture2D<float2> outMV = ResourceDescriptorHeap[NonUniformResourceIndex(targets.w)];
				outMV[tid.xy] = float2(0.0f, 0.0f);
			}
		} else {
			uint visClusterId = (visPayload >> 7u) - 1u;
			StructuredBuffer<VgVisibleClusterHead> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(srvs.z)];
			StructuredBuffer<VgActiveInstanceHead> activeInsts = ResourceDescriptorHeap[NonUniformResourceIndex(srvs.w)];
			StructuredBuffer<VgMaterialRecordHead> materials = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.x)];
			VgVisibleClusterHead vc = visibleClusters[visClusterId];
			VgActiveInstanceHead inst = activeInsts[vc.instanceId];
			uint matSlot = vc.depthAndFlags >> 16u;
			uint matIdx = inst.materialBase + min(matSlot, max(1u, inst.materialCount) - 1u);
			uint binId = min(materials[matIdx].texMaps1.z, 31u);
			localMask = 1u << binId;
		}
	}

	uint waveMask = WaveActiveBitOr(localMask);
	if (WaveIsFirstLane() && waveMask != 0u) {
		InterlockedOr(sTileBinMask, waveMask);
	}
	GroupMemoryBarrierWithGroupSync();

	if (gtid.x == 0u && gtid.y == 0u) {
		uint mask = sTileBinMask;
		uint tilePacked = (groupId.y << 16u) | (groupId.x & 0xffffu);
		RWStructuredBuffer<uint> binCounters = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.y)];
		RWStructuredBuffer<uint> binTileLists = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.z)];
		while (mask != 0u) {
			uint binId = firstbitlow(mask);
			mask &= (mask - 1u);
			uint slot = 0u;
			InterlockedAdd(binCounters[binId], 1u, slot);
			if (slot < dims.z) {
				binTileLists[binId * dims.z + slot] = tilePacked;
			}
		}
	}
}
`;

/**
 * Builds the tiled variant of Bin 0 Uber-PBR Resolve (PbrResolveTiledCS) executed via
 * ExecuteIndirect over only the 8x8 screen tiles that contain Bin 0 pixels.
 * @returns {string} Complete SM 6.6 HLSL source for PbrResolveTiledCS.
 */
export function buildTiledBin0ResolveHlsl() {

	const tiledEntry = `
[numthreads(8, 8, 1)]
void PbrResolveTiledCS(uint3 groupId : SV_GroupID, uint3 gtid : SV_GroupThreadID) {
	uint vw = uint(clearViewport.z);
	uint vh = uint(clearViewport.w);
	uint binTileListsSrv = lighting.w & 0xffffu;
	uint maxTilesPerBin = lighting.w >> 16u;
	StructuredBuffer<uint> binTileLists = ResourceDescriptorHeap[NonUniformResourceIndex(binTileListsSrv)];
	uint tilePacked = binTileLists[groupId.x];
	uint2 px = uint2((tilePacked & 0xffffu) * 8u + gtid.x, (tilePacked >> 16u) * 8u + gtid.y);
	if (px.x >= vw || px.y >= vh) return;
	uint3 tid = uint3(px, 0u);
`;
	return VG_PBR_RESOLVE_HLSL
		.replace(
			'[numthreads(8, 8, 1)]\nvoid PbrResolveCS(uint3 tid : SV_DispatchThreadID) {\n\tuint vw = uint(clearViewport.z);\n\tuint vh = uint(clearViewport.w);\n\tif (tid.x >= vw || tid.y >= vh) return;',
			tiledEntry,
		)
		.replace(
			'if (visPayload == 0u || depthRevZ <= 0.0f) {\n\t\toutColor[tid.xy] = float4(ambientClear.w, clearViewport.x, clearViewport.y, 1.0f);\n\t\tif (targets.y != 0u) {\n\t\t\tRWTexture2D<float4> outNR = ResourceDescriptorHeap[NonUniformResourceIndex(targets.y)];\n\t\t\toutNR[tid.xy] = float4(0.5f, 0.5f, 1.0f, 1.0f);\n\t\t}\n\t\tif (targets.z != 0u) {\n\t\t\tRWTexture2D<float4> outAM = ResourceDescriptorHeap[NonUniformResourceIndex(targets.z)];\n\t\t\toutAM[tid.xy] = float4(0.0f, 0.0f, 0.0f, 0.0f);\n\t\t}\n\t\tif (targets.w != 0u) {\n\t\t\tRWTexture2D<float2> outMV = ResourceDescriptorHeap[NonUniformResourceIndex(targets.w)];\n\t\t\toutMV[tid.xy] = float2(0.0f, 0.0f);\n\t\t}\n\t\treturn;\n\t}',
			'if (visPayload == 0u || depthRevZ <= 0.0f) return;',
		)
		.replace(
			'VgMaterialRecord mat = materials[matIdx];',
			'VgMaterialRecord mat = materials[matIdx];\n\tif (mat.texMaps1.z != 0u) return;',
		);

}
