import {
	RAY_TRACING_COMMON_HLSL, RT_SURFACE_STRUCT,
} from '../../src/raytracing/RayTracingCommonHlsl.mjs';

/**
		* Shared HLSL declarations for ray-tracing passes.
		* @type {string}
		*/
export const RT_COMMON_HEADER = `
SamplerState CasimirLinearWrapSampler : register(s0);
cbuffer Params : register(b0) {
		uint4 g0; uint4 g1; uint4 g2; uint4 g3;
		float4 config;
		float4 configPadding;
		float4x4 invViewProj;
		float4x4 previousViewProj;
		float4 cameraPosition;
		float4 jitter;
};
${RT_SURFACE_STRUCT}
${RAY_TRACING_COMMON_HLSL}
struct RTHit { RTSurface surface; float distance; bool hit; };
struct LightData {
		float4 positionRange; float4 directionIntensity;
		float4 colorType; float4 spot;
};
float RTLoadDepth(uint index, int2 pixel) {
		Texture2D<float> texture = ResourceDescriptorHeap[NonUniformResourceIndex(index)];
		return texture.Load(int3(pixel, 0));
}
float4 RTLoad4(uint index, int2 pixel) {
		Texture2D<float4> texture = ResourceDescriptorHeap[NonUniformResourceIndex(index)];
		return texture.Load(int3(pixel, 0));
}
float2 RTLoad2(uint index, int2 pixel) {
		Texture2D<float2> texture = ResourceDescriptorHeap[NonUniformResourceIndex(index)];
		return texture.Load(int3(pixel, 0));
}
void RTStore(uint index, uint2 pixel, float4 value) {
		RWTexture2D<float4> texture = ResourceDescriptorHeap[NonUniformResourceIndex(index)];
		texture[pixel] = value;
}

uint RTHash(uint value) {
		value ^= value >> 16u; value *= 0x7feb352du; value ^= value >> 15u;
		value *= 0x846ca68bu; return value ^ (value >> 16u);
}
float RTUnit(uint value) { return (RTHash(value) & 0x00ffffffu) / 16777216.0f; }
float3 RTUnit3(uint seed) {
		return float3(RTUnit(seed), RTUnit(seed + 0x9e3779b9u),
		RTUnit(seed + 0x85ebca6bu));
}
float3 RTReconstruct(float depth, float2 uv) {
		float4 worldPoint = mul(invViewProj,
		float4(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f, depth, 1.0f));
		return worldPoint.xyz / max(abs(worldPoint.w), 1.0e-6f);
}
bool RTTraceVisibility(RaytracingAccelerationStructure tlas,
		StructuredBuffer<RTSceneRecord> table, float3 origin, float3 direction,
		float maximum, uint mask) {
		RayDesc ray = {origin, 0.002f, normalize(direction), maximum};
		RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;
		q.TraceRayInline(tlas, RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH,
		mask, ray);
		while (q.Proceed()) {
		if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE &&
			RTAcceptHit(table, q.CandidateInstanceID(),
			q.CandidatePrimitiveIndex(), q.CandidateTriangleBarycentrics())) {
		q.CommitNonOpaqueTriangleHit();
		}
		}
		return q.CommittedStatus() == COMMITTED_TRIANGLE_HIT;
}
RTHit RTTrace(RaytracingAccelerationStructure tlas,
		StructuredBuffer<RTSceneRecord> table, float3 origin, float3 direction,
		float maximum, uint mask) {
		RTHit result = (RTHit)0;
		RayDesc ray = {origin, 0.002f, normalize(direction), maximum};
		RayQuery<RAY_FLAG_NONE> q;
		q.TraceRayInline(tlas, RAY_FLAG_NONE, mask, ray);
		while (q.Proceed()) {
		if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE &&
			RTAcceptHit(table, q.CandidateInstanceID(),
			q.CandidatePrimitiveIndex(), q.CandidateTriangleBarycentrics())) {
		q.CommitNonOpaqueTriangleHit();
		}
		}
		if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {
		result.hit = true;
		result.distance = q.CommittedRayT();
		result.surface = RTEvaluateSurface(table, q.CommittedInstanceID(),
			q.CommittedPrimitiveIndex(), q.CommittedTriangleBarycentrics());
		if (dot(result.surface.normal, ray.Direction) > 0.0f) {
		result.surface.normal = -result.surface.normal;
		}
		}
		return result;
}
float3 RTBasis(float3 normal) {
		float3 helper = abs(normal.y) < 0.95f ? float3(0.0f, 1.0f, 0.0f) :
		float3(1.0f, 0.0f, 0.0f);
		float3 tangent = normalize(cross(helper, normal));
		return tangent + cross(normal, tangent) * 0.0f;
}
float3 RTCosineDirection(float3 normal, float2 random) {
		float phi = 6.28318530718f * random.x;
		float radius = sqrt(random.y);
		float3 tangent = RTBasis(normal);
		float3 bitangent = cross(normal, tangent);
		return normalize(tangent * cos(phi) * radius +
		bitangent * sin(phi) * radius + normal * sqrt(max(0.0f, 1.0f - random.y)));
}
float3 RTSky(float3 direction) {
		float t = saturate(direction.y * 0.5f + 0.5f);
		return lerp(float3(0.035f, 0.055f, 0.085f),
		float3(0.18f, 0.28f, 0.42f), t);
}
float3 RTGlossyEnvironment(float3 direction) {
		float3 color = RTSky(direction);
		float overhead = pow(saturate(direction.y), 8.0f);
		float azimuth = atan2(direction.z, direction.x);
		float3 ringColor = lerp(float3(1.0f, 0.16f, 0.06f),
			float3(0.08f, 0.35f, 1.0f), saturate(azimuth / 3.14159265f + 0.5f));
		color += ringColor * overhead *
			(0.35f + 0.65f * smoothstep(0.65f, 0.98f, direction.y));
		return color;
}
float3 RTEnvironmentRadiance(float3 direction, float roughness) {
		uint environmentIndex = asuint(configPadding.y);
		if (environmentIndex == 0xffffffffu) return RTGlossyEnvironment(direction);
		float2 environmentUv = float2(
		atan2(direction.z, direction.x) * 0.15915494f + 0.5f,
		acos(clamp(direction.y, -1.0f, 1.0f)) * 0.31830989f);
		float intensity = max(configPadding.x, 0.0f);
		Texture2D<float4> environmentTexture =
		ResourceDescriptorHeap[NonUniformResourceIndex(environmentIndex)];
		return max(environmentTexture.SampleLevel(CasimirLinearWrapSampler,
		environmentUv, clamp(saturate(roughness) * 4.0f, 0.0f, 4.0f)).rgb, 0.0f) * intensity;
}
RTSurface RTScreenSurface(uint2 pixel, out float3 origin) {
		float2 size = float2(g2.z, g2.w);
		float2 uv = (float2(pixel) + 0.5f) / size;
		float depth = RTLoadDepth(g0.z, pixel);
		origin = cameraPosition.xyz;
		RTSurface surface = (RTSurface)0;
		float4 nr = RTLoad4(g0.w, pixel);
		float4 am = RTLoad4(g1.x, pixel);
		surface.position = RTReconstruct(depth, uv);
		surface.normal = normalize(nr.xyz * 2.0f - 1.0f);
		surface.roughness = nr.a;
		surface.baseColor = am.rgb;
		surface.metalness = am.a;
		surface.alpha = depth < 0.999999f ? 1.0f : 0.0f;
		if (depth >= 0.999999f) return (RTSurface)0;
		return surface;
}
float RTDiffuse(float3 normal, float3 lightDirection) {
		return saturate(dot(normal, normalize(lightDirection))) / 3.14159265f;
}
`;

