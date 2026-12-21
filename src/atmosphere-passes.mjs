/**
 * Chronos Resonator v3.0 — true world-space volumetric atmosphere and
 * compute-driven GPU particles. The atmosphere pass consumes the linear HDR
 * target, G-Buffer depth and optional DXR TLAS and replaces state.colorTarget
 * before Bloom. No pixel readback or image assets are used by either system.
 */

import {
	BlendMode,
	BufferUsage,
	GpuTextureFormat,
	TextureUsage,
	VertexFormat,
} from '@casimir-gpu/gpu';
import { PostPassBase, constantFloat } from '@casimir-gpu/three/addons/passes/PostPassBase.mjs';
import { CORE_CENTER } from './scene-spec.mjs?v=3.0.0';

const _bits = new Float32Array( 1 );
const _words = new Uint32Array( _bits.buffer );
const floatBits = ( value ) => {

	_bits[ 0 ] = Number( value ) || 0;
	return _words[ 0 ] >>> 0;

};

const POST_UPSCALER_DUST_HLSL = `
	cbuffer Params : register(b0) { uint4 gParams[16]; };

	float DustHash( float2 p ) {
		float3 p3 = frac( float3( p.xyx ) * 0.1031 );
		p3 += dot( p3, p3.yzx + 33.33 );
		return frac( ( p3.x + p3.y ) * p3.z );
	}
	float2 DustHash2( float2 p ) {
		float n = DustHash( p );
		return float2( n, DustHash( p + n * 19.19 + 4.7 ) );
	}

	[numthreads(8, 8, 1 )]
	void CSMain( uint3 id : SV_DispatchThreadID ) {
		uint2 dims = uint2( gParams[0].z, gParams[0].w );
		if ( any( id.xy >= dims ) ) return;
		Texture2D<float4> inputTexture = ResourceDescriptorHeap[gParams[0].x];
		RWTexture2D<float4> outputTexture = ResourceDescriptorHeap[gParams[0].y];
		Texture2D<float> sceneDepth = ResourceDescriptorHeap[gParams[1].z];

		float2 uv = ( float2( id.xy ) + 0.5 ) / float2( dims );
		float3 color = inputTexture.Load( int3( id.xy, 0 ) ).rgb;
		float time = asfloat( gParams[4].x );
		float pixelScale = max( float( dims.y ) / 2160.0, 0.35 );

		// Reversed-Z G-buffer: near is 1, far is 0. The minimum of the
		// conservative 2x2 footprint is therefore its farthest depth. Any near
		// machinery pixel suppresses background motes across the full 4K halo.
		uint depthW, depthH;
		sceneDepth.GetDimensions( depthW, depthH );
		int2 dp = int2( floor( uv * float2( depthW, depthH ) ) );
		int2 dhi = int2( depthW - 1, depthH - 1 );
		float farDepth = min(
			min( sceneDepth.Load( int3( clamp( dp, int2(0,0), dhi ), 0 ) ),
				sceneDepth.Load( int3( clamp( dp + int2(1,0), int2(0,0), dhi ), 0 ) ) ),
			min( sceneDepth.Load( int3( clamp( dp + int2(0,1), int2(0,0), dhi ), 0 ) ),
				sceneDepth.Load( int3( clamp( dp + int2(1,1), int2(0,0), dhi ), 0 ) ) ) );
		float visibility = 1.0 - smoothstep( 0.34, 0.49, farDepth );

		float cellSize = 54.0 * pixelScale;
		float2 cellCoord = floor( float2( id.xy ) / cellSize );
		float3 dust = float3( 0.0, 0.0, 0.0 );
		for ( int oy = -1; oy <= 1; oy ++ ) {
			for ( int ox = -1; ox <= 1; ox ++ ) {
				float2 cell = cellCoord + float2( ox, oy );
				float2 rnd = DustHash2( cell );
				float occupancy = DustHash( cell + 73.17 );
				if ( occupancy > 0.82 ) continue;
				float travel = 0.18 + rnd.x * 0.44;
				float2 center = ( cell + float2( 0.18 + 0.64 * rnd.x, 0.18 + 0.64 * rnd.y ) ) * cellSize;
				center += float2( sin( time * travel + rnd.y * 6.2831 ),
					cos( time * travel * 0.73 + rnd.x * 6.2831 ) ) * 1.4 * pixelScale;
				float radius = lerp( 1.30, 2.40, rnd.x ) * pixelScale;
				float2 delta = ( float2( id.xy ) + 0.5 - center ) / radius;
				float r2 = dot( delta, delta );
				if ( r2 > 4.6 ) continue;
				float airy = saturate( exp( -r2 * 2.9 ) * 0.86 + exp( -r2 * 0.62 ) * 0.14 );

				float2 q = center / float2( dims );
				float beamX = ( q.x - 0.51 ) / 0.23;
				float beam = exp( -beamX * beamX ) *
					smoothstep( 0.92, 0.12, q.y );
				float cyan = smoothstep( 0.58, 0.96, q.x ) *
					smoothstep( 0.22, 0.82, q.y );
				float forge = ( 1.0 - smoothstep( 0.04, 0.29, q.x ) ) *
					smoothstep( 0.48, 0.92, q.y );
				float ambient = 0.08 + 0.14 * rnd.y;
				float radiance = ambient + beam * ( 1.2 + 1.4 * rnd.y ) +
					cyan * ( 0.30 + 0.50 * rnd.x ) + forge * ( 1.8 + 1.6 * rnd.x );
				float3 tint = lerp( float3( 0.62, 0.76, 0.92 ), float3( 1.0, 0.91, 0.76 ), saturate( beam + forge ) );
				tint = lerp( tint, float3( 0.36, 0.86, 1.0 ), cyan * 0.72 );
				tint = lerp( tint, float3( 1.0, 0.31, 0.075 ), forge * 0.88 );
				dust += tint * radiance * airy;
			}
		}
		outputTexture[id.xy] = float4( max( color + dust * 0.68 * visibility, 0.0 ), 1.0 );
	}
`;

