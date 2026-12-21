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
import { CORE_CENTER } from './scene-spec.mjs?v=3.0.0';

const _bits = new Float32Array( 1 );
const _words = new Uint32Array( _bits.buffer );
const floatBits = ( value ) => {

	_bits[ 0 ] = Number( value ) || 0;
	return _words[ 0 ] >>> 0;

};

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
		float radiusPx = lerp( 0.85, 1.95,
			saturate( ( input.center.w - 0.0018 ) / 0.0085 ) ) * pixelScale;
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
		// Dust consumes the already-upscaled colour target. Declaring a
		// G-Buffer requirement would let UpscalerPass schedule this pass as a
		// pre-upscale guide producer at render resolution.
		this.needsGBuffer = false;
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
			const upstreamIds = [
				'TransparentForwardPass',
				'ChronosVolumetricAtmosphere',
				'TemporalAA',
				'DLSSUpscaler',
				'FSR3Upscaler',
				'LatencyReflex',
			];
			for ( const id of upstreamIds ) {

				if ( passes.some( ( pass ) => pass.id === id ) &&
					! this.dependencies.includes( id ) ) this.dependencies.push( id );

			}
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
		const g = context.gBuffer || state?.gBuffer || renderer.gBuffer;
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

const VOLUMETRIC_INTEGRATE_HLSL = `
cbuffer AtmosphereParams : register( b0 ) {
	uint4 u0; // inputSrv, outputUav, depthSrv, tlasSrv
	uint4 u1; // halfWidth, halfHeight, frameIndex, flags (bit0 = DXR)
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
	uint h = ( id.x * 1664525u + 1013904223u ) ^ ( id.y * 22695477u + 1u );
	h ^= h >> 16u;
	h *= 2246822519u;
	h ^= h >> 13u;
	h *= 3266489917u;
	h ^= h >> 16u;
	float noise = float( h & 0xffffu ) / 65536.0;
	const uint STEP_COUNT = 64u;
	float stepLength = rayLength / 64.0;
	float startDistance = noise * stepLength;
	float3 inScatter = 0.0;
	float transmittance = 1.0;
	float phase = 0.24 + 1.85 * CrepuscularPhase( saturate( dot( -rayDir, sunDir ) ), 0.58 );
	bool useDxr = ( u1.w & 1u ) != 0u && u0.w != 0u;
	RaytracingAccelerationStructure tlas =
		ResourceDescriptorHeap[ NonUniformResourceIndex( u0.w ) ];

	[loop]
	for ( uint index = 0u; index < STEP_COUNT; index ++ ) {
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

	if ( any( isnan( inScatter ) ) || any( isinf( inScatter ) ) ) inScatter = 0.0;
	if ( isnan( transmittance ) || isinf( transmittance ) ) transmittance = 1.0;
	output[ id.xy ] = float4( max( inScatter, 0.0 ), saturate( transmittance ) );
}
`;

