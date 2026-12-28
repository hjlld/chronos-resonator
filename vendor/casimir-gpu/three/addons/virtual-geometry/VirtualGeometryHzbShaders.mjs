/**
 * HLSL SM 6.6 shaders for constructing and sampling a conservative Reversed-Z Min-Z
 * Hierarchical Z-Buffer (HZB) pyramid stored in a single flat mip-packed buffer.
 */

/**
 * Shared HLSL helper for conservative Reversed-Z sphere occlusion tests against an HZB pyramid.
 * @type {string}
 */
export const VG_HZB_SAMPLE_HLSL = `
struct VgHzbMipInfo {
	uint offset;
	uint width;
	uint height;
	uint pad;
};

// Projects a world-space bounding sphere onto screen space under Reversed-Z (Near=1, Far=0)
// and conservatively tests its nearest depth against the HZB Min-Z pyramid.
// Returns true ONLY when the entire sphere is guaranteed strictly behind existing depth.
bool VgIsSphereHzbOccluded(
	float3 worldCenter,
	float worldRadius,
	float4x4 vpRevZ,
	float3 camPos,
	float nearPlane,
	uint hzbBufSrv,
	uint hzbMipInfoSrv,
	uint hzbMipCount) {
	if (hzbBufSrv == 0u || hzbMipInfoSrv == 0u || hzbMipCount == 0u) return false;

	// If camera is inside or near the sphere, never occlude.
	float3 toCenter = worldCenter - camPos;
	float dist = length(toCenter);
	if (dist <= worldRadius + max(nearPlane, 0.01f) * 1.5f) return false;

	// Conservative 8-corner AABB projection around the bounding sphere.
	float3 bMin = worldCenter - float3(worldRadius, worldRadius, worldRadius);
	float3 bMax = worldCenter + float3(worldRadius, worldRadius, worldRadius);

	float2 uvMin = float2(1.0f, 1.0f);
	float2 uvMax = float2(0.0f, 0.0f);
	float maxZRev = 0.0f; // Closest point to camera in Reversed-Z

	[unroll] for (uint c = 0u; c < 8u; ++c) {
		float3 corner = float3(
			(c & 1u) != 0u ? bMax.x : bMin.x,
			(c & 2u) != 0u ? bMax.y : bMin.y,
			(c & 4u) != 0u ? bMax.z : bMin.z);
		float4 clip = mul(vpRevZ, float4(corner, 1.0f));
		if (clip.w <= 0.0001f) return false; // Crosses near plane -> never occlude
		float invW = 1.0f / clip.w;
		float2 uv = float2(clip.x * invW * 0.5f + 0.5f, 0.5f - clip.y * invW * 0.5f);
		uvMin = min(uvMin, uv);
		uvMax = max(uvMax, uv);
		maxZRev = max(maxZRev, saturate(clip.z * invW));
	}

	uvMin = saturate(uvMin);
	uvMax = saturate(uvMax);
	if (uvMax.x <= uvMin.x || uvMax.y <= uvMin.y) return false;

	StructuredBuffer<VgHzbMipInfo> mips = ResourceDescriptorHeap[NonUniformResourceIndex(hzbMipInfoSrv)];
	StructuredBuffer<float> hzb = ResourceDescriptorHeap[NonUniformResourceIndex(hzbBufSrv)];

	VgHzbMipInfo m0 = mips[0];
	float2 rectTexels = (uvMax - uvMin) * float2(float(m0.width), float(m0.height));
	float maxDim = max(rectTexels.x, rectTexels.y);
	uint mip = uint(clamp(ceil(log2(max(maxDim, 1.0f))), 0.0f, float(hzbMipCount - 1u)));
	if (mip > 0u) {
		VgHzbMipInfo prevInfo = mips[mip - 1u];
		uint2 p0 = uint2(uvMin * float2(float(prevInfo.width), float(prevInfo.height)));
		uint2 p1 = uint2(uvMax * float2(float(prevInfo.width), float(prevInfo.height)));
		if ((p1.x - p0.x) <= 1u && (p1.y - p0.y) <= 1u) {
			mip -= 1u;
		}
	}

	VgHzbMipInfo info = mips[mip];
	uint x0 = min(uint(uvMin.x * float(info.width)), info.width - 1u);
	uint y0 = min(uint(uvMin.y * float(info.height)), info.height - 1u);
	uint x1 = min(uint(uvMax.x * float(info.width)), info.width - 1u);
	uint y1 = min(uint(uvMax.y * float(info.height)), info.height - 1u);

	float d00 = hzb[info.offset + y0 * info.width + x0];
	float d10 = hzb[info.offset + y0 * info.width + x1];
	float d01 = hzb[info.offset + y1 * info.width + x0];
	float d11 = hzb[info.offset + y1 * info.width + x1];
	float minHzbDepth = min(min(d00, d10), min(d01, d11));

	// Reversed-Z: strictly farther than the farthest depth in footprint -> 100% occluded.
	return maxZRev < minHzbDepth;
}
`;

