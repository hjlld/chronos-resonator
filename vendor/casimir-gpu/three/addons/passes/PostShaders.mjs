import { POST_PRELUDE } from './PostPassBase.mjs';

/**
 * HLSL source for spatial FXAA.
 * @type {string}
 */
export const FXAA_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  if (any(id.xy >= ScreenSize)) return;
  int2 p = int2(id.xy);
  float3 m = PostLoad(p).rgb;
  float lM = Luma(m), lN = Luma(PostLoad(p + int2(0,-1)).rgb);
  float lS = Luma(PostLoad(p + int2(0,1)).rgb), lW = Luma(PostLoad(p + int2(-1,0)).rgb);
  float lE = Luma(PostLoad(p + int2(1,0)).rgb);
  float local = min(lM, min(min(lN,lS), min(lW,lE)));
  float high = max(lM, max(max(lN,lS), max(lW,lE)));
  float contrast = max(asfloat(gParams[4].x), 0.0);
  float relative = max(asfloat(gParams[4].y), 0.0);
  float blend = 0.0;
  if (high - local > max(contrast, high * relative)) {
    float horizontal = abs(lN + lS - 2.0 * lM) + abs(PostLoad(p + int2(1,-1)).g + PostLoad(p + int2(-1,1)).g);
    float vertical = abs(lW + lE - 2.0 * lM) + abs(PostLoad(p + int2(-1,-1)).g + PostLoad(p + int2(1,1)).g);
    float3 cross = horizontal < vertical
      ? (PostLoad(p + int2(-1,0)).rgb + PostLoad(p + int2(1,0)).rgb + m * 2.0) * 0.25
      : (PostLoad(p + int2(0,-1)).rgb + PostLoad(p + int2(0,1)).rgb + m * 2.0) * 0.25;
    blend = saturate(asfloat(gParams[4].z)) * (1.0 - saturate((high - local) /
      max(asfloat(gParams[4].w), 1.0e-5)));
    m = lerp(m, cross, blend);
  }
  OutputTexture[id.xy] = float4(max(m, 0.0), 1.0);
}`;

/**
 * HLSL source for temporal antialiasing.
 * @type {string}
 */
export const TAA_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
float3 ToYCoCg(float3 c) {
  return float3(dot(c, float3(0.25, 0.5, 0.25)), dot(c, float3(0.5, 0, -0.5)), dot(c, float3(-0.25, 0.5, -0.25)));
}
float3 FromYCoCg(float3 c) { return float3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  Texture2D<float2> MotionTexture = ResourceDescriptorHeap[gParams[1].z];
  Texture2D<float> DepthTexture = ResourceDescriptorHeap[gParams[1].w];
  Texture2D<float4> HistoryTexture = ResourceDescriptorHeap[gParams[2].x];
  RWTexture2D<float4> HistoryOut = ResourceDescriptorHeap[gParams[2].y];
  if (any(id.xy >= ScreenSize)) return;
  int2 p = int2(id.xy);
  float3 current = min(PostLoad(p).rgb, 16.0);
  float2 motion = MotionTexture.Load(int3(p, 0));
  float depth = DepthTexture.Load(int3(p, 0));
  int2 hp = clamp(int2(round(float2(p) + motion * float2(ScreenSize))), int2(0,0), int2(ScreenSize)-1);
  float3 history = HistoryTexture.Load(int3(hp,0)).rgb;
  float3 lo = float3(1e9,1e9,1e9), hi = float3(-1e9,-1e9,-1e9);
  float3 c0 = ToYCoCg(current);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    float3 q = ToYCoCg(PostLoad(p + int2(x,y)).rgb);
    lo = min(lo, q); hi = max(hi, q);
  }
  float3 hc = ToYCoCg(history);
  float3 mean = (lo + hi) * 0.5, ext = max((hi - lo) * 0.5, 1.0e-5);
  hc = mean + clamp(hc - mean, -ext, ext);
  history = FromYCoCg(hc);
  float resetCurrent = asfloat(gParams[4].x) > 0.5 ? 1.0 : 0.0;
  float blend = max(asfloat(gParams[4].y), 0.0);
  bool isRevZ = gParams[4].w != 0u;
  float nearReset = isRevZ ? saturate((depth - 0.9999) * 1000.0) : saturate((0.0001 - depth) * 1000.0);
  blend = saturate(blend + saturate(length(motion) * asfloat(gParams[4].z)) +
    resetCurrent + nearReset);
  float3 result = lerp(history, current, blend);
  OutputTexture[id.xy] = float4(result, 1.0);
  HistoryOut[id.xy] = float4(result, 1.0);
}`;

