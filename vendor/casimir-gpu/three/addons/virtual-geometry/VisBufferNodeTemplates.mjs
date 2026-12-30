import { numericHelpers } from '../../src/tsl/HLSLNodeBuilderUtilities.mjs';
import { PBR_COMMON_BRDF_HLSL, PBR_COMMON_ENV_HLSL } from '../../src/renderer/PbrCommonHlsl.mjs';
import { VG_COMMON_HLSL } from './VirtualGeometryCommonHlsl.mjs';

/**
 * Default zero-displacement WPO HLSL function when a material has no WPO.
 * @type {string}
 */
export const VG_DEFAULT_WPO_FN_HLSL = `
float3 VgEvalWpoOffset(float3 localPos, float3 localNormal, float2 uvCoord, float elapsedTime, uint instanceIdx) {
	return float3(0.0f, 0.0f, 0.0f);
}
`;

/**
 * Shared HLSL preamble for custom TSL/HLSL VisBuffer tile resolve shaders.
 * @type {string}
 */
export const VISBUF_RESOLVE_DECODE_HLSL = `
cbuffer VgBinResolveUniforms : register(b0) {
	float4x4 viewProjRevZ;      // 0..15
	float4x4 prevViewProj;      // 16..31
	float4 cameraPosEnv;        // 32..35: xyz = cameraPos, w = envIntensity
	float4 ambientTime;         // 36..39: xyz = ambientRGB, w = elapsedTime
	float4 timeViewport;        // 40..43: x = prevTime, y = deltaTime, z = W, w = H
	uint4 srvs0;                // 44..47: x = visBufOrIdSrv, y = fallbackDepthSrv, z = visibleClustersSrv, w = activeInstancesSrv
	uint4 srvs1;                // 48..51: x = poolSrvTableSrv, y = materialsSrv, z = lightsSrv, w = slotSizeBytes
	uint4 targets;              // 52..55: x = colorOutUav, y = normalRoughnessUav, z = albedoMetallicUav, w = motionVectorsUav
	uint4 lighting;             // 56..59: x = lightCount, y = envMapSrv, z = envIsCube, w = binId | (maxTilesPerBin << 8)
	uint4 binSrvs;              // 60..63: x = binTileListsSrv, y = userUniformsSrv, z = currJitterPacked, w = prevJitterPacked
};

SamplerState CasimirLinearSampler : register(s0);
SamplerState CasimirLinearWrapSampler : register(s0);
SamplerState CasimirPointSampler : register(s2);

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
	uint pad1;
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

struct VgSurfaceInput {
	float3 worldPosition;
	float3 worldNormal;
	float3 localPosition;
	float3 localNormal;
	float2 uv;
	float2 uvDx;
	float2 uvDy;
	float3 worldDx;
	float3 worldDy;
	float time;
	float deltaTime;
	uint instanceId;
	float3 instanceColor;
	VgMaterialRecord material;
};

${PBR_COMMON_ENV_HLSL}
${PBR_COMMON_BRDF_HLSL}
${numericHelpers}

static float2 gVgUvDx;
static float2 gVgUvDy;
static float3 gVgOutNormal;
static float gVgOutRoughness;
static float3 gVgOutAlbedo;
static float gVgOutMetalness;

void VgSetSurfaceGBuffer(float3 worldNormal, float roughness, float3 albedo, float metalness) {
	float len = length(worldNormal);
	gVgOutNormal = len > 1.0e-6f ? (worldNormal / len) : gVgOutNormal;
	gVgOutRoughness = max(saturate(roughness), 0.04f);
	gVgOutAlbedo = saturate(albedo);
	gVgOutMetalness = saturate(metalness);
}

uint VgGetUserDataSrv() {
	return binSrvs.y;
}

float2 VgUnpackJitterUv(uint packed, float2 invVp) {
	int ix = (int(packed << 16u)) >> 16;
	int iy = (int(packed)) >> 16;
	return (float2(ix, iy) * (1.0f / 32767.0f)) * invVp;
}

float3 VgEvaluatePbr(float3 worldPos, float3 baseColor, float roughness, float metalness, float3 emission, float3 worldNormal) {
	if ((lighting.z & 2u) != 0u) return emission;
	return casimirEvaluatePbrSurface(
		worldPos, cameraPosEnv.xyz, baseColor, max(saturate(roughness), 0.04f),
		saturate(metalness), emission, worldNormal,
		ambientTime.xyz, lighting.y, lighting.z & 1u, cameraPosEnv.w,
		srvs1.z, lighting.x);
}

float4 CasimirTextureSample(uint srvIndex, float2 uvCoord) {
	if (srvIndex == 0u) return float4(1.0f, 1.0f, 1.0f, 1.0f);
	Texture2D<float4> tex = ResourceDescriptorHeap[NonUniformResourceIndex(srvIndex)];
	return tex.SampleGrad(CasimirLinearSampler, uvCoord, gVgUvDx, gVgUvDy);
}
float4 CasimirTextureSampleLevel(uint srvIndex, float2 uvCoord, float level) {
	if (srvIndex == 0u) return float4(1.0f, 1.0f, 1.0f, 1.0f);
	Texture2D<float4> tex = ResourceDescriptorHeap[NonUniformResourceIndex(srvIndex)];
	return tex.SampleLevel(CasimirLinearSampler, uvCoord, level);
}
float4 CasimirTextureSampleGrad(uint srvIndex, float2 uvCoord, float2 dx, float2 dy) {
	if (srvIndex == 0u) return float4(1.0f, 1.0f, 1.0f, 1.0f);
	Texture2D<float4> tex = ResourceDescriptorHeap[NonUniformResourceIndex(srvIndex)];
	return tex.SampleGrad(CasimirLinearSampler, uvCoord, dx, dy);
}
float4 CasimirTextureLoad(uint srvIndex, uint2 coordinate, uint level) {
	Texture2D<float4> tex = ResourceDescriptorHeap[NonUniformResourceIndex(srvIndex)];
	return tex.Load(int3(coordinate, level));
}

uint VgVisBufIndex(uint2 px, uint viewportW) {
	uint tilesX = (viewportW + 7u) >> 3u;
	return (((px.y >> 3u) * tilesX + (px.x >> 3u)) << 6u) | ((px.y & 7u) << 3u) | (px.x & 7u);
}

float3 VgDecodeLocalPos(
	ByteAddressBuffer pageBuf, uint pageBase, uint pageFlags,
	uint posOffset, int3 gridBase, uint vertIdx, float4 quantOriginStep) {
	if ((pageFlags & 4u) != 0u) return asfloat(pageBuf.Load3(pageBase + posOffset + vertIdx * 12u));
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

void VgDecodeAttr(ByteAddressBuffer pageBuf, uint pageBase, uint attrOffset, uint vertIdx, out float3 n, out float2 uvCoord) {
	uint2 raw = pageBuf.Load2(pageBase + attrOffset + vertIdx * 8u);
	n = VgDecodeOctNormal(raw.x);
	uvCoord = float2(f16tof32(raw.y & 0xffffu), f16tof32(raw.y >> 16u));
}

float3 VgTransformNormal3(float4x4 m, float3 n) {
	float3 m0 = float3(m[0].x, m[0].y, m[0].z);
	float3 m1 = float3(m[1].x, m[1].y, m[1].z);
	float3 m2 = float3(m[2].x, m[2].y, m[2].z);
	float3 c0 = cross(m1, m2), c1 = cross(m2, m0), c2 = cross(m0, m1);
	float3 t = float3(dot(c0, n), dot(c1, n), dot(c2, n));
	if (dot(m0, c0) < 0.0f) t = -t;
	float len = length(t);
	return len > 1.0e-7f ? (t / len) : float3(0.0f, 1.0f, 0.0f);
}

void VgAnalyticBarycentrics(
	float4 c0, float4 c1, float4 c2, float2 pixelCenterNdc, float2 invViewport,
	out float3 lambda, out float3 dLambdaDx, out float3 dLambdaDy) {
	float3 invW = float3(
		1.0f / max(abs(c0.w), 1.0e-6f),
		1.0f / max(abs(c1.w), 1.0e-6f),
		1.0f / max(abs(c2.w), 1.0e-6f));
	float2 p0 = c0.xy * invW.x, p1 = c1.xy * invW.y, p2 = c2.xy * invW.z;
	float2 e1 = p1 - p0, e2 = p2 - p0;
	float det = e1.x * e2.y - e1.y * e2.x;
	float invDet = abs(det) > 1.0e-12f ? (1.0f / det) : 0.0f;
	float2 d = pixelCenterNdc - p0;
	float s1 = (d.x * e2.y - d.y * e2.x) * invDet;
	float s2 = (e1.x * d.y - e1.y * d.x) * invDet;
	float3 s = float3(1.0f - s1 - s2, s1, s2);
	float2 ds1 = float2(e2.y, -e2.x) * invDet;
	float2 ds2 = float2(-e1.y, e1.x) * invDet;
	float2 ds0 = -ds1 - ds2;
	float3 dsDx = float3(ds0.x, ds1.x, ds2.x) * (2.0f * invViewport.x);
	float3 dsDy = float3(ds0.y, ds1.y, ds2.y) * (-2.0f * invViewport.y);
	float3 sw = s * invW;
	float invDenom = 1.0f / max(sw.x + sw.y + sw.z, 1.0e-12f);
	lambda = sw * invDenom;
	dLambdaDx = (dsDx * invW - lambda * dot(dsDx, invW)) * invDenom;
	dLambdaDy = (dsDy * invW - lambda * dot(dsDy, invW)) * invDenom;
}
`;