const VOLUMETRIC_BLUR_HLSL = `
cbuffer BlurParams : register( b0 ) {
	uint4 u0; // sourceSrv, destinationUav, depthSrv, unused
	uint4 u1; // halfWidth, halfHeight, directionX, directionY
	float4 cameraPos;
	float4 invCol0;
	float4 invCol1;
	float4 invCol2;
	float4 invCol3;
};

float3 ReconstructWorld( float depth, float2 uv ) {
	float2 ndc = float2( uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0 );
	float4 w = invCol0 * ndc.x + invCol1 * ndc.y + invCol2 * depth + invCol3;
	return w.xyz / max( abs( w.w ), 1.0e-6 );
}

float RayDistance( float depth, float2 uv ) {
	float3 surface = ReconstructWorld( depth, uv );
	float3 rayDelta = surface - cameraPos.xyz;
	if ( depth >= 0.99999 ) {
		rayDelta = normalize( rayDelta + float3( 0.0, 1.0e-5, 0.0 ) ) * 32.0;
	}
	return min( max( length( rayDelta ), 0.05 ), 30.0 );
}

[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	if ( id.x >= u1.x || id.y >= u1.y ) return;
	Texture2D<float4> source = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.x ) ];
	RWTexture2D<float4> destination = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.y ) ];
	Texture2D<float> depthTexture = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.z ) ];
	uint depthW = 0u, depthH = 0u;
	depthTexture.GetDimensions( depthW, depthH );
	float2 halfSize = float2( u1.x, u1.y );
	float2 centerUv = ( float2( id.xy ) + 0.5 ) / halfSize;
	int2 centerDepthPx = clamp( int2( centerUv * float2( depthW, depthH ) ),
		int2( 0, 0 ), int2( int( depthW ) - 1, int( depthH ) - 1 ) );
	float centerDepth = depthTexture.Load( int3( centerDepthPx, 0 ) );
	float centerDist = RayDistance( centerDepth, centerUv );
	int2 blurDir = int2( int( u1.z ), int( u1.w ) );
	float3 weightedScatter = 0.0;
	float weightedTransmittance = 0.0;
	float totalWeight = 0.0;
	[unroll]
	for ( int k = -4; k <= 4; k ++ ) {
		int2 samplePx = clamp( int2( id.xy ) + blurDir * k,
			int2( 0, 0 ), int2( int( u1.x ) - 1, int( u1.y ) - 1 ) );
		float2 sampleUv = ( float2( samplePx ) + 0.5 ) / halfSize;
		int2 depthPx = clamp( int2( sampleUv * float2( depthW, depthH ) ),
			int2( 0, 0 ), int2( int( depthW ) - 1, int( depthH ) - 1 ) );
		float sampleDepth = depthTexture.Load( int3( depthPx, 0 ) );
		float sampleDist = RayDistance( sampleDepth, sampleUv );
		float relDiff = abs( sampleDist - centerDist ) / max( centerDist, 0.8 );
		float wSpatial = exp( -float( k * k ) / ( 2.0 * 2.2 * 2.2 ) );
		float wDepth = exp( -( relDiff * relDiff ) / ( 0.06 * 0.06 ) );
		float w = wSpatial * wDepth;
		float4 value = source.Load( int3( samplePx, 0 ) );
		weightedScatter += value.rgb * w;
		weightedTransmittance += value.a * w;
		totalWeight += w;
	}
	float invWeight = 1.0 / max( totalWeight, 1.0e-6 );
	float3 scatter = weightedScatter * invWeight;
	float transmittance = saturate( weightedTransmittance * invWeight );
	if ( any( isnan( scatter ) ) || any( isinf( scatter ) ) ) scatter = 0.0;
	if ( isnan( transmittance ) || isinf( transmittance ) ) transmittance = 1.0;
	destination[ id.xy ] = float4( max( scatter, 0.0 ), transmittance );
}
`;