/**
 * HLSL source for histogram-based exposure adaptation.
 * @type {string}
 */
export const AUTO_EXPOSURE_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
groupshared uint sHistogram[256];
groupshared float sLog[256];
[numthreads(16,16,1)] void CSMain(uint3 id : SV_DispatchThreadID, uint gid : SV_GroupIndex) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWStructuredBuffer<uint> Histogram = ResourceDescriptorHeap[gParams[2].x];
  sHistogram[gid] = 0;
  if (gid < 256) sLog[gid] = 0.0;
  GroupMemoryBarrierWithGroupSync();
  if (all(id.xy < ScreenSize)) {
    float lum = max(Luma(max(InputTexture.Load(int3(id.xy,0)).rgb, 0.0)), 1.0e-5);
    float logLum = log2(lum);
    float minLog = asfloat(gParams[4].x), maxLog = asfloat(gParams[4].y);
    uint bin = min(255u, (uint)(saturate((logLum - minLog) / max(maxLog - minLog, 1.0e-5)) * 255.0));
    InterlockedAdd(sHistogram[bin], 1u);
    sLog[gid] = logLum;
  }
  GroupMemoryBarrierWithGroupSync();
  if (gid < 256) InterlockedAdd(Histogram[gid], sHistogram[gid]);
}
[numthreads(1,1,1)] void ClearHistogram(uint3 id : SV_DispatchThreadID) {
  RWStructuredBuffer<uint> Histogram = ResourceDescriptorHeap[gParams[2].x];
  for (uint i=0;i<256;i++) Histogram[i]=0u;
}
[numthreads(1,1,1)] void FinalizeExposure(uint3 id : SV_DispatchThreadID) {
  RWStructuredBuffer<uint> Histogram = ResourceDescriptorHeap[gParams[2].x];
  StructuredBuffer<float> PreviousExposure = ResourceDescriptorHeap[gParams[2].y];
  RWStructuredBuffer<float> CurrentExposure = ResourceDescriptorHeap[gParams[2].z];
  float sumLum = 0.0, sumWeight = 0.0;
  float minLog = asfloat(gParams[4].x), maxLog = asfloat(gParams[4].y);
  for (uint bin = 0; bin < 256; bin++) {
    float lum = exp2(lerp(minLog, maxLog, (float(bin) + 0.5) / 256.0));
    float weight = float(Histogram[bin]);
    sumLum += lum * weight; sumWeight += weight;
  }
  float avg = sumLum / max(sumWeight, 1.0);
  float target = asfloat(gParams[4].w) / max(avg, 1.0e-5);
  target = clamp(target, asfloat(gParams[5].x), asfloat(gParams[5].y));
  float previous = PreviousExposure[0];
  float rate = 1.0 - exp(-max(asfloat(gParams[5].z), 0.0));
  float exposure = lerp(previous > 0.0 ? previous : target, target, rate);
  CurrentExposure[0] = exposure;
}
[numthreads(8,8,1)] void ApplyExposure(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  StructuredBuffer<float> ExposureBuffer = ResourceDescriptorHeap[gParams[2].z];
  if (any(id.xy >= ScreenSize)) return;
  OutputTexture[id.xy] = float4(InputTexture.Load(int3(id.xy,0)).rgb * ExposureBuffer[0], 1.0);
}`;

/**
 * HLSL source for Jimenez / CoD hardware-bilinear bloom downsampling with optional Karis prefilter.
 * @type {string}
 */
export const DOWNSAMPLE_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
float3 BloomPrefilter(float3 c, float threshold, float softKnee) {
  float peak = max(c.r, max(c.g, c.b));
  float perceptualLuma = max(Luma(c), peak * 0.6f);
  float knee = clamp(perceptualLuma - threshold + softKnee, 0.0f, 2.0f * softKnee);
  float soft = knee * knee / max(4.0f * softKnee, 1.0e-5f);
  float response = max(soft, perceptualLuma - threshold);
  return c * (response / max(perceptualLuma, 1.0e-4f));
}
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  if (any(id.xy >= ScreenSize)) return;
  uint inW = 1u, inH = 1u;
  ResolvedInputTexture.GetDimensions(inW, inH);
  float2 texel = 1.0f / float2(max(inW, 1u), max(inH, 1u));
  float2 uv = (float2(id.xy) + 0.5f) / float2(ScreenSize);
  float threshold = asfloat(gParams[4].x);
  float softKnee = max(asfloat(gParams[4].y), 1.0e-5f);
  float3 c0 = SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv, 0).rgb);
  float3 c1 = SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + float2(-texel.x, -texel.y), 0).rgb);
  float3 c2 = SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + float2( texel.x, -texel.y), 0).rgb);
  float3 c3 = SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + float2(-texel.x,  texel.y), 0).rgb);
  float3 c4 = SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + float2( texel.x,  texel.y), 0).rgb);
  float3 outColor;
  if (threshold > 0.0f) {
    // Karis-weighted 5-tap bilinear prefilter prevents single-pixel firefly aliasing.
    c0 = BloomPrefilter(c0, threshold, softKnee);
    c1 = BloomPrefilter(c1, threshold, softKnee);
    c2 = BloomPrefilter(c2, threshold, softKnee);
    c3 = BloomPrefilter(c3, threshold, softKnee);
    c4 = BloomPrefilter(c4, threshold, softKnee);
    float w0 = 0.5f / (1.0f + Luma(c0));
    float w1 = 0.125f / (1.0f + Luma(c1));
    float w2 = 0.125f / (1.0f + Luma(c2));
    float w3 = 0.125f / (1.0f + Luma(c3));
    float w4 = 0.125f / (1.0f + Luma(c4));
    outColor = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3 + c4 * w4) / max(w0 + w1 + w2 + w3 + w4, 1.0e-5f);
  } else {
    outColor = c0 * 0.5f + (c1 + c2 + c3 + c4) * 0.125f;
  }
  OutputTexture[id.xy] = float4(SanitizeHdr3(outColor), 1.0f);
}`;