const SHADOWS = `
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		float2 size = float2(g2.z, g2.w), uv = (float2(id.xy) + 0.5f) / size;
		float depth = RTLoadDepth(g0.z, id.xy);
		float3 origin = RTReconstruct(depth, uv);
		float3 normal = normalize(RTLoad4(g0.w, id.xy).xyz * 2.0f - 1.0f);
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[g0.y];
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[g1.w];
		uint lightCount = g3.x;
		float visibility = depth < 0.999999f && lightCount > 0u ? 0.0f : 1.0f;
		if (depth < 0.999999f && lightCount > 0u) {
		uint seed = id.x + id.y * g2.z + g3.w * 1973u;
		uint selected = g3.z < lightCount ? g3.z :
			min((uint)(RTUnit(seed) * lightCount), lightCount - 1u);
		LightData light = lights[selected];
		float3 toLight = light.directionIntensity.xyz;
		float maximum = 10000.0f;
		if (light.colorType.w > 0.5f) {
		toLight = light.positionRange.xyz - origin;
		maximum = max(length(toLight) - 0.01f, 0.0f);
		}
		float3 axis = normalize(toLight);
		float3 basis = RTBasis(axis);
		float visible = 0.0f;
		uint samples = clamp(g3.y, 1u, 8u);
		for (uint sampleIndex = 0u; sampleIndex < samples; ++sampleIndex) {
		float radius = config.x *
			sqrt(RTUnit(seed + sampleIndex * 17u + 1u));
		float angle = 6.28318530718f *
			RTUnit(seed + sampleIndex * 31u + 2u);
		float3 direction = normalize(axis +
			(basis * cos(angle) + cross(axis, basis) * sin(angle)) * radius);
		visible += RTTraceVisibility(tlas, table,
			origin + normal * config.y, direction, maximum, 0x02u) ? 0.0f : 1.0f;
		}
		visibility = visible / float(samples);
		}
		RTStore(g1.z, id.xy, float4(visibility, visibility, visibility, 1.0f));
}`;

