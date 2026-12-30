import {
	ClampToEdgeWrapping, GreaterCompare, GreaterEqualCompare, NearestFilter,
	NearestMipmapLinearFilter, NearestMipmapNearestFilter,
} from '../upstream/constants.mjs';

/**
 * Unified 8 static samplers on register space4 (identical across both graphicsRootSig_ and bindlessRootSig_).
 */
export const samplerState = `
SamplerState CasimirLinearSampler : register( s0, space4 );
SamplerState CasimirLinearClampSampler : register( s1, space4 );
SamplerState CasimirPointSampler : register( s2, space4 );
SamplerState CasimirAnisoWrapSampler : register( s3, space4 );
SamplerComparisonState CasimirCmpLessEqualSampler : register( s4, space4 );
SamplerState CasimirPointWrapSampler : register( s5, space4 );
SamplerState CasimirAnisoClampSampler : register( s6, space4 );
SamplerComparisonState CasimirCmpGreaterSampler : register( s7, space4 );
`;

/**
 * Maps a Three.js Texture's wrap, filter, anisotropy, and compareFunction properties to a unified space4 static sampler.
 * @param {Record<string, unknown> | null | undefined} texture - Three.js Texture instance.
 * @param {boolean} [comparison=false] - Whether a hardware comparison sampler is required.
 * @returns {string} Declared HLSL sampler identifier.
 */
export function selectSamplerName( texture, comparison = false ) {

	if ( comparison || texture?.compareFunction ) {

		const fn = texture?.compareFunction;
		if ( fn === GreaterCompare || fn === GreaterEqualCompare ) return 'CasimirCmpGreaterSampler';
		return 'CasimirCmpLessEqualSampler';

	}

	const clamp = texture?.wrapS === ClampToEdgeWrapping || texture?.wrapT === ClampToEdgeWrapping;
	const point = texture?.magFilter === NearestFilter ||
		texture?.minFilter === NearestFilter ||
		texture?.minFilter === NearestMipmapNearestFilter ||
		texture?.minFilter === NearestMipmapLinearFilter;
	if ( point ) return clamp ? 'CasimirPointSampler' : 'CasimirPointWrapSampler';
	if ( Number( texture?.anisotropy || 1 ) > 1 ) return clamp ? 'CasimirAnisoClampSampler' : 'CasimirAnisoWrapSampler';
	return clamp ? 'CasimirLinearClampSampler' : 'CasimirLinearSampler';

}

/**
 * HLSL SM 6.6 bindless texture sampling, loading, compare, gather, cube, array, 3D, and storage helpers.
 */
