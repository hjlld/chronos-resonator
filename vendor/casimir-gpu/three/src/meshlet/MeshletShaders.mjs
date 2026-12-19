const UNIFORMS = `
cbuffer MeshUniforms : register(b0) {
		float4x4 model;
		float4x4 viewProj;
		float4 cameraPos;
		float4 baseColor;
		float4 materialParams;
		float4 emissive;
		float4 ambient;
		uint vertexDataIndex;
		uint meshletDataIndex;
		uint vertexIndicesIndex;
		uint triangleDataIndex;
		uint meshletCount;
		uint statisticsIndex;
		uint lightsIndex;
		uint lightCount;
		uint baseMapIndex;
		uint roughnessMapIndex;
		uint metalnessMapIndex;
		uint cullingFlags;
};
struct MeshletData {
		uint vertexOffset;
		uint triangleOffset;
		uint vertexCount;
		uint triangleCount;
		float4 bounds;
		float4 cone;
};
struct MeshPayload {
		uint count;
		uint meshletIndices[32];
};
float3 TransformWorldNormal(float3 normal) {
		float3 m0 = float3(model[0].x, model[0].y, model[0].z);
		float3 m1 = float3(model[1].x, model[1].y, model[1].z);
		float3 m2 = float3(model[2].x, model[2].y, model[2].z);
		float3 c0 = cross(m1, m2);
		float3 c1 = cross(m2, m0);
		float3 c2 = cross(m0, m1);
		float determinant = dot(m0, c0);
		float3 transformed = normal.x * c0 + normal.y * c1 + normal.z * c2;
		if (determinant < 0.0f) transformed = -transformed;
		return normalize(transformed);
}`;

const AMPLIFICATION = `
${UNIFORMS}
groupshared uint gSurvivorCount;
groupshared MeshPayload s_Payload;

bool SphereOutsidePlane(float4 plane, float3 center, float radius) {
		float lengthSquared = dot(plane.xyz, plane.xyz);
		if (lengthSquared < 0.0000001f) return false;
		return (dot(plane.xyz, center) + plane.w) < -radius * sqrt(lengthSquared);
}

[numthreads(32, 1, 1)]
void ASMain(uint3 groupId : SV_GroupID, uint lane : SV_GroupThreadID) {
		if (lane == 0u) gSurvivorCount = 0u;
		GroupMemoryBarrierWithGroupSync();
		uint meshletIndex = groupId.x * 32u + lane;
		bool keep = meshletIndex < meshletCount;
		if (keep) {
		StructuredBuffer<MeshletData> meshlets =
			ResourceDescriptorHeap[NonUniformResourceIndex(meshletDataIndex)];
		MeshletData meshlet = meshlets[meshletIndex];
		float3 localCenter = meshlet.bounds.xyz;
		float4 worldCenter = mul(model, float4(localCenter, 1.0f));
		float scaleX = length(float3(model[0].x, model[0].y, model[0].z));
		float scaleY = length(float3(model[1].x, model[1].y, model[1].z));
		float scaleZ = length(float3(model[2].x, model[2].y, model[2].z));
		float worldRadius = meshlet.bounds.w * max(scaleX, max(scaleY, scaleZ));
		if ((cullingFlags & 1u) != 0u) {
		float4 row0 = float4(viewProj[0][0], viewProj[0][1], viewProj[0][2], viewProj[0][3]);
		float4 row1 = float4(viewProj[1][0], viewProj[1][1], viewProj[1][2], viewProj[1][3]);
		float4 row2 = float4(viewProj[2][0], viewProj[2][1], viewProj[2][2], viewProj[2][3]);
		float4 row3 = float4(viewProj[3][0], viewProj[3][1], viewProj[3][2], viewProj[3][3]);
		keep = !SphereOutsidePlane(row3 + row0, worldCenter.xyz, worldRadius);
		keep = keep && !SphereOutsidePlane(row3 - row0, worldCenter.xyz, worldRadius);
		keep = keep && !SphereOutsidePlane(row3 + row1, worldCenter.xyz, worldRadius);
		keep = keep && !SphereOutsidePlane(row3 - row1, worldCenter.xyz, worldRadius);
		keep = keep && !SphereOutsidePlane(row2, worldCenter.xyz, worldRadius);
		keep = keep && !SphereOutsidePlane(row3 - row2, worldCenter.xyz, worldRadius);
		}
		if (keep && (cullingFlags & 2u) != 0u) {
		// Only reject a cluster when its entire bounding sphere lies behind the
		// backed-off cone plane. The radius guard is essential at close range where
		// perspective rays can still hit front-facing triangles.
		float3 away = worldCenter.xyz - cameraPos.xyz;
		float distanceToCamera = length(away);
		if (meshlet.cone.w > -1.0f && meshlet.cone.w < 0.999f && distanceToCamera > 0.0001f) {
		float3 coneAxis = TransformWorldNormal(meshlet.cone.xyz);
		bool behindCone = dot(coneAxis, away) >
			meshlet.cone.w * distanceToCamera + worldRadius;
		keep = !behindCone;
		}
		}
		}
		if (keep) {
		uint slot = 0u;
		InterlockedAdd(gSurvivorCount, 1u, slot);
		s_Payload.meshletIndices[slot] = meshletIndex;
		if (statisticsIndex != 0u) {
		RWStructuredBuffer<uint> statistics =
			ResourceDescriptorHeap[NonUniformResourceIndex(statisticsIndex)];
		InterlockedAdd(statistics[0], 1u);
		}
		}
		GroupMemoryBarrierWithGroupSync();
		if (lane == 0u) {
		s_Payload.count = gSurvivorCount;
		[unroll]
		for (uint i = 0u; i < 32u; ++i) {
		if (i >= gSurvivorCount) s_Payload.meshletIndices[i] = 0u;
		}
		}
		GroupMemoryBarrierWithGroupSync();
		DispatchMesh(gSurvivorCount, 1, 1, s_Payload);
}`;