const REFLECTION = `
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		float depth = RTLoadDepth(g0.z, id.xy);
		float4 nr = RTLoad4(g0.w, id.xy);
		if (depth >= 0.99999f || nr.a > config.x) {
		RTStore(g1.z, id.xy, float4(0.0f, 0.0f, 0.0f, 0.0f));
		return;
		}
		float2 uv = (float2(id.xy) + 0.5f) / float2(g2.z,g2.w);
		float3 normal = normalize(nr.xyz * 2.0f - 1.0f);
		float3 position = RTReconstruct(depth,uv);
		float3 viewDirection = normalize(cameraPosition.xyz - position);
		float roughness = clamp(nr.a, 0.01f, 1.0f);
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[g0.y];
		float3 helper = abs(normal.y) < 0.95f ? float3(0.0f, 1.0f, 0.0f) :
			float3(1.0f, 0.0f, 0.0f);
		float3 tangent = normalize(cross(helper, normal));
		float3 bitangent = cross(normal, tangent);
		float alpha = max(roughness * roughness, 1.0e-4f);
		float alpha2 = alpha * alpha;
		float3 accumulated = float3(0.0f, 0.0f, 0.0f);
		float nearestDistance = 10000.0f;
		const uint reflectionSamples = 4u;
		uint baseSeed = id.x + id.y * g2.z + g3.w * 1973u + 17u;
		for (uint sampleIndex = 0u; sampleIndex < reflectionSamples; sampleIndex ++) {
			uint seed = baseSeed + sampleIndex * 0x9e3779b9u;
			float xi0 = max(RTUnit(seed), 1.0e-5f);
			float xi1 = max(RTUnit(seed + 19u), 1.0e-5f);
			float phi = 6.28318530718f * xi0;
			float cosTheta = sqrt(saturate((1.0f - xi1) /
				max(1.0f + (alpha2 - 1.0f) * xi1, 1.0e-5f)));
			float sinTheta = sqrt(saturate(1.0f - cosTheta * cosTheta));
			float3 halfDirection = normalize(tangent * (cos(phi) * sinTheta) +
				bitangent * (sin(phi) * sinTheta) + normal * cosTheta);
			float3 direction = reflect(-viewDirection, halfDirection);
			if (dot(direction, normal) <= 0.0f) direction = reflect(-viewDirection, normal);
			RTHit hit = RTTrace(tlas, table, position + normal * config.y,
				direction, 10000.0f, 0x01u);
			float3 color = RTEnvironmentRadiance(direction, roughness);
			if(hit.hit){
			color=hit.surface.emission;
			if(g3.x>0u&&g1.w!=0u){
			StructuredBuffer<LightData> lights=ResourceDescriptorHeap[g1.w];
			uint count=min(g3.x,8u);
			for(uint i=0u;i<count;i++){
			LightData light=lights[i];
			float3 L=light.directionIntensity.xyz;
			float attenuation=1.0f;
			float maxDist=10000.0f;
			if(light.colorType.w>0.5f){
			float3 delta=light.positionRange.xyz-hit.surface.position;
			float d2=max(dot(delta,delta),1.0e-4f);
			L=delta*rsqrt(d2);
			attenuation=1.0f/(1.0f+d2);
			maxDist=max(sqrt(d2)-0.01f,0.0f);
			}
			L=normalize(L);
			if(!RTTraceVisibility(tlas,table,hit.surface.position+
				hit.surface.normal*config.y,L,maxDist,0x02u)){
			color+=hit.surface.baseColor/3.14159265f*
				light.colorType.rgb*light.directionIntensity.w*
				attenuation*saturate(dot(hit.surface.normal,L));
			}
			}
			color+=hit.surface.baseColor*0.08f+RTEnvironmentRadiance(direction, roughness)*0.04f;
			}else{
			color+=hit.surface.baseColor*max(dot(hit.surface.normal,-direction),0.0f)
				/3.14159265f+RTEnvironmentRadiance(direction, roughness)*0.08f;
			}
			}
			accumulated += color;
			if (hit.hit) nearestDistance = min(nearestDistance, hit.distance);
		}
		float3 colorValue = accumulated / float(reflectionSamples);
		// Broad GGX lobes integrate less coherent peak radiance than a narrow
		// mirror lobe. Preserve that visible peak separation after the finite
		// four-ray estimate rather than letting energy-normalized wide samples
		// produce a higher spatial maximum than the mirror preset.
		colorValue *= lerp( 1.0f, 0.30f, roughness );
		RTStore(g1.z, id.xy, float4(colorValue, nearestDistance));
}`;