/**
 * Compute shader extracting Mip 0 of the conservative Min-Z HZB pyramid from either
 * the 8x8-tiled 64-bit VisBuffer or the fallback D32_FLOAT Reversed-Z depth texture.
 * @type {string}
 */
export const VG_HZB_BUILD_MIP0_HLSL = `
cbuffer HzbParams : register(b0) {
	uint4 dims;       // x = srcW, y = srcH, z = dstW, w = dstH
	uint4 buffers;    // x = srcVisOrDepthSrv, y = dstHzbUav, z = srcMipOffset, w = dstMipOffset
};

uint VgVisBufIdx(uint2 px, uint viewportW) {
	uint tilesX = (viewportW + 7u) >> 3u;
	return (((px.y >> 3u) * tilesX + (px.x >> 3u)) << 6u) | ((px.y & 7u) << 3u) | (px.x & 7u);
}

[numthreads(8, 8, 1)]
void BuildHzbMip0CS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= dims.z || tid.y >= dims.w) return;

	uint srcW = dims.x;
	uint srcH = dims.y;
	uint dstW = dims.z;
	uint dstH = dims.w;

	uint x0 = (tid.x * srcW) / dstW;
	uint y0 = (tid.y * srcH) / dstH;
	uint x1 = min(srcW, ((tid.x + 1u) * srcW + dstW - 1u) / dstW);
	uint y1 = min(srcH, ((tid.y + 1u) * srcH + dstH - 1u) / dstH);
	x1 = max(x1, x0 + 1u);
	y1 = max(y1, y0 + 1u);

	#if defined(VG_USE_INT64_VISBUF) && (VG_USE_INT64_VISBUF != 0)
	StructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(buffers.x)];
	#else
	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(buffers.x)];
	#endif

	float minD = 1.0f;
	for (uint y = y0; y < y1; ++y) {
		for (uint x = x0; x < x1; ++x) {
			#if defined(VG_USE_INT64_VISBUF) && (VG_USE_INT64_VISBUF != 0)
			uint64_t packed = visBuf[VgVisBufIdx(uint2(x, y), srcW)];
			float d = asfloat(uint(packed >> 32u));
			#else
			float d = depthTex.Load(int3(int(x), int(y), 0));
			if (buffers.z != 0u) d = saturate(1.0f - d);
			#endif
			minD = min(minD, d);
		}
	}

	RWStructuredBuffer<float> dstHzb = ResourceDescriptorHeap[NonUniformResourceIndex(buffers.y)];
	dstHzb[buffers.w + tid.y * dstW + tid.x] = minD;
}
`;

/**
 * Compute shader downsampling one HZB mip level to the next via conservative Reversed-Z Min-Z.
 * @type {string}
 */
export const VG_HZB_DOWNSAMPLE_HLSL = `
cbuffer HzbParams : register(b0) {
	uint4 dims;       // x = srcW, y = srcH, z = dstW, w = dstH
	uint4 buffers;    // x = unused, y = hzbUav, z = srcMipOffset, w = dstMipOffset
};

[numthreads(8, 8, 1)]
void DownsampleHzbCS(uint3 tid : SV_DispatchThreadID) {
	if (tid.x >= dims.z || tid.y >= dims.w) return;
	uint srcW = dims.x;
	uint srcH = dims.y;
	uint sx0 = min(tid.x * 2u, srcW - 1u);
	uint sy0 = min(tid.y * 2u, srcH - 1u);
	uint sx1 = min(sx0 + 1u, srcW - 1u);
	uint sy1 = min(sy0 + 1u, srcH - 1u);

	RWStructuredBuffer<float> hzb = ResourceDescriptorHeap[NonUniformResourceIndex(buffers.y)];
	uint sOff = buffers.z;
	float d = min(
		min(hzb[sOff + sy0 * srcW + sx0], hzb[sOff + sy0 * srcW + sx1]),
		min(hzb[sOff + sy1 * srcW + sx0], hzb[sOff + sy1 * srcW + sx1]));
	// Conservative odd-dimension edge handling.
	if ((srcW & 1u) != 0u && tid.x == dims.z - 1u && sx1 + 1u < srcW) {
		uint sx2 = sx1 + 1u;
		d = min(d, min(hzb[sOff + sy0 * srcW + sx2], hzb[sOff + sy1 * srcW + sx2]));
	}
	if ((srcH & 1u) != 0u && tid.y == dims.w - 1u && sy1 + 1u < srcH) {
		uint sy2 = sy1 + 1u;
		d = min(d, min(hzb[sOff + sy2 * srcW + sx0], hzb[sOff + sy2 * srcW + sx1]));
	}
	hzb[buffers.w + tid.y * dims.z + tid.x] = d;
}
`;