const MESH = `
${UNIFORMS}
struct PackedVertex {
		float4 position;
		float4 normal;
		float4 uv;
};
struct VertexOutput {
		float4 position : SV_POSITION;
		float3 worldPosition : TEXCOORD0;
		float3 worldNormal : TEXCOORD1;
		float2 uv : TEXCOORD2;
		float4 color : COLOR0;
};

[outputtopology("triangle")]
[numthreads(32, 1, 1)]
void MSMain(in payload MeshPayload payload, uint meshletSlot : SV_GroupID,
				uint thread : SV_GroupThreadID, out vertices VertexOutput vertices[64],
				out indices uint3 triangles[124]) {
		uint meshletIndex = payload.meshletIndices[meshletSlot];
		StructuredBuffer<MeshletData> meshlets =
		ResourceDescriptorHeap[NonUniformResourceIndex(meshletDataIndex)];
		StructuredBuffer<PackedVertex> sourceVertices =
		ResourceDescriptorHeap[NonUniformResourceIndex(vertexDataIndex)];
		StructuredBuffer<uint> localVertices =
		ResourceDescriptorHeap[NonUniformResourceIndex(vertexIndicesIndex)];
		StructuredBuffer<uint> packedTriangles =
		ResourceDescriptorHeap[NonUniformResourceIndex(triangleDataIndex)];
		MeshletData meshlet = meshlets[meshletIndex];
		SetMeshOutputCounts(meshlet.vertexCount, meshlet.triangleCount);
		for (uint i = thread; i < meshlet.vertexCount; i += 32u) {
		uint globalIndex = localVertices[meshlet.vertexOffset + i];
		PackedVertex source = sourceVertices[globalIndex];
		float4 worldPosition = mul(model, source.position);
		VertexOutput output;
		output.position = mul(viewProj, worldPosition);
		output.worldPosition = worldPosition.xyz;
		output.worldNormal = TransformWorldNormal(source.normal.xyz);
		output.uv = source.uv.xy;
		output.color = float4(1.0f, 1.0f, 1.0f, 1.0f);
		vertices[i] = output;
		}
		for (uint i = thread; i < meshlet.triangleCount; i += 32u) {
		uint packed = packedTriangles[meshlet.triangleOffset + i];
		triangles[i] = uint3(packed & 0xffu, (packed >> 8u) & 0xffu,
							(packed >> 16u) & 0xffu);
		}
}`;

