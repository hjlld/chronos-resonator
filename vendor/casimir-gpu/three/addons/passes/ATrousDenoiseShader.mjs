/**
 * HLSL source for copying a frame before denoised composition.
 * @type {string}
 */
export const ATROUS_COPY_SHADER = `
cbuffer Copy : register(b0) { uint4 p; };
[numthreads(8,8,1)] void CopyMain(uint3 id : SV_DispatchThreadID) {
  if (id.x >= p.z || id.y >= p.w) return;
  Texture2D<float4> source = ResourceDescriptorHeap[p.x];
  RWTexture2D<float4> target = ResourceDescriptorHeap[p.y];
  target[id.xy] = source.Load(int3(id.xy, 0));
}`;

/**
 * HLSL helpers for protecting HDR emission from physical shadow and AO composition.
 * @type {string}
 */
export const ATROUS_PROTECTION_SHADER = `
float ATrousEmissiveProtection(float peak) {
  return smoothstep(1.0f, 2.5f, peak);
}
float ATrousShadowFactor(float shadow, float protectEmissive) {
  return lerp(lerp(0.10f, 1.0f, shadow), 1.0f, protectEmissive);
}
float ATrousAoFactor(float ao, float protectEmissive) {
  return lerp(lerp(0.25f, 1.0f, ao), 1.0f, protectEmissive);
}`;

/**
 * HLSL source for composing denoised ray-traced signals.
 * @type {string}
 */
export const ATROUS_COMPOSE_SHADER = `
SamplerState CasimirLinearClampSampler : register(s1);
cbuffer Compose : register(b0) {
  uint4 p; uint4 q; uint4 r; float4 camera;
  float4x4 invViewProj;
};
float4 Load4(uint index, int2 pixel) {
  if (index == 0u) return float4(0,0,0,0);
  Texture2D<float4> texture = ResourceDescriptorHeap[index];
  return texture.Load(int3(pixel, 0));
}
float4 Sample4(uint index, float2 uv) {
  if (index == 0u) return float4(0,0,0,0);
  Texture2D<float4> texture = ResourceDescriptorHeap[index];
  return texture.SampleLevel(CasimirLinearClampSampler, uv, 0);
}
float Load1(uint index, int2 pixel) {
  if (index == 0u) return 0.0f;
  Texture2D<float> texture = ResourceDescriptorHeap[index];
  return texture.Load(int3(pixel, 0));
}
${ATROUS_PROTECTION_SHADER}
[numthreads(8,8,1)] void ComposeMain(uint3 id : SV_DispatchThreadID) {
  if (id.x >= r.x || id.y >= r.y) return;
  int2 pixel = int2(id.xy);
  float2 uv = (float2(id.xy) + 0.5f) / float2(r.x, r.y);
  float4 base = Load4(p.x, pixel);
  float depth = Load1(p.y, pixel);
  float4 normalRoughness = Load4(p.z, pixel);
  RWTexture2D<float4> target = ResourceDescriptorHeap[p.w];
  bool isRevZ = cameraPosition.w > 0.5f;
  if (isRevZ ? (depth <= 1.0e-5f) : (depth >= 0.999999f)) { target[id.xy] = base; return; }
  float4 nr = normalRoughness;
  float4 am = Load4(q.x, pixel);
  float3 normal = normalize(nr.xyz * 2.0f - 1.0f);
  float roughness = saturate(nr.a);
  float3 albedo = am.rgb;
  float metalness = saturate(am.a);
  float shadow = q.y != 0u ? saturate(Sample4(q.y, uv).x) : 1.0f;
  float ao = q.z != 0u ? saturate(Sample4(q.z, uv).x) : 1.0f;
  float3 di = Sample4(q.w, uv).rgb;
  float3 gi = Sample4(r.z, uv).rgb;
  float3 reflection = Sample4(r.w, uv).rgb;
  float peak = max(base.r, max(base.g, base.b));
  float protectEmissive = ATrousEmissiveProtection(peak);
  float shadowFactor = ATrousShadowFactor(shadow, protectEmissive);
  float aoFactor = ATrousAoFactor(ao, protectEmissive);
  float3 direct = q.w != 0u
      ? di + base.rgb * 0.15f
      : base.rgb * (q.y != 0u ? shadowFactor : 1.0f);
  if (q.w != 0u && q.y != 0u) {
    direct *= shadowFactor;
  }
  direct *= aoFactor;
  float3 color = direct + gi * albedo * (1.0f - metalness) *
      lerp(0.5f, 1.0f, ao);
  if (r.w != 0u) {
    float4 world = mul(invViewProj, float4(uv.x * 2.0f - 1.0f,
        1.0f - uv.y * 2.0f, depth, 1.0f));
    float3 view = normalize(camera.xyz - world.xyz / world.w);
    float NoV = saturate(dot(normal, view));
    float3 F0 = lerp(float3(0.04f,0.04f,0.04f), albedo, metalness);
    float3 F = F0 + (1.0f - F0) * pow(1.0f - NoV, 5.0f);
    color += reflection * F * saturate(1.0f - roughness);
  }
  if (any(isnan(color)) || any(isinf(color))) color = 0.0f;
  target[id.xy] = float4(color, 1.0f);
}`;