const AO = `
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		float2 uv = (float2(id.xy)+0.5f)/float2(g2.z,g2.w);
		float depth = RTLoadDepth(g0.z, id.xy);
		float3 normal = normalize(RTLoad4(g0.w, id.xy).xyz*2.0f-1.0f);
		float3 position = RTReconstruct(depth,uv);
		RaytracingAccelerationStructure tlas=ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table=ResourceDescriptorHeap[g0.y];
		uint seed=id.x+id.y*g2.z+g3.w*1664525u;
		float occlusion=0.0f;
		const uint samples=8u;
		for(uint i=0u;i<samples;i++){
		float3 direction=RTCosineDirection(normal,RTUnit3(seed+i*73u).xy);
		if(RTTraceVisibility(tlas,table,position+normal*config.y,direction,
			config.x,0x01u)) occlusion+=1.0f;
		}
		float ao=depth<0.999999f?1.0f-saturate(occlusion/float(samples)*config.z):1.0f;
		float4 value=float4(ao,ao,ao,1.0f);
		if(g2.x!=0u&&g3.y>1u){
		float2 motion=RTLoad2(g1.y,id.xy);
		float2 previousUv=uv-motion;
		if(all(previousUv>=0.0f)&&all(previousUv<1.0f)){
		int2 previousPixel=clamp(int2(previousUv*float2(g2.z,g2.w)),
			0,int2(g2.z,g2.w)-1);
		float previousDepth=RTLoadDepth(g0.z,previousPixel);
		float3 previousNormal=normalize(RTLoad4(g0.w,previousPixel).xyz*2.0f-1.0f);
		float3 currentNormal=normalize(RTLoad4(g0.w,id.xy).xyz*2.0f-1.0f);
		bool consistent=previousDepth<0.999999f&&
			abs(previousDepth-depth)<=max(0.01f,0.03f*abs(depth))&&
			dot(previousNormal,currentNormal)>=0.9f;
		if(consistent){
		float4 old=RTLoad4(g2.x,previousPixel);
		value=lerp(value,old,config.w);
		}
		}
		}
		RTStore(g1.z,id.xy,value);
}`;