const PIXEL = `
${UNIFORMS}
SamplerState CasimirLinearWrapSampler : register(s0);
struct PixelInput {
		float4 position : SV_POSITION;
		float3 worldPosition : TEXCOORD0;
		float3 worldNormal : TEXCOORD1;
		float2 uv : TEXCOORD2;
		float4 color : COLOR0;
};
struct LightData {
		float4 positionRange;
		float4 directionIntensity;
		float4 colorType;
		float4 spot;
};
float4 PSMain(PixelInput input) : SV_TARGET {
		float3 normal = normalize(input.worldNormal);
		float3 view = normalize(cameraPos.xyz - input.worldPosition);
		float3 base = baseColor.rgb * input.color.rgb;
		float roughness = saturate(materialParams.x);
		float metalness = saturate(materialParams.y);
		if (baseMapIndex != 0u) {
		Texture2D<float4> baseMap =
			ResourceDescriptorHeap[NonUniformResourceIndex(baseMapIndex)];
		base *= baseMap.SampleLevel(CasimirLinearWrapSampler,
			float2(input.uv.x, 1.0f - input.uv.y), 0.0f).rgb;
		}
		float sampledAlpha = 1.0f;
		if (baseMapIndex != 0u) {
		Texture2D<float4> alphaMap =
			ResourceDescriptorHeap[NonUniformResourceIndex(baseMapIndex)];
		sampledAlpha = alphaMap.SampleLevel(CasimirLinearWrapSampler,
			float2(input.uv.x, 1.0f - input.uv.y), 0.0f).a;
		}
		clip(baseColor.a * input.color.a * sampledAlpha - emissive.w);
		if (materialParams.z > 0.5f) return float4(base, baseColor.a * input.color.a);
		if (roughnessMapIndex != 0u) {
		Texture2D<float4> roughnessMap =
			ResourceDescriptorHeap[NonUniformResourceIndex(roughnessMapIndex)];
		roughness *= roughnessMap.SampleLevel(CasimirLinearWrapSampler,
			float2(input.uv.x, 1.0f - input.uv.y), 0.0f).r;
		}
		if (metalnessMapIndex != 0u) {
		Texture2D<float4> metalnessMap =
			ResourceDescriptorHeap[NonUniformResourceIndex(metalnessMapIndex)];
		metalness *= metalnessMap.SampleLevel(CasimirLinearWrapSampler,
			float2(input.uv.x, 1.0f - input.uv.y), 0.0f).r;
		}
		float3 result = emissive.rgb + ambient.rgb * base * (1.0f - 0.65f * metalness);
		uint count = min(lightCount, 128u);
		if (count > 0u && lightsIndex != 0u) {
		StructuredBuffer<LightData> lights =
			ResourceDescriptorHeap[NonUniformResourceIndex(lightsIndex)];
		for (uint i = 0u; i < count; ++i) {
		LightData light = lights[i];
		float3 toLight = light.positionRange.xyz - input.worldPosition;
		float distance = length(toLight);
		float3 l = light.directionIntensity.xyz;
		if (light.colorType.w > 0.5f) l = toLight / max(distance, 0.0001f);
		float ndl = saturate(dot(normal, l));
		float3 halfVector = normalize(l + view);
		float ndh = saturate(dot(normal, halfVector));
		float power = lerp(96.0f, 4.0f, roughness);
		float specular = pow(ndh, power) * (0.04f + 0.96f * metalness);
		result += light.colorType.rgb * light.directionIntensity.w * ndl *
					(base * (1.0f - metalness) + specular);
		}
		}
		return float4(result, baseColor.a * input.color.a);
}`;


export const MESHLET_SHADER_SOURCES = Object.freeze( {
	amplification: AMPLIFICATION,
	mesh: MESH,
	pixel: PIXEL,
} );
