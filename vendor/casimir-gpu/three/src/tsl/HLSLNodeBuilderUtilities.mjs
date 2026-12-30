import { context } from '../upstream/nodes/core/ContextNode.mjs';
import { WebGPUCoordinateSystem } from '../upstream/constants.mjs';

export const types = {
	float: 'float', int: 'int', uint: 'uint', bool: 'bool', color: 'float3',
	vec2: 'float2', vec3: 'float3', vec4: 'float4',
	ivec2: 'int2', ivec3: 'int3', ivec4: 'int4',
	uvec2: 'uint2', uvec3: 'uint3', uvec4: 'uint4',
	bvec2: 'bool2', bvec3: 'bool3', bvec4: 'bool4',
	mat2: 'float2x2', mat3: 'float3x3', mat4: 'float4x4',
};

export const methods = {
	mix: 'lerp', fract: 'frac', inversesqrt: 'rsqrt', dFdx: 'ddx', dFdy: 'ddy',
	dpdx: 'ddx', dpdy: 'ddy', fwidth: 'fwidth', atan: 'atan2',
	equal: 'CasimirEqual', notEqual: 'CasimirNotEqual', lessThan: 'CasimirLessThan',
	greaterThan: 'CasimirGreaterThan', lessThanEqual: 'CasimirLessThanEqual',
	greaterThanEqual: 'CasimirGreaterThanEqual', mod: 'CasimirMod', mod_float: 'CasimirMod',
	mod_vec2: 'CasimirMod', mod_vec3: 'CasimirMod', mod_vec4: 'CasimirMod',
	bitcast: 'asfloat', floatpack_snorm_2x16: 'CasimirPackSnorm2x16',
	floatpack_unorm_2x16: 'CasimirPackUnorm2x16',
	floatunpack_snorm_2x16: 'CasimirUnpackSnorm2x16',
	floatunpack_unorm_2x16: 'CasimirUnpackUnorm2x16',
};

export const attributeSemantics = {
	position: [ 0, 'POSITION' ], normal: [ 0, 'NORMAL' ], uv: [ 0, 'TEXCOORD', 0 ],
	uv1: [ 0, 'TEXCOORD', 1 ], color: [ 0, 'COLOR', 0 ], tangent: [ 0, 'TANGENT' ],
	skinIndex: [ 0, 'BLENDINDICES', 0 ], skinWeight: [ 0, 'BLENDWEIGHTS', 0 ],
};

export const samplerState = `
SamplerState CasimirLinearSampler : register( s0 );
SamplerState CasimirPointSampler : register( s2 );
`;

export const numericHelpers = `
float CasimirMod( float x, float y ) { return x - y * floor( x / y ); }
float2 CasimirMod( float2 x, float2 y ) { return x - y * floor( x / y ); }
float3 CasimirMod( float3 x, float3 y ) { return x - y * floor( x / y ); }
float4 CasimirMod( float4 x, float4 y ) { return x - y * floor( x / y ); }
float CasimirMul( float a, float b ) { return a * b; }
float2 CasimirMul( float2 a, float2 b ) { return a * b; }
float3 CasimirMul( float3 a, float3 b ) { return a * b; }
float4 CasimirMul( float4 a, float4 b ) { return a * b; }
float2 CasimirMul( float a, float2 b ) { return a * b; }
float3 CasimirMul( float a, float3 b ) { return a * b; }
float4 CasimirMul( float a, float4 b ) { return a * b; }
float2 CasimirMul( float2 a, float b ) { return a * b; }
float3 CasimirMul( float3 a, float b ) { return a * b; }
float4 CasimirMul( float4 a, float b ) { return a * b; }
float2 CasimirMul( float2x2 a, float2 b ) { return mul( a, b ); }
float3 CasimirMul( float3x3 a, float3 b ) { return mul( a, b ); }
float4 CasimirMul( float4x4 a, float4 b ) { return mul( a, b ); }
float4 CasimirMul( float4x4 a, float3 b ) { return mul( a, float4( b, 0.0 ) ); }
float2 CasimirMul( float2 a, float2x2 b ) { return mul( a, b ); }
float3 CasimirMul( float3 a, float3x3 b ) { return mul( a, b ); }
float4 CasimirMul( float4 a, float4x4 b ) { return mul( a, b ); }
float2x2 CasimirMul( float2x2 a, float2x2 b ) { return mul( a, b ); }
float3x3 CasimirMul( float3x3 a, float3x3 b ) { return mul( a, b ); }
float4x4 CasimirMul( float4x4 a, float4x4 b ) { return mul( a, b ); }
`;