/**
 * Generates the WPO Hardware Mesh Shader (ms_6_6) sharing VgEvalWpoOffset with Resolve.
 * @param {string} wpoFnHlsl - HLSL definition of VgEvalWpoOffset.
 * @returns {string} Complete SM 6.6 ms_6_6 shader source.
 */
export function buildWpoHwMeshHlsl( wpoFnHlsl ) {

	return `
${VG_COMMON_HLSL}
${wpoFnHlsl || VG_DEFAULT_WPO_FN_HLSL}

struct HwWpoVert {
	float4 position : SV_POSITION;
	float2 uv : TEXCOORD0;
};
struct HwWpoPrim {
	nointerpolation uint visClusterId : TEXCOORD1;
	nointerpolation uint triId : TEXCOORD2;
	nointerpolation uint matIdx : TEXCOORD3;
};

[outputtopology("triangle")]
[numthreads(128, 1, 1)]
void HwRasterWpoMS(
	uint3 groupId : SV_GroupID,
	uint tid : SV_GroupThreadID,
	out vertices HwWpoVert verts[64],
	out primitives HwWpoPrim prims[124],
	out indices uint3 tris[124]) {
	StructuredBuffer<uint> hwQueue = ResourceDescriptorHeap[NonUniformResourceIndex(buffers1.y)];
	StructuredBuffer<VgVisibleCluster> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(buffers0.z)];
	StructuredBuffer<VgActiveInstance> activeInsts = ResourceDescriptorHeap[NonUniformResourceIndex(hzbAndQueues.y)];

	uint visId = hwQueue[groupId.x];
	VgVisibleCluster vc = visibleClusters[visId];
	VgActiveInstance inst = activeInsts[vc.instanceId];

	uint chunkSrv = 0u, pageBase = 0u;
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
		float3 lp;
		if ((pageFlags & 4u) != 0u) {
			lp = asfloat(pageBuf.Load3(pageBase + posOffset + vIdx * 12u));
		} else {
			uint2 rawP = pageBuf.Load2(pageBase + posOffset + vIdx * 8u);
			int3 q = int3(rawP.x & 0xffffu, rawP.x >> 16u, rawP.y & 0xffffu);
			lp = inst.quantOriginStep.xyz + float3(gridBase + q) * inst.quantOriginStep.w;
		}
		uint2 rawA = pageBuf.Load2(pageBase + attrOffset + vIdx * 8u);
		int ox = (int(rawA.x << 16u)) >> 16;
		int oy = (int(rawA.x)) >> 16;
		float2 e = clamp(float2(ox, oy) * (1.0f / 32767.0f), -1.0f, 1.0f);
		float3 ln = float3(e.x, e.y, 1.0f - abs(e.x) - abs(e.y));
		if (ln.z < 0.0f) ln.xy = (1.0f - abs(ln.yx)) * float2(ln.x >= 0.0f ? 1.0f : -1.0f, ln.y >= 0.0f ? 1.0f : -1.0f);
		ln = normalize(ln);
		float2 uvCoord = float2(f16tof32(rawA.y & 0xffffu), f16tof32(rawA.y >> 16u));
		float elapsed = asfloat(hzbAndQueues.w);
		lp += VgEvalWpoOffset(lp, ln, uvCoord, elapsed, inst.localInstanceIdx);
		precise float4 wp = mul(inst.model, float4(lp, 1.0f));
		verts[tid].position = mul(viewProjRevZ, wp);
		verts[tid].uv = uvCoord;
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

}

/**
 * Packs live TSL/HLSL user uniform values into a byte buffer matching VisBufferHLSLNodeBuilder layout.
 * @param {import('./VisBufferHLSLNodeBuilder.d.ts').VisBufferUniformBinding[]} bindings - Uniform layout entries.
 * @param {number} bufferBytes - Target buffer byte length.
 * @param {((texture: unknown) => number) | null} [textureIndexer=null] - Bindless texture SRV resolver.
 * @returns {Uint8Array} Packed GPU upload bytes.
 */
export function packVisBufferUserUniforms( bindings, bufferBytes, textureIndexer = null ) {

	const bytes = new Uint8Array( bufferBytes );
	const dv = new DataView( bytes.buffer );
	for ( const b of bindings ) {

		const v = b.node?.value;
		if ( b.isResource ) {

			const idx = typeof v === 'number' ? Math.trunc( v )
				: ( v?.bindlessSrvIndex ?? ( typeof textureIndexer === 'function' ? textureIndexer( v ) : 0 ) );
			dv.setUint32( b.byteOffset, Math.max( 0, Math.trunc( Number( idx ) || 0 ) ), true );

		} else if ( b.type === 'float' ) {

			dv.setFloat32( b.byteOffset, Number( v ) || 0, true );

		} else if ( b.type === 'int' ) {

			dv.setInt32( b.byteOffset, Math.trunc( Number( v ) || 0 ), true );

		} else if ( b.type === 'uint' ) {

			dv.setUint32( b.byteOffset, Math.trunc( Number( v ) || 0 ) >>> 0, true );

		} else if ( b.type === 'bool' ) {

			dv.setUint32( b.byteOffset, v ? 1 : 0, true );

		} else if ( b.type === 'vec2' ) {

			dv.setFloat32( b.byteOffset, Number( v?.x ) || 0, true );
			dv.setFloat32( b.byteOffset + 4, Number( v?.y ) || 0, true );

		} else if ( b.type === 'vec3' || b.type === 'color' ) {

			dv.setFloat32( b.byteOffset, Number( v?.x ?? v?.r ) || 0, true );
			dv.setFloat32( b.byteOffset + 4, Number( v?.y ?? v?.g ) || 0, true );
			dv.setFloat32( b.byteOffset + 8, Number( v?.z ?? v?.b ) || 0, true );

		} else if ( b.type === 'vec4' ) {

			dv.setFloat32( b.byteOffset, Number( v?.x ) || 0, true );
			dv.setFloat32( b.byteOffset + 4, Number( v?.y ) || 0, true );
			dv.setFloat32( b.byteOffset + 8, Number( v?.z ) || 0, true );
			dv.setFloat32( b.byteOffset + 12, Number( v?.w ) || 0, true );

		} else if ( b.type === 'mat4' && v?.elements ) {

			for ( let i = 0; i < 16; i ++ ) dv.setFloat32( b.byteOffset + i * 4, Number( v.elements[ i ] ) || 0, true );

		}

	}

	return bytes;

}
