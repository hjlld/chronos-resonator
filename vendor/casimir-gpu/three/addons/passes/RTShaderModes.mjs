/**
 * Additional HLSL compute kernels for standalone ray-traced direct/indirect lighting,
 * edge-aware spatial filtering, and progressive path tracing.
 */

/**
 * HLSL source for standalone stochastic direct/indirect lighting modes.
 * @type {string}
 */
export const RT_MODE_LIGHTING_HLSL = `
float3 RTLightSurface(LightData light,RTSurface surface,uint lightCount){
		float3 l; float maxDist;
		float attenuation=casimirEvaluateLightAttenuation(light,surface.position,l,maxDist);
		float ndl=RTDiffuse(surface.normal,l);
		float metallic=saturate(surface.metalness);
		float3 diffuse=surface.baseColor*(1.0f-metallic)/3.14159265f;
		float3 spec=surface.baseColor*metallic/(3.14159265f);
		return (diffuse+spec)*light.colorType.rgb*
		ndl*attenuation*float(max(lightCount,1u));
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID){
		if(id.x>=g2.z||id.y>=g2.w)return;
		float2 uv=(float2(id.xy)+0.5f)/float2(g2.z,g2.w);
		float3 origin; RTSurface surface=RTScreenSurface(id.xy,origin);
		RaytracingAccelerationStructure tlas=ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table=ResourceDescriptorHeap[g0.y];
		StructuredBuffer<LightData> lights=ResourceDescriptorHeap[g1.w];
		uint seed=id.x+id.y*g2.z+g3.w*747796405u;
		uint lightCount=g3.x;
		float3 color=float3(0.0f,0.0f,0.0f);
#if defined(RT_MODE_GI)
		float3 bounce=RTCosineDirection(surface.normal,RTUnit3(seed).xy);
		RTHit hit=RTTrace(tlas,table,surface.position+surface.normal*config.y,
		bounce,config.x,0x01u);
		if(hit.hit&&lightCount>0u){
		uint selected=min((uint)(RTUnit(seed+91u)*(float)lightCount),lightCount-1u);
		float3 direction; float maxDist;
		float atten=casimirEvaluateLightAttenuation(lights[selected],hit.surface.position,direction,maxDist);
		if(atten>0.0f&&!RTTraceVisibility(tlas,table,hit.surface.position+
			hit.surface.normal*config.y,direction,min(maxDist,config.z),0x02u))
		color=hit.surface.baseColor*lights[selected].colorType.rgb*
			atten*RTDiffuse(hit.surface.normal,direction)*float(lightCount);
		}else if(!hit.hit){color=RTSky(bounce)*surface.baseColor;}
#else
		if(lightCount>0u){
		uint selected=min((uint)(RTUnit(seed)*(float)lightCount),lightCount-1u);
		float3 direction; float maxDist;
		float atten=casimirEvaluateLightAttenuation(lights[selected],surface.position,direction,maxDist);
		if(atten>0.0f&&!RTTraceVisibility(tlas,table,surface.position+surface.normal*config.y,
			direction,min(maxDist,config.z),0x02u))
		color=RTLightSurface(lights[selected],surface,lightCount);
		}
#endif
		if(g2.x!=0u&&g3.y>1u){float3 old=RTLoad4(g2.x,id.xy).rgb;
		color=lerp(color,old,config.w);}
		RTStore(g1.z,id.xy,float4(color,1.0f));
}`;

/**
 * HLSL source for compact 3x3 cross-bilateral ATrous spatial filter mode.
 * @type {string}
 */