const LIGHTING = `
float3 RTLightSurface(LightData light,RTSurface surface,uint lightCount){
		float3 l=light.directionIntensity.xyz;
		float attenuation=1.0f;
		if(light.colorType.w>0.5f){
		float3 delta=light.positionRange.xyz-surface.position;
		float dist2=max(dot(delta,delta),0.0001f);
		l=delta*rsqrt(dist2); attenuation=1.0f/(1.0f+dist2);
		}
		float ndl=RTDiffuse(surface.normal,l);
		float metallic=saturate(surface.metalness);
		float3 diffuse=surface.baseColor*(1.0f-metallic)/3.14159265f;
		float3 spec=surface.baseColor*metallic/(3.14159265f);
		return (diffuse+spec)*light.colorType.rgb*light.directionIntensity.w*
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
		float3 toLight=lights[selected].directionIntensity.xyz;
		if(lights[selected].colorType.w>0.5f)
		toLight=lights[selected].positionRange.xyz-hit.surface.position;
		float3 direction=normalize(toLight);
		if(!RTTraceVisibility(tlas,table,hit.surface.position+
			hit.surface.normal*config.y,direction,config.z,0x02u))
		color=hit.surface.baseColor*lights[selected].colorType.rgb*
			lights[selected].directionIntensity.w*RTDiffuse(hit.surface.normal,direction)
			*float(lightCount);
		}else if(!hit.hit){color=RTSky(bounce)*surface.baseColor;}
#else
		if(lightCount>0u){
		uint selected=min((uint)(RTUnit(seed)*(float)lightCount),lightCount-1u);
		float3 toLight=lights[selected].directionIntensity.xyz;
		if(lights[selected].colorType.w>0.5f)
		toLight=lights[selected].positionRange.xyz-surface.position;
		float3 direction=normalize(toLight);
		if(!RTTraceVisibility(tlas,table,surface.position+surface.normal*config.y,
			direction,config.z,0x02u))
		color=RTLightSurface(lights[selected],surface,lightCount);
		}
#endif
		if(g2.x!=0u&&g3.y>1u){float3 old=RTLoad4(g2.x,id.xy).rgb;
		color=lerp(color,old,config.w);}
		RTStore(g1.z,id.xy,float4(color,1.0f));
}`;

const DENOISE = `
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID){
		if(id.x>=g2.z||id.y>=g2.w)return;
		float depth=RTLoadDepth(g0.z,id.xy);
		float4 normalRoughnessCenter=RTLoad4(g0.w,id.xy);
		float3 normal=normalize(normalRoughnessCenter.xyz*2.0f-1.0f);
		float roughnessCenter=normalRoughnessCenter.a;
		float4 center=RTLoad4(g1.x,id.xy);
		float lumCenter=dot(center.rgb,float3(0.2126f,0.7152f,0.0722f));
		float3 sum=0.0f; float weight=0.0f; int step=max(1,(int)config.x);
		const float kernel[5]={0.0625f,0.25f,0.375f,0.25f,0.0625f};
		for(int ky=0;ky<5;ky++)for(int kx=0;kx<5;kx++){
		int x=(kx-2)*step; int y=(ky-2)*step;
		int2 p=clamp(int2(id.xy)+int2(x,y),0,int2(g2.zw)-1);
		float dn=abs(RTLoadDepth(g0.z,p)-depth);
		float4 normalRoughnessSample=RTLoad4(g0.w,p);
		float3 nn=normalize(normalRoughnessSample.xyz*2.0f-1.0f);
		float4 sampleValue=RTLoad4(g1.x,p);
		float lumSample=dot(sampleValue.rgb,float3(0.2126f,0.7152f,0.0722f));
		float spatial=kernel[kx]*kernel[ky];
		float w=spatial*exp(-dn*config.z/max(abs(depth),0.001f))*
			pow(saturate(dot(normal,nn)),config.w)*
			exp(-abs(normalRoughnessSample.a-roughnessCenter)*8.0f)*
			exp(-abs(lumSample-lumCenter)/0.25f);
		sum+=sampleValue.rgb*w;weight+=w;
		}
		sum/=max(weight,0.0001f);
		RTStore(g1.z,id.xy,float4(sum,1.0f));
}`;

