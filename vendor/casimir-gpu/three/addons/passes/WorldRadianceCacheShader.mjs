/**
 * HLSL SM 6.6 4-cascade Spatially Hashed Radiance Cache (SHaRC-inspired)
 * query and atomic accumulation helpers shared across DXR GI and Reflection shaders.
 * Uses pure 32-bit InterlockedCompareExchange and fixed-point InterlockedAdd
 * across 65,536 4-way associative buckets (262,144 slots, zero int64 atomic dependency).
 * @type {string}
 */
export const WORLD_RADIANCE_CACHE_QUERY_HLSL = `
static const uint SHARC_BUCKET_COUNT = 65536u;
static const uint SHARC_BUCKET_WAYS = 4u;
static const uint SHARC_TOTAL_SLOTS = 262144u;
static const float SHARC_FIXED_SCALE = 1024.0f;

uint SharcMix32(uint x) {
	x ^= x >> 16u;
	x *= 0x7feb352du;
	x ^= x >> 15u;
	x *= 0x846ca68bu;
	x ^= x >> 16u;
	return x;
}

uint SharcQuantizeNormal(float3 n) {
	float2 p = n.xy / max(abs(n.x) + abs(n.y) + abs(n.z), 1.0e-5f);
	if (n.z < 0.0f) {
		p = (1.0f - abs(p.yx)) * float2(p.x >= 0.0f ? 1.0f : -1.0f, p.y >= 0.0f ? 1.0f : -1.0f);
	}
	uint qx = min(uint( saturate(p.x * 0.5f + 0.5f) * 8.0f ), 7u);
	uint qy = min(uint( saturate(p.y * 0.5f + 0.5f) * 8.0f ), 7u);
	return (qy << 3u) | qx;
}

void SharcComputeHash(
	float3 worldPos,
	float3 worldNormal,
	float3 camPos,
	float baseCellSize,
	out uint bucketBase,
	out uint fingerprint) {
	float dist = length(worldPos - camPos);
	uint cascade = min(uint(max(floor(log2(max(dist / max(baseCellSize * 4.0f, 0.05f), 1.0f))), 0.0f)), 3u);
	float cellSize = max(baseCellSize, 0.05f) * float(1u << cascade);
	int3 grid = int3(floor(worldPos / cellSize));
	uint nCode = SharcQuantizeNormal(worldNormal);

	uint h1 = SharcMix32(uint(grid.x) * 73856093u ^ uint(grid.y) * 19349663u ^ uint(grid.z) * 83492791u);
	h1 = SharcMix32(h1 ^ (cascade * 0x9e3779b9u) ^ (nCode * 0x85ebca6bu));

	uint h2 = SharcMix32(uint(grid.x + 131) * 2654435761u ^ uint(grid.y - 97) * 2246822519u ^ uint(grid.z + 53) * 3266489917u);
	h2 = SharcMix32(h2 ^ ((cascade + 1u) * 374761393u) ^ (nCode * 668265263u));

	bucketBase = (h1 & (SHARC_BUCKET_COUNT - 1u)) * SHARC_BUCKET_WAYS;
	fingerprint = max(h2, 1u);
}

bool SharcIsActive() {
	return asfloat(jitter.w) > 0.0f && (asuint(jitter.z) & 0xffffu) != 0u;
}

float3 SHARCQuery(float3 worldPos, float3 worldNormal, float3 camPos) {
	float baseCellSize = asfloat(jitter.w);
	uint keysSrv = asuint(cameraPosition.w) & 0xffffu;
	uint resolvedSrv = asuint(jitter.z) & 0xffffu;
	if (baseCellSize <= 0.0f || keysSrv == 0u || resolvedSrv == 0u) return float3(0.0f, 0.0f, 0.0f);

	uint bucketBase, fingerprint;
	SharcComputeHash(worldPos, worldNormal, camPos, baseCellSize, bucketBase, fingerprint);

	RWStructuredBuffer<uint> keys = ResourceDescriptorHeap[NonUniformResourceIndex(keysSrv)];
	StructuredBuffer<float4> resolved = ResourceDescriptorHeap[NonUniformResourceIndex(resolvedSrv)];

	[unroll]
	for (uint way = 0u; way < SHARC_BUCKET_WAYS; ++way) {
		uint slot = bucketBase + way;
		uint storedKey = keys[slot];
		if (storedKey == fingerprint) {
			float4 entry = resolved[slot];
			return entry.w > 0.0f ? max(entry.rgb, 0.0f) : float3(0.0f, 0.0f, 0.0f);
		}
		if (storedKey == 0u) break;
	}
	return float3(0.0f, 0.0f, 0.0f);
}

void SHARCDeposit(float3 worldPos, float3 worldNormal, float3 camPos, float3 radiance) {
	float baseCellSize = asfloat(jitter.w);
	uint packedUavs = asuint(cameraPosition.w);
	uint keysUav = packedUavs & 0xffffu;
	uint accumUav = packedUavs >> 16u;
	if (baseCellSize <= 0.0f || keysUav == 0u || accumUav == 0u) return;
	if (any(isnan(radiance)) || any(isinf(radiance))) return;

	uint bucketBase, fingerprint;
	SharcComputeHash(worldPos, worldNormal, camPos, baseCellSize, bucketBase, fingerprint);

	RWStructuredBuffer<uint> keys = ResourceDescriptorHeap[NonUniformResourceIndex(keysUav)];
	RWStructuredBuffer<uint> accum = ResourceDescriptorHeap[NonUniformResourceIndex(accumUav)];

	float3 clamped = clamp(radiance, 0.0f, 32.0f);
	uint3 fixedRgb = uint3(round(clamped * SHARC_FIXED_SCALE));

	[unroll]
	for (uint way = 0u; way < SHARC_BUCKET_WAYS; ++way) {
		uint slot = bucketBase + way;
		uint prev = 0u;
		InterlockedCompareExchange(keys[slot], 0u, fingerprint, prev);
		if (prev == 0u || prev == fingerprint) {
			uint baseIdx = slot * 4u;
			if (fixedRgb.x > 0u) InterlockedAdd(accum[baseIdx + 0u], fixedRgb.x);
			if (fixedRgb.y > 0u) InterlockedAdd(accum[baseIdx + 1u], fixedRgb.y);
			if (fixedRgb.z > 0u) InterlockedAdd(accum[baseIdx + 2u], fixedRgb.z);
			InterlockedAdd(accum[baseIdx + 3u], 1u);
			break;
		}
	}
}
`;