/**
 * HLSL source for the separable bloom prefilter blur (kept for compatibility).
 * @type {string}
 */
export const SEPARABLE_BLUR_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  if (any(id.xy >= ScreenSize)) return;
  float2 texel = 1.0f / float2(max(ScreenSize.x, 1u), max(ScreenSize.y, 1u));
  float2 dir = float2(asfloat(gParams[4].x), asfloat(gParams[4].y)) * texel;
  float2 uv = (float2(id.xy) + 0.5f) / float2(ScreenSize);
  float3 c = SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv, 0).rgb) * 0.375f;
  c += SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + dir * 1.2f, 0).rgb) * 0.3125f;
  c += SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv - dir * 1.2f, 0).rgb) * 0.3125f;
  OutputTexture[id.xy] = float4(SanitizeHdr3(c), 1.0f);
}`;

/**
 * HLSL source for 4-tap hardware-bilinear tent bloom upsampling.
 * @type {string}
 */
export const UPSAMPLE_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  Texture2D<float4> AccumTexture = ResourceDescriptorHeap[gParams[2].x];
  if (any(id.xy >= ScreenSize)) return;
  float radius = max(asfloat(gParams[4].x), 0.5f);
  float2 lowerTexel = 1.0f / float2(max(gParams[2].z, 1u), max(gParams[2].w, 1u));
  float2 d = lowerTexel * (0.5f * radius);
  float2 uv = (float2(id.xy) + 0.5f) / float2(ScreenSize);
  float3 tent =
    SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + float2(-d.x, -d.y), 0).rgb) +
    SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + float2( d.x, -d.y), 0).rgb) +
    SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + float2(-d.x,  d.y), 0).rgb) +
    SanitizeHdr3(ResolvedInputTexture.SampleLevel(CasimirLinearClampSampler, uv + float2( d.x,  d.y), 0).rgb);
  float3 previousHighResMip = SanitizeHdr3(AccumTexture.Load(int3(id.xy, 0)).rgb);
  OutputTexture[id.xy] = float4(SanitizeHdr3(previousHighResMip +
    (tent * 0.25f) * max(asfloat(gParams[4].y), 0.0f)), 1.0f);
}`;