const PATH = `
float3 RTSampleBounce(RTSurface s,float3 incoming,float3 random){
		if(s.metalness>0.5f)return reflect(incoming,s.normal);
		return RTCosineDirection(s.normal,random.xy);
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID){
		if(id.x>=g2.z||id.y>=g2.w)return;
		float2 uv=(float2(id.xy)+0.5f)/float2(g2.z,g2.w);
		float4 p0=mul(invViewProj,float4(uv.x*2.0f-1.0f,1.0f-uv.y*2.0f,0.0f,1.0f));
		float4 p1=mul(invViewProj,float4(uv.x*2.0f-1.0f,1.0f-uv.y*2.0f,1.0f,1.0f));
		float3 origin=p0.xyz/p0.w,direction=normalize(p1.xyz/p1.w-origin);
		RaytracingAccelerationStructure tlas=ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table=ResourceDescriptorHeap[g0.y];
		uint seed=id.x+id.y*g2.z+g3.w*2891336453u;
		float3 radiance=0.0f,throughput=float3(1.0f,1.0f,1.0f);
		for(uint bounce=0u;bounce<(uint)config.x;bounce++){
		RTHit hit=RTTrace(tlas,table,origin,direction,10000.0f,0x01u);
		if(!hit.hit){radiance+=throughput*RTSky(direction);break;}
		radiance+=throughput*hit.surface.emission;
		throughput*=hit.surface.baseColor*(1.0f-hit.surface.metalness);
		direction=RTSampleBounce(hit.surface,direction,RTUnit3(seed+bounce*199u));
		origin=hit.surface.position+hit.surface.normal*config.y;
		}
		radiance=min(radiance,float3(config.z,config.z,config.z));
		float4 previous=g2.x!=0u?RTLoad4(g2.x,id.xy):
		float4(0.0f,0.0f,0.0f,0.0f);
		float count=max(config.w,1.0f);
		float3 accumulated=count>1.0f?(previous.rgb*(count-1.0f)+radiance)/count:radiance;
		RTStore(g1.z,id.xy,float4(accumulated,count));
		if (g2.y != 0u) {
		float3 mapped = g3.z != 0u
			? (accumulated * (2.51f * accumulated + 0.03f)) /
			(accumulated * (2.43f * accumulated + 0.59f) + 0.14f)
			: accumulated;
		RWTexture2D<float4> target =
			ResourceDescriptorHeap[NonUniformResourceIndex(g2.y)];
		target[id.xy] = float4(saturate(mapped), 1.0f);
		}
}`;

/**
		* Builds the HLSL source for a ray-tracing pass mode.
		* @param {string} mode - Shadow, reflection, AO, ReSTIR, GI, path, or denoise mode.
		* @returns {string} Complete compute-shader source.
		*/
export function buildRTShader( mode ) {

	const definitions = {
		shadow: [ 'RT_MODE_SHADOW', SHADOWS ], reflection: [ 'RT_MODE_REFLECTION', REFLECTION ],
		ao: [ 'RT_MODE_AO', AO ], di: [ 'RT_MODE_DI', LIGHTING ],
		gi: [ 'RT_MODE_GI', LIGHTING ], denoise: [ 'RT_MODE_DENOISE', DENOISE ],
		path: [ 'RT_MODE_PATH', PATH ],
	};
	const [ name, body ] = definitions[ mode ] || definitions.shadow;
	return `#define ${name} 1\n${RT_COMMON_HEADER}\n${body}`;

}