/**
 * Output-resolution HDR Tyndall dust injected after spatial upscaling and
 * before Bloom. It refuses foreground pixels using a conservative sampled
 * G-buffer depth footprint and keeps every mote at a 2.6-4.8 px 4K diameter.
 */
class LegacyChronosAtmosphericDustPass extends PostPassBase {

	constructor( options = {} ) {

		this.THREE = options.THREE;
		super( { ...options, needsGBuffer: true }, 'ChronosAtmosphericDustPass',
			POST_UPSCALER_DUST_HLSL );
		this.timeSeconds = Number( options.timeSeconds || 0 );
		this.enabled = options.enabled !== false;

	}

	pack( constants, context ) {

		const g = context.gBuffer || context.renderState?.gBuffer;
		if ( ! g?.depth?.handle ) throw new Error( 'ChronosAtmosphericDustPass requires gBuffer.depth' );
		constants[ 6 ] = this.device.getDescriptorIndex( g.depth, 'srv' );
		constants[ 16 ] = constantFloat( this.timeSeconds );
		return constants;

	}

}

function d3d12ViewProjection( THREE, camera, target ) {

	target.copy( camera.projectionMatrix );
	const e = target.elements;
	for ( let column = 0; column < 4; column ++ ) {

		const z = column * 4 + 2;
		e[ z ] = 0.5 * ( e[ z ] + e[ column * 4 + 3 ] );

	}
	return target.multiply( camera.matrixWorldInverse );

}

const PROJECTED_DUST_VERTEX_HLSL = `
	cbuffer DustParams : register( b0 ) {
		float4x4 viewProj;
		float4 cameraPos;
		float4 outputSize;
		uint depthIndex;
		float reserved0;
		float reserved1;
		float reserved2;
	};
	struct DIn {
		float4 center : POSITION;
		float4 color : COLOR;
		float2 uv : TEXCOORD0;
	};
	struct DOut {
		float4 position : SV_POSITION;
		float4 color : COLOR;
		float2 uv : TEXCOORD0;
		float particleRevZ : TEXCOORD1;
		float fade : TEXCOORD2;
	};
	DOut VSMain( DIn input ) {
		DOut output = (DOut)0;
		float4 clip = mul( viewProj, float4( input.center.xyz, 1.0 ) );
		if ( clip.w <= 0.25 ) {
			output.position = float4( 0.0, 0.0, -2.0, 1.0 );
			return output;
		}
		float2 corner = input.uv * 2.0 - 1.0;
		float pixelScale = max( outputSize.y / 2160.0, 0.5 );
		float radiusPx = clamp( 250.0 / max( clip.w, 0.25 ), 1.30, 2.40 ) * pixelScale;
		clip.xy += corner * radiusPx * 2.0 / outputSize.xy * clip.w;
		output.position = clip;
		output.color = input.color;
		output.uv = input.uv;
		output.particleRevZ = saturate( clip.z / clip.w );
		float cameraDistance = length( input.center.xyz - cameraPos.xyz );
		output.fade = saturate( ( cameraDistance - 1.20 ) / 0.60 );
		return output;
	}
`;

const PROJECTED_DUST_PIXEL_HLSL = `
	cbuffer DustParams : register( b0 ) {
		float4x4 viewProj;
		float4 cameraPos;
		float4 outputSize;
		uint depthIndex;
		float reserved0;
		float reserved1;
		float reserved2;
	};
	struct PIn {
		float4 position : SV_POSITION;
		float4 color : COLOR;
		float2 uv : TEXCOORD0;
		float particleRevZ : TEXCOORD1;
		float fade : TEXCOORD2;
	};
	float4 PSMain( PIn input ) : SV_TARGET {
		float2 uv = input.position.xy / outputSize.xy;
		Texture2D<float> sceneDepth = ResourceDescriptorHeap[NonUniformResourceIndex(depthIndex)];
		uint width, height;
		sceneDepth.GetDimensions(width, height);
		int2 dp = int2(floor(uv * float2(width, height)));
		int2 hi = int2(width - 1, height - 1);
		float farSceneRevZ = min(
			min(sceneDepth.Load(int3(clamp(dp, int2(0,0), hi), 0)),
				sceneDepth.Load(int3(clamp(dp + int2(1,0), int2(0,0), hi), 0))),
			min(sceneDepth.Load(int3(clamp(dp + int2(0,1), int2(0,0), hi), 0)),
				sceneDepth.Load(int3(clamp(dp + int2(1,1), int2(0,0), hi), 0))));
		float visibility = smoothstep(farSceneRevZ - 0.0008, farSceneRevZ + 0.0002,
			input.particleRevZ);
		float2 q = input.uv * 2.0 - 1.0;
		float core = exp(-dot(q, q) * 3.4);
		float halo = exp(-dot(q, q) * 1.15);
		float airy = core * 0.84 + halo * 0.16;
		return float4(max(input.color.rgb * airy * visibility * input.fade, 0.0), 1.0);
	}
`;

/** Adds the computed 3D particles onto the post-upscaler 4K HDR target. */
export class ChronosAtmosphericDustPass {

	constructor( options = {} ) {

		this.THREE = options.THREE;
		this.id = options.id || 'ChronosAtmosphericDustPass';
		this.name = this.id;
		this.type = 'ChronosAtmosphericDustPass';
		this.enabled = options.enabled !== false;
		this.needsGBuffer = true;
		this.dependencies = options.dependencies || [];
		this.particles = options.particles;
		this.renderer = null;
		this.device = null;
		this.frame = 0;
		this._registered = false;
		this._viewProjection = new this.THREE.Matrix4();
		this.material = new this.THREE.HLSLMaterial( {
			name: 'ChronosProjectedDustHLSL',
			vertexSource: PROJECTED_DUST_VERTEX_HLSL,
			pixelSource: PROJECTED_DUST_PIXEL_HLSL,
			transparent: true,
			depthTest: false,
			depthWrite: false,
			side: 2,
			blending: BlendMode.ADDITIVE,
			inputStreams: [
				{ semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT4,
					inputSlot: 0, alignedByteOffset: 0, stride: 16, stepRate: 0 },
				{ semanticName: 'COLOR', semanticIndex: 0, format: VertexFormat.FLOAT4,
					inputSlot: 1, alignedByteOffset: 0, stride: 16, stepRate: 0 },
				{ semanticName: 'TEXCOORD', semanticIndex: 0, format: VertexFormat.FLOAT2,
					inputSlot: 2, alignedByteOffset: 0, stride: 8, stepRate: 0 },
			],
			uniforms: {
				viewProj: new this.THREE.Matrix4(),
				cameraPos: [ 0, 0, 0, 1 ],
				outputSize: [ 3840, 2160, 0, 0 ],
				depthIndex: 0,
				reserved0: 0,
				reserved1: 0,
				reserved2: 0,
			},
		} );

	}

