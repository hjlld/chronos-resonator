import { RT_COMMON_HEADER } from './RTShaderLibrary.mjs';

/**
		* Builds the progressive path-tracing compute shader.
		* @returns {string} HLSL source.
		*/
export function buildPathTracingShader() {

	return `${RT_COMMON_HEADER}
float PathLum(float3 value) {
		return dot(value, float3(0.2126f, 0.7152f, 0.0722f));
}
float D_GGX(float NoH, float alpha) {
		float a2 = alpha * alpha;
		float d = NoH * NoH * (a2 - 1.0f) + 1.0f;
		return a2 / (3.14159265f * d * d);
}
float G_Smith(float NoV, float NoL, float alpha) {
		float k = alpha * 0.5f;
		return NoV / (NoV * (1.0f - k) + k) *
		NoL / (NoL * (1.0f - k) + k);
}
float3 F_Schlick(float VoH, float3 F0) {
		return F0 + (1.0f - F0) * pow(1.0f - saturate(VoH), 5.0f);
}
float3 PathBSDF(RTSurface s, float3 N, float3 V, float3 L,
		float alpha, float3 F0) {
		float NoL = saturate(dot(N, L));
		float NoV = max(saturate(dot(N, V)), 0.001f);
		if (NoL <= 0.0f) return 0.0f;
		float3 H = normalize(V + L);
		float NoH = saturate(dot(N, H));
		float VoH = saturate(dot(V, H));
		float3 F = F_Schlick(VoH, F0);
		float3 diffuse = s.baseColor * (1.0f - s.metalness) / 3.14159265f;
		float3 specular = F * D_GGX(NoH, alpha) * G_Smith(NoV, NoL, alpha) /
		max(4.0f * NoV * NoL, 0.001f);
		return diffuse + specular;
}
float3 SampleHalfVector(float3 N, float alpha, float2 random) {
		float phi = 6.28318530718f * random.x;
		float cosine = sqrt((1.0f - random.y) /
		max(1.0f + (alpha * alpha - 1.0f) * random.y, 1.0e-5f));
		float sine = sqrt(max(1.0f - cosine * cosine, 0.0f));
		float3 tangent = RTBasis(N);
		float3 bitangent = cross(N, tangent);
		return normalize(tangent * cos(phi) * sine +
		bitangent * sin(phi) * sine + N * cosine);
}
float3 TracePathSample(uint2 pixel, uint2 size, uint sampleSeed) {
		float2 sampleOffset = abs(jitter.x) + abs(jitter.y) > 1.0e-6f
		? float2(0.5f, 0.5f) + jitter.xy
		: float2(RTUnit(sampleSeed), RTUnit(sampleSeed + 17u));
		float2 uv = (float2(pixel) + sampleOffset) / float2(size);
		float4 nearH = mul(invViewProj, float4(uv.x * 2.0f - 1.0f,
		1.0f - uv.y * 2.0f, RTNearClipZ(), 1.0f));
		float4 farH = mul(invViewProj, float4(uv.x * 2.0f - 1.0f,
		1.0f - uv.y * 2.0f, RTFarClipZ(), 1.0f));
		float3 origin = nearH.xyz / nearH.w;
		float3 direction = normalize(farH.xyz / farH.w - origin);
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[g0.x];
		StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[g0.y];
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[g1.w];
		float3 radiance = 0.0f;
		float3 throughput = float3(1.0f, 1.0f, 1.0f);
		uint lightCount = g3.x;
		for (uint bounce = 0u; bounce < (uint)config.x; ++bounce) {
		RTHit hit = RTTrace(tlas, table, origin, direction, 10000.0f, 0x01u);
		if (!hit.hit) {
		radiance += throughput * RTSky(direction);
		break;
		}
		RTSurface s = hit.surface;
		radiance += throughput * s.emission;
		float3 N = dot(s.normal, -direction) < 0.0f ? -s.normal : s.normal;
		float3 V = -direction;
		float alpha = max(s.roughness * s.roughness, 0.004f);
		float3 F0 = lerp(float3(0.04f, 0.04f, 0.04f), s.baseColor,
			saturate(s.metalness));
		if (lightCount > 0u) {
		uint seed = sampleSeed + bounce * 199u + 31u;
		uint selected = min((uint)(RTUnit(seed) * float(lightCount)),
			lightCount - 1u);
		LightData light = lights[selected];
		float3 delta = light.positionRange.xyz - s.position;
		float3 L = light.directionIntensity.xyz;
		float attenuation = 1.0f;
		float maxDist = 10000.0f;
		if (light.colorType.w > 0.5f) {
			float d2 = max(dot(delta, delta), 1.0e-4f);
			L = delta * rsqrt(d2);
			attenuation = 1.0f / (1.0f + d2);
			maxDist = max(sqrt(d2) - 0.01f, 0.0f);
		}
		L = normalize(L);
		if (!RTTraceVisibility(tlas, table, s.position + N * config.y,
			L, maxDist, 0x02u)) {
			float3 bsdf = PathBSDF(s, N, V, L, alpha, F0);
			radiance += throughput * bsdf * light.colorType.rgb *
				light.directionIntensity.w * attenuation *
				max(dot(N, L), 0.0f) * float(lightCount);
		}
		}
		float3 metalRemainder = s.baseColor * (1.0f - s.metalness);
		float pSpec = s.metalness > 0.98f ? 1.0f :
			clamp(PathLum(F0) / max(PathLum(F0) +
			PathLum(metalRemainder), 1.0e-4f), 0.15f, 0.9f);
		uint seed = sampleSeed + bounce * 313u + 73u;
		float lobeRandom = RTUnit(seed + 5u);
		float3 nextDirection;
		float pdf;
		if (lobeRandom < pSpec) {
		float3 H = SampleHalfVector(N, alpha, RTUnit3(seed + 11u).xy);
		nextDirection = reflect(-V, H);
		float NoH = saturate(dot(N, H));
		float VoH = saturate(dot(V, H));
		float pdfGGX = D_GGX(NoH, alpha) * NoH /
			max(4.0f * VoH, 0.001f);
		float NoL = saturate(dot(N, nextDirection));
		pdf = pSpec * pdfGGX + (1.0f - pSpec) *
			NoL / 3.14159265f;
		} else {
		nextDirection = RTCosineDirection(N, RTUnit3(seed + 23u).xy);
		float NoL = saturate(dot(N, nextDirection));
		float3 H = normalize(V + nextDirection);
		float pdfGGX = D_GGX(saturate(dot(N, H)), alpha) *
			saturate(dot(N, H)) /
			max(4.0f * saturate(dot(V, H)), 0.001f);
		pdf = pSpec * pdfGGX + (1.0f - pSpec) *
			NoL / 3.14159265f;
		}
		float NoL = max(dot(N, nextDirection), 0.0f);
		float cosine = saturate(dot(N, nextDirection) *
			dot(N, V));
		float3 bsdf = PathBSDF(s, N, V, nextDirection, alpha, F0);
		if (NoL <= 0.0f || pdf <= 1.0e-5f || dot(N, V) <= 0.0f) break;
		throughput *= bsdf * NoL / max(pdf, 1.0e-5f);
		throughput = min(throughput, float3(16.0f, 16.0f, 16.0f));
		origin = s.position + N * config.y;
		direction = normalize(nextDirection);
		if (bounce >= 2u) {
		float survive = clamp(max(throughput.r, max(throughput.g,
			throughput.b)), 0.05f, 0.95f);
		if (RTUnit(sampleSeed + bounce * 911u + 19u) > survive) break;
		throughput /= survive;
		}
		}
		return radiance;
}
[numthreads(8,8,1)] void Main(uint3 id : SV_DispatchThreadID) {
		if (id.x >= g2.z || id.y >= g2.w) return;
		uint2 size = g2.zw;
		uint samples = clamp(g3.z & 7u, 1u, 8u);
		uint frameSeed = id.x + id.y * size.x + g3.w * 1973u;
		float3 frameRadiance = 0.0f;
		for (uint i = 0u; i < samples; ++i) {
		frameRadiance += TracePathSample(id.xy, size, frameSeed + i * 104729u);
		}
		frameRadiance /= float(samples);
		frameRadiance = min(frameRadiance,
		float3(config.z, config.z, config.z));
		if (any(isnan(frameRadiance)) || any(isinf(frameRadiance))) {
		frameRadiance = 0.0f;
		}
		float count = max(config.w, 1.0f);
		float3 previous = g2.x != 0u ? RTLoad4(g2.x, id.xy).rgb : 0.0f;
		float3 accumulated = count > 1.0f
		? (previous * (count - 1.0f) + frameRadiance) / count
		: frameRadiance;
		RTStore(g1.z, id.xy, float4(accumulated, count));
		if (g2.y != 0u) {
		RWTexture2D<float4> target =
			ResourceDescriptorHeap[NonUniformResourceIndex(g2.y)];
		target[id.xy] = float4(accumulated, 1.0f);
		}
}`;

}
