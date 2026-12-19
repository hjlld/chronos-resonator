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
  blend = saturate(blend + saturate(length(motion) * asfloat(gParams[4].z)) +
    resetCurrent + saturate((0.0001 - depth) * 1000.0));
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
 * HLSL source for bloom downsampling.
 * @type {string}
 */
export const DOWNSAMPLE_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  if (any(id.xy >= ScreenSize)) return;
  uint inW = 0u, inH = 0u;
  ResolvedInputTexture.GetDimensions(inW, inH);
  int2 inMax = int2(max(int(inW), 1) - 1, max(int(inH), 1) - 1);
  int2 p = int2(((float2(id.xy) + 0.5) / float2(max(ScreenSize, uint2(1u, 1u)))) * float2(max(inW, 1u), max(inH, 1u)));
  const int2 o[13] = { int2(0,0), int2(-2,0), int2(2,0), int2(0,-2), int2(0,2),
    int2(-1,-1), int2(1,-1), int2(-1,1), int2(1,1), int2(-2,-2), int2(2,-2), int2(-2,2), int2(2,2) };
  float3 sum = 0.0; float threshold = asfloat(gParams[4].x);
  for (int i=0;i<13;i++) {
    float3 c = ResolvedInputTexture.Load(int3(clamp(p + o[i], int2(0, 0), inMax), 0)).rgb;
    c = (any(isnan(c)) || any(isinf(c))) ? float3(0.0, 0.0, 0.0) : clamp(c, 0.0, 24.0);
    float k = saturate((Luma(c)-threshold) / max(asfloat(gParams[4].y), 1e-5));
    sum += c * max(k,0.0) * (i == 0 ? 1.0 : 0.25);
  }
  OutputTexture[id.xy] = float4(sum / 4.0, 1.0);
}`;

/**
 * HLSL source for bloom upsampling.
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
  float radius = max(asfloat(gParams[4].x), 1.0);
  int2 q = clamp(int2((float2(id.xy) + 0.5) * float2(gParams[2].z, gParams[2].w) /
    float2(ScreenSize)), int2(0,0), int2(gParams[2].z, gParams[2].w)-1);
  int2 stepRadius = int2(round(radius), round(radius));
  int2 lowerMax = int2(gParams[2].z, gParams[2].w) - 1;
  #define LoadLower(offset) ResolvedInputTexture.Load(int3(clamp(q + (offset), int2(0,0), lowerMax),0)).rgb
  float3 c = LoadLower(int2(0,0)) * 4.0;
  c += LoadLower(int2(-stepRadius.x,0)) * 2.0;
  c += LoadLower(int2(stepRadius.x,0)) * 2.0;
  c += LoadLower(int2(0,-stepRadius.y)) * 2.0;
  c += LoadLower(int2(0,stepRadius.y)) * 2.0;
  c += LoadLower(int2(-stepRadius.x,-stepRadius.y));
  c += LoadLower(int2(stepRadius.x,-stepRadius.y));
  c += LoadLower(int2(-stepRadius.x,stepRadius.y));
  c += LoadLower(int2(stepRadius.x,stepRadius.y));
  #undef LoadLower
  float3 previousHighResMip = AccumTexture.Load(int3(id.xy,0)).rgb;
  float3 tentUpsampled = c / 16.0;
  OutputTexture[id.xy] = float4(previousHighResMip +
    tentUpsampled * max(asfloat(gParams[4].y), 0.0), 1.0);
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
  float3 source = PostLoad(int2(id.xy)).rgb;
  float2 uv = (float2(id.xy) + 0.5) / float2(ScreenSize);
  float3 glow = EffectTexture.SampleLevel(CasimirLinearClampSampler, uv, 0).rgb;
  OutputTexture[id.xy] = float4(source + glow * max(asfloat(gParams[4].x),0.0), 1.0);
}`;

/**
 * HLSL source for depth-of-field filtering.
 * @type {string}
 */