	attach( renderer, options = {} ) {

		this.renderer = renderer;
		this.device = renderer.device;
		if ( ! this._registered ) {

			const target = options.before || 'BloomPass';
			const passes = renderer.renderGraph.passes;
			const index = passes.findIndex( ( pass ) => pass.id === target );
			const previous = index > 0 ? passes[ index - 1 ] : null;
			if ( previous && ! this.dependencies.includes( previous.id ) ) this.dependencies.push( previous.id );
			renderer.renderGraph.insertPassBefore( target, {
				id: this.id, name: this.name, pass: this, dependencies: this.dependencies,
			} );
			this._registered = true;

		}
		return this;

	}

	async compile( device, renderer ) {

		this.device = device;
		this.renderer = renderer || this.renderer;
		if ( this.particles?.mesh ) this.renderer?.cache?.getGeometry?.( this.particles.mesh );
		await this.material.compile( device, this.renderer?.cache || null );

	}

	record( encoder, context ) {

		if ( ! this.enabled || ! this.particles?.mesh ) return;
		const state = context.renderState;
		const target = state?.colorTarget;
		const renderer = context.renderer || this.renderer;
		const g = context.gBuffer || state?.gBuffer;
		if ( ! target || ! g?.depth?.handle ) throw new Error( 'ChronosAtmosphericDustPass requires output color and gBuffer.depth' );
		const width = target.width || renderer.viewport.width;
		const height = target.height || renderer.viewport.height;
		d3d12ViewProjection( this.THREE, context.camera, this._viewProjection );
		const position = context.camera.getWorldPosition( new this.THREE.Vector3() );
		this.material.setUniform( 'viewProj', this._viewProjection.elements );
		this.material.setUniform( 'cameraPos', [ position.x, position.y, position.z, 1 ] );
		this.material.setUniform( 'outputSize', [ width, height, 0, 0 ] );
		this.material.setUniform( 'depthIndex', this.device.getDescriptorIndex( g.depth, 'srv' ) );
		this.material.syncUniforms( this.device, renderer.cache );
		const geometry = renderer.cache.getGeometry( this.particles.mesh );
		const streams = this.material._compiled.inputStreams;
		const vertexBuffers = streams.map( ( stream ) => {

			const name = stream.semanticName === 'POSITION' ? 'position'
				: ( stream.semanticName === 'COLOR' ? 'color' : 'uv' );
			const view = geometry.attributes.get( name );
			return { buffer: view.resource, offset: view.offset || 0, stride: view.stride };

		} );
		encoder.beginRenderPass( { colors: [ { texture: target, loadOp: 'load' } ] } )
			.setViewportScissor( { x: 0, y: 0, width, height } )
			.drawIndexed( {
				pipeline: this.material._compiled.pipeline,
				vertexBuffers,
				indexBuffer: geometry.index.resource,
				indexFormat: geometry.index.format,
				indexCount: geometry.index.count,
				cbvHandles: [ this.material._uniformBuffer ],
			} )
			.endRenderPass();
		this.frame ++;

	}

	setEnabled( enabled ) {

		this.enabled = enabled !== false;
		return this;

	}

	dispose() {

		this.material?.dispose();
		if ( this._registered ) this.renderer?.renderGraph?.removePass( this.id );
		this._registered = false;

	}

}