/**
 * HLSL source for combining bloom with scene color.
 * @type {string}
 */
export const BLOOM_COMBINE_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  Texture2D<float4> EffectTexture = ResourceDescriptorHeap[gParams[1].z];
  if (any(id.xy >= ScreenSize)) return;
  float3 source = SanitizeHdr3(PostLoad(int2(id.xy)).rgb);
  float2 uv = (float2(id.xy) + 0.5) / float2(ScreenSize);
  float3 glow = SanitizeHdr3(EffectTexture.SampleLevel(CasimirLinearClampSampler, uv, 0).rgb);
  OutputTexture[id.xy] = float4(SanitizeHdr3(source +
    glow * max(asfloat(gParams[4].x),0.0)), 1.0);
}`;

/**
 * HLSL source for Stage 1 of Half-Res Tile Max-CoC Depth of Field:
 * Downsamples scene color + computes signed CoC + reduces 8x8 tile max |CoC| in groupshared memory.
 * @type {string}
 */
export const DOF_PREFILTER_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
groupshared float sMaxCoc[64];
float ComputeSignedCoc(float d, float focus, float focal, float fstop, float maxBlur, float nearP, float farP, float fullH, bool isRevZ) {
  float linearZ = isRevZ
    ? ((d <= 1.0e-6f) ? farP : (nearP * farP) / max(nearP + d * (farP - nearP), 1.0e-5f))
    : ((d >= 0.999999f) ? farP : (nearP * farP) / max(farP - d * (farP - nearP), 1.0e-5f));
  float raw = ((linearZ - focus) / max(linearZ, 1.0e-3f)) *
    ((focal * focal) / max(fstop * max(focus - focal, 1.0e-3f), 1.0e-5f)) *
    (fullH / 0.024f);
  float mag = clamp(max(0.0f, abs(raw) - 0.5f), 0.0f, maxBlur);
  return raw < 0.0f ? -mag : mag;
}
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID, uint3 gtid : SV_GroupThreadID, uint3 gid : SV_GroupID, uint gindex : SV_GroupIndex) {
  uint2 halfSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ColorTex = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> HalfOut = ResourceDescriptorHeap[gParams[0].y];
  Texture2D<float> SceneDepth = ResourceDescriptorHeap[gParams[1].z];
  RWTexture2D<float> TileMaxOut = ResourceDescriptorHeap[gParams[1].w];
  float localAbsCoc = 0.0f;
  if (all(id.xy < halfSize)) {
    uint fullW = max(gParams[2].x, 1u), fullH = max(gParams[2].y, 1u);
    float2 uv = (float2(id.xy) + 0.5f) / float2(halfSize);
    float3 col = SanitizeHdr3(ColorTex.SampleLevel(CasimirLinearClampSampler, uv, 0).rgb);
    uint depthW = 1u, depthH = 1u;
    SceneDepth.GetDimensions(depthW, depthH);
    int2 dBase = clamp(int2(uv * float2(depthW, depthH)), int2(0, 0), int2(int(depthW) - 1, int(depthH) - 1));
    int2 dMax = int2(int(depthW) - 1, int(depthH) - 1);
    float d0 = SceneDepth.Load(int3(dBase, 0));
    float d1 = SceneDepth.Load(int3(min(dBase + int2(1, 0), dMax), 0));
    float d2 = SceneDepth.Load(int3(min(dBase + int2(0, 1), dMax), 0));
    float d3 = SceneDepth.Load(int3(min(dBase + int2(1, 1), dMax), 0));
    float focus = asfloat(gParams[4].x), focal = asfloat(gParams[4].y);
    float fstop = max(asfloat(gParams[4].z), 0.1f), maxBlur = max(asfloat(gParams[4].w), 0.0f);
    float nearP = max(asfloat(gParams[5].x), 1.0e-5f), farP = max(asfloat(gParams[5].y), nearP + 1.0e-5f);
    bool isRevZ = gParams[5].z != 0u;
    float c0 = ComputeSignedCoc(d0, focus, focal, fstop, maxBlur, nearP, farP, float(fullH), isRevZ);
    float c1 = ComputeSignedCoc(d1, focus, focal, fstop, maxBlur, nearP, farP, float(fullH), isRevZ);
    float c2 = ComputeSignedCoc(d2, focus, focal, fstop, maxBlur, nearP, farP, float(fullH), isRevZ);
    float c3 = ComputeSignedCoc(d3, focus, focal, fstop, maxBlur, nearP, farP, float(fullH), isRevZ);
    float coc = c0;
    if (abs(c1) > abs(coc)) coc = c1;
    if (abs(c2) > abs(coc)) coc = c2;
    if (abs(c3) > abs(coc)) coc = c3;
    localAbsCoc = abs(coc);
    HalfOut[id.xy] = float4(col, coc);
  }
  sMaxCoc[gindex] = localAbsCoc;
  GroupMemoryBarrierWithGroupSync();
  if (gindex < 32u) sMaxCoc[gindex] = max(sMaxCoc[gindex], sMaxCoc[gindex + 32u]);
  GroupMemoryBarrierWithGroupSync();
  if (gindex < 16u) sMaxCoc[gindex] = max(sMaxCoc[gindex], sMaxCoc[gindex + 16u]);
  GroupMemoryBarrierWithGroupSync();
  if (gindex < 8u)  sMaxCoc[gindex] = max(sMaxCoc[gindex], sMaxCoc[gindex + 8u]);
  GroupMemoryBarrierWithGroupSync();
  if (gindex < 4u)  sMaxCoc[gindex] = max(sMaxCoc[gindex], sMaxCoc[gindex + 4u]);
  GroupMemoryBarrierWithGroupSync();
  if (gindex < 2u)  sMaxCoc[gindex] = max(sMaxCoc[gindex], sMaxCoc[gindex + 2u]);
  GroupMemoryBarrierWithGroupSync();
  if (gindex == 0u) {
    TileMaxOut[gid.xy] = max(sMaxCoc[0], sMaxCoc[1]);
  }
}`;

