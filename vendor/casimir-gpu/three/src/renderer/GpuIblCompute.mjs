import { waitShaderDiagnostic } from './UniformPacker.mjs';

const CUBE_SOURCE = `
SamplerState CasimirLinearWrapSampler : register(s0);
cbuffer IblParams : register(b0) {
	uint outputIndex; uint sourceIndex; uint faceSize; uint level;
};
float RadicalInverse(uint value) {
	value = (value << 16u) | (value >> 16u);
	value = ((value & 0x55555555u) << 1u) | ((value & 0xAAAAAAAau) >> 1u);
	value = ((value & 0x33333333u) << 2u) | ((value & 0xCCCCCCCCu) >> 2u);
	return float(reversebits(value)) * 2.3283064365386963e-10f;
}
float3 CubeDirection(uint face, float u, float v) {
	if (face == 0u) return normalize(float3( 1.0f, -v, -u));
	if (face == 1u) return normalize(float3(-1.0f, -v,  u));
	if (face == 2u) return normalize(float3( u,  1.0f,  v));
	if (face == 3u) return normalize(float3( u, -1.0f, -v));
	if (face == 4u) return normalize(float3( u, -v,  1.0f));
	return normalize(float3(-u, -v, -1.0f));
}
float3 SampleEnvironment(Texture2D<float4> source, float3 direction) {
	float2 uv = float2(atan2(direction.z, direction.x) * 0.15915494309f + 0.5f,
		acos(clamp(direction.y, -1.0f, 1.0f)) * 0.31830988618f);
	return source.SampleLevel(CasimirLinearWrapSampler, uv, 0.0f).rgb;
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
	if (id.x >= faceSize || id.y >= faceSize || id.z >= 6u) return;
	Texture2D<float4> source = ResourceDescriptorHeap[NonUniformResourceIndex(sourceIndex)];
	RWTexture2DArray<float4> output = ResourceDescriptorHeap[NonUniformResourceIndex(outputIndex)];
	float u = ((float(id.x) + 0.5f) / float(faceSize)) * 2.0f - 1.0f;
	float v = ((float(id.y) + 0.5f) / float(faceSize)) * 2.0f - 1.0f;
	float3 normal = CubeDirection(id.z, u, v);
	float3 color = level < 5u ? Ggx(source, normal, float(level) * 0.25f) : Diffuse(source, normal);
	output[id] = float4(max(color, 0.0f), 1.0f);
}`;

/** Compiles and dispatches native D3D12 TextureCube IBL prefilter (6 faces x 6 mip levels). */
export class GpuIblCompute {

	constructor( device ) {

		this.device = device; this.compiled = false; this.shader = null; this.pipeline = null;
		this._preparing = null;

	}

	async prepare() {

		if ( this.compiled ) return true;
		if ( this._preparing ) return this._preparing;
		this._preparing = ( async () => {

			this.shader = this.device.createShaderModule( { source: CUBE_SOURCE, stage: 'compute',
				entryPoint: 'CSMain', target: 'cs_6_6' } );
			await waitShaderDiagnostic( this.device, this.shader, 'GPU TextureCube IBL' );
			this.pipeline = this.device.createComputePipeline( { shader: this.shader, bindless: true } );
			if ( ! this.pipeline?.handle ) throw new Error( 'GPU TextureCube IBL pipeline creation failed' );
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

		if ( ! this.compiled ) throw new Error( 'GPU TextureCube IBL is not prepared' );
		const encoder = this.device.createCommandEncoder();
		const baseSize = output.width || 128;
		encoder.barrier?.( [
			{ resource: source, stateAfter: 'srv_compute' },
			{ resource: output, stateAfter: 'uav' },
		] );
		for ( let level = 0, faceSize = baseSize; level < 6; level ++, faceSize = Math.max( 1, faceSize >> 1 ) ) {

			encoder.dispatchCompute( { pipeline: this.pipeline,
				workgroups: [ Math.ceil( faceSize / 8 ), Math.ceil( faceSize / 8 ), 6 ],
				explicitSync: true,
				constants: new Uint32Array( [
					this.device.getDescriptorIndex( output, 'uav', level ),
					this.device.getDescriptorIndex( source, 'srv' ),
					faceSize, level,
				] ) } );

		}

		encoder.barrier?.( [ { resource: output, stateAfter: 'srv' } ] );
		if ( ! encoder.submit( false ) ) throw new Error( 'GPU TextureCube IBL dispatch failed' );
		return true;

	}

	dispose() {

		this.device.destroy( this.pipeline ); this.device.destroy( this.shader );
		this.pipeline = null; this.shader = null; this.compiled = false;

	}

}