const VOLUMETRIC_ATMOSPHERE_HLSL = `
cbuffer AtmosphereParams : register( b0 ) {
	uint4 u0; // inputSrv, outputUav, depthSrv, tlasSrv
	uint4 u1; // width, height, frameIndex, flags (bit0 = DXR)
	float4 cameraPosAndTime;
	float4 sunDirAndDensity;
	float4 invCol0;
	float4 invCol1;
	float4 invCol2;
	float4 invCol3;
	float4 sunTintAndPhase;
	float4 pitTintAndRegime;
};

float Hash31( float3 p ) {
	p = frac( p * 0.1031 );
	p += dot( p, p.yzx + 33.33 );
	return frac( ( p.x + p.y ) * p.z );
}

float FlowNoise( float3 p, float t ) {
	float a = sin( p.x * 1.73 + p.y * 0.91 + t ) +
		cos( p.z * 1.41 - p.y * 1.17 - t * 0.73 );
	float b = sin( p.z * 2.13 + p.x * 0.87 + t * 0.61 ) +
		cos( p.y * 1.67 - p.x * 1.31 + t * 0.47 );
	return 0.5 + 0.25 * ( a * 0.62 + b * 0.38 );
}

float3 ReconstructWorld( float depth, float2 uv ) {
	float2 ndc = float2( uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0 );
	float4 w = invCol0 * ndc.x + invCol1 * ndc.y + invCol2 * depth + invCol3;
	return w.xyz / max( abs( w.w ), 1.0e-6 );
}

float CrepuscularPhase( float cosTheta, float g ) {
	float g2 = g * g;
	float denom = max( 1.0 + g2 - 2.0 * g * cosTheta, 0.025 );
	return ( 1.0 - g2 ) / ( 12.5663706 * denom * sqrt( denom ) );
}

float CraneFallbackVisibility( float3 p ) {
	float rails = 0.0;
	rails = max( rails, 1.0 - smoothstep( 0.16, 0.34, abs( p.z + 3.45 ) ) );
	rails = max( rails, 1.0 - smoothstep( 0.16, 0.34, abs( p.z - 2.60 ) ) );
	float deck = 1.0 - smoothstep( 0.10, 0.26, abs( p.y - 7.15 ) );
	return 1.0 - 0.78 * max( rails, deck * ( 1.0 - smoothstep( 2.0, 3.8, abs( p.x ) ) ) );
}

[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	if ( id.x >= u1.x || id.y >= u1.y ) return;
	Texture2D<float4> source = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.x ) ];
	RWTexture2D<float4> output = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.y ) ];
	Texture2D<float> depthTexture = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.z ) ];
	float4 sourceColor = source.Load( int3( id.xy, 0 ) );
	if ( any( isnan( sourceColor ) ) || any( isinf( sourceColor ) ) ) sourceColor = 0.0;
	float2 uv = ( float2( id.xy ) + 0.5 ) / float2( u1.x, u1.y );
	uint depthW = 0u, depthH = 0u;
	depthTexture.GetDimensions( depthW, depthH );
	int2 depthPx = clamp( int2( uv * float2( depthW, depthH ) ), int2( 0, 0 ),
		int2( int( depthW ) - 1, int( depthH ) - 1 ) );
	float depth = depthTexture.Load( int3( depthPx, 0 ) );
	float3 cameraPos = cameraPosAndTime.xyz;
	float time = cameraPosAndTime.w;
	float3 sunDir = normalize( sunDirAndDensity.xyz );
	float densityControl = max( sunDirAndDensity.w, 0.0 );
	float3 surface = ReconstructWorld( depth, uv );
	float3 rayDelta = surface - cameraPos;
	if ( depth >= 0.99999 ) rayDelta = normalize( rayDelta + float3( 0.0, 1.0e-5, 0.0 ) ) * 32.0;
	float rayLength = min( max( length( rayDelta ), 0.05 ), 30.0 );
	float3 rayDir = normalize( rayDelta );
	float noise = frac( 52.9829189 * frac( dot( float2( id.xy ) +
		float( u1.z % 16 ) * float2( 5.588238, 3.381966 ),
		float2( 0.06711056, 0.00583715 ) ) ) );
	float stepLength = rayLength / 16.0;
	float startDistance = noise * stepLength;
	float3 inScatter = 0.0;
	float transmittance = 1.0;
	float phase = 0.24 + 1.85 * CrepuscularPhase( saturate( dot( -rayDir, sunDir ) ), 0.58 );
	bool useDxr = ( u1.w & 1u ) != 0u && u0.w != 0u;
	RaytracingAccelerationStructure tlas =
		ResourceDescriptorHeap[ NonUniformResourceIndex( u0.w ) ];

	[loop]
	for ( uint index = 0u; index < 16u; index ++ ) {
		float distanceAlongRay = startDistance + ( float( index ) + 0.5 ) * stepLength;
		float3 p = cameraPos + rayDir * distanceAlongRay;
		float shaftSigma = 0.0;
		float3 shaftLight = 0.0;
		if ( p.y > 0.1 && p.y < 10.85 ) {
			float2 oculusXZ = p.xz + sunDir.xz * ( ( 10.85 - p.y ) / max( sunDir.y, 0.25 ) );
			float radius = length( oculusXZ );
			if ( radius < 4.35 ) {
				float soft = 1.0 - smoothstep( 2.65, 4.35, radius );
				float cone = soft * smoothstep( -0.5, 2.2, p.y );
				float airNoise = 0.78 + 0.44 * FlowNoise( p * 0.72, time * 0.18 );
				float visibility = 1.0;
				if ( useDxr && cone > 0.001 ) {
					float maxDistance = max( 0.05, ( 10.75 - p.y ) / max( sunDir.y, 0.25 ) );
					RayDesc ray = { p + sunDir * 0.015, 0.05, sunDir, maxDistance };
					RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH | RAY_FLAG_CULL_NON_OPAQUE> query;
					query.TraceRayInline( tlas,
						RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH | RAY_FLAG_CULL_NON_OPAQUE,
						0x02u, ray );
					query.Proceed();
					if ( query.CommittedStatus() == COMMITTED_TRIANGLE_HIT ) visibility = 0.0;
				} else {
					visibility = CraneFallbackVisibility( p );
				}
				shaftSigma = 0.055 * cone * airNoise * visibility;
				shaftLight = sunTintAndPhase.rgb * 14.5 * phase;
			}
		}

		float pitSigma = 0.0;
		float3 pitRadiance = 0.0;
		float radiusPit = length( p.xz );
		if ( p.y < 0.55 && p.y > -2.85 && radiusPit < 3.25 ) {
			float swirl = 0.58 + 0.72 * FlowNoise( p * 1.42 + time * float3( 0.11, -0.07, 0.08 ),
				time * 0.54 );
			float radiantMist = exp( - max( p.y + 0.45, 0.0 ) * 2.35 ) *
				( 1.0 - smoothstep( 1.95, 3.25, radiusPit ) );
			pitSigma = 0.120 * max( radiantMist, 0.0 ) * swirl;
			pitRadiance = pitTintAndRegime.rgb;
		}

		float forgeSigma = 0.0;
		float3 forgeRadiance = 0.0;
		float3 forgeDelta = p - float3( -9.15, 2.35, -1.05 );
		float forgeRadius = length( forgeDelta.xz );
		if ( forgeRadius < 2.8 && p.y > 1.0 && p.y < 5.2 ) {
			float rising = 0.62 + 0.38 * sin( p.y * 2.1 - time * 0.92 + forgeRadius * 1.7 );
			float plume = exp( - dot( forgeDelta.xz, forgeDelta.xz ) * 0.24 ) *
				smoothstep( 1.0, 1.55, p.y ) * ( 1.0 - smoothstep( 4.3, 5.2, p.y ) );
			forgeSigma = 0.110 * plume * rising;
			forgeRadiance = lerp( float3( 1.0, 0.23, 0.035 ),
				float3( 1.0, 0.69, 0.28 ), saturate( p.y / 5.2 ) );
		}

		float cryoSigma = 0.0;
		if ( abs( p.x ) > 7.2 && p.y < 1.15 ) {
			float sideFade = smoothstep( 7.2, 8.1, abs( p.x ) ) *
				( 1.0 - smoothstep( 10.0, 12.8, abs( p.x ) ) );
			float floorMist = exp( - max( p.y, 0.0 ) * 3.6 );
			float curl = 0.62 + 0.38 * FlowNoise( p * 1.9, time * 0.37 );
			cryoSigma = 0.065 * sideFade * floorMist * curl;
		}

		float aerialSigma = 0.0018 * smoothstep( 7.0, 22.0, distanceAlongRay ) *
			( 0.72 + 0.28 * FlowNoise( p * 0.23, time * 0.04 ) );
		float sigma = shaftSigma + pitSigma + forgeSigma + cryoSigma + aerialSigma;
		float3 aerialRadiance = float3( 0.30, 0.39, 0.52 ) * 0.68;
		float3 cryoRadiance = float3( 0.58, 0.72, 0.86 );
		inScatter += transmittance * ( shaftLight * shaftSigma +
			pitRadiance * 2.2 * pitSigma + forgeRadiance * 2.0 * forgeSigma +
			aerialRadiance * aerialSigma + cryoRadiance * cryoSigma ) *
			densityControl * stepLength;
		transmittance *= exp( - sigma * 0.22 * densityControl * stepLength );
	}

	float3 color = sourceColor.rgb * transmittance + inScatter;
	if ( any( isnan( color ) ) || any( isinf( color ) ) ) color = sourceColor.rgb;
	output[ id.xy ] = float4( max( color, 0.0 ), sourceColor.a );
}
`;