/**
 * HLSL source for Stage 2 of Half-Res Tile Max-CoC Depth of Field:
 * Tile-rejected 16-tap precomputed Vogel-disk bilinear Bokeh (zero trig in loop, zero work on sharp tiles).
 * @type {string}
 */
export const DOF_BOKEH_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
static const float2 kDisk16[16] = {
  float2( 0.176777f,  0.000000f), float2(-0.225929f,  0.207139f),
  float2( 0.032989f, -0.394115f), float2( 0.320892f,  0.340147f),
  float2(-0.527077f, -0.056776f), float2( 0.434292f, -0.393215f),
  float2(-0.088267f,  0.631196f), float2(-0.371217f, -0.575267f),
  float2( 0.720605f,  0.146288f), float2(-0.692978f,  0.354746f),
  float2( 0.303702f, -0.761613f), float2( 0.273832f,  0.802719f),
  float2(-0.779657f, -0.422792f), float2( 0.892056f, -0.256241f),
  float2(-0.562564f,  0.769594f), float2(-0.085328f, -0.980614f)
};
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID, uint3 gid : SV_GroupID) {
  uint2 halfSize = uint2(gParams[0].z, gParams[0].w);
  if (any(id.xy >= halfSize)) return;
  Texture2D<float4> HalfIn = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> BokehOut = ResourceDescriptorHeap[gParams[0].y];
  Texture2D<float> TileMax = ResourceDescriptorHeap[gParams[1].z];
  uint tileW = 1u, tileH = 1u;
  TileMax.GetDimensions(tileW, tileH);
  int2 tMax = int2(int(tileW) - 1, int(tileH) - 1);
  int2 tc = int2(gid.xy);
  float maxTileCoc = 0.0f;
  [unroll] for (int ty = -1; ty <= 1; ty++) {
    [unroll] for (int tx = -1; tx <= 1; tx++) {
      maxTileCoc = max(maxTileCoc, TileMax.Load(int3(clamp(tc + int2(tx, ty), int2(0, 0), tMax), 0)));
    }
  }
  float4 center = HalfIn.Load(int3(id.xy, 0));
  float centerCoc = center.a;
  float absCenterCoc = abs(centerCoc);
  if (maxTileCoc <= 0.25f) {
    BokehOut[id.xy] = float4(center.rgb, absCenterCoc);
    return;
  }
  float blurRadius = max(absCenterCoc, maxTileCoc * 0.5f) * 0.5f; // half-res texel radius
  float2 uv = (float2(id.xy) + 0.5f) / float2(halfSize);
  float2 invHalf = 1.0f / float2(halfSize);
  float angle = IgnNoise(float2(id.xy)) * 6.28318530718f;
  float ca = cos(angle), sa = sin(angle);
  float3 sum = center.rgb;
  float totalW = 1.0f;
  float outCoc = absCenterCoc;
  [unroll] for (int i = 0; i < 16; i++) {
    float2 d = kDisk16[i];
    float2 rot = float2(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
    float2 suv = uv + rot * blurRadius * invHalf;
    float4 s = HalfIn.SampleLevel(CasimirLinearClampSampler, suv, 0);
    float sAbsCoc = abs(s.a);
    // Prevent sharp foreground from bleeding background, while allowing foreground bokeh spill.
    float fgGuard = (s.a < centerCoc) ? saturate((sAbsCoc + 0.5f) / max(absCenterCoc, 1.0f)) : 1.0f;
    float radiusCoverage = saturate((sAbsCoc * 0.5f) / max(length(rot * blurRadius), 0.25f));
    float w = fgGuard * max(radiusCoverage, 0.08f);
    sum += s.rgb * w;
    totalW += w;
    if (s.a < 0.0f) outCoc = max(outCoc, sAbsCoc * 0.5f);
  }
  BokehOut[id.xy] = float4(sum / max(totalW, 1.0e-4f), outCoc);
}`;

/**
 * HLSL source for Stage 3 of Half-Res Depth of Field: full-res bilinear composite.
 * @type {string}
 */
export const DOF_COMPOSITE_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  Texture2D<float4> BokehTexture = ResourceDescriptorHeap[gParams[1].z];
  if (any(id.xy >= ScreenSize)) return;
  float3 sharp = SanitizeHdr3(PostLoad(int2(id.xy)).rgb);
  float2 uv = (float2(id.xy) + 0.5f) / float2(ScreenSize);
  float4 bokeh = BokehTexture.SampleLevel(CasimirLinearClampSampler, uv, 0);
  float blend = smoothstep(0.25f, 1.75f, bokeh.a);
  OutputTexture[id.xy] = float4(lerp(sharp, SanitizeHdr3(bokeh.rgb), blend), 1.0f);
}`;

/**
 * Alias retained for legacy reference; DepthOfFieldPass uses the 3-stage half-res tile bokeh shaders above.
 * @type {string}
 */
export const DOF_SOURCE = DOF_COMPOSITE_SOURCE;

/**
 * HLSL source for velocity-based motion blur.
 * @type {string}
 */
export const MOTION_BLUR_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  Texture2D<float2> MotionTexture = ResourceDescriptorHeap[gParams[1].z];
  Texture2D<float> SceneDepth = ResourceDescriptorHeap[gParams[1].w];
  if (any(id.xy >= ScreenSize)) return;
  uint motionW = 1u, motionH = 1u, depthW = 1u, depthH = 1u;
  MotionTexture.GetDimensions(motionW, motionH);
  SceneDepth.GetDimensions(depthW, depthH);
  int2 mMax = int2(int(motionW) - 1, int(motionH) - 1);
  int2 dMax = int2(int(depthW) - 1, int(depthH) - 1);
  float2 invScreen = 1.0f / float2(max(ScreenSize.x, 1u), max(ScreenSize.y, 1u));
  float2 uv = (float2(id.xy) + 0.5f) * invScreen;
  int2 mp = clamp(int2(uv * float2(motionW, motionH)), int2(0, 0), mMax);
  int2 dp = clamp(int2(uv * float2(depthW, depthH)), int2(0, 0), dMax);
  int2 p = int2(id.xy);
  float2 v = MotionTexture.Load(int3(mp, 0)) * asfloat(gParams[4].x);
  v = clamp(v, float2(-asfloat(gParams[4].y), -asfloat(gParams[4].y)),
    float2(asfloat(gParams[4].y), asfloat(gParams[4].y)));
  int count = clamp(int(asfloat(gParams[4].z)),1,32);
  float centerD = SceneDepth.Load(int3(dp, 0)); float3 sum = 0; float weight = 0;
  float jitter = (IgnNoise(float2(id.xy)) - 0.5f) / float(count);
  for (int i = 0; i < count; i++) {
    float t = (float(i) / max(float(count - 1), 1.0)) - 0.5 + jitter;
    t = clamp(t, -0.5f, 0.5f);
    int2 q = clamp(p + int2(round(v * t * float2(ScreenSize))), int2(0, 0), int2(ScreenSize) - 1);
    float2 qUv = (float2(q) + 0.5f) * invScreen;
    int2 dq = clamp(int2(qUv * float2(depthW, depthH)), int2(0, 0), dMax);
    float d = SceneDepth.Load(int3(dq, 0));
    float w = exp(-abs(d - centerD) * 16.0);
    sum += PostLoad(q).rgb * w; weight += w;
  }
  OutputTexture[id.xy] = float4(sum / max(weight, 1e-5), 1.0);
}`;

/**
 * HLSL source for HDR tone mapping.
 * @type {string}
 */
export const TONE_MAPPING_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
float3 MapAces(float3 x) {
  x*=0.6f; return saturate((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14));
}
float3 MapAgX(float3 x) {
  x = max(x, 0.0f);
  float3 rec2020 = float3(
    dot(x, float3(0.6274f, 0.3293f, 0.0433f)),
    dot(x, float3(0.0691f, 0.9195f, 0.0113f)),
    dot(x, float3(0.0164f, 0.0880f, 0.8956f)));
  float3 a = float3(
    dot(rec2020, float3(0.856627153315983f, 0.0951212405381588f, 0.0482516061458583f)),
    dot(rec2020, float3(0.137318972929847f, 0.761241990602591f, 0.101439036467562f)),
    dot(rec2020, float3(0.11189821299995f, 0.0767994186031903f, 0.811302368396859f)));
  a = saturate((log2(max(a, 1.0e-10f)) + 12.47393f) / 16.5f);
  float3 x2 = a * a;
  float3 x4 = x2 * x2;
  a = 15.5f * x4 * x2 - 40.14f * x4 * a + 31.96f * x4 - 6.868f * x2 * a +
    0.4298f * x2 + 0.1191f * a - 0.00232f;
  float3 outset = float3(
    dot(a, float3(1.1271005818144368f, -0.11060664309660323f, -0.016493938717834573f)),
    dot(a, float3(-0.1413297634984383f, 1.157823702216272f, -0.016493938717834257f)),
    dot(a, float3(-0.14132976349843826f, -0.11060664309660294f, 1.2519364065950405f)));
  outset = pow(max(outset, 0.0f), 2.2f);
  float3 linearSrgb = float3(
    dot(outset, float3(1.6605f, -0.5876f, -0.0728f)),
    dot(outset, float3(-0.1246f, 1.1329f, -0.0083f)),
    dot(outset, float3(-0.0182f, -0.1006f, 1.1187f)));
  return saturate(linearSrgb);
}
float3 MapNeutral(float3 x) {
  float peak=max(x.r,max(x.g,x.b)); return peak>0.0?x*((peak*(1.0+peak*0.5))/(peak+1.0))/peak:x;
}
float3 MapReinhard(float3 x) { return x/(1.0+x); }
[numthreads(8,8,1)] void CSMain(uint3 id:SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  StructuredBuffer<float> ExposureBuffer = ResourceDescriptorHeap[gParams[2].x];
  if(any(id.xy>=ScreenSize))return;
  float3 c=max(PostLoad(int2(id.xy)).rgb,0.0);
  float exposure=asfloat(gParams[4].x);
  if(gParams[2].x!=0u)exposure=max(ExposureBuffer[0],1.0e-5);
  if(!isfinite(exposure)||exposure<=0.0f)exposure=1.0f;
  uint mode=gParams[4].y; float3 mapped=c;
  if(mode==0)mapped=MapAces(c*exposure);
  else if(mode==1)mapped=MapAgX(c*exposure);
  else if(mode==2)mapped=MapNeutral(c*exposure);
  else if(mode==3)mapped=MapReinhard(c*exposure);
  else mapped=c*exposure;
  float lum=Luma(mapped); float sat=max(asfloat(gParams[4].z),0.0);
  mapped=max(lerp(float3(lum,lum,lum),mapped,sat),0.0);
  float gamma=max(asfloat(gParams[4].w),0.0001);
  mapped=pow(saturate(mapped),1.0/gamma);
  OutputTexture[id.xy]=float4(mapped,1.0);
}`;
