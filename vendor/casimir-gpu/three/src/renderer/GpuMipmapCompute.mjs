import { waitShaderDiagnostic } from './UniformPacker.mjs';

function shaderSource( format ) {

	const srgb = format === 'rgba8unorm-srgb';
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
	${ srgb ? 'output[id.xy] = float4(LinearToSrgb(c.r), LinearToSrgb(c.g), LinearToSrgb(c.b), c.a);' :
		'output[id.xy] = c;' }
}`;

}

/** Synchronous, zero-readback GPU mip generation into single-mip UAVs. */
export class GpuMipmapCompute {

	constructor( device ) {

		this.device = device; this.pipelines = new Map(); this._preparing = new Map();

	}

	async _prepareFormat( format ) {

		if ( this.pipelines.has( format ) ) return this.pipelines.get( format );
		if ( this._preparing.has( format ) ) return this._preparing.get( format );
		const pending = ( async () => {

			const shader = this.device.createShaderModule( { source: shaderSource( format ),
				stage: 'compute', entryPoint: 'CSMain', target: 'cs_6_6' } );
			await waitShaderDiagnostic( this.device, shader, `GPU mip generation ${format}` );
			const pipeline = this.device.createComputePipeline( { shader, bindless: true } );
			if ( ! pipeline?.handle ) throw new Error( `GPU mip generation pipeline failed for ${format}` );
			const entry = { shader, pipeline };
			this.pipelines.set( format, entry );
			return entry;

		} )();
		this._preparing.set( format, pending );
		try {

			return await pending;

		} finally {

			this._preparing.delete( format );

		}

	}

	async prepare( formats = [ 'rgba8unorm', 'rgba8unorm-srgb', 'rgba16float', 'rgba32float' ] ) {

		await Promise.all( formats.map( ( format ) => this._prepareFormat( format ) ) );
		return this;

	}

	isPrepared( format ) {

		return this.pipelines.has( format );

	}

	generate( resource, format, width, height ) {

		const entry = this.pipelines.get( format );
		if ( ! entry ) throw new Error( `GPU mip generation pipeline is not prepared for ${format}` );
		const encoder = this.device.createCommandEncoder();
		const constants = new Uint32Array( 4 );
		let sourceWidth = width, sourceHeight = height;
		for ( let level = 1; sourceWidth > 1 || sourceHeight > 1; level ++ ) {

			const outputWidth = Math.max( 1, sourceWidth >> 1 );
			const outputHeight = Math.max( 1, sourceHeight >> 1 );
			constants[ 0 ] = this.device.getDescriptorIndex( resource, 'srv', level - 1 );
			constants[ 1 ] = this.device.getDescriptorIndex( resource, 'uav', level );
			constants[ 2 ] = outputWidth; constants[ 3 ] = outputHeight;
			encoder.dispatchCompute( { pipeline: entry.pipeline,
				workgroups: [ Math.ceil( outputWidth / 8 ), Math.ceil( outputHeight / 8 ), 1 ],
				constants } );
			sourceWidth = outputWidth; sourceHeight = outputHeight;

		}

		if ( ! encoder.submit( false ) ) throw new Error( 'GPU mip generation dispatch failed' );
		return true;

	}

	dispose() {

		for ( const entry of this.pipelines.values() ) {

			this.device.destroy( entry.pipeline ); this.device.destroy( entry.shader );

		}

		this.pipelines.clear();

	}

}