export function createChronosVolumetricAtmospherePass( THREE, options = {} ) {

	const pass = {
		type: 'ChronosVolumetricAtmospherePass',
		id: options.id || 'ChronosVolumetricAtmosphere',
		name: options.name || 'ChronosVolumetricAtmosphere',
		enabled: options.enabled !== false,
		needsGBuffer: options.enabled !== false,
		dependencies: [ 'TransparentForwardPass' ],
		isRayTracingPass: false,
		shaftDensity: Number( options.shaftDensity ?? 0.48 ),
		dxrEnabled: options.dxrEnabled !== false,
		regime: 'twilight',
		sunDir: [ - 0.13, 0.96, 0.18 ],
		device: null,
		renderer: null,
		_registered: false,
		_disposed: false,
		_compute: null,
		_output: null,
		_width: 0,
		_height: 0,
		_frame: 0,
		_vp: new THREE.Matrix4(),

		attach( renderer ) {

			this.renderer = renderer;
			if ( ! this._registered ) {

				renderer.renderGraph.insertPassBefore( 'CompositePass', {
					id: this.id,
					name: this.name,
					pass: this,
					dependencies: this.dependencies,
				} );
				this._registered = true;

			}
			return this;

		},

		async compile( device, renderer = null ) {

			if ( this._compute && this.device === device ) return;
			this.device = device;
			this.renderer = renderer || this.renderer;
			this._compute = new THREE.ComputePass( {
				name: 'ChronosVolumetricAtmosphereCompute',
				hlslSource: VOLUMETRIC_ATMOSPHERE_HLSL,
				entryPoint: 'CSMain',
				bindless: true,
			} );
			await this._compute.compile( device );

		},

		setEnabled( enabled ) {

			this.enabled = enabled !== false;
			this.needsGBuffer = this.enabled;
			return this;

		},

		_ensureOutput( width, height ) {

			if ( this._output?.handle && this._width === width && this._height === height ) return;
			if ( this._output?.handle ) this.device.destroy( this._output );
			this._output = this.device.createTexture( {
				width,
				height,
				format: GpuTextureFormat.RGBA16_FLOAT,
				usage: TextureUsage.STORAGE | TextureUsage.SAMPLED,
				bindless: true,
				label: 'ChronosVolumetricAtmosphereHDR',
			} );
			this._width = width;
			this._height = height;

		},

		record( encoder, context ) {

			if ( ! this.enabled || ! this.needsGBuffer || ! this._compute ) return;
			const renderer = context.renderer || this.renderer;
			const state = context.renderState;
			const target = state?.colorTarget;
			const gBuffer = context.gBuffer || renderer?.gBuffer || state?.gBuffer;
			if ( ! renderer || ! target?.handle || ! gBuffer?.depth?.handle ) return;
			const width = target.width || renderer.renderWidth || renderer.viewport.width;
			const height = target.height || renderer.renderHeight || renderer.viewport.height;
			if ( ! width || ! height ) return;
			this._ensureOutput( width, height );

			const device = this.device;
			const camera = context.camera || renderer._currentFrame?.camera;
			let tlasSrv = 0;
			const acceleration = renderer.accelerationStructures?.get?.( context.scene );
			if ( this.dxrEnabled && acceleration?.tlas ) {

				const srv = acceleration.srvIndex ?? renderer.accelerationStructures?.getDescriptorIndex?.(
					acceleration.tlas, 'srv' );
				if ( Number.isFinite( srv ) ) tlasSrv = Number( srv ) >>> 0;

			}

			const constants = new Uint32Array( 40 );
			const floats = new Float32Array( constants.buffer );
			const world = camera?.matrixWorld?.elements;
			const cameraPos = world
				? [ world[ 12 ], world[ 13 ], world[ 14 ] ]
				: ( renderer.gBufferPipeline?._cameraPosition || [ 0, 2.45, 14.85, 1 ] );
			const sunLength = Math.hypot( ...this.sunDir ) || 1;
			if ( camera ) d3d12ViewProjection( THREE, camera, this._vp ).invert();
			const invVp = camera ? this._vp.elements : renderer.gBufferPipeline?._viewProjectionInverse;
			if ( invVp ) floats.set( invVp, 16 );
			const forge = this.regime === 'forge';
			const cherenkov = this.regime === 'cherenkov';
			const sunTint = forge ? [ 1.0, 0.82, 0.58 ] :
				( cherenkov ? [ 0.56, 0.94, 1.0 ] : [ 0.76, 0.88, 1.0 ] );
			const pitTint = forge ? [ 1.0, 0.47, 0.12 ] : [ 0.18, 0.88, 1.0 ];
			const contextTime = Number( this.elapsed ?? context.time ?? context.elapsed ??
				renderer._currentFrame?.time ?? 0 );

			constants[ 0 ] = device.getDescriptorIndex( target, 'srv' ) >>> 0;
			constants[ 1 ] = device.getDescriptorIndex( this._output, 'uav' ) >>> 0;
			constants[ 2 ] = device.getDescriptorIndex( gBuffer.depth, 'srv' ) >>> 0;
			constants[ 3 ] = tlasSrv;
			constants[ 4 ] = width >>> 0;
			constants[ 5 ] = height >>> 0;
			constants[ 6 ] = this._frame >>> 0;
			constants[ 7 ] = this.dxrEnabled && tlasSrv !== 0 ? 1 : 0;
			floats[ 8 ] = cameraPos[ 0 ];
			floats[ 9 ] = cameraPos[ 1 ];
			floats[ 10 ] = cameraPos[ 2 ];
			floats[ 11 ] = Number.isFinite( contextTime ) ? contextTime : 0;
			floats[ 12 ] = this.sunDir[ 0 ] / sunLength;
			floats[ 13 ] = this.sunDir[ 1 ] / sunLength;
			floats[ 14 ] = this.sunDir[ 2 ] / sunLength;
			floats[ 15 ] = this.shaftDensity;
			floats[ 32 ] = sunTint[ 0 ];
			floats[ 33 ] = sunTint[ 1 ];
			floats[ 34 ] = sunTint[ 2 ];
			floats[ 35 ] = 0.62;
			floats[ 36 ] = pitTint[ 0 ];
			floats[ 37 ] = pitTint[ 1 ];
			floats[ 38 ] = pitTint[ 2 ];
			floats[ 39 ] = forge ? 1 : 0;

			this._compute.record( encoder, {
				workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
				constants,
			} );
			state.colorTarget = this._output;
			this._frame ++;

		},

		dispose() {

			if ( this._disposed ) return;
			this._disposed = true;
			this._compute?.dispose?.();
			if ( this._output?.handle ) this.device?.destroy?.( this._output );
			this._output = null;
			this._compute = null;
			if ( this._registered ) {

				try {

					this.renderer?.renderGraph?.removePass( this.id );

				} catch {}

				this._registered = false;

			}

		},
	};
	return pass;

}