const VOLUMETRIC_UPSAMPLE_HLSL = `
cbuffer UpsampleParams : register( b0 ) {
	uint4 u0; // sourceColorSrv, filteredSrv, outputUav, depthSrv
	uint4 u1; // width, height, halfWidth, halfHeight
	float4 cameraPos;
	float4 invCol0;
	float4 invCol1;
	float4 invCol2;
	float4 invCol3;
};

float3 ReconstructWorld( float depth, float2 uv ) {
	float2 ndc = float2( uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0 );
	float4 w = invCol0 * ndc.x + invCol1 * ndc.y + invCol2 * depth + invCol3;
	return w.xyz / max( abs( w.w ), 1.0e-6 );
}

float RayDistance( float depth, float2 uv ) {
	float3 surface = ReconstructWorld( depth, uv );
	float3 rayDelta = surface - cameraPos.xyz;
	if ( depth >= 0.99999 ) {
		rayDelta = normalize( rayDelta + float3( 0.0, 1.0e-5, 0.0 ) ) * 32.0;
	}
	return min( max( length( rayDelta ), 0.05 ), 30.0 );
}

[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	if ( id.x >= u1.x || id.y >= u1.y ) return;
	Texture2D<float4> source = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.x ) ];
	Texture2D<float4> filtered = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.y ) ];
	RWTexture2D<float4> output = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.z ) ];
	Texture2D<float> depthTexture = ResourceDescriptorHeap[ NonUniformResourceIndex( u0.w ) ];
	float4 sourceColor = source.Load( int3( id.xy, 0 ) );
	if ( any( isnan( sourceColor ) ) || any( isinf( sourceColor ) ) ) sourceColor = 0.0;
	float2 uv = ( float2( id.xy ) + 0.5 ) / float2( u1.x, u1.y );
	uint depthW = 0u, depthH = 0u;
	depthTexture.GetDimensions( depthW, depthH );
	int2 depthPx = clamp( int2( uv * float2( depthW, depthH ) ),
		int2( 0, 0 ), int2( int( depthW ) - 1, int( depthH ) - 1 ) );
	float centerDepth = depthTexture.Load( int3( depthPx, 0 ) );
	float centerDist = RayDistance( centerDepth, uv );
	float2 hCoord = uv * float2( u1.z, u1.w ) - 0.5;
	int2 base = int2( floor( hCoord ) );
	float2 f = saturate( hCoord - float2( base ) );
	float2 offsets[ 4 ] = {
		float2( 0.0, 0.0 ), float2( 1.0, 0.0 ),
		float2( 0.0, 1.0 ), float2( 1.0, 1.0 )
	};
	float bilinearWeights[ 4 ] = {
		( 1.0 - f.x ) * ( 1.0 - f.y ), f.x * ( 1.0 - f.y ),
		( 1.0 - f.x ) * f.y, f.x * f.y
	};
	float3 bilateralScatter = 0.0;
	float bilateralTransmittance = 0.0;
	float bilateralWeight = 0.0;
	float3 bilinearScatter = 0.0;
	float bilinearTransmittance = 0.0;
	[unroll]
	for ( uint i = 0u; i < 4u; i ++ ) {
		int2 samplePx = clamp( base + int2( offsets[ i ] ),
			int2( 0, 0 ), int2( int( u1.z ) - 1, int( u1.w ) - 1 ) );
		float2 sampleUv = ( float2( samplePx ) + 0.5 ) / float2( u1.z, u1.w );
		int2 sampleDepthPx = clamp( int2( sampleUv * float2( depthW, depthH ) ),
			int2( 0, 0 ), int2( int( depthW ) - 1, int( depthH ) - 1 ) );
		float sampleDepth = depthTexture.Load( int3( sampleDepthPx, 0 ) );
		float sampleDist = RayDistance( sampleDepth, sampleUv );
		float relDiff = abs( sampleDist - centerDist ) / max( centerDist, 0.8 );
		float wDepth = exp( -( relDiff * relDiff ) / ( 0.05 * 0.05 ) );
		float wBilinear = bilinearWeights[ i ];
		float w = wBilinear * wDepth;
		float4 value = filtered.Load( int3( samplePx, 0 ) );
		bilateralScatter += value.rgb * w;
		bilateralTransmittance += value.a * w;
		bilateralWeight += w;
		bilinearScatter += value.rgb * wBilinear;
		bilinearTransmittance += value.a * wBilinear;
	}
	float3 filteredScatter = bilateralScatter;
	float filteredTransmittance = bilateralTransmittance;
	if ( bilateralWeight < 1.0e-5 ) {
		filteredScatter = bilinearScatter;
		filteredTransmittance = bilinearTransmittance;
	} else {
		filteredScatter /= bilateralWeight;
		filteredTransmittance /= bilateralWeight;
	}
	float3 color = sourceColor.rgb * filteredTransmittance + filteredScatter;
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
		temporalActive: options.temporalActive !== false,
		regime: 'twilight',
		sunDir: [ - 0.13, 0.96, 0.18 ],
		device: null,
		renderer: null,
		_registered: false,
		_disposed: false,
		_compute: null,
		_blurCompute: null,
		_upsampleCompute: null,
		_halfPing: null,
		_halfPong: null,
		_output: null,
		_width: 0,
		_height: 0,
		_halfW: 0,
		_halfH: 0,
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

			if ( this._compute && this._blurCompute && this._upsampleCompute && this.device === device ) return;
			this.device = device;
			this.renderer = renderer || this.renderer;
			this._compute = new THREE.ComputePass( {
				name: 'ChronosVolumetricIntegrateHalfCompute',
				hlslSource: VOLUMETRIC_INTEGRATE_HLSL,
				entryPoint: 'CSMain',
				bindless: true,
			} );
			this._blurCompute = new THREE.ComputePass( {
				name: 'ChronosVolumetricBlurCompute',
				hlslSource: VOLUMETRIC_BLUR_HLSL,
				entryPoint: 'CSMain',
				bindless: true,
			} );
			this._upsampleCompute = new THREE.ComputePass( {
				name: 'ChronosVolumetricUpsampleCompositeCompute',
				hlslSource: VOLUMETRIC_UPSAMPLE_HLSL,
				entryPoint: 'CSMain',
				bindless: true,
			} );
			await this._compute.compile( device );
			await this._blurCompute.compile( device );
			await this._upsampleCompute.compile( device );

		},

		setEnabled( enabled ) {

			this.enabled = enabled !== false;
			this.needsGBuffer = this.enabled;
			return this;

		},

		_ensureOutput( width, height ) {

			const halfW = Math.max( 1, ( width + 1 ) >> 1 );
			const halfH = Math.max( 1, ( height + 1 ) >> 1 );
			if ( this._output?.handle && this._halfPing?.handle && this._halfPong?.handle &&
				this._width === width && this._height === height ) return;
			for ( const texture of [ this._output, this._halfPing, this._halfPong ] ) {

				if ( texture?.handle ) this.device.destroy( texture );

			}
			this._halfPing = this.device.createTexture( {
				width: halfW,
				height: halfH,
				format: GpuTextureFormat.RGBA16_FLOAT,
				usage: TextureUsage.STORAGE | TextureUsage.SAMPLED,
				bindless: true,
				label: 'ChronosVolumetricHalfPing',
			} );
			this._halfPong = this.device.createTexture( {
				width: halfW,
				height: halfH,
				format: GpuTextureFormat.RGBA16_FLOAT,
				usage: TextureUsage.STORAGE | TextureUsage.SAMPLED,
				bindless: true,
				label: 'ChronosVolumetricHalfPong',
			} );
			this._output = this.device.createTexture( {
				width,
				height,
				format: GpuTextureFormat.RGBA16_FLOAT,
				usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.STORAGE | TextureUsage.SAMPLED,
				bindless: true,
				label: 'ChronosVolumetricAtmosphereHDR',
			} );
			this._width = width;
			this._height = height;
			this._halfW = halfW;
			this._halfH = halfH;

		},

		record( encoder, context ) {

			if ( ! this.enabled || ! this.needsGBuffer ||
				! this._compute || ! this._blurCompute || ! this._upsampleCompute ) return;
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

			const integrateConstants = new Uint32Array( 40 );
			const integrateFloats = new Float32Array( integrateConstants.buffer );
			const world = camera?.matrixWorld?.elements;
			const cameraPos = world
				? [ world[ 12 ], world[ 13 ], world[ 14 ] ]
				: ( renderer.gBufferPipeline?._cameraPosition || [ 0, 2.45, 14.85, 1 ] );
			const sunLength = Math.hypot( ...this.sunDir ) || 1;
			if ( camera ) d3d12ViewProjection( THREE, camera, this._vp ).invert();
			const invVp = camera ? this._vp.elements : renderer.gBufferPipeline?._viewProjectionInverse;
			if ( invVp ) integrateFloats.set( invVp, 16 );
			const forge = this.regime === 'forge';
			const cherenkov = this.regime === 'cherenkov';
			const sunTint = forge ? [ 1.0, 0.82, 0.58 ] :
				( cherenkov ? [ 0.56, 0.94, 1.0 ] : [ 0.76, 0.88, 1.0 ] );
			const pitTint = forge ? [ 1.0, 0.47, 0.12 ] : [ 0.18, 0.88, 1.0 ];
			const contextTime = Number( this.elapsed ?? context.time ?? context.elapsed ??
				renderer._currentFrame?.time ?? 0 );

			const depthSrv = device.getDescriptorIndex( gBuffer.depth, 'srv' ) >>> 0;
			const halfPingSrv = device.getDescriptorIndex( this._halfPing, 'srv' ) >>> 0;
			const halfPingUav = device.getDescriptorIndex( this._halfPing, 'uav' ) >>> 0;
			const halfPongSrv = device.getDescriptorIndex( this._halfPong, 'srv' ) >>> 0;
			const halfPongUav = device.getDescriptorIndex( this._halfPong, 'uav' ) >>> 0;
			const makeFilterConstants = ( directionX, directionY ) => {

				const values = new Uint32Array( 28 );
				const bits = new Float32Array( values.buffer );
				values[ 4 ] = this._halfW >>> 0;
				values[ 5 ] = this._halfH >>> 0;
				values[ 6 ] = directionX >>> 0;
				values[ 7 ] = directionY >>> 0;
				if ( invVp ) bits.set( invVp, 12 );
				bits[ 8 ] = cameraPos[ 0 ];
				bits[ 9 ] = cameraPos[ 1 ];
				bits[ 10 ] = cameraPos[ 2 ];
				return { values, bits };

			};

			integrateConstants[ 0 ] = device.getDescriptorIndex( target, 'srv' ) >>> 0;
			integrateConstants[ 1 ] = halfPingUav;
			integrateConstants[ 2 ] = depthSrv;
			integrateConstants[ 3 ] = tlasSrv;
			integrateConstants[ 4 ] = this._halfW >>> 0;
			integrateConstants[ 5 ] = this._halfH >>> 0;
			integrateConstants[ 6 ] = this._frame >>> 0;
			integrateConstants[ 7 ] = this.dxrEnabled && tlasSrv !== 0 ? 1 : 0;
			integrateFloats[ 8 ] = cameraPos[ 0 ];
			integrateFloats[ 9 ] = cameraPos[ 1 ];
			integrateFloats[ 10 ] = cameraPos[ 2 ];
			integrateFloats[ 11 ] = Number.isFinite( contextTime ) ? contextTime : 0;
			integrateFloats[ 12 ] = this.sunDir[ 0 ] / sunLength;
			integrateFloats[ 13 ] = this.sunDir[ 1 ] / sunLength;
			integrateFloats[ 14 ] = this.sunDir[ 2 ] / sunLength;
			integrateFloats[ 15 ] = this.shaftDensity;
			integrateFloats[ 32 ] = sunTint[ 0 ];
			integrateFloats[ 33 ] = sunTint[ 1 ];
			integrateFloats[ 34 ] = sunTint[ 2 ];
			integrateFloats[ 35 ] = 0.62;
			integrateFloats[ 36 ] = pitTint[ 0 ];
			integrateFloats[ 37 ] = pitTint[ 1 ];
			integrateFloats[ 38 ] = pitTint[ 2 ];
			integrateFloats[ 39 ] = forge ? 1 : 0;

			const halfWorkgroups = [ Math.ceil( this._halfW / 8 ), Math.ceil( this._halfH / 8 ), 1 ];
			this._compute.record( encoder, {
				workgroups: halfWorkgroups,
				constants: integrateConstants,
			} );

			const horizontal = makeFilterConstants( 1, 0 );
			horizontal.values[ 0 ] = halfPingSrv;
			horizontal.values[ 1 ] = halfPongUav;
			horizontal.values[ 2 ] = depthSrv;
			this._blurCompute.record( encoder, {
				workgroups: halfWorkgroups,
				constants: horizontal.values,
			} );

			const vertical = makeFilterConstants( 0, 1 );
			vertical.values[ 0 ] = halfPongSrv;
			vertical.values[ 1 ] = halfPingUav;
			vertical.values[ 2 ] = depthSrv;
			this._blurCompute.record( encoder, {
				workgroups: halfWorkgroups,
				constants: vertical.values,
			} );

			const upsampleConstants = new Uint32Array( 28 );
			const upsampleFloats = new Float32Array( upsampleConstants.buffer );
			upsampleConstants[ 0 ] = device.getDescriptorIndex( target, 'srv' ) >>> 0;
			upsampleConstants[ 1 ] = halfPingSrv;
			upsampleConstants[ 2 ] = device.getDescriptorIndex( this._output, 'uav' ) >>> 0;
			upsampleConstants[ 3 ] = depthSrv;
			upsampleConstants[ 4 ] = width >>> 0;
			upsampleConstants[ 5 ] = height >>> 0;
			upsampleConstants[ 6 ] = this._halfW >>> 0;
			upsampleConstants[ 7 ] = this._halfH >>> 0;
			upsampleFloats[ 8 ] = cameraPos[ 0 ];
			upsampleFloats[ 9 ] = cameraPos[ 1 ];
			upsampleFloats[ 10 ] = cameraPos[ 2 ];
			if ( invVp ) upsampleFloats.set( invVp, 12 );
			this._upsampleCompute.record( encoder, {
				workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
				constants: upsampleConstants,
			} );

			state.colorTarget = this._output;
			this._frame ++;

		},

		dispose() {

			if ( this._disposed ) return;
			this._disposed = true;
			this._compute?.dispose?.();
			this._blurCompute?.dispose?.();
			this._upsampleCompute?.dispose?.();
			for ( const texture of [ this._output, this._halfPing, this._halfPong ] ) {

				if ( texture?.handle ) this.device?.destroy?.( texture );

			}
			this._output = null;
			this._halfPing = null;
			this._halfPong = null;
			this._compute = null;
			this._blurCompute = null;
			this._upsampleCompute = null;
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
			float3( 0.70, 0.82, 0.96 ) * 0.07 +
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
		positions[base + vertex] = float4(center, size);
		colors[base + vertex] = tint;
	}
}
`;

export function createChronosAtmosphericParticles( THREE, device, options = {} ) {

	const particleCount = Number( options.particleCount ?? 2560 );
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
	mesh.name = 'ChronosTyndallDust';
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
		emberCount: 0,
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
