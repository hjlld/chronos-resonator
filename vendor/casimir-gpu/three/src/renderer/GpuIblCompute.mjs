import { waitShaderDiagnostic } from './UniformPacker.mjs';

const SOURCE = `
cbuffer IblParams : register(b0) {
	uint outputIndex; uint sourceIndex; uint outputWidth; uint outputHeight; uint level;
};
float RadicalInverse(uint value) {
	value = (value << 16u) | (value >> 16u);
	value = ((value & 0x55555555u) << 1u) | ((value & 0xAAAAAAAau) >> 1u);
	value = ((value & 0x33333333u) << 2u) | ((value & 0xCCCCCCCCu) >> 2u);
	return float(reversebits(value)) * 2.3283064365386963e-10f;
}
float3 Direction(uint x, uint y, uint width, uint height) {
	float phi = ((float(x) + 0.5f) / float(width) - 0.5f) * 6.28318530718f;
	float theta = (float(y) + 0.5f) / float(height) * 3.14159265359f;
	float sine = sin(theta);
	return float3(sine * cos(phi), cos(theta), sine * sin(phi));
}
float2 EquirectangularUv(float3 direction) {
	return float2(atan2(direction.z, direction.x) * 0.15915494309f + 0.5f,
		acos(clamp(direction.y, -1.0f, 1.0f)) * 0.31830988618f);
}
float3 SampleEnvironment(Texture2D<float4> source, float3 direction) {
	uint width = 1u, height = 1u;
	source.GetDimensions(width, height);
	float2 uv = EquirectangularUv(direction);
	float2 position = uv * float2(width, height) - 0.5f;
	float2 floorPosition = floor(position), fraction = position - floorPosition;
	int x0 = int(floorPosition.x), y0 = int(floorPosition.y);
	int x1 = (x0 + 1 + int(width)) % int(width);
	int y1 = clamp(y0 + 1, 0, int(height) - 1);
	x0 = (x0 + int(width)) % int(width); y0 = clamp(y0, 0, int(height) - 1);
	float3 a = source.Load(int3(x0, y0, 0)).rgb;
	float3 b = source.Load(int3(x1, y0, 0)).rgb;
	float3 c = source.Load(int3(x0, y1, 0)).rgb;
	float3 d = source.Load(int3(x1, y1, 0)).rgb;
	return lerp(lerp(a, b, fraction.x), lerp(c, d, fraction.x), fraction.y);
}
void Basis(float3 normal, out float3 tangent, out float3 bitangent) {
	float3 up = abs(normal.y) < 0.999f ? float3(0.0f, 1.0f, 0.0f) : float3(1.0f, 0.0f, 0.0f);
	tangent = normalize(cross(up, normal));
	bitangent = cross(normal, tangent);
}
float3 Ggx(Texture2D<float4> source, float3 normal, float roughness) {
	if (roughness <= 0.0f) return SampleEnvironment(source, normal);
	float3 tangent, bitangent; Basis(normal, tangent, bitangent);
	float alpha = max(roughness * roughness, 0.0025f), alpha2 = alpha * alpha;
	float weight = 0.0f; float3 sum = 0.0f;
	for (uint index = 0u; index < 64u; ++index) {
		float xi = (float(index) + 0.5f) / 64.0f, yi = RadicalInverse(index);
		float phi = 6.28318530718f * yi;
		float cosTheta = sqrt(max(0.0f, (1.0f - xi) / max(1.0f + (alpha2 - 1.0f) * xi, 1.0e-6f)));
		float sinTheta = sqrt(max(0.0f, 1.0f - cosTheta * cosTheta));
		float3 halfVector = float3(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta);
		float3 lightLocal = float3(2.0f * halfVector.z * halfVector.x,
			2.0f * halfVector.z * halfVector.y, 2.0f * halfVector.z * halfVector.z - 1.0f);
		float3 light = tangent * lightLocal.x + bitangent * lightLocal.y + normal * lightLocal.z;
		float noL = saturate(dot(light, normal));
		float contribution = noL / max(halfVector.z * halfVector.z, 1.0e-5f);
		if (contribution <= 1.0e6f) { sum += SampleEnvironment(source, light) * contribution; weight += contribution; }
	}
	return sum / max(weight, 1.0e-5f);
}
float3 Diffuse(Texture2D<float4> source, float3 normal) {
	float3 tangent, bitangent; Basis(normal, tangent, bitangent);
	float3 sum = 0.0f;
	for (uint index = 0u; index < 64u; ++index) {
		float xi = (float(index) + 0.5f) / 64.0f, yi = RadicalInverse(index);
		float phi = 6.28318530718f * yi, radius = sqrt(xi), z = sqrt(max(0.0f, 1.0f - xi));
		float3 light = tangent * (cos(phi) * radius) + bitangent * (sin(phi) * radius) + normal * z;
		sum += SampleEnvironment(source, light);
	}
	return sum / 64.0f;
}
[numthreads(8, 8, 1)] void CSMain(uint3 id : SV_DispatchThreadID) {
	if (id.x >= outputWidth || id.y >= outputHeight) return;
	Texture2D<float4> source = ResourceDescriptorHeap[NonUniformResourceIndex(sourceIndex)];
	RWTexture2D<float4> output = ResourceDescriptorHeap[NonUniformResourceIndex(outputIndex)];
	float3 normal = Direction(id.x, id.y, outputWidth, outputHeight);
	float3 color = level < 5u ? Ggx(source, normal, float(level) * 0.25f) : Diffuse(source, normal);
	output[id.xy] = float4(max(color, 0.0f), 1.0f);
}`;

/** Compiles and dispatches the native GPU equirectangular IBL prefilter. */
export class GpuIblCompute {

	constructor( device ) {

		this.device = device; this.compiled = false; this.shader = null; this.pipeline = null;
		this._preparing = null;

	}

	async prepare() {

		if ( this.compiled ) return true;
		if ( this._preparing ) return this._preparing;
		this._preparing = ( async () => {

			this.shader = this.device.createShaderModule( { source: SOURCE, stage: 'compute',
				entryPoint: 'CSMain', target: 'cs_6_6' } );
			await waitShaderDiagnostic( this.device, this.shader, 'GPU environment IBL' );
			this.pipeline = this.device.createComputePipeline( { shader: this.shader, bindless: true } );
			if ( ! this.pipeline?.handle ) throw new Error( 'GPU environment IBL pipeline creation failed' );
			this.compiled = true;
			return true;

		} )();
		try {

			return await this._preparing;

		} finally {

			this._preparing = null;

		}

	}

	generate( source, output ) {

		if ( ! this.compiled ) throw new Error( 'GPU environment IBL is not prepared' );
		const encoder = this.device.createCommandEncoder();
		for ( let level = 0, width = 256, height = 128; level < 6; level ++, width >>= 1, height >>= 1 ) {

			encoder.dispatchCompute( { pipeline: this.pipeline,
				workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
				constants: new Uint32Array( [
					this.device.getDescriptorIndex( output, 'uav', level ),
					this.device.getDescriptorIndex( source, 'srv' ),
					width, height, level,
				] ) } );

		}

		if ( ! encoder.submit( false ) ) throw new Error( 'GPU environment IBL dispatch failed' );
		return true;

	}

	dispose() {

		this.device.destroy( this.pipeline ); this.device.destroy( this.shader );
		this.pipeline = null; this.shader = null; this.compiled = false;

	}

}