const PARTICLES_HLSL = `
cbuffer ParticleParams : register( b0 ) {
	float time;
	float delta;
	float shaftDensity;
	uint regime;
	float4 cameraPos;
	float4 cameraRight;
	float4 cameraUp;
	float4 sunDir;
	uint stateUav;
	uint positionUav;
	uint colorUav;
	uint particleCount;
};

float Hash11( float p ) {
	p = frac( p * 0.1031 );
	p *= p + 33.33;
	p *= p + p;
	return frac( p );
}

float3 Hash31( float p ) {
	float3 p3 = frac( float3( p, p + 17.0, p + 41.0 ) * float3( 0.1031, 0.1030, 0.0973 ) );
	p3 += dot( p3, p3.yzx + 33.33 );
	return frac( ( p3.xxy + p3.yzz ) * p3.zyx );
}

float3 CurlDrift( float3 p, float t ) {
	return float3(
		sin( p.y * 0.71 + t * 0.21 ) + cos( p.z * 0.63 - t * 0.17 ),
		sin( p.z * 0.57 + t * 0.18 ) - cos( p.x * 0.69 + t * 0.15 ),
		sin( p.x * 0.61 - t * 0.19 ) + cos( p.y * 0.67 + t * 0.13 )
	) * float3( 0.038, 0.024, 0.034 );
}

float CraneFallbackVisibility( float3 p ) {
	float rails = max( 1.0 - smoothstep( 0.16, 0.34, abs( p.z + 3.45 ) ),
		1.0 - smoothstep( 0.16, 0.34, abs( p.z - 2.60 ) ) );
	float deck = 1.0 - smoothstep( 0.10, 0.26, abs( p.y - 7.15 ) );
	return 1.0 - 0.78 * max( rails, deck * ( 1.0 - smoothstep( 2.0, 3.8, abs( p.x ) ) ) );
}

[numthreads( 64, 1, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	if ( id.x >= particleCount ) return;
	StructuredBuffer<float4> states = ResourceDescriptorHeap[ NonUniformResourceIndex( stateUav ) ];
	RWStructuredBuffer<float4> positions = ResourceDescriptorHeap[ NonUniformResourceIndex( positionUav ) ];
	RWStructuredBuffer<float4> colors = ResourceDescriptorHeap[ NonUniformResourceIndex( colorUav ) ];
	float seed = float( id.x );
	float4 stored = states[ id.x ];
	float3 center;
	float size;
	float4 tint;
	float camDist = 0.0;
	if ( id.x < 2560u ) {
		float3 base;
		float floorY, ceilingY;
		if ( id.x < 1920u ) {
			base = float3( lerp( -13.6, 13.6, stored.x ), lerp( 0.32, 10.45, stored.y ),
				lerp( -9.0, 13.8, stored.z ) );
			floorY = 0.32; ceilingY = 10.45;
		} else {
			base = float3( lerp( -7.8, 7.8, stored.x ), lerp( 0.45, 10.6, stored.y ),
				lerp( -6.5, 9.5, stored.z ) );
			floorY = 0.45; ceilingY = 10.6;
		}
		float speed = 0.04 + 0.05 * stored.w;
		float3 convection = float3(
			sin( time * 0.08 + seed * 0.37 ) * speed / 0.08,
			cos( time * 0.11 + seed * 0.19 ) * speed / 0.11,
			sin( time * 0.07 + seed * 0.23 ) * speed / 0.07 );
		center = base + CurlDrift( base, time ) + convection;
		center.y = floorY + fmod( abs( center.y - floorY ), ceilingY - floorY );
		camDist = length( center - cameraPos.xyz );
		float bokeh = stored.w > 0.88 ? 1.0 : 0.0;
		size = bokeh > 0.5
			? clamp( camDist * ( 0.00060 + 0.00042 * (( stored.w - 0.88 ) / 0.12 ) ),
				0.0038, 0.0135 ) * 0.82
			: clamp( camDist * ( 0.00026 + 0.00030 * ( stored.w / 0.88 ) ),
				0.0018, 0.0082 );
		size *= smoothstep( 2.8, 4.5, camDist ) * 0.90;
		float2 oculusXZ = center.xz + normalize( sunDir.xyz ).xz *
			(( 10.85 - center.y ) / max( normalize( sunDir.xyz ).y, 0.25 ) );
		float beam = ( 1.0 - smoothstep( 2.0, 5.4, length( oculusXZ ) ) ) *
			smoothstep( 0.1, 1.8, center.y ) * CraneFallbackVisibility( center ) *
			saturate( shaftDensity / 0.48 );
		float dForge = length( center - float3( -9.15, 2.25, -1.05 ) );
		float wForge = 1.0 / ( 1.0 + 0.11 * dForge * dForge );
		float dCore = length( center - float3( 0.0, 3.1, 0.0 ) );
		float wCore = 1.0 / ( 1.0 + 0.13 * dCore * dCore );
		float dLampRow = length( float2( abs( center.x ) - 5.8, center.y - 7.8 ) );
		float wLamp = 1.0 / ( 1.0 + 0.16 * dLampRow * dLampRow );
		float3 radiance = float3( 1.0, 0.90, 0.72 ) * ( 0.95 * beam ) +
			float3( 1.0, 0.50, 0.16 ) * ( 0.85 * wForge ) +
			float3( 0.36, 0.92, 1.0 ) * ( 0.62 * wCore ) +
			float3( 1.0, 0.84, 0.64 ) * ( 0.52 * wLamp ) +
			float3( 0.74, 0.85, 1.0 ) * 0.20 +
			float3( 0.42, 0.88, 1.0 ) * 0.18 * smoothstep( 5.5, 11.5, center.z ) *
				( 1.0 - smoothstep( 1.5, 4.5, center.y ) );
		float twinkle = 0.45 + 0.75 * pow( 0.5 + 0.5 *
			sin( time * ( 1.1 + stored.w * 1.6 ) + seed * 13.7 ), 3.0 );
		float nearFade = smoothstep( 1.1, 2.8, camDist );
		radiance *= twinkle * nearFade;
		float peak = max( radiance.r, max( radiance.g, radiance.b ) );
		if ( peak > 1.45 ) radiance *= 1.45 / peak;
		if ( bokeh > 0.5 ) radiance *= 0.22;
		tint = float4( radiance, 1.0 );
	} else {
		float lifetime = 3.2 + 2.6 * Hash11(seed + 7.0);
		float life = fmod(time / lifetime + stored.w, 1.0);
		float angle = seed * 2.39996 + time * (0.34 + stored.x * 0.22);
		float radius = 0.14 + life * (0.55 + stored.y * 1.25);
		center = float3(-9.15 + cos(angle) * radius * life,
			1.55 + life * (3.25 + stored.z * 1.2),
			-1.05 + sin(angle) * radius * life);
		camDist = length( center - cameraPos.xyz );
		size = clamp( camDist * ( 0.00035 + 0.00040 * stored.w ), 0.0025, 0.011 ) *
			( 1.0 - life * 0.55 );
		float3 hot = float3(1.0, 0.88, 0.46);
		float3 orange = float3(1.0, 0.25, 0.035);
		float3 red = float3(0.32, 0.012, 0.002);
		float3 body = life < 0.28 ? lerp(hot, orange, life / 0.28) :
			lerp(orange, red, saturate((life - 0.28) / 0.62));
		float emberFade = smoothstep(0.0, 0.05, life) * (1.0 - smoothstep(0.84, 1.0, life));
		float emberHdr = lerp( 2.5, 5.0, saturate( 1.0 - life ) );
		tint = float4(body * emberHdr * emberFade, 1.0) *
			(regime == 1u ? 1.0 : 0.78);
	}

	uint base = id.x * 6u;
	float2 corner[6] = {
		float2(-1,-1), float2(1,-1), float2(-1,1),
		float2(1,-1), float2(1,1), float2(-1,1)
	};
	[unroll]
	for ( uint vertex = 0u; vertex < 6u; vertex ++ ) {
		// Keep the true world-space center. The post-upscaler vertex shader
		// expands camera-facing corners in clamped output-pixel units.
		positions[base + vertex] = float4(center, 1.0);
		colors[base + vertex] = tint;
	}
}
`;