export const DOF_SOURCE = `${POST_PRELUDE}
cbuffer Params : register(b0) { uint4 gParams[16]; };
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
  uint2 ResolvedScreenSize = uint2(gParams[0].z, gParams[0].w);
  Texture2D<float4> ResolvedInputTexture = ResourceDescriptorHeap[gParams[0].x];
  RWTexture2D<float4> ResolvedOutputTexture = ResourceDescriptorHeap[gParams[0].y];
  Texture2D<float> SceneDepth = ResourceDescriptorHeap[gParams[1].z];
  if (any(id.xy >= ScreenSize)) return;
  int2 p = int2(id.xy); float d = SceneDepth.Load(int3(p,0));
  float focus=asfloat(gParams[4].x), focal=asfloat(gParams[4].y);
  float fstop=max(asfloat(gParams[4].z),0.1), maxBlur=max(asfloat(gParams[4].w),0.0);
  float nearP=max(asfloat(gParams[5].x),1.0e-5), farP=max(asfloat(gParams[5].y),nearP+1.0e-5);
  float linearZ=(d >= 0.999999) ? farP : (nearP * farP) / max(farP - d * (farP - nearP), 1.0e-5);
  float cocSigned=((linearZ-focus)/max(linearZ,1.0e-3f))*
    ((focal*focal)/max(fstop*max(focus-focal,1.0e-3f),1.0e-5f))*
    (float(ScreenSize.y)/0.024f);
  float coc=clamp(abs(cocSigned),0.0f,maxBlur);
  float3 sum=PostLoad(p).rgb; float weight=1.0;
  float perPixelJitter=IgnNoise(float2(id.xy));
  for(int i=0;i<24;i++) {
    float sampleRadius=sqrt((float(i)+0.5f)/24.0f)*coc;
    float angle=float(i)*2.39996323f+perPixelJitter*6.28318530718f;
    float2 offset=float2(cos(angle),sin(angle))*sampleRadius;
    int2 q=p+int2(round(offset));
    q=clamp(q,int2(0,0),int2(ScreenSize)-1);
    float qd=SceneDepth.Load(int3(clamp(q,int2(0,0),int2(ScreenSize)-1),0));
    float qLinearZ=(qd >= 0.999999) ? farP : (nearP * farP) / max(farP - qd * (farP - nearP), 1.0e-5);
    float qSigned=((qLinearZ-focus)/max(qLinearZ,1.0e-3f))*
      ((focal*focal)/max(fstop*max(focus-focal,1.0e-3f),1.0e-5f))*
      (float(ScreenSize.y)/0.024f);
    float qCoc=clamp(abs(qSigned),0.0f,maxBlur);
    // Background samples never bleed across a sharp foreground silhouette.
    float foregroundGuard=qLinearZ < linearZ ? saturate((qCoc+0.5f)/max(coc,1.0f)) : 1.0f;
    float w=foregroundGuard*exp(-sampleRadius/max(coc,1.0f));
    sum+=PostLoad(q).rgb*w; weight+=w;
  }
  OutputTexture[id.xy]=float4(sum/weight,1.0);
}`;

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
  int2 p=int2(id.xy); float2 v=MotionTexture.Load(int3(p,0))*asfloat(gParams[4].x);
  v=clamp(v,float2(-asfloat(gParams[4].y),-asfloat(gParams[4].y)),
    float2(asfloat(gParams[4].y),asfloat(gParams[4].y)));
  int count=clamp(int(asfloat(gParams[4].z)),1,32);
  float centerD=SceneDepth.Load(int3(p,0)); float3 sum=0; float weight=0;
  float jitter=(IgnNoise(float2(id.xy))-0.5f)/float(count);
  for(int i=0;i<count;i++) {
    float t=(float(i)/max(float(count-1),1.0))-0.5+jitter;
    t=clamp(t,-0.5f,0.5f);
    int2 q=clamp(p+int2(round(v*t*ScreenSize)),int2(0,0),int2(ScreenSize)-1);
    float d=SceneDepth.Load(int3(q,0));
    float w=exp(-abs(d-centerD)*16.0);
    sum+=PostLoad(q).rgb*w; weight+=w;
  }
  OutputTexture[id.xy]=float4(sum/max(weight,1e-5),1.0);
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
  float3 a=log2(max(x,0.0)+1.0); return saturate(a/(a+1.0));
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