/**
 * HLSL SM 6.6 compute shaders for resetting and temporally resolving the
 * 262,144-slot Spatially Hashed Radiance Cache with 64-frame staleness eviction.
 * @type {string}
 */
export const WORLD_RADIANCE_CACHE_RESOLVE_HLSL = `
cbuffer SharcResolveParams : register(b0) {
	uint4 uavs;     // x = keysUav, y = accumUav, z = resolvedUav, w = metaUav
	float4 tuning;  // x = maxHistorySamples, y = maxStaleFrames, z = resetAll, w = exposureClamp
};

static const uint SHARC_TOTAL_SLOTS = 262144u;
static const float SHARC_INV_FIXED_SCALE = 1.0f / 1024.0f;

[numthreads(64, 1, 1)]
void ResolveWorldCacheCS(uint3 tid : SV_DispatchThreadID) {
	uint slot = tid.x;
	if (slot >= SHARC_TOTAL_SLOTS) return;

	RWStructuredBuffer<uint> keys = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.x)];
	RWStructuredBuffer<uint> accum = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.y)];
	RWStructuredBuffer<float4> resolved = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.z)];
	RWStructuredBuffer<uint> meta = ResourceDescriptorHeap[NonUniformResourceIndex(uavs.w)];

	uint accumBase = slot * 4u;
	if (tuning.z > 0.5f) {
		keys[slot] = 0u;
		accum[accumBase + 0u] = 0u;
		accum[accumBase + 1u] = 0u;
		accum[accumBase + 2u] = 0u;
		accum[accumBase + 3u] = 0u;
		resolved[slot] = float4(0.0f, 0.0f, 0.0f, 0.0f);
		meta[slot] = 0u;
		return;
	}

	uint key = keys[slot];
	uint sampleCount = accum[accumBase + 3u];
	uint rFixed = accum[accumBase + 0u];
	uint gFixed = accum[accumBase + 1u];
	uint bFixed = accum[accumBase + 2u];

	accum[accumBase + 0u] = 0u;
	accum[accumBase + 1u] = 0u;
	accum[accumBase + 2u] = 0u;
	accum[accumBase + 3u] = 0u;

	if (key == 0u) {
		resolved[slot] = float4(0.0f, 0.0f, 0.0f, 0.0f);
		meta[slot] = 0u;
		return;
	}

	uint packedMeta = meta[slot];
	uint histSamples = packedMeta & 0xffffu;
	uint staleAge = packedMeta >> 16u;
	float4 prev = resolved[slot];

	if (sampleCount > 0u) {
		float3 frameMean = float3(rFixed, gFixed, bFixed) * (SHARC_INV_FIXED_SCALE / float(sampleCount));
		frameMean = min(frameMean, max(tuning.w, 8.0f));
		uint maxHist = max(uint(tuning.x), 4u);
		uint nextHist = min(histSamples + sampleCount, maxHist);
		float alpha = histSamples == 0u
			? 1.0f
			: clamp(float(sampleCount) / float(histSamples + sampleCount), 1.0f / float(maxHist), 1.0f);
		float3 blended = lerp(prev.rgb, frameMean, alpha);
		resolved[slot] = float4(blended, 1.0f);
		meta[slot] = nextHist & 0xffffu;
	} else {
		staleAge += 1u;
		uint maxStale = max(uint(tuning.y), 16u);
		if (staleAge >= maxStale) {
			keys[slot] = 0u;
			resolved[slot] = float4(0.0f, 0.0f, 0.0f, 0.0f);
			meta[slot] = 0u;
		} else {
			meta[slot] = (staleAge << 16u) | (histSamples & 0xffffu);
		}
	}
}
`;
