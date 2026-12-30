/**
 * Generates SM 6.6 bindless compute HLSL for 2D or 2D-array/cubemap box-filter mipmap downsampling.
 * @param {string} format - Target texture format string.
 * @param {boolean} [isArray=false] - Whether to sample and write `Texture2DArray` / `RWTexture2DArray`.
 * @returns {string} HLSL compute shader source.
 */
export function mipmapComputeShaderSource( format, isArray = false ) {

	const srgb = format === 'rgba8unorm-srgb';
	const writeExpr = srgb
		? 'float4(LinearToSrgb(c.r), LinearToSrgb(c.g), LinearToSrgb(c.b), c.a)' : 'c';
	if ( isArray ) {

		return `
cbuffer MipParams : register(b0) {
	uint sourceIndex; uint outputIndex; uint outputWidth; uint outputHeight; uint baseLayer; uint layerCount;
};
float LinearToSrgb(float value) {
	float c = saturate(value);
	return c <= 0.0031308f ? c * 12.92f : 1.055f * pow(c, 1.0f / 2.4f) - 0.055f;
}
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
	if (id.x >= outputWidth || id.y >= outputHeight || id.z >= layerCount) return;
	uint layer = baseLayer + id.z;
	Texture2DArray<float4> source = ResourceDescriptorHeap[NonUniformResourceIndex(sourceIndex)];
	RWTexture2DArray<float4> output = ResourceDescriptorHeap[NonUniformResourceIndex(outputIndex)];
	int2 pixel = int2(id.xy * 2u);
	uint sourceWidth, sourceHeight, elements;
	source.GetDimensions(sourceWidth, sourceHeight, elements);
	int2 maximum = int2(sourceWidth, sourceHeight) - 1;
	float4 c = (source.Load(int4(clamp(pixel, int2(0, 0), maximum), layer, 0)) +
		source.Load(int4(clamp(pixel + int2(1, 0), int2(0, 0), maximum), layer, 0)) +
		source.Load(int4(clamp(pixel + int2(0, 1), int2(0, 0), maximum), layer, 0)) +
		source.Load(int4(clamp(pixel + int2(1, 1), int2(0, 0), maximum), layer, 0))) * 0.25f;
	output[uint3(id.xy, layer)] = ${ writeExpr };
}`;

	}

	return `
cbuffer MipParams : register(b0) {
	uint sourceIndex; uint outputIndex; uint outputWidth; uint outputHeight;
};
float LinearToSrgb(float value) {
	float c = saturate(value);
	return c <= 0.0031308f ? c * 12.92f : 1.055f * pow(c, 1.0f / 2.4f) - 0.055f;
}
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
	if (id.x >= outputWidth || id.y >= outputHeight) return;
	Texture2D<float4> source = ResourceDescriptorHeap[NonUniformResourceIndex(sourceIndex)];
	RWTexture2D<float4> output = ResourceDescriptorHeap[NonUniformResourceIndex(outputIndex)];
	int2 pixel = int2(id.xy * 2u);
	uint sourceWidth, sourceHeight;
	source.GetDimensions(sourceWidth, sourceHeight);
	int2 maximum = int2(sourceWidth, sourceHeight) - 1;
	float4 c = (source.Load(int3(clamp(pixel, int2(0, 0), maximum), 0)) +
		source.Load(int3(clamp(pixel + int2(1, 0), int2(0, 0), maximum), 0)) +
		source.Load(int3(clamp(pixel + int2(0, 1), int2(0, 0), maximum), 0)) +
		source.Load(int3(clamp(pixel + int2(1, 1), int2(0, 0), maximum), 0))) * 0.25f;
	output[id.xy] = ${ writeExpr };
}`;

}
