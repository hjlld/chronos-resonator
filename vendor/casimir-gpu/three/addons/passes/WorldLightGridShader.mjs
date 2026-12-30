/**
 * HLSL SM 6.6 compute kernel that bins up to 128 analytic lights into a self-describing
 * world-space 3D bitmask grid for multi-bounce ray tracing and many-light direct lighting.
 * Directional lights and unbounded (range <= 0) lights are placed in the global mask so
 * no physically unbounded Three.js light is ever falsely culled.
 * @type {string}
 */
export const WORLD_LIGHT_GRID_BUILD_HLSL = `
cbuffer WorldLightGridParams : register(b0) {
		uint4 resources;  // x = lightsSrv, y = gridUav, z = lightCount, w = totalCells
		uint4 dims;       // x = dimX, y = dimY, z = dimZ, w = reserved
		float4 originCell; // xyz = gridOrigin, w = cellSizeX
		float4 cellSizeYZ; // x = cellSizeY, y = cellSizeZ, z = invCellX, w = invCellY
		float4 invCellZPad; // x = invCellZ, yzw = reserved
};

struct LightData {
		float4 positionRange;
		float4 directionIntensity;
		float4 colorType;
		float4 spot;
};

void SetBit128(inout uint4 mask, uint index) {
		uint word = index >> 5u;
		uint bit = 1u << (index & 31u);
		if (word == 0u) mask.x |= bit;
		else if (word == 1u) mask.y |= bit;
		else if (word == 2u) mask.z |= bit;
		else if (word == 3u) mask.w |= bit;
}

bool SphereIntersectsAabb(float3 center, float radius, float3 boxMin, float3 boxMax) {
		float3 closest = clamp(center, boxMin, boxMax);
		float3 delta = center - closest;
		return dot(delta, delta) <= radius * radius;
}

[numthreads(64, 1, 1)]
void BuildWorldLightGridCS(uint3 tid : SV_DispatchThreadID) {
		uint cellIdx = tid.x;
		if (cellIdx >= resources.w) return;

		RWStructuredBuffer<uint4> grid = ResourceDescriptorHeap[NonUniformResourceIndex(resources.y)];
		uint lightCount = min(resources.z, 128u);

		uint dimX = max(dims.x, 1u);
		uint dimY = max(dims.y, 1u);
		uint dimZ = max(dims.z, 1u);
		float3 cellSize = float3(originCell.w, cellSizeYZ.x, cellSizeYZ.y);

		uint xy = dimX * dimY;
		uint cz = cellIdx / xy;
		uint rem = cellIdx - cz * xy;
		uint cy = rem / dimX;
		uint cx = rem - cy * dimX;

		float3 boxMin = originCell.xyz + float3(float(cx), float(cy), float(cz)) * cellSize;
		float3 boxMax = boxMin + cellSize;

		uint4 cellMask = uint4(0u, 0u, 0u, 0u);
		uint4 globalMask = uint4(0u, 0u, 0u, 0u);

		if (lightCount > 0u && resources.x != 0u) {
			StructuredBuffer<LightData> lights = ResourceDescriptorHeap[NonUniformResourceIndex(resources.x)];
			[loop]
			for (uint i = 0u; i < lightCount; ++i) {
				LightData light = lights[i];
				float intensity = light.directionIntensity.w;
				if (intensity <= 1.0e-6f) continue;
				bool isDirectional = light.colorType.w < 0.5f;
				float range = light.positionRange.w;
				if (isDirectional || range <= 0.0f) {
					SetBit128(globalMask, i);
				} else if (SphereIntersectsAabb(light.positionRange.xyz, range, boxMin, boxMax)) {
					SetBit128(cellMask, i);
				}
			}
		}

		if (cellIdx == 0u) {
			grid[0] = uint4(asuint(originCell.x), asuint(originCell.y), asuint(originCell.z), asuint(cellSizeYZ.z));
			grid[1] = uint4(asuint(cellSizeYZ.w), asuint(invCellZPad.x), (dimX & 0xffffu) | ((dimY & 0xffffu) << 16u), dimZ);
			grid[2] = globalMask;
		}
		grid[3u + cellIdx] = cellMask;
}
`;
