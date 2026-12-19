/**
 * Shared HLSL for ray generation, material lookup, and surface evaluation.
 * @type {string}
 */
export const RAY_TRACING_COMMON_HLSL = `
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
RTSurface RTEvaluateSurface(
    StructuredBuffer<RTSceneRecord> table, uint instanceId,
    uint primitiveIndex, float2 bary) {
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
  if (rec.packed != 0u) {
    StructuredBuffer<RTPackedVertex> vertices =
        ResourceDescriptorHeap[NonUniformResourceIndex(rec.vertexSrv)];
    [unroll] for (uint i = 0u; i < 3u; ++i) {
      RTPackedVertex vertex = vertices[ids[i]];
      localPosition += weights[i] * vertex.position.xyz;
      localNormal += weights[i] * vertex.normal.xyz;
      uv += weights[i] * vertex.uv.xy;
    }
  } else {
    float3 positions[3];
    [unroll] for (uint j = 0u; j < 3u; ++j) {
      uint vertexByte = rec.vertexBase + ids[j] * rec.vertexStride;
      positions[j] = RTReadFloat3(
          rec.vertexSrv, rec.vertexStructStride,
          vertexByte + rec.positionOffset);
      localPosition += weights[j] * positions[j];
      if (rec.normalSrv != 0u) localNormal += weights[j] * RTReadFloat3(
          rec.normalSrv, rec.normalStructStride,
          rec.normalBase + ids[j] * rec.normalStride);
      if (rec.uvSrv != 0u) uv += weights[j] * RTReadFloat2(
          rec.uvSrv, rec.uvStructStride,
          rec.uvBase + ids[j] * rec.uvStride);
    }
    if (rec.normalSrv == 0u) {
      float3 face = cross(positions[1] - positions[0],
          positions[2] - positions[0]);
      localNormal = dot(face, face) > 1.0e-12f ?
          normalize(face) : float3(0.0f, 0.0f, 1.0f);
    }
  }
  float3 worldNormal = RTTransformNormal(rec.world, localNormal);
  if (any(isnan(worldNormal)) || any(isinf(worldNormal))) {
    worldNormal = float3(0.0f, 1.0f, 0.0f);
  }
  float4 baseColor = rec.baseColor;
  float2 wrappedUv = frac(uv);
  if (rec.baseMapIndex != 0u) {
    Texture2D<float4> tex = ResourceDescriptorHeap[
        NonUniformResourceIndex(rec.baseMapIndex)];
    uint width, height;
    tex.GetDimensions(width, height);
    baseColor *= tex.Load(int3(clamp(int2(wrappedUv * float2(width, height)),
        0, int2(width - 1u, height - 1u)), 0));
  }
  float4 emission = float4(rec.emissiveOpacity.rgb, 1.0f);
  if (rec.emissiveMapIndex != 0u) {
    Texture2D<float4> map = ResourceDescriptorHeap[
        NonUniformResourceIndex(rec.emissiveMapIndex)];
    uint ew, eh;
    map.GetDimensions(ew, eh);
    emission.rgb *= map.Load(int3(clamp(int2(wrappedUv * float2(ew, eh)),
        0, int2(ew - 1u, eh - 1u)), 0)).rgb;
  }
  outSurface.position = RTTransformPoint(rec.world, localPosition);
  outSurface.previousPosition =
      RTTransformPoint(rec.previousWorld, localPosition);
  outSurface.normal = worldNormal;
  outSurface.uv = uv;
  outSurface.baseColor = baseColor.rgb;
  outSurface.alpha = baseColor.a;
  outSurface.emission = emission.rgb;
  outSurface.roughness = rec.surface.x;
  outSurface.metalness = rec.surface.y;
  outSurface.alphaTest = rec.surface.z;
  outSurface.instanceId = instanceId;
  return outSurface;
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