export function createChronosAtmosphericParticles( THREE, device, options = {} ) {

	const particleCount = Number( options.particleCount ?? 3072 );
	const vertexCount = particleCount * 6;
	const state = new Float32Array( particleCount * 4 );
	for ( let i = 0; i < particleCount; i ++ ) {

		const offset = i * 4;
		let value = ( i + 1 ) >>> 0;
		const random = () => {

			value = ( value + 0x6d2b79f5 ) | 0;
			let mixed = value;
			mixed = Math.imul( mixed ^ ( mixed >>> 15 ), mixed | 1 );
			mixed ^= mixed + Math.imul( mixed ^ ( mixed >>> 7 ), mixed | 61 );
			return ( ( mixed ^ ( mixed >>> 14 ) ) >>> 0 ) / 4294967296;

		};
		state[ offset ] = random();
		state[ offset + 1 ] = random();
		state[ offset + 2 ] = random();
		state[ offset + 3 ] = random();

	}
	const stateBuffer = new THREE.StorageBuffer( state, {
		device, stride: 16, itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
		bindless: true, label: 'ChronosAtmosphereParticleSeeds',
	} );
	const positionBuffer = new THREE.StorageBuffer( new Float32Array( vertexCount * 4 ), {
		device, stride: 16, itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.VERTEX | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
		bindless: true, label: 'ChronosAtmosphereParticleVertices',
	} );
	const colorBuffer = new THREE.StorageBuffer( new Float32Array( vertexCount * 4 ), {
		device, stride: 16, itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.VERTEX | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
		bindless: true, label: 'ChronosAtmosphereParticleColors',
	} );
	const uvs = new Float32Array( vertexCount * 2 );
	const corners = [ [ - 1, - 1 ], [ 1, - 1 ], [ - 1, 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ];
	for ( let i = 0; i < particleCount; i ++ ) for ( let corner = 0; corner < 6; corner ++ ) {

		const offset = ( i * 6 + corner ) * 2;
		uvs[ offset ] = corners[ corner ][ 0 ] * 0.5 + 0.5;
		uvs[ offset + 1 ] = 1.0 - ( corners[ corner ][ 1 ] * 0.5 + 0.5 );

	}

	const computePass = new THREE.ComputePass( {
		name: 'ChronosAtmosphereParticleCompute',
		hlslSource: PARTICLES_HLSL,
		entryPoint: 'CSMain',
		workgroups: [ Math.ceil( particleCount / 64 ), 1, 1 ],
		uniforms: {
			time: 0, delta: 1 / 60, shaftDensity: 0.48, regime: 0,
			cameraPos: [ 0, 2.45, 14.85, 1 ],
			cameraRight: [ 1, 0, 0, 0 ], cameraUp: [ 0, 1, 0, 0 ],
			sunDir: [ -0.13, 0.96, 0.18, 0 ],
			stateUav: stateBuffer.uavIndex,
			positionUav: positionBuffer.uavIndex,
			colorUav: colorBuffer.uavIndex,
			particleCount,
		},
	} );

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute( 'position', positionBuffer.asBufferAttribute( 4, 0, 16 ) );
	geometry.setAttribute( 'color', colorBuffer.asBufferAttribute( 4, 0, 16 ) );
	geometry.setAttribute( 'uv', new THREE.BufferAttribute( uvs, 2 ) );
	const indices = new Uint32Array( vertexCount );
	for ( let index = 0; index < vertexCount; index ++ ) indices[ index ] = index;
	geometry.setIndex( new THREE.BufferAttribute( indices, 1 ) );
	const vertexSource = `
		cbuffer ParticleDraw : register( b0 ) { float4x4 viewProj; };
		struct VIn {
			float4 position : POSITION;
			float4 color : COLOR;
			float2 uv : TEXCOORD0;
		};
		struct VOut {
			float4 position : SV_POSITION;
			float4 color : COLOR;
			float2 uv : TEXCOORD0;
		};
		VOut VSMain( VIn input ) {
			VOut output;
			output.position = mul( viewProj, float4( input.position.xyz, 1.0 ) );
			output.color = input.color;
			output.uv = input.uv;
			return output;
		}
	`;
	const pixelSource = `
		struct PIn {
			float4 position : SV_POSITION;
			float4 color : COLOR;
			float2 uv : TEXCOORD0;
		};
		float4 PSMain( PIn input ) : SV_TARGET {
			float2 q = input.uv * 2.0 - 1.0;
			float radial = exp( -dot( q, q ) * 3.0 );
			float core = exp( -dot( q, q ) * 7.0 );
			float3 rgb = input.color.rgb * ( radial * 0.78 + core * 0.72 );
			return float4( max( rgb, 0.0 ), saturate( radial ) );
		}
	`;
	const material = new THREE.HLSLMaterial( {
		name: 'ChronosAtmosphericParticleHLSL',
		vertexSource,
		pixelSource,
		transparent: true,
		depthTest: true,
		depthWrite: false,
		side: 2,
		blending: BlendMode.ADDITIVE,
		inputStreams: [
			{ semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT4,
				inputSlot: 0, alignedByteOffset: 0, stride: 16, stepRate: 0 },
			{ semanticName: 'COLOR', semanticIndex: 0, format: VertexFormat.FLOAT4,
				inputSlot: 1, alignedByteOffset: 0, stride: 16, stepRate: 0 },
			{ semanticName: 'TEXCOORD', semanticIndex: 0, format: VertexFormat.FLOAT2,
				inputSlot: 2, alignedByteOffset: 0, stride: 8, stepRate: 0 },
		],
		uniforms: { viewProj: new THREE.Matrix4() },
	} );
	const mesh = new THREE.Mesh( geometry, material );
	mesh.name = 'ChronosTyndallDustAndForgeEmbers';
	mesh.frustumCulled = false;
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };
	const viewProjection = new THREE.Matrix4();
	const right = new THREE.Vector3();
	const up = new THREE.Vector3();

	return {
		particleCount,
		dustCount: 2560,
		emberCount: 512,
		positionBuffer,
		colorBuffer,
		computePass,
		mesh,
		update( { elapsed, delta, camera, shaftDensity = 0.48, regime = 'twilight',
			sunDir = [ -0.13, 0.96, 0.18 ] } ) {

			camera.updateMatrixWorld();
			const e = camera.matrixWorld.elements;
			right.set( e[ 0 ], e[ 1 ], e[ 2 ] );
			up.set( e[ 4 ], e[ 5 ], e[ 6 ] );
			computePass.setUniform( 'time', elapsed );
			computePass.setUniform( 'delta', delta );
			computePass.setUniform( 'shaftDensity', shaftDensity );
			computePass.setUniform( 'regime', regime === 'forge' ? 1 : 0 );
			computePass.setUniform( 'cameraPos', [ camera.position.x, camera.position.y,
				camera.position.z, 1 ] );
			computePass.setUniform( 'cameraRight', [ right.x, right.y, right.z, 0 ] );
			computePass.setUniform( 'cameraUp', [ up.x, up.y, up.z, 0 ] );
			computePass.setUniform( 'sunDir', [ sunDir[ 0 ], sunDir[ 1 ], sunDir[ 2 ], 0 ] );
			d3d12ViewProjection( THREE, camera, viewProjection );
			material.setUniform( 'viewProj', viewProjection.elements );

		},
		dispose() {

			computePass.dispose();
			material.dispose();
			stateBuffer.dispose();
			positionBuffer.dispose();
			colorBuffer.dispose();

		},
	};

}