export const textureHelpers = `
float4 CasimirTextureSample( uint srvIndex, float2 uv, SamplerState samp = CasimirLinearSampler ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.Sample( samp, uv );
}
float4 CasimirTextureSampleBias( uint srvIndex, float2 uv, float bias, SamplerState samp = CasimirLinearSampler ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleBias( samp, uv, bias );
}
float4 CasimirTextureSampleOffset( uint srvIndex, float2 uv, int2 texelOffset, SamplerState samp = CasimirLinearSampler ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	uint width, height; tex.GetDimensions( width, height );
	float2 invSize = float2( 1.0 / max( float( width ), 1.0 ), 1.0 / max( float( height ), 1.0 ) );
	return tex.Sample( samp, uv + float2( texelOffset ) * invSize );
}
float4 CasimirTextureSampleLevel( uint srvIndex, float2 uv, float level, SamplerState samp = CasimirLinearSampler ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleLevel( samp, uv, level );
}
float4 CasimirTextureSampleLevelOffset( uint srvIndex, float2 uv, float level, int2 texelOffset, SamplerState samp = CasimirLinearSampler ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	uint width, height, levels; tex.GetDimensions( uint( max( level, 0.0 ) ), width, height, levels );
	float2 invSize = float2( 1.0 / max( float( width ), 1.0 ), 1.0 / max( float( height ), 1.0 ) );
	return tex.SampleLevel( samp, uv + float2( texelOffset ) * invSize, level );
}
float4 CasimirTextureSampleGrad( uint srvIndex, float2 uv, float2 dx, float2 dy, SamplerState samp = CasimirLinearSampler ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleGrad( samp, uv, dx, dy );
}
float4 CasimirTextureSampleGradOffset( uint srvIndex, float2 uv, float2 dx, float2 dy, int2 texelOffset, SamplerState samp = CasimirLinearSampler ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	uint width, height; tex.GetDimensions( width, height );
	float2 invSize = float2( 1.0 / max( float( width ), 1.0 ), 1.0 / max( float( height ), 1.0 ) );
	return tex.SampleGrad( samp, uv + float2( texelOffset ) * invSize, dx, dy );
}
float4 CasimirTextureLoad( uint srvIndex, uint2 coordinate, uint level ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.Load( int3( coordinate, level ) );
}
float CasimirDepthTextureLoad( uint srvIndex, uint2 coordinate, uint level ) {
	Texture2D<float> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.Load( int3( coordinate, level ) );
}
float CasimirTextureSampleCompare( uint srvIndex, float2 uv, float compareValue, SamplerComparisonState samp = CasimirCmpLessEqualSampler ) {
	Texture2D<float> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleCmpLevelZero( samp, uv, compareValue );
}
float4 CasimirTextureGather( uint srvIndex, float2 uv, SamplerState samp = CasimirLinearClampSampler ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.GatherRed( samp, uv );
}
float4 CasimirTextureGatherCompare( uint srvIndex, float2 uv, float compareValue, SamplerComparisonState samp = CasimirCmpLessEqualSampler ) {
	Texture2D<float> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.GatherCmpRed( samp, uv, compareValue );
}
uint2 CasimirTextureSize( uint srvIndex, uint level ) {
	Texture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	uint width, height, levels; tex.GetDimensions( level, width, height, levels );
	return uint2( width, height );
}
float4 CasimirCubeSample( uint srvIndex, float3 dir, SamplerState samp = CasimirLinearClampSampler ) {
	TextureCube<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.Sample( samp, dir );
}
float4 CasimirCubeSampleBias( uint srvIndex, float3 dir, float bias, SamplerState samp = CasimirLinearClampSampler ) {
	TextureCube<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleBias( samp, dir, bias );
}
float4 CasimirCubeSampleLevel( uint srvIndex, float3 dir, float level, SamplerState samp = CasimirLinearClampSampler ) {
	TextureCube<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleLevel( samp, dir, level );
}
float4 CasimirCubeSampleGrad( uint srvIndex, float3 dir, float3 dx, float3 dy, SamplerState samp = CasimirLinearClampSampler ) {
	TextureCube<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleGrad( samp, dir, dx, dy );
}
uint2 CasimirCubeSize( uint srvIndex, uint level ) {
	TextureCube<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	uint width, height, levels; tex.GetDimensions( level, width, height, levels );
	return uint2( width, height );
}
float4 CasimirArraySample( uint srvIndex, float2 uv, float layer, SamplerState samp = CasimirLinearClampSampler ) {
	Texture2DArray<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.Sample( samp, float3( uv, layer ) );
}
float4 CasimirArraySampleLevel( uint srvIndex, float2 uv, float layer, float level, SamplerState samp = CasimirLinearClampSampler ) {
	Texture2DArray<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleLevel( samp, float3( uv, layer ), level );
}
float CasimirArraySampleCompare( uint srvIndex, float2 uv, float layer, float compareValue, SamplerComparisonState samp = CasimirCmpLessEqualSampler ) {
	Texture2DArray<float> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleCmpLevelZero( samp, float3( uv, layer ), compareValue );
}
float4 CasimirArrayLoad( uint srvIndex, uint2 coord, uint layer, uint level ) {
	Texture2DArray<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.Load( int4( coord, layer, level ) );
}
float4 CasimirTexture3DSample( uint srvIndex, float3 uvw, SamplerState samp = CasimirLinearClampSampler ) {
	Texture3D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.Sample( samp, uvw );
}
float4 CasimirTexture3DSampleLevel( uint srvIndex, float3 uvw, float level, SamplerState samp = CasimirLinearClampSampler ) {
	Texture3D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.SampleLevel( samp, uvw, level );
}
float4 CasimirTexture3DLoad( uint srvIndex, uint3 coord, uint level ) {
	Texture3D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return tex.Load( int4( coord, level ) );
}
float4 CasimirStorageTextureLoad( uint uavIndex, uint2 coord ) {
	RWTexture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( uavIndex ) ];
	return tex[ coord ];
}
void CasimirStorageTextureStore( uint uavIndex, uint2 coord, float4 value ) {
	RWTexture2D<float4> tex = ResourceDescriptorHeap[ NonUniformResourceIndex( uavIndex ) ];
	tex[ coord ] = value;
}
`;