export const RT_MODE_DENOISE_HLSL = `
float4 RTSampleDenoiseInput(uint idx, int2 p, uint2 dst) {
		Texture2D<float4> t = ResourceDescriptorHeap[idx]; uint w = 0u, h = 0u; t.GetDimensions(w, h);
		return (w == dst.x && h == dst.y) ? t.Load(int3(p, 0)) : t.SampleLevel(CasimirLinearClampSampler, (float2(p) + 0.5f) / float2(max(dst.x, 1u), max(dst.y, 1u)), 0);
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID){
		if(id.x>=g2.z||id.y>=g2.w)return;
		int2 gCenter = RTGBufferPixel(id.xy);
		float depth = RTLoadDepth(g0.z, gCenter);
		float4 center = RTSampleDenoiseInput(g1.x, int2(id.xy), g2.zw);
		if (RTIsSkyDepth(depth)) { RTStore(g1.z, id.xy, float4(center.rgb, 1.0f)); return; }
		float4 nrC = RTLoad4(g0.w, gCenter);
		float3 normal = normalize(nrC.xyz * 2.0f - 1.0f);
		float lumC = dot(center.rgb, float3(0.2126f, 0.7152f, 0.0722f));
		float3 sum = 0.0f; float weight = 0.0f; int step = max(1, (int)config.x);
		float invDepth = config.z / max(abs(depth), 0.001f);
		static const float kernel[3] = {0.25f, 0.5f, 0.25f};
		[unroll] for (int ky = 0; ky < 3; ky++) { [unroll] for (int kx = 0; kx < 3; kx++) {
		int2 p = clamp(int2(id.xy) + int2((kx - 1) * step, (ky - 1) * step), 0, int2(g2.zw) - 1);
		int2 gp = RTGBufferPixel(uint2(p));
		float dn = abs(RTLoadDepth(g0.z, gp) - depth);
		float4 nrS = RTLoad4(g0.w, gp);
		float4 sampleValue = RTSampleDenoiseInput(g1.x, p, g2.zw);
		float w = kernel[kx] * kernel[ky] * exp(-dn * invDepth) *
			pow(saturate(dot(normal, normalize(nrS.xyz * 2.0f - 1.0f))), config.w) *
			exp(-abs(nrS.a - nrC.a) * 8.0f) * exp(-abs(dot(sampleValue.rgb, float3(0.2126f, 0.7152f, 0.0722f)) - lumC) * 4.0f);
		sum += sampleValue.rgb * w; weight += w;
		} }
		RTStore(g1.z, id.xy, float4(sum / max(weight, 0.0001f), center.a));
}`;

/**
 * HLSL source for progressive multi-bounce path tracing mode.
 * @type {string}
 */
export const RT_MODE_PATH_HLSL = `
float3 RTSampleBounce(RTSurface s,float3 incoming,float3 random){
		if(s.metalness>0.5f)return reflect(incoming,s.normal);
		return RTCosineDirection(s.normal,random.xy);
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID){
		if(id.x>=g2.z||id.y>=g2.w)return;
		float2 uv=(float2(id.xy)+0.5f)/float2(g2.z,g2.w);
		float4 p0=mul(invViewProj,float4(uv.x*2.0f-1.0f,1.0f-uv.y*2.0f,RTNearClipZ(),1.0f));
		float4 p1=mul(invViewProj,float4(uv.x*2.0f-1.0f,1.0f-uv.y*2.0f,RTFarClipZ(),1.0f));
		float3 origin=p0.xyz/p0.w,direction=normalize(p1.xyz/p1.w-origin);
		RaytracingAccelerationStructure tlas=ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table=ResourceDescriptorHeap[g0.y];
		uint seed=id.x+id.y*g2.z+g3.w*2891336453u;
		float3 radiance=0.0f,throughput=float3(1.0f,1.0f,1.0f);
		bool hasEnv=asuint(configPadding.y)!=0xffffffffu;
		for(uint bounce=0u;bounce<(uint)config.x;bounce++){
		RTHit hit=RTTraceCone(tlas,table,origin,direction,10000.0f,0x01u,bounce==0u?0.002f:0.04f);
		if(!hit.hit){radiance+=throughput*(hasEnv?RTEnvironmentRadiance(direction,0.5f):RTSky(direction));break;}
		radiance+=throughput*hit.surface.emission;
		throughput*=hit.surface.baseColor*(1.0f-hit.surface.metalness);
		direction=RTSampleBounce(hit.surface,direction,RTUnit3(seed+bounce*199u));
		origin=hit.surface.position+hit.surface.normal*config.y;
		}
		radiance=min(radiance,float3(config.z,config.z,config.z));
		float4 previous=g2.x!=0u?RTLoad4(g2.x,id.xy):float4(0.0f,0.0f,0.0f,0.0f);
		float count=max(config.w,1.0f);
		float3 accumulated=count>1.0f?(previous.rgb*(count-1.0f)+radiance)/count:radiance;
		RTStore(g1.z,id.xy,float4(accumulated,count));
		if (g2.y != 0u) {
		float3 mapped = g3.z != 0u
			? (accumulated * (2.51f * accumulated + 0.03f)) /
			(accumulated * (2.43f * accumulated + 0.59f) + 0.14f)
			: accumulated;
		RWTexture2D<float4> target = ResourceDescriptorHeap[g2.y];
		target[id.xy] = float4(saturate(mapped), 1.0f);
		}
}`;