export const textureHelpers = `
float4 CasimirTextureSample( uint srvIndex, float2 uv ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return texture.Sample( CasimirLinearSampler, uv );
}
float4 CasimirTextureSampleLevel( uint srvIndex, float2 uv, float level ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return texture.SampleLevel( CasimirLinearSampler, uv, level );
}
float4 CasimirTextureSampleGrad( uint srvIndex, float2 uv, float2 dx, float2 dy ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return texture.SampleGrad( CasimirLinearSampler, uv, dx, dy );
}
float4 CasimirTextureLoad( uint srvIndex, uint2 coordinate, uint level ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	return texture.Load( int3( coordinate, level ) );
}
uint2 CasimirTextureSize( uint srvIndex, uint level ) {
	Texture2D<float4> texture = ResourceDescriptorHeap[ NonUniformResourceIndex( srvIndex ) ];
	uint width, height, levels;
	texture.GetDimensions( level, width, height, levels );
	return uint2( width, height );
}
`;

export function createFacade( renderer ) {

	const backend = {
		capabilities: {
			getUniformBufferLimit: () => 65536,
			getMaxAnisotropy: () => 16,
		},
	};
	return new Proxy( renderer || {}, {
		get( target, property ) {

			if ( property === 'contextNode' ) return target.contextNode?.isContextNode ? target.contextNode : context( {} );
			if ( property === 'backend' ) return backend;
			if ( property === 'library' ) return target.library || { fromMaterial: ( material ) => material?.isNodeMaterial ? material : null };
			if ( property === 'lighting' ) return target.lighting || { enabled: false };
			if ( property === 'coordinateSystem' ) return WebGPUCoordinateSystem;
			if ( property === 'debug' ) return { ...( target.debug || {} ),
				diagnostics: { keywords: true, ...( target.debug?.diagnostics || {} ) } };
			if ( property === 'isRenderer' ) return target.isRenderer ?? true;
			if ( property === 'getRenderTarget' ) return typeof target.getRenderTarget === 'function' ? target.getRenderTarget.bind( target ) : () => null;
			if ( property === 'getCanvasTarget' ) return typeof target.getCanvasTarget === 'function' ? target.getCanvasTarget.bind( target ) : () => null;
			if ( property === 'getMRT' ) return typeof target.getMRT === 'function' ? target.getMRT.bind( target ) : () => null;
			if ( property === 'hasCompatibility' ) return typeof target.hasCompatibility === 'function' ? target.hasCompatibility.bind( target ) : () => false;
			if ( property === 'shadowMap' ) return target.shadowMap || { enabled: false };
			if ( property === 'reversedDepthBuffer' ) return target.reversedDepthBuffer ?? true;
			if ( property === 'logarithmicDepthBuffer' ) return target.logarithmicDepthBuffer ?? false;
			if ( property === 'outputColorSpace' ) return target.outputColorSpace || 'srgb';
			if ( property === 'currentSamples' ) return target.currentSamples ?? 0;
			const value = Reflect.get( target, property ); return typeof value === 'function' ? value.bind( target ) : value;

		},
	} );

}

export function expandScalarSplats( source ) {

	const expression = /\b(float|int|uint|bool)([234])\(/g;
	let cursor = 0, output = '', match;
	while ( ( match = expression.exec( source ) ) !== null ) {

		const open = expression.lastIndex, start = match.index;
		let depth = 1, close = open;
		while ( ++ close < source.length && depth > 0 ) {

			if ( source[ close ] === '(' ) depth ++;
			else if ( source[ close ] === ')' ) depth --;

		}

		if ( depth !== 0 ) break;
		const body = source.slice( open, close - 1 ), argumentsList = [];
		let argumentStart = 0, argumentDepth = 0, commas = 0;
		for ( let index = 0; index < body.length; index ++ ) {

			if ( body[ index ] === '(' ) argumentDepth ++;
			else if ( body[ index ] === ')' ) argumentDepth --;
			else if ( body[ index ] === ',' && argumentDepth === 0 ) {

				argumentsList.push( body.slice( argumentStart, index ).trim() ); argumentStart = index + 1; commas ++;

			}

		}

		argumentsList.push( body.slice( argumentStart ).trim() );
		if ( commas === 0 ) {

			const value = expandScalarSplats( argumentsList[ 0 ] );
			output += source.slice( cursor, start ) + `${ match[ 1 ] }${ match[ 2 ] }( ${
				Array( Number( match[ 2 ] ) ).fill( value ).join( ', ' ) } )`;
			cursor = close; expression.lastIndex = cursor;

		} else {

			expression.lastIndex = open + 1;

		}

	}

	return output + source.slice( cursor );

}
