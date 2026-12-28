/**
 * Shared HLSL for ray generation, material lookup, Ray-Cone texture LOD, and surface evaluation.
 * @type {string}
 */
export const RAY_TRACING_COMMON_HLSL = `
#if !defined(CASIMIR_RT_WRAP_SAMPLER_DECLARED)
#define CASIMIR_RT_WRAP_SAMPLER_DECLARED 1
SamplerState CasimirLinearWrapSampler : register(s0);
#endif
struct RTSceneRecord {
  uint vertexSrv, indexSrv, vertexStride, indexOffsetBytes;
  uint vertexBase, positionOffset, normalSrv, normalBase;
  uint normalStride, uvSrv, uvBase, uvStride;
  uint packed, opaque, instanceMask, castShadow;
  uint baseMapIndex, emissiveMapIndex, alphaMapIndex, materialFlags;
  float4 baseColor;
  float4 emissiveOpacity;
  float4 surface;
  uint world[12];
  uint previousWorld[12];
  float motionScale;
  uint vertexStructStride, normalStructStride, uvStructStride;
};
struct RTPackedVertex {
  float4 position;
  float4 normal;
  float4 uv;
};
struct RTVgMaterialSlot {
  float4 baseColor;
  float4 emissiveAndCutoff;
  float4 pbrParams;
  uint4 texMaps0;
  uint4 texMaps1;
};
float3 RTReadFloat3(uint srv, uint structureStride, uint byteOffset) {
  if (structureStride == 12u) {
    StructuredBuffer<float3> values =
        ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
    return values[byteOffset / 12u];
  }
  if (structureStride == 16u) {
    StructuredBuffer<float4> values =
        ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
    return values[byteOffset / 16u].xyz;
  }
  ByteAddressBuffer bytes =
      ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
  return float3(asfloat(bytes.Load(byteOffset)),
      asfloat(bytes.Load(byteOffset + 4u)),
      asfloat(bytes.Load(byteOffset + 8u)));
}
float2 RTReadFloat2(uint srv, uint structureStride, uint byteOffset) {
  if (structureStride == 8u) {
    StructuredBuffer<float2> values =
        ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
    return values[byteOffset / 8u];
  }
  if (structureStride == 16u) {
    StructuredBuffer<float4> values =
        ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
    return values[byteOffset / 16u].xy;
  }
  ByteAddressBuffer bytes =
      ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
  return float2(asfloat(bytes.Load(byteOffset)),
      asfloat(bytes.Load(byteOffset + 4u)));
}
float3 RTTransformPoint(const uint matrixRows[12], float3 value) {
  return float3(
      dot(float3(asfloat(matrixRows[0]), asfloat(matrixRows[1]),
          asfloat(matrixRows[2])), value) + asfloat(matrixRows[3]),
      dot(float3(asfloat(matrixRows[4]), asfloat(matrixRows[5]),
          asfloat(matrixRows[6])), value) + asfloat(matrixRows[7]),
      dot(float3(asfloat(matrixRows[8]), asfloat(matrixRows[9]),
          asfloat(matrixRows[10])), value) + asfloat(matrixRows[11]));
}
float3 RTTransformNormal(const uint matrixRows[12], float3 value) {
  float3 row0 = float3(asfloat(matrixRows[0]), asfloat(matrixRows[1]),
      asfloat(matrixRows[2]));
  float3 row1 = float3(asfloat(matrixRows[4]), asfloat(matrixRows[5]),
      asfloat(matrixRows[6]));
  float3 row2 = float3(asfloat(matrixRows[8]), asfloat(matrixRows[9]),
      asfloat(matrixRows[10]));
  return normalize(float3(
      dot(cross(row1, row2), value),
      dot(cross(row2, row0), value),
      dot(cross(row0, row1), value)));
}
float RTComputeRayConeMip(
    float2 uv0, float2 uv1, float2 uv2,
    float3 wp0, float3 wp1, float3 wp2,
    float2 texDims, float coneWidth, float absNoD) {
  if (coneWidth <= 0.0f) return 0.0f;
  float ta = texDims.x * texDims.y * abs(
      (uv1.x - uv0.x) * (uv2.y - uv0.y) -
      (uv2.x - uv0.x) * (uv1.y - uv0.y));
  float pa = length(cross(wp1 - wp0, wp2 - wp0));
  if (pa <= 1.0e-10f || ta <= 1.0e-10f) return 0.0f;
  float baseLod = 0.5f * log2(ta / pa);
  float footprint = max(coneWidth, 1.0e-5f) / max(absNoD, 0.15f);
  return clamp(baseLod + log2(footprint), 0.0f, 12.0f);
}
RTSurface RTEvaluateSurfaceCone(
    StructuredBuffer<RTSceneRecord> table, uint instanceId,
    uint primitiveIndex, float2 bary, float coneWidth, float absNoD) {
  RTSurface outSurface = (RTSurface)0;
  outSurface.alphaTest = 2.0f;
  RTSceneRecord rec = table[instanceId];
  if (rec.indexSrv == 0u || rec.vertexSrv == 0u ||
      rec.vertexStride < 12u) return outSurface;
  uint i0, i1, i2;
  if (rec.packed != 0u) {
    StructuredBuffer<uint> indices =
        ResourceDescriptorHeap[NonUniformResourceIndex(rec.indexSrv)];
    uint at = (rec.indexOffsetBytes >> 2u) + primitiveIndex * 3u;
    i0 = indices[at]; i1 = indices[at + 1u]; i2 = indices[at + 2u];
  } else {
    ByteAddressBuffer indices =
        ResourceDescriptorHeap[NonUniformResourceIndex(rec.indexSrv)];
    uint at = rec.indexOffsetBytes + primitiveIndex * 12u;
    i0 = indices.Load(at); i1 = indices.Load(at + 4u);
    i2 = indices.Load(at + 8u);
  }
  float3 weights = float3(1.0f - bary.x - bary.y, bary.x, bary.y);
  uint ids[3] = {i0, i1, i2};
  float3 localPosition = float3(0.0f, 0.0f, 0.0f);
  float3 localNormal = float3(0.0f, 0.0f, 0.0f);
  float2 uv = float2(0.0f, 0.0f);
  float3 positions[3];
  float2 uvs[3] = {float2(0.0f, 0.0f), float2(0.0f, 0.0f), float2(0.0f, 0.0f)};
  float slotHint = 0.0f;
  if (rec.packed != 0u) {
    StructuredBuffer<RTPackedVertex> vertices =
        ResourceDescriptorHeap[NonUniformResourceIndex(rec.vertexSrv)];
    [unroll] for (uint i = 0u; i < 3u; ++i) {
      RTPackedVertex vertex = vertices[ids[i]];
      positions[i] = vertex.position.xyz;
      uvs[i] = vertex.uv.xy;
      if (i == 0u) slotHint = vertex.uv.z;
      localPosition += weights[i] * vertex.position.xyz;
      localNormal += weights[i] * vertex.normal.xyz;
      uv += weights[i] * vertex.uv.xy;
    }
  } else {
    uint vStructStride = rec.vertexStructStride & 0xffffu;
    uint nStructStride = rec.normalStructStride & 0xffffu;
    uint uStructStride = rec.uvStructStride & 0xffffu;
    [unroll] for (uint j = 0u; j < 3u; ++j) {
      uint vertexByte = rec.vertexBase + ids[j] * rec.vertexStride;
      positions[j] = RTReadFloat3(
          rec.vertexSrv, vStructStride,
          vertexByte + rec.positionOffset);
      localPosition += weights[j] * positions[j];
      if (rec.normalSrv != 0u) localNormal += weights[j] * RTReadFloat3(
          rec.normalSrv, nStructStride,
          rec.normalBase + ids[j] * rec.normalStride);
      if (rec.uvSrv != 0u) {
        uvs[j] = RTReadFloat2(
            rec.uvSrv, uStructStride,
            rec.uvBase + ids[j] * rec.uvStride);
        uv += weights[j] * uvs[j];
      }
    }
    if (rec.normalSrv == 0u) {
      float3 face = cross(positions[1] - positions[0],
          positions[2] - positions[0]);
      localNormal = dot(face, face) > 1.0e-12f ?
          normalize(face) : float3(0.0f, 0.0f, 1.0f);
    }
  }
  float3 wp0 = RTTransformPoint(rec.world, positions[0]);
  float3 wp1 = RTTransformPoint(rec.world, positions[1]);
  float3 wp2 = RTTransformPoint(rec.world, positions[2]);
  float3 worldNormal = RTTransformNormal(rec.world, localNormal);
  if (any(isnan(worldNormal)) || any(isinf(worldNormal))) {
    worldNormal = float3(0.0f, 1.0f, 0.0f);
  }

  float4 baseColor = rec.baseColor;
  float3 emissionRgb = rec.emissiveOpacity.rgb;
  float roughness = rec.surface.x;
  float metalness = rec.surface.y;
  float alphaTest = rec.surface.z;
  uint baseMapIdx = rec.baseMapIndex;
  uint emissiveMapIdx = rec.emissiveMapIndex;
  uint roughMapIdx = rec.vertexStructStride >> 16u;
  uint metalMapIdx = rec.normalStructStride >> 16u;
  bool packedMrGb = (rec.materialFlags & 2u) != 0u;

  if (rec.packed != 0u && (rec.materialFlags & 0x100u) != 0u && rec.normalSrv != 0u) {
    StructuredBuffer<RTVgMaterialSlot> multiMats =
        ResourceDescriptorHeap[NonUniformResourceIndex(rec.normalSrv)];
    uint slotCount = max(rec.normalStride, 1u);
    uint slotIdx = min((uint)max(slotHint + 0.5f, 0.0f), slotCount - 1u);
    RTVgMaterialSlot m = multiMats[rec.normalBase + slotIdx];
    baseColor = m.baseColor;
    emissionRgb = m.emissiveAndCutoff.rgb;
    alphaTest = m.emissiveAndCutoff.w;
    roughness = m.pbrParams.x;
    metalness = m.pbrParams.y;
    baseMapIdx = m.texMaps0.x;
    roughMapIdx = m.texMaps0.z;
    metalMapIdx = m.texMaps0.w;
    emissiveMapIdx = m.texMaps1.x;
    packedMrGb = (m.texMaps1.y & 4u) != 0u;
  }

  float2 uvFlip = float2(frac(uv.x), 1.0f - frac(uv.y));
  if (baseMapIdx != 0u) {
    Texture2D<float4> tex = ResourceDescriptorHeap[
        NonUniformResourceIndex(baseMapIdx)];
    uint width, height;
    tex.GetDimensions(width, height);
    float mip = RTComputeRayConeMip(uvs[0], uvs[1], uvs[2], wp0, wp1, wp2,
        float2(width, height), coneWidth, absNoD);
    baseColor *= tex.SampleLevel(CasimirLinearWrapSampler, uvFlip, mip);
  }
  if (emissiveMapIdx != 0u) {
    Texture2D<float4> map = ResourceDescriptorHeap[
        NonUniformResourceIndex(emissiveMapIdx)];
    uint ew, eh;
    map.GetDimensions(ew, eh);
    float mip = RTComputeRayConeMip(uvs[0], uvs[1], uvs[2], wp0, wp1, wp2,
        float2(ew, eh), coneWidth, absNoD);
    emissionRgb *= map.SampleLevel(CasimirLinearWrapSampler, uvFlip, mip).rgb;
  }
  if (roughMapIdx != 0u) {
    Texture2D<float4> rTex = ResourceDescriptorHeap[
        NonUniformResourceIndex(roughMapIdx)];
    uint rw, rh;
    rTex.GetDimensions(rw, rh);
    float mip = RTComputeRayConeMip(uvs[0], uvs[1], uvs[2], wp0, wp1, wp2,
        float2(rw, rh), coneWidth, absNoD);
    float4 rSample = rTex.SampleLevel(CasimirLinearWrapSampler, uvFlip, mip);
    roughness *= packedMrGb ? rSample.g : rSample.r;
  }
  if (metalMapIdx != 0u) {
    Texture2D<float4> mTex = ResourceDescriptorHeap[
        NonUniformResourceIndex(metalMapIdx)];
    uint mw, mh;
    mTex.GetDimensions(mw, mh);
    float mip = RTComputeRayConeMip(uvs[0], uvs[1], uvs[2], wp0, wp1, wp2,
        float2(mw, mh), coneWidth, absNoD);
    float4 mSample = mTex.SampleLevel(CasimirLinearWrapSampler, uvFlip, mip);
    metalness *= packedMrGb ? mSample.b : mSample.r;
  }

  outSurface.position = RTTransformPoint(rec.world, localPosition);
  outSurface.previousPosition =
      RTTransformPoint(rec.previousWorld, localPosition);
  outSurface.normal = worldNormal;
  outSurface.uv = uv;
  outSurface.baseColor = baseColor.rgb;
  outSurface.alpha = baseColor.a;
  outSurface.emission = emissionRgb;
  outSurface.roughness = clamp(roughness, 0.04f, 1.0f);
  outSurface.metalness = saturate(metalness);
  outSurface.alphaTest = alphaTest;
  outSurface.instanceId = instanceId;
  return outSurface;
}
RTSurface RTEvaluateSurface(
    StructuredBuffer<RTSceneRecord> table, uint instanceId,
    uint primitiveIndex, float2 bary) {
  return RTEvaluateSurfaceCone(table, instanceId, primitiveIndex, bary, 0.0f, 1.0f);
}
bool RTAcceptHit(StructuredBuffer<RTSceneRecord> table, uint instanceId,
                 uint primitiveIndex, float2 bary) {
  RTSurface surface = RTEvaluateSurface(table, instanceId, primitiveIndex, bary);
  return surface.alpha >= surface.alphaTest;
}
`;

/**
 * HLSL surface record shared by ray-tracing passes.
 * @type {string}
 */
export const RT_SURFACE_STRUCT = `
struct RTSurface {
  float3 position;
  uint instanceId;
  float3 normal;
  float alpha;
  float2 uv;
  float2 pad;
  float3 baseColor;
  float roughness;
  float3 emission;
  float metalness;
  float alphaTest;
  float pad2;
  float3 previousPosition;
  float pad3;
};
`;
