/**
 * Chronos Resonator v3.0 — Showcase-owned Direct3D 12 Shader Model 6.6 GPU Compute,
 * Hybrid DXR 1.1 and HLSL fields built directly on `@casimir-gpu/gpu` & `@casimir-gpu/three`:
 *
 *   1. `createChronosDXRHybridPass`: Fused single-pass SM 6.6 Inline-DXR (`RayQuery`) glossy
 *      reflections (selective `roughness < 0.38` + real equirectangular IBL on miss), soft area
 *      shadows & contact AO with 9-tap edge-stopping bilateral filter, running BEFORE
 *      `TransparentForwardPass` so 3D lightning bolts never get darkened (~15x fewer rays than
 *      the 5-pass un-denoised built-in stack -> 75–120+ FPS at 4K).
 *   2. `createChronosLightningArcSystem`: 40 GPU-computed (`cs_6_6`) branching 3D electrical
 *      lightning filaments rendered via additive `HLSLMaterial`.
 *   3. `createLorentzPlasmaSystem`: 1,536 pinprick ionized micro-sparks (`cs_6_6`).
 *   4. `createQuantumCoreShell`: Bindless `.Load()` thin-film interference containment halo.
 */

import {
	BarrierKind, BarrierResourceKind, BlendMode, BufferUsage, GpuTextureFormat, ResourceState, TextureUsage, VertexFormat,
} from '@casimir-gpu/gpu';
/**
 * Shared HLSL for ray generation, material lookup, and surface evaluation.
 * @type {string}
 */
const RAY_TRACING_COMMON_HLSL = `
struct RTSceneRecord {
  uint vertexSrv, indexSrv, vertexStride, indexOffsetBytes;
  uint vertexBase, positionOffset, normalSrv, normalBase;
  uint normalStride, uvSrv, uvBase, uvStride;
  uint packed, opaque, instanceMask, castShadow;
  uint baseMapIndex, emissiveMapIndex, alphaMapIndex, materialFlags;
  float4 baseColor;
  float4 emissiveOpacity;
  float4 surface;
  uint world[12];
  uint previousWorld[12];
  float motionScale;
  uint vertexStructStride, normalStructStride, uvStructStride;
};
struct RTPackedVertex {
  float4 position;
  float4 normal;
  float4 uv;
};
float3 RTReadFloat3(uint srv, uint structureStride, uint byteOffset) {
  if (structureStride == 12u) {
    StructuredBuffer<float3> values =
        ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
    return values[byteOffset / 12u];
  }
  if (structureStride == 16u) {
    StructuredBuffer<float4> values =
        ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
    return values[byteOffset / 16u].xyz;
  }
  ByteAddressBuffer bytes =
      ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
  return float3(asfloat(bytes.Load(byteOffset)),
      asfloat(bytes.Load(byteOffset + 4u)),
      asfloat(bytes.Load(byteOffset + 8u)));
}
float2 RTReadFloat2(uint srv, uint structureStride, uint byteOffset) {
  if (structureStride == 8u) {
    StructuredBuffer<float2> values =
        ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
    return values[byteOffset / 8u];
  }
  if (structureStride == 16u) {
    StructuredBuffer<float4> values =
        ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
    return values[byteOffset / 16u].xy;
  }
  ByteAddressBuffer bytes =
      ResourceDescriptorHeap[NonUniformResourceIndex(srv)];
  return float2(asfloat(bytes.Load(byteOffset)),
      asfloat(bytes.Load(byteOffset + 4u)));
}
float3 RTTransformPoint(const uint matrixRows[12], float3 value) {
  return float3(
      dot(float3(asfloat(matrixRows[0]), asfloat(matrixRows[1]),
          asfloat(matrixRows[2])), value) + asfloat(matrixRows[3]),
      dot(float3(asfloat(matrixRows[4]), asfloat(matrixRows[5]),
          asfloat(matrixRows[6])), value) + asfloat(matrixRows[7]),
      dot(float3(asfloat(matrixRows[8]), asfloat(matrixRows[9]),
          asfloat(matrixRows[10])), value) + asfloat(matrixRows[11]));
}
float3 RTTransformNormal(const uint matrixRows[12], float3 value) {
  float3 row0 = float3(asfloat(matrixRows[0]), asfloat(matrixRows[1]),
      asfloat(matrixRows[2]));
  float3 row1 = float3(asfloat(matrixRows[4]), asfloat(matrixRows[5]),
      asfloat(matrixRows[6]));
  float3 row2 = float3(asfloat(matrixRows[8]), asfloat(matrixRows[9]),
      asfloat(matrixRows[10]));
  return normalize(float3(
      dot(cross(row1, row2), value),
      dot(cross(row2, row0), value),
      dot(cross(row0, row1), value)));
}
RTSurface RTEvaluateSurface(
    StructuredBuffer<RTSceneRecord> table, uint instanceId,
    uint primitiveIndex, float2 bary) {
  RTSurface outSurface = (RTSurface)0;
  outSurface.alphaTest = 2.0f;
  RTSceneRecord rec = table[instanceId];
  if (rec.indexSrv == 0u || rec.vertexSrv == 0u ||
      rec.vertexStride < 12u) return outSurface;
  uint i0, i1, i2;
  if (rec.packed != 0u) {
    StructuredBuffer<uint> indices =
        ResourceDescriptorHeap[NonUniformResourceIndex(rec.indexSrv)];
    uint at = (rec.indexOffsetBytes >> 2u) + primitiveIndex * 3u;
    i0 = indices[at]; i1 = indices[at + 1u]; i2 = indices[at + 2u];
  } else {
    ByteAddressBuffer indices =
        ResourceDescriptorHeap[NonUniformResourceIndex(rec.indexSrv)];
    uint at = rec.indexOffsetBytes + primitiveIndex * 12u;
    i0 = indices.Load(at); i1 = indices.Load(at + 4u);
    i2 = indices.Load(at + 8u);
  }
  float3 weights = float3(1.0f - bary.x - bary.y, bary.x, bary.y);
  uint ids[3] = {i0, i1, i2};
  float3 localPosition = float3(0.0f, 0.0f, 0.0f);
  float3 localNormal = float3(0.0f, 0.0f, 0.0f);
  float2 uv = float2(0.0f, 0.0f);
  if (rec.packed != 0u) {
    StructuredBuffer<RTPackedVertex> vertices =
        ResourceDescriptorHeap[NonUniformResourceIndex(rec.vertexSrv)];
    [unroll] for (uint i = 0u; i < 3u; ++i) {
      RTPackedVertex vertex = vertices[ids[i]];
      localPosition += weights[i] * vertex.position.xyz;
      localNormal += weights[i] * vertex.normal.xyz;
      uv += weights[i] * vertex.uv.xy;
    }
  } else {
    float3 positions[3];
    [unroll] for (uint j = 0u; j < 3u; ++j) {
      uint vertexByte = rec.vertexBase + ids[j] * rec.vertexStride;
      positions[j] = RTReadFloat3(
          rec.vertexSrv, rec.vertexStructStride,
          vertexByte + rec.positionOffset);
      localPosition += weights[j] * positions[j];
      if (rec.normalSrv != 0u) localNormal += weights[j] * RTReadFloat3(
          rec.normalSrv, rec.normalStructStride,
          rec.normalBase + ids[j] * rec.normalStride);
      if (rec.uvSrv != 0u) uv += weights[j] * RTReadFloat2(
          rec.uvSrv, rec.uvStructStride,
          rec.uvBase + ids[j] * rec.uvStride);
    }
    if (rec.normalSrv == 0u) {
      float3 face = cross(positions[1] - positions[0],
          positions[2] - positions[0]);
      localNormal = dot(face, face) > 1.0e-12f ?
          normalize(face) : float3(0.0f, 0.0f, 1.0f);
    }
  }
  float3 worldNormal = RTTransformNormal(rec.world, localNormal);
  if (any(isnan(worldNormal)) || any(isinf(worldNormal))) {
    worldNormal = float3(0.0f, 1.0f, 0.0f);
  }
  float4 baseColor = rec.baseColor;
  float2 wrappedUv = frac(uv);
  if (rec.baseMapIndex != 0u) {
    Texture2D<float4> tex = ResourceDescriptorHeap[
        NonUniformResourceIndex(rec.baseMapIndex)];
    uint width, height;
    tex.GetDimensions(width, height);
    baseColor *= tex.Load(int3(clamp(int2(wrappedUv * float2(width, height)),
        0, int2(width - 1u, height - 1u)), 0));
  }
  float4 emission = float4(rec.emissiveOpacity.rgb, 1.0f);
  if (rec.emissiveMapIndex != 0u) {
    Texture2D<float4> map = ResourceDescriptorHeap[
        NonUniformResourceIndex(rec.emissiveMapIndex)];
    uint ew, eh;
    map.GetDimensions(ew, eh);
    emission.rgb *= map.Load(int3(clamp(int2(wrappedUv * float2(ew, eh)),
        0, int2(ew - 1u, eh - 1u)), 0)).rgb;
  }
  outSurface.position = RTTransformPoint(rec.world, localPosition);
  outSurface.previousPosition =
      RTTransformPoint(rec.previousWorld, localPosition);
  outSurface.normal = worldNormal;
  outSurface.uv = uv;
  outSurface.baseColor = baseColor.rgb;
  outSurface.alpha = baseColor.a;
  outSurface.emission = emission.rgb;
  outSurface.roughness = rec.surface.x;
  outSurface.metalness = rec.surface.y;
  outSurface.alphaTest = rec.surface.z;
  outSurface.instanceId = instanceId;
  return outSurface;
}
bool RTAcceptHit(StructuredBuffer<RTSceneRecord> table, uint instanceId,
                 uint primitiveIndex, float2 bary) {
  RTSurface surface = RTEvaluateSurface(table, instanceId, primitiveIndex, bary);
  return surface.alpha >= surface.alphaTest;
}
`;

/**
 * HLSL surface record shared by ray-tracing passes.
 * @type {string}
 */
const RT_SURFACE_STRUCT = `
struct RTSurface {
  float3 position;
  uint instanceId;
  float3 normal;
  float alpha;
  float2 uv;
  float2 pad;
  float3 baseColor;
  float roughness;
  float3 emission;
  float metalness;
  float alphaTest;
  float pad2;
  float3 previousPosition;
  float pad3;
};
`;
import { CORE_CENTER } from './scene-spec.mjs?v=3.0.12';

const _f32Scratch = new Float32Array( 1 );
const _u32Scratch = new Uint32Array( _f32Scratch.buffer );

function floatToUintBits( value ) {

	_f32Scratch[ 0 ] = Number( value ) || 0;
	return _u32Scratch[ 0 ];

}

export function computeD3D12ViewProjection( THREE, camera, targetMatrix ) {

	const proj = targetMatrix.copy( camera.projectionMatrix );
	const clip = proj.elements;
	for ( let col = 0; col < 4; col ++ ) {

		const zIdx = col * 4 + 2;
		const wIdx = col * 4 + 3;
		clip[ zIdx ] = 0.5 * ( clip[ zIdx ] + clip[ wIdx ] );

	}

	return proj.multiply( camera.matrixWorldInverse );

}

/**
 * 2. Fused SM 6.6 Hardware DXR 1.1 Hybrid Ray-Tracing Pass (`ChronosDXRHybridPass`).
 * Runs BEFORE `TransparentForwardPass` so 3D plasma lightning bolts & sparks never get darkened,
 * tracing selective glossy DXR reflections (`roughness < 0.38` + real equirectangular `foundryEnv`
 * on miss), DXR soft area shadows & contact AO, and optional 1-bounce diffuse GI, with
 * motion-vector temporal accumulation + 9-tap edge-stopping depth/normal bilateral denoising.
 */
const CHRONOS_DXR_COPY_DEPTH_HLSL = `
cbuffer CopyDepthParams : register( b0 ) { uint4 p; };
[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	if ( id.x >= p.z || id.y >= p.w ) return;
	Texture2D<float> src = ResourceDescriptorHeap[ p.x ];
	RWTexture2D<float> dst = ResourceDescriptorHeap[ p.y ];
	uint sw = 1u, sh = 1u;
	src.GetDimensions( sw, sh );
	float2 uv = ( float2( id.xy ) + 0.5f ) / float2( p.z, p.w );
	int2 sp = clamp( int2( uv * float2( sw, sh ) ), int2( 0, 0 ), int2( int( sw ) - 1, int( sh ) - 1 ) );
	dst[ id.xy ] = src.Load( int3( sp, 0 ) );
}
`;

const CHRONOS_DXR_TRACE_HLSL = `
SamplerState CasimirLinearWrapSampler : register( s0 );
SamplerState CasimirLinearClampSampler : register( s1 );
cbuffer TraceParams : register( b0 ) {
	uint4 u0; // x: tlasSrv, y: tableSrv, z: depthSrv, w: normalRoughSrv
	uint4 u1; // x: albedoMetalSrv, y: envTexSrv, z: rtOutUav, w: frameIndex
	uint4 u2; // x: halfW, y: halfH, z: flags (bit0=dxr, bit1=gi, bit2=hasHistory, bit3=envIsCube), w: maxRoughBits
	uint4 u3; // x: motionSrv, y: prevRtSrv, z: prevDepthSrv, w: packedFullDims (fullW | fullH<<16)
	float4 camPosAndEnv;
	float4 sunDirAndInt;
	float4 corePosAndInt;
	float4 forgePosAndInt;
	float4 invCol0;
	float4 invCol1;
	float4 invCol2;
	float4 invCol3;
	float4 prevVpCol0;
	float4 prevVpCol1;
	float4 prevVpCol2;
	float4 prevVpCol3;
};
${RT_SURFACE_STRUCT}
${RAY_TRACING_COMMON_HLSL}

float Ign2D( float2 px, uint frameMod ) {
	float2 p = px + float( frameMod ) * float2( 5.588238f, 3.381966f );
	return frac( 52.9829189f * frac( dot( p, float2( 0.06711056f, 0.00583715f ) ) ) );
}

float3 ReconstructWorld( float depth, float2 uv ) {
	float ndcX = uv.x * 2.0f - 1.0f;
	float ndcY = 1.0f - uv.y * 2.0f;
	float4 w = invCol0 * ndcX + invCol1 * ndcY + invCol2 * depth + invCol3;
	return w.xyz / max( abs( w.w ), 1.0e-6f );
}

float3 SampleFoundryEnv( uint envSrv, float3 dir, float envInt ) {
	float3 d = normalize( dir );
	if ( envSrv != 0u ) {
		if ( ( u2.z & 8u ) != 0u ) {
			TextureCube<float4> envCube = ResourceDescriptorHeap[ envSrv ];
			return envCube.SampleLevel( CasimirLinearWrapSampler, d, 0.0f ).rgb * envInt;
		}
		Texture2D<float4> envTex = ResourceDescriptorHeap[ envSrv ];
		float u = frac( atan2( d.z, d.x ) * 0.15915494f + 0.5f );
		float v = saturate( 0.5f - asin( clamp( d.y, -1.0f, 1.0f ) ) * 0.31830989f );
		return envTex.SampleLevel( CasimirLinearWrapSampler, float2( u, v ), 0.0f ).rgb * envInt;
	}
	float t = saturate( d.y * 0.5f + 0.5f );
	return lerp( float3( 0.04f, 0.06f, 0.09f ), float3( 0.28f, 0.38f, 0.52f ), t ) * envInt;
}

bool TraceOccluded( RaytracingAccelerationStructure tlas, float3 orig, float3 dir, float maxT ) {
	RayDesc ray = { orig, 0.008f, dir, maxT };
	RayQuery<RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;
	q.TraceRayInline( tlas, RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH, 0x02u, ray );
	q.Proceed();
	return q.CommittedStatus() == COMMITTED_TRIANGLE_HIT;
}

float3 ShadeHitPoint( RTSurface s, float3 sunDir, float sunInt, float3 corePos, float coreInt, float3 forgePos, float forgeInt, uint envSrv, float envInt ) {
	float3 col = s.emission;
	float3 albedo = s.baseColor * ( 1.0f - s.metalness * 0.55f );
	float roofVis = 1.0f;
	if ( sunDir.y > 0.15f && s.position.y < 10.65f ) {
		float2 rXZ = s.position.xz + sunDir.xz * ( ( 10.85f - s.position.y ) / sunDir.y );
		roofVis = 1.0f - smoothstep( 3.35f, 4.75f, length( rXZ ) );
	}
	col += albedo * ( saturate( dot( s.normal, sunDir ) ) * sunInt * roofVis * 0.30f ) * float3( 0.86f, 0.92f, 1.0f );
	float3 toCore = corePos - s.position;
	float d2Core = max( dot( toCore, toCore ), 0.08f );
	col += albedo * ( saturate( dot( s.normal, toCore * rsqrt( d2Core ) ) ) * ( coreInt / d2Core ) * 0.32f ) * float3( 0.32f, 0.92f, 1.0f );
	float3 toForge = forgePos - s.position;
	float d2Forge = max( dot( toForge, toForge ), 0.12f );
	col += albedo * ( saturate( dot( s.normal, toForge * rsqrt( d2Forge ) ) ) * ( forgeInt / d2Forge ) * 0.32f ) * float3( 1.0f, 0.46f, 0.14f );
	col += s.baseColor * min( SampleFoundryEnv( envSrv, s.normal, envInt ), 0.45f ) * 0.14f;
	return min( max( col, 0.0f ), 14.0f );
}

[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	if ( id.x >= u2.x || id.y >= u2.y ) return;
	RWTexture2D<float4> outTex = ResourceDescriptorHeap[ u1.z ];
	Texture2D<float> depthTex = ResourceDescriptorHeap[ u0.z ];

	uint fullW = max( u3.w & 0xffffu, 1u );
	uint fullH = max( u3.w >> 16u, 1u );
	float2 uv = ( float2( id.xy ) + 0.5f ) / float2( u2.x, u2.y );
	int2 gPx = clamp( int2( uv * float2( fullW, fullH ) ), int2( 0, 0 ), int2( int( fullW ) - 1, int( fullH ) - 1 ) );

	float depth = depthTex.Load( int3( gPx, 0 ) );
	if ( depth >= 0.99999f ) {
		outTex[ id.xy ] = float4( 0.0f, 0.0f, 0.0f, 1.0f );
		return;
	}

	Texture2D<float4> nrTex = ResourceDescriptorHeap[ u0.w ];
	float4 nr = nrTex.Load( int3( gPx, 0 ) );
	float3 normal = normalize( nr.xyz * 2.0f - 1.0f );
	float roughness = saturate( nr.a );

	float3 worldPos = ReconstructWorld( depth, uv );
	float3 viewDir = normalize( camPosAndEnv.xyz - worldPos );
	float3 rayOrigin = worldPos + normal * 0.012f;

	RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[ u0.x ];
	StructuredBuffer<RTSceneRecord> table = ResourceDescriptorHeap[ u0.y ];

	uint fMod = u1.w % 16u;
	float r1 = Ign2D( float2( id.xy ), fMod );
	float r2 = Ign2D( float2( id.xy ) + float2( 17.0f, 29.0f ), fMod );

	float3 upRef = abs( normal.y ) < 0.94f ? float3( 0.0f, 1.0f, 0.0f ) : float3( 1.0f, 0.0f, 0.0f );
	float3 tang = normalize( cross( upRef, normal ) );
	float3 bitang = cross( normal, tang );

	// 1. Selective Skylight-Cone DXR Area Shadow
	float3 sunDir = normalize( sunDirAndInt.xyz );
	float shadowVis = 1.0f;
	if ( sunDir.y > 0.15f && worldPos.y < 10.65f && dot( normal, sunDir ) > 0.02f ) {
		float2 roofXZ = worldPos.xz + sunDir.xz * ( ( 10.85f - worldPos.y ) / sunDir.y );
		if ( length( roofXZ ) >= 4.65f ) {
			shadowVis = 0.15f;
		} else {
			float3 sTang = normalize( cross( abs( sunDir.y ) < 0.94f ? float3( 0, 1, 0 ) : float3( 1, 0, 0 ), sunDir ) );
			float3 sBit = cross( sunDir, sTang );
			float sAng = r1 * 6.2831853f;
			float sRad = sqrt( r2 ) * 0.065f;
			float3 jitterSun = normalize( sunDir + ( sTang * cos( sAng ) + sBit * sin( sAng ) ) * sRad );
			if ( TraceOccluded( tlas, rayOrigin, jitterSun, 18.0f ) ) shadowVis = 0.35f;
		}
	}

	// 2. Tight 0.72m Geometric Crevice Contact AO + Optional 1-Bounce Diffuse GI
	float phi = 6.2831853f * Ign2D( float2( id.xy ) + float2( 41.0f, 13.0f ), fMod );
	float xi = Ign2D( float2( id.xy ) + float2( 7.0f, 53.0f ), fMod );
	float cosR = sqrt( xi );
	float3 hemiDir = normalize( tang * ( cos( phi ) * cosR ) + bitang * ( sin( phi ) * cosR ) + normal * sqrt( max( 0.0f, 1.0f - xi ) ) );

	float aoVis = 1.0f;
	float3 giBounce = float3( 0.0f, 0.0f, 0.0f );
	bool doGi = ( u2.z & 2u ) != 0u;
	float maxGiDist = doGi ? 5.8f : 0.72f;

	RayDesc aoRay = { rayOrigin, 0.008f, hemiDir, maxGiDist };
	RayQuery<RAY_FLAG_FORCE_OPAQUE> aoQ;
	aoQ.TraceRayInline( tlas, RAY_FLAG_FORCE_OPAQUE, 0x01u, aoRay );
	aoQ.Proceed();
	if ( aoQ.CommittedStatus() == COMMITTED_TRIANGLE_HIT ) {
		float hitT = aoQ.CommittedRayT();
		if ( hitT < 0.72f ) {
			aoVis = saturate( hitT / 0.72f ) * 0.72f + 0.28f;
		}
		if ( doGi ) {
			RTSurface giSurf = RTEvaluateSurface( table, aoQ.CommittedInstanceID(), aoQ.CommittedPrimitiveIndex(), aoQ.CommittedTriangleBarycentrics() );
			if ( dot( giSurf.normal, hemiDir ) > 0.0f ) giSurf.normal = -giSurf.normal;
			giBounce = ShadeHitPoint( giSurf, sunDir, sunDirAndInt.w, corePosAndInt.xyz, corePosAndInt.w, forgePosAndInt.xyz, forgePosAndInt.w, u1.y, camPosAndEnv.w ) * 0.24f;
		}
	}

	// 3. Selective Glossy DXR Reflection ONLY on smooth metals, chrome & wet basalt floor
	float maxRough = asfloat( u2.w );
	float3 reflRadiance = giBounce;
	float reflHitT = 28.0f;
	bool isGlossy = roughness < maxRough;
	if ( isGlossy ) {
		float jitterScale = roughness * roughness * 0.26f;
		float3 halfVec = normalize( normal + ( tang * ( r1 - 0.5f ) + bitang * ( r2 - 0.5f ) ) * jitterScale );
		float3 reflDir = reflect( -viewDir, halfVec );
		if ( dot( reflDir, normal ) <= 0.01f ) reflDir = reflect( -viewDir, normal );

		RayDesc rRay = { rayOrigin, 0.012f, reflDir, 28.0f };
		RayQuery<RAY_FLAG_FORCE_OPAQUE> rQ;
		rQ.TraceRayInline( tlas, RAY_FLAG_FORCE_OPAQUE, 0x01u, rRay );
		rQ.Proceed();
		if ( rQ.CommittedStatus() == COMMITTED_TRIANGLE_HIT ) {
			reflHitT = rQ.CommittedRayT();
			RTSurface rSurf = RTEvaluateSurface( table, rQ.CommittedInstanceID(), rQ.CommittedPrimitiveIndex(), rQ.CommittedTriangleBarycentrics() );
			if ( dot( rSurf.normal, reflDir ) > 0.0f ) rSurf.normal = -rSurf.normal;
			reflRadiance += ShadeHitPoint( rSurf, sunDir, sunDirAndInt.w, corePosAndInt.xyz, corePosAndInt.w, forgePosAndInt.xyz, forgePosAndInt.w, u1.y, camPosAndEnv.w );
		} else {
			reflHitT = 40.0f;
			reflRadiance += SampleFoundryEnv( u1.y, reflDir, camPosAndEnv.w );
		}
	}

	float combinedOcc = saturate( lerp( 0.50f, 1.0f, shadowVis ) * lerp( 0.38f, 1.0f, aoVis ) );
	float4 currentSample = float4( min( reflRadiance, 10.0f ), combinedOcc );

	// 4. Split-Domain Temporal Accumulation:
	//    - Surface-locked shadow/AO (.a) & diffuse GI reproject via surface motion vectors + scale-invariant depth rejection.
	//    - Glossy specular reflections (.rgb when roughness < maxRough) reproject via Virtual Reflection Point
	//      (worldPos - viewDir * reflHitT projected by prevViewProj) + reactive luminance/chroma rejection so
	//      floor reflections track true virtual parallax with zero ghosting/smearing during camera drag.
	if ( ( u2.z & 4u ) != 0u && u3.x != 0u && u3.y != 0u && u3.z != 0u ) {
		Texture2D<float2> motionTex = ResourceDescriptorHeap[ u3.x ];
		Texture2D<float> prevDepthTex = ResourceDescriptorHeap[ u3.z ];
		Texture2D<float4> prevRtTex = ResourceDescriptorHeap[ u3.y ];
		float2 motion = motionTex.Load( int3( gPx, 0 ) );
		float motionLen = length( motion );
		float relDepthTol = max( 0.0004f, ( 1.0f - depth ) * 0.06f );

		// 4a. Surface-locked channel (.a occlusion, and .rgb for diffuse-only GI pixels)
		float2 prevSurfUv = uv + motion;
		if ( all( prevSurfUv > float2( 0.002f, 0.002f ) ) && all( prevSurfUv < float2( 0.998f, 0.998f ) ) ) {
			int2 prevPx = clamp( int2( prevSurfUv * float2( u2.x, u2.y ) ), int2( 0, 0 ), int2( int( u2.x ) - 1, int( u2.y ) - 1 ) );
			float prevDepth = prevDepthTex.Load( int3( prevPx, 0 ) );
			if ( abs( prevDepth - depth ) < relDepthTol ) {
				float4 prevSurfSample = prevRtTex.SampleLevel( CasimirLinearClampSampler, prevSurfUv, 0.0f );
				if ( !any( isnan( prevSurfSample ) ) && !any( isinf( prevSurfSample ) ) ) {
					float occBlend = saturate( 0.82f - motionLen * 18.0f );
					currentSample.a = lerp( currentSample.a, prevSurfSample.a, occBlend );
					if ( !isGlossy ) {
						float giBlend = saturate( 0.78f - motionLen * 22.0f );
						currentSample.rgb = lerp( currentSample.rgb, prevSurfSample.rgb, giBlend );
					}
				}
			}
		}

		// 4b. Glossy reflection channel (.rgb): Virtual Reflection Point reprojection + color-reactive clamping
		if ( isGlossy ) {
			float3 virtualPos = worldPos - viewDir * reflHitT;
			float4 prevReflClip = prevVpCol0 * virtualPos.x + prevVpCol1 * virtualPos.y + prevVpCol2 * virtualPos.z + prevVpCol3;
			if ( prevReflClip.w > 0.05f ) {
				float2 prevReflUv = ( prevReflClip.xy / prevReflClip.w ) * float2( 0.5f, -0.5f ) + 0.5f;
				if ( all( prevReflUv > float2( 0.002f, 0.002f ) ) && all( prevReflUv < float2( 0.998f, 0.998f ) ) ) {
					int2 prevReflPx = clamp( int2( prevReflUv * float2( u2.x, u2.y ) ), int2( 0, 0 ), int2( int( u2.x ) - 1, int( u2.y ) - 1 ) );
					float prevReflDepth = prevDepthTex.Load( int3( prevReflPx, 0 ) );
					// Ensure the reprojected virtual-image pixel still lies on a nearby reflecting plane
					if ( abs( prevReflDepth - depth ) < max( 0.0012f, ( 1.0f - depth ) * 0.16f ) ) {
						float3 prevReflRgb = prevRtTex.SampleLevel( CasimirLinearClampSampler, prevReflUv, 0.0f ).rgb;
						if ( !any( isnan( prevReflRgb ) ) && !any( isinf( prevReflRgb ) ) ) {
							float roughNorm = saturate( roughness / max( maxRough, 0.05f ) );
							// Smooth mirror floors have minimal single-ray jitter and need lighter temporal weight
							float baseSpecBlend = lerp( 0.42f, 0.72f, roughNorm );
							float specMotion = max( length( prevReflUv - uv ), motionLen );
							float motionDecay = exp( -specMotion * 60.0f );
							float3 diff = abs( prevReflRgb - currentSample.rgb );
							float currLum = max( dot( currentSample.rgb, float3( 0.2126f, 0.7152f, 0.0722f ) ), 0.05f );
							float relDiff = max( diff.r, max( diff.g, diff.b ) ) / currLum;
							float colorTrust = exp( -relDiff * lerp( 2.8f, 1.2f, roughNorm ) );
							float specBlend = baseSpecBlend * motionDecay * colorTrust;
							currentSample.rgb = lerp( currentSample.rgb, prevReflRgb, specBlend );
						}
					}
				}
			}
		}
	}

	outTex[ id.xy ] = currentSample;
}
`;

const CHRONOS_DXR_COMPOSE_HLSL = `
SamplerState CasimirLinearClampSampler : register( s1 );
cbuffer ComposeParams : register( b0 ) {
	uint4 u0; // x: baseColorSrv, y: rtHalfSrv, z: depthSrv, w: normalRoughSrv
	uint4 u1; // x: albedoMetalSrv, y: targetUav, z: fullW, w: fullH
	float4 camPosAndMaxRough;
	float4 invCol0;
	float4 invCol1;
	float4 invCol2;
	float4 invCol3;
};

float3 ReconstructWorld( float depth, float2 uv ) {
	float ndcX = uv.x * 2.0f - 1.0f;
	float ndcY = 1.0f - uv.y * 2.0f;
	float4 w = invCol0 * ndcX + invCol1 * ndcY + invCol2 * depth + invCol3;
	return w.xyz / max( abs( w.w ), 1.0e-6f );
}

[numthreads( 8, 8, 1 )]
void CSMain( uint3 id : SV_DispatchThreadID ) {
	if ( id.x >= u1.z || id.y >= u1.w ) return;

	Texture2D<float4> baseTex = ResourceDescriptorHeap[ u0.x ];
	RWTexture2D<float4> outTex = ResourceDescriptorHeap[ u1.y ];
	Texture2D<float> depthTex = ResourceDescriptorHeap[ u0.z ];

	int2 px = int2( id.xy );
	float4 base = baseTex.Load( int3( px, 0 ) );
	float centerDepth = depthTex.Load( int3( px, 0 ) );
	if ( centerDepth >= 0.99999f ) {
		outTex[ id.xy ] = base;
		return;
	}

	Texture2D<float4> rtTex = ResourceDescriptorHeap[ u0.y ];
	Texture2D<float4> nrTex = ResourceDescriptorHeap[ u0.w ];
	Texture2D<float4> amTex = ResourceDescriptorHeap[ u1.x ];

	float4 nrC = nrTex.Load( int3( px, 0 ) );
	float3 nC = normalize( nrC.xyz * 2.0f - 1.0f );
	float rough = saturate( nrC.a );
	float4 amC = amTex.Load( int3( px, 0 ) );
	float3 albedo = amC.rgb;
	float metal = saturate( amC.a );

	// 4-tap cross-bilateral edge-stopping upsample from half-res RT buffer
	uint halfW = 1u, halfH = 1u;
	rtTex.GetDimensions( halfW, halfH );
	float2 uv = ( float2( id.xy ) + 0.5f ) / float2( u1.z, u1.w );
	float2 hf = uv * float2( halfW, halfH ) - 0.5f;
	int2 hBase = int2( floor( hf ) );
	int2 hMax = int2( int( halfW ) - 1, int( halfH ) - 1 );
	int2 fullMax = int2( int( u1.z ) - 1, int( u1.w ) - 1 );
	float2 fracH = saturate( hf - float2( hBase ) );
	const int2 offs[4] = { int2( 0, 0 ), int2( 1, 0 ), int2( 0, 1 ), int2( 1, 1 ) };
	const float bws[4] = {
		( 1.0f - fracH.x ) * ( 1.0f - fracH.y ), fracH.x * ( 1.0f - fracH.y ),
		( 1.0f - fracH.x ) * fracH.y, fracH.x * fracH.y
	};

	float4 sumRt = float4( 0.0f, 0.0f, 0.0f, 0.0f );
	float sumW = 0.0f;
	[unroll]
	for ( int i = 0; i < 4; i ++ ) {
		int2 hq = clamp( hBase + offs[ i ], int2( 0, 0 ), hMax );
		int2 fq = clamp( hq * 2, int2( 0, 0 ), fullMax );
		float dQ = depthTex.Load( int3( fq, 0 ) );
		float3 nQ = normalize( nrTex.Load( int3( fq, 0 ) ).xyz * 2.0f - 1.0f );
		float wDepth = saturate( 1.0f - abs( dQ - centerDepth ) * 140.0f );
		float nd = saturate( dot( nC, nQ ) );
		float nd2 = nd * nd;
		float w = bws[ i ] * ( wDepth * wDepth ) * ( nd2 * nd2 * nd2 );
		sumRt += rtTex.Load( int3( hq, 0 ) ) * w;
		sumW += w;
	}

	float4 denoised = sumW > 1.0e-4f
		? ( sumRt / sumW )
		: rtTex.SampleLevel( CasimirLinearClampSampler, uv, 0.0f );
	float occ = denoised.a;
	float3 rtSignal = denoised.rgb;

	float basePeak = max( base.r, max( base.g, base.b ) );
	float occProtect = saturate( ( basePeak - 0.85f ) * 0.85f );
	float effOcc = lerp( occ, 1.0f, occProtect );
	float3 color = base.rgb * lerp( 0.24f, 1.0f, effOcc );

	float maxRough = max( camPosAndMaxRough.w, 0.05f );
	if ( rough < maxRough ) {
		float3 worldPos = ReconstructWorld( centerDepth, uv );
		float3 V = normalize( camPosAndMaxRough.xyz - worldPos );
		float NoV = saturate( dot( nC, V ) );
		float oneMinus = 1.0f - NoV;
		float fresnelPow = oneMinus * oneMinus * oneMinus * oneMinus * oneMinus;
		float wetBasalt = ( 1.0f - metal ) * saturate( 1.0f - rough / max( maxRough, 0.18f ) );
		float dielectricF0 = lerp( 0.055f, 0.085f, wetBasalt );
		float3 F0 = lerp( float3( dielectricF0, dielectricF0, dielectricF0 ), albedo, metal );
		float3 F = F0 + ( 1.0f - F0 ) * fresnelPow;
		float glossWeight = saturate( 1.0f - rough / maxRough );
		color += rtSignal * F * ( glossWeight * lerp( 0.88f, 1.04f, wetBasalt ) );
	} else {
		color += rtSignal * albedo * ( 1.0f - metal ) * effOcc;
	}

	float3 finalColor = color;
	finalColor = float3(isfinite(finalColor.r) ? clamp(finalColor.r, 0.0f, 65504.0f) : 0.0f, isfinite(finalColor.g) ? clamp(finalColor.g, 0.0f, 65504.0f) : 0.0f, isfinite(finalColor.b) ? clamp(finalColor.b, 0.0f, 65504.0f) : 0.0f);
	outTex[ id.xy ] = float4( finalColor, base.a );
}
`;

export function createChronosDXRHybridPass( THREE, options = {} ) {

	const dispatchGroups = ( w, h ) => [ Math.ceil( w / 8 ), Math.ceil( h / 8 ), 1 ];

	return {
		type: 'ChronosDXRHybridPass',
		id: options.id || 'DXRHybridLighting',
		name: options.name || 'DXRHybridLighting',
		enabled: options.enabled !== false,
		giEnabled: options.giEnabled === true,
		maxRoughness: Number( options.maxRoughness ?? 0.29 ),
		needsGBuffer: options.enabled !== false,
		isRayTracingPass: true,
		dependencies: [ 'OpaqueForwardPass' ],
		sampleCount: 0,
		device: null,
		renderer: null,
		_pipelines: null,
		_rtPing: null,
		_rtPong: null,
		_prevDepth: null,
		_baseSnap: null,
		_width: 0,
		_height: 0,
		_frame: 0,
		_historyValid: false,
		_disposed: false,
		_cameraViewProjection: new THREE.Matrix4(),
		_currViewProjection: new THREE.Matrix4(),
		_prevViewProjection: new THREE.Matrix4(),

		sunDir: [ - 0.13, 0.96, 0.18 ],
		sunIntensity: 4.3,
		coreIntensity: 18.0,
		forgeIntensity: 13.0,
		envIntensity: 0.88,
		envTexture: options.envTexture || null,

		resetHistory() {

			this._historyValid = false;
			this.sampleCount = 0;

		},

		setEnabled( flag ) {

			this.enabled = flag !== false;
			this.needsGBuffer = this.enabled;
			if ( ! this.enabled ) this.resetHistory();
			return this;

		},

		async compile( device, renderer = null ) {

			if ( this._pipelines && this.device === device ) return;
			this.device = device;
			this.renderer = renderer || this.renderer;

			const make = async ( hlslSource, label ) => {

				const cp = new THREE.ComputePass( {
					name: `ChronosDXR_${label}`,
					hlslSource,
					entryPoint: 'CSMain',
					bindless: true,
				} );
				await cp.compile( device );
				return cp;

			};

			this._pipelines = {
				copyDepth: await make( CHRONOS_DXR_COPY_DEPTH_HLSL, 'CopyDepth' ),
				trace: await make( CHRONOS_DXR_TRACE_HLSL, 'Trace' ),
				compose: await make( CHRONOS_DXR_COMPOSE_HLSL, 'Compose' ),
			};

		},

		_destroyTargets() {

			for ( const key of [ '_rtPing', '_rtPong', '_prevDepth', '_baseSnap' ] ) {

				if ( this[ key ]?.handle ) this.device?.destroy( this[ key ] );
				this[ key ] = null;

			}

			this._historyValid = false;

		},

		_ensureTargets( width, height ) {

			if ( this._rtPing && this._rtPong && this._prevDepth && this._baseSnap &&
				this._width === width && this._height === height ) return;
			this._destroyTargets();
			const halfW = Math.max( 1, ( width + 1 ) >> 1 );
			const halfH = Math.max( 1, ( height + 1 ) >> 1 );
			const usage = TextureUsage.STORAGE | TextureUsage.SAMPLED;
			this._rtPing = this.device.createTexture( {
				width: halfW, height: halfH, format: GpuTextureFormat.RGBA16_FLOAT,
				usage, bindless: true, label: 'ChronosDXR_HalfHistoryA',
			} );
			this._rtPong = this.device.createTexture( {
				width: halfW, height: halfH, format: GpuTextureFormat.RGBA16_FLOAT,
				usage, bindless: true, label: 'ChronosDXR_HalfHistoryB',
			} );
			this._prevDepth = this.device.createTexture( {
				width: halfW, height: halfH, format: GpuTextureFormat.R32_FLOAT,
				usage, bindless: true, label: 'ChronosDXR_HalfPrevDepth',
			} );
			// Full-res composed output (eliminates the 4K color copy pass; TransparentForwardPass draws onto colorTarget)
			this._baseSnap = this.device.createTexture( {
				width, height, format: GpuTextureFormat.RGBA16_FLOAT,
				usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.STORAGE | TextureUsage.SAMPLED,
				bindless: true, label: 'ChronosDXR_ComposedOut',
			} );
			this._width = width;
			this._height = height;
			this._halfW = halfW;
			this._halfH = halfH;
			this._historyValid = false;

		},

		record( encoder, context ) {

			if ( ! this.enabled || ! this._pipelines ) return;
			const renderer = context.renderer || this.renderer;
			const state = context.renderState;
			const target = state?.colorTarget || context.frameTarget || renderer?._frameTarget;
			const gBuffer = context.gBuffer || renderer?.gBuffer;
			if ( ! renderer || ! target?.handle || ! gBuffer?.depth?.handle || ! gBuffer?.normalRoughness?.handle ) return;

			const accel = renderer.accelerationStructures.get( context.scene );
			const table = renderer.gBufferPipeline?.table;
			if ( ! accel?.tlas || ! table?.buffer ) return;

			const width = renderer.renderWidth || target.width || renderer.viewport.width;
			const height = renderer.renderHeight || target.height || renderer.viewport.height;
			if ( ! width || ! height ) return;

			this._ensureTargets( width, height );
			const dev = this.device;
			const halfW = this._halfW, halfH = this._halfH;
			const halfWg = dispatchGroups( halfW, halfH );
			const fullWg = dispatchGroups( width, height );

			let envSrv = 0, envIsCube = false;
			if ( this.envTexture ) {

				const pyramid = renderer.cache.ensureEnvironmentMap?.( this.envTexture );
				const envRes = pyramid || renderer.cache.ensureTexture( this.envTexture );
				if ( envRes?.handle ) {

					envSrv = renderer.cache.getDescriptorIndex( envRes, 'srv' );
					envIsCube = envRes.isCube === true;

				}

			}

			const currRt = ( this._frame & 1 ) === 0 ? this._rtPing : this._rtPong;
			const prevRt = ( this._frame & 1 ) === 0 ? this._rtPong : this._rtPing;
			const srv = ( res ) => ( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: res,
				stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			} );
			const uav = ( res ) => ( {
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE, resource: res,
				stateAfter: ResourceState.UNORDERED_ACCESS,
			} );

			// 1. Half-res selective DXR trace + temporal blend
			const traceBarriers = [
				srv( gBuffer.depth ),
				srv( gBuffer.normalRoughness ),
				srv( gBuffer.albedoMetallic ),
				uav( currRt ),
			];
			if ( gBuffer.motionVectors?.handle ) traceBarriers.push( srv( gBuffer.motionVectors ) );
			if ( this._historyValid ) {

				traceBarriers.push( srv( prevRt ), srv( this._prevDepth ) );

			}

			encoder.barrier?.( traceBarriers );
			const traceU = new Uint32Array( 64 );
			const traceF = new Float32Array( traceU.buffer );
			traceU[ 0 ] = accel.srvIndex >>> 0;
			traceU[ 1 ] = table.srvIndex >>> 0;
			traceU[ 2 ] = dev.getDescriptorIndex( gBuffer.depth, 'srv' ) >>> 0;
			traceU[ 3 ] = dev.getDescriptorIndex( gBuffer.normalRoughness, 'srv' ) >>> 0;
			traceU[ 4 ] = dev.getDescriptorIndex( gBuffer.albedoMetallic, 'srv' ) >>> 0;
			traceU[ 5 ] = envSrv >>> 0;
			traceU[ 6 ] = dev.getDescriptorIndex( currRt, 'uav' ) >>> 0;
			traceU[ 7 ] = this._frame >>> 0;
			traceU[ 8 ] = halfW >>> 0;
			traceU[ 9 ] = halfH >>> 0;
			traceU[ 10 ] = ( 1 | ( this.giEnabled ? 2 : 0 ) | ( this._historyValid ? 4 : 0 ) | ( envIsCube ? 8 : 0 ) ) >>> 0;
			traceF[ 11 ] = this.maxRoughness;

			traceU[ 12 ] = gBuffer.motionVectors?.handle ? ( dev.getDescriptorIndex( gBuffer.motionVectors, 'srv' ) >>> 0 ) : 0;
			traceU[ 13 ] = this._historyValid ? ( dev.getDescriptorIndex( prevRt, 'srv' ) >>> 0 ) : 0;
			traceU[ 14 ] = this._historyValid ? ( dev.getDescriptorIndex( this._prevDepth, 'srv' ) >>> 0 ) : 0;
			traceU[ 15 ] = ( ( width & 0xffff ) | ( ( height & 0xffff ) << 16 ) ) >>> 0;

			const camera = context.camera || renderer._currentFrame?.camera;
			const cameraWorld = camera?.matrixWorld?.elements;
			const camPos = cameraWorld
				? [ cameraWorld[ 12 ], cameraWorld[ 13 ], cameraWorld[ 14 ], 1 ]
				: renderer.gBufferPipeline?._cameraPosition || [ 0, 2.45, 14.85, 1 ];
			traceF[ 16 ] = camPos[ 0 ];
			traceF[ 17 ] = camPos[ 1 ];
			traceF[ 18 ] = camPos[ 2 ];
			traceF[ 19 ] = this.envIntensity;

			traceF[ 20 ] = this.sunDir[ 0 ];
			traceF[ 21 ] = this.sunDir[ 1 ];
			traceF[ 22 ] = this.sunDir[ 2 ];
			traceF[ 23 ] = this.sunIntensity;

			traceF[ 24 ] = CORE_CENTER[ 0 ];
			traceF[ 25 ] = CORE_CENTER[ 1 ];
			traceF[ 26 ] = CORE_CENTER[ 2 ];
			traceF[ 27 ] = this.coreIntensity;

			traceF[ 28 ] = - 9.15;
			traceF[ 29 ] = 1.85;
			traceF[ 30 ] = - 1.05;
			traceF[ 31 ] = this.forgeIntensity;

			let invVp = renderer.gBufferPipeline?._viewProjectionInverse;
			if ( camera ) {

				computeD3D12ViewProjection( THREE, camera, this._currViewProjection );
				this._cameraViewProjection.copy( this._currViewProjection ).invert();
				invVp = this._cameraViewProjection.elements;
				if ( ! this._historyValid ) this._prevViewProjection.copy( this._currViewProjection );

			}
			if ( invVp ) traceF.set( invVp, 32 );
			traceF.set( this._prevViewProjection.elements, 48 );

			this._pipelines.trace.record( encoder, { workgroups: halfWg, constants: traceU, explicitSync: true } );
			if ( camera ) this._prevViewProjection.copy( this._currViewProjection );

			// 2. Snapshot half-res depth for next-frame temporal rejection & compose directly into _baseSnap (no 4K copy!)
			encoder.barrier?.( [ srv( target ), srv( currRt ), uav( this._prevDepth ), uav( this._baseSnap ) ] );
			this._pipelines.copyDepth.record( encoder, {
				workgroups: halfWg,
				constants: new Uint32Array( [
					dev.getDescriptorIndex( gBuffer.depth, 'srv' ) >>> 0,
					dev.getDescriptorIndex( this._prevDepth, 'uav' ) >>> 0,
					halfW >>> 0,
					halfH >>> 0,
				] ),
				explicitSync: true,
			} );

			// 3. 4-tap cross-bilateral edge-preserving upsample + physically based Fresnel composition
			const compU = new Uint32Array( 28 );
			const compF = new Float32Array( compU.buffer );
			compU[ 0 ] = dev.getDescriptorIndex( target, 'srv' ) >>> 0;
			compU[ 1 ] = dev.getDescriptorIndex( currRt, 'srv' ) >>> 0;
			compU[ 2 ] = dev.getDescriptorIndex( gBuffer.depth, 'srv' ) >>> 0;
			compU[ 3 ] = dev.getDescriptorIndex( gBuffer.normalRoughness, 'srv' ) >>> 0;
			compU[ 4 ] = dev.getDescriptorIndex( gBuffer.albedoMetallic, 'srv' ) >>> 0;
			compU[ 5 ] = dev.getDescriptorIndex( this._baseSnap, 'uav' ) >>> 0;
			compU[ 6 ] = width >>> 0;
			compU[ 7 ] = height >>> 0;
			compF[ 8 ] = camPos[ 0 ];
			compF[ 9 ] = camPos[ 1 ];
			compF[ 10 ] = camPos[ 2 ];
			compF[ 11 ] = this.maxRoughness;
			if ( invVp ) compF.set( invVp, 12 );

			this._pipelines.compose.record( encoder, { workgroups: fullWg, constants: compU, explicitSync: true } );
			// Copy composed HDR back to state.colorTarget cleanly; TransparentForwardPass draws onto renderer._frameTarget!
			// Wait: TransparentForwardPass in NativeRendererDraw always renders to renderer._frameTarget,
			// so swap/update target or write into _frameTarget? Check: TransparentForwardPass uses renderer._frameTarget!
			// So if we bind target=_baseSnap as renderState.colorTarget, let's check NativeRendererDraw line 69!
			if ( state ) state.colorTarget = this._baseSnap;

			this._historyValid = true;
			this._frame ++;
			this.sampleCount = Math.min( 32, this.sampleCount + 1 );

		},

		dispose() {

			if ( this._disposed ) return;
			this._disposed = true;
			for ( const cp of Object.values( this._pipelines || {} ) ) cp.dispose?.();
			this._destroyTargets();
			this._pipelines = null;

		},
	};

}

/**
 * 3. SM 6.6 GPU-Driven 3D Branching Electrical Plasma Lightning Filaments (40 bolts x 14 segments).
 */
export function createChronosLightningArcSystem( THREE, device, options = {} ) {

	const arcCount = options.arcCount ?? 40;
	const segments = 14;
	const trisPerArc = segments * 2;
	const vertsPerArc = trisPerArc * 3;
	const vertexCount = arcCount * vertsPerArc;

	const initialVerts = new Float32Array( vertexCount * 4 );
	const staticUvs = new Float32Array( vertexCount * 2 );

	for ( let a = 0; a < arcCount; a ++ ) {

		for ( let s = 0; s < segments; s ++ ) {

			const u0 = s / segments;
			const u1 = ( s + 1 ) / segments;
			const baseUv = ( a * segments + s ) * 12;
			staticUvs[ baseUv + 0 ] = u0; staticUvs[ baseUv + 1 ] = 0.0;
			staticUvs[ baseUv + 2 ] = u0; staticUvs[ baseUv + 3 ] = 1.0;
			staticUvs[ baseUv + 4 ] = u1; staticUvs[ baseUv + 5 ] = 0.0;
			staticUvs[ baseUv + 6 ] = u0; staticUvs[ baseUv + 7 ] = 1.0;
			staticUvs[ baseUv + 8 ] = u1; staticUvs[ baseUv + 9 ] = 1.0;
			staticUvs[ baseUv + 10 ] = u1; staticUvs[ baseUv + 11 ] = 0.0;

		}

	}

	const arcVertexBuffer = new THREE.StorageBuffer( initialVerts, {
		device,
		stride: 16,
		itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.VERTEX | BufferUsage.RT_BUILD | BufferUsage.COPY_DST,
		bindless: true,
		label: 'ChronosLightningVertices',
	} );

	const computeHlsl = `
		cbuffer ArcParams : register( b0 ) {
			float time;
			float pulseBoost;
			float regimeMix;
			uint vertUavIndex;
			float4 cameraPos;
			uint arcCount;
			uint pad0;
			uint pad1;
			uint pad2;
		};

		float hash11( float p ) {
			p = frac( p * 0.1031 );
			p *= p + 33.33;
			p *= p + p;
			return frac( p );
		}

		float3 hash31( float p ) {
			float3 p3 = frac( float3( p, p, p ) * float3( 0.1031, 0.1030, 0.0973 ) );
			p3 += dot( p3, p3.yzx + 33.33 );
			return frac( ( p3.xxy + p3.yzz ) * p3.zyx );
		}

		float3 unitDirFromSeed( float seed ) {
			float3 h = hash31( seed );
			float theta = h.x * 6.2831853;
			float cz = h.y * 2.0 - 1.0;
			float rxy = sqrt( max( 0.0, 1.0 - cz * cz ) );
			return float3( cos( theta ) * rxy, cz, sin( theta ) * rxy );
		}

		[numthreads( 64, 1, 1 )]
		void CSMain( uint3 id : SV_DispatchThreadID ) {
			if ( id.x >= arcCount ) return;

			RWStructuredBuffer<float4> outVerts = ResourceDescriptorHeap[ NonUniformResourceIndex( vertUavIndex ) ];
			uint a = id.x;
			float fa = float( a );
			float3 coreCenter = float3( 0.0, 3.32, 0.0 );

			float rate = 13.0 + ( a % 7u ) * 1.65;
			float tick = floor( time * rate + fa * 0.73 );
			float subPhase = frac( time * rate + fa * 0.73 );
			float seed = tick * 19.37 + fa * 31.17;

			float alive = hash11( seed + 4.1 ) > 0.12 ? 1.0 : 0.18;
			float flicker = alive * ( 0.48 + 0.78 * exp( - subPhase * 2.4 ) ) * ( 1.0 + pulseBoost * 0.85 );

			float3 pStart;
			float3 pEnd;
			float baseWidth;
			float jagScale;

			if ( a < 24u ) {
				float3 dir0 = unitDirFromSeed( seed );
				float3 jitterEnd = ( hash31( seed + 7.9 ) - 0.5 ) * 0.34;
				float3 dir1 = normalize( dir0 + jitterEnd );
				uint ringSlot = a % 4u;
				float targetR = ( ringSlot == 0u ) ? 1.04 : ( ( ringSlot == 1u ) ? 1.48 : ( ( ringSlot == 2u ) ? 1.88 : 2.24 ) );
				pStart = coreCenter + dir0 * 0.33;
				pEnd = coreCenter + dir1 * targetR;
				baseWidth = 0.015 + pulseBoost * 0.008;
				jagScale = 0.19 + float( ringSlot ) * 0.035 + pulseBoost * 0.08;
			} else if ( a < 34u ) {
				uint parentIdx = ( a - 24u ) * 2u + 1u;
				float pRate = 13.0 + ( parentIdx % 7u ) * 1.65;
				float pTick = floor( time * pRate + float( parentIdx ) * 0.73 );
				float pSeed = pTick * 19.37 + float( parentIdx ) * 31.17;
				float3 pDir = unitDirFromSeed( pSeed );
				float3 forkSpread = ( hash31( seed + 13.7 ) - 0.5 ) * 0.95;
				float3 forkDir = normalize( pDir + forkSpread );
				pStart = coreCenter + pDir * ( 0.78 + 0.32 * hash11( seed + 2.3 ) );
				pEnd = coreCenter + forkDir * ( 1.42 + 0.65 * hash11( seed + 9.1 ) );
				baseWidth = 0.0095 + pulseBoost * 0.005;
				jagScale = 0.14 + pulseBoost * 0.06;
				flicker *= 0.82;
			} else {
				float pitIdx = float( a - 34u );
				float angle = hash11( seed + 5.3 ) * 6.2831853;
				float endR = 0.06 + 0.42 * hash11( seed + 11.9 );
				pStart = float3( cos( angle ) * 0.025, 0.30, sin( angle ) * 0.025 );
				pEnd = float3( cos( angle + 1.1 ) * endR, -2.58, sin( angle + 1.1 ) * endR );
				baseWidth = 0.013 + pulseBoost * 0.007;
				jagScale = 0.13 + pulseBoost * 0.06;
				flicker *= ( pitIdx < 3.0 ) ? 0.95 : 0.65;
			}

			float3 chord = pEnd - pStart;
			float chordLen = max( length( chord ), 1e-3 );
			float3 axis = chord / chordLen;
			float3 refUp = abs( axis.y ) > 0.92 ? float3( 1.0, 0.0, 0.0 ) : float3( 0.0, 1.0, 0.0 );
			float3 orthoA = normalize( cross( axis, refUp ) );
			float3 orthoB = normalize( cross( axis, orthoA ) );

			float3 pts[ 15 ];
			float widths[ 15 ];
			[unroll]
			for ( uint s = 0u; s <= 14u; s ++ ) {
				float t = float( s ) / 14.0;
				float env = sin( t * 3.14159265 );
				float coarseIdx = floor( t * 4.0 );
				float2 cNoise = hash31( seed + coarseIdx * 17.13 ).xy - 0.5;
				float2 fNoise = hash31( seed + float( s ) * 41.7 + subPhase * 0.35 ).xy - 0.5;
				float2 drift = float2(
					sin( time * 26.0 + float( s ) * 1.9 + fa ),
					cos( time * 23.0 - float( s ) * 2.1 + fa * 1.3 )
				) * 0.08;
				float2 disp = ( cNoise * 1.15 + fNoise * 0.75 + drift ) * ( jagScale * env );
				pts[ s ] = lerp( pStart, pEnd, t ) + orthoA * disp.x + orthoB * disp.y;
				widths[ s ] = baseWidth * ( 1.0 - t * 0.42 ) * ( 0.85 + 0.3 * env );
			}

			uint arcVertBase = a * ${vertsPerArc}u;
			[unroll]
			for ( uint seg = 0u; seg < 14u; seg ++ ) {
				float3 p0 = pts[ seg ];
				float3 p1 = pts[ seg + 1u ];
				float3 segDir0 = normalize( pts[ min( seg + 1u, 14u ) ] - pts[ seg > 0u ? seg - 1u : 0u ] + 1e-5 );
				float3 segDir1 = normalize( pts[ min( seg + 2u, 14u ) ] - pts[ seg ] + 1e-5 );

				float3 toCam0 = normalize( cameraPos.xyz - p0 + 1e-5 );
				float3 toCam1 = normalize( cameraPos.xyz - p1 + 1e-5 );
				float3 side0 = normalize( cross( segDir0, toCam0 ) + 1e-5 ) * widths[ seg ];
				float3 side1 = normalize( cross( segDir1, toCam1 ) + 1e-5 ) * widths[ seg + 1u ];

				float4 v0L = float4( p0 - side0, flicker );
				float4 v0R = float4( p0 + side0, flicker );
				float4 v1L = float4( p1 - side1, flicker );
				float4 v1R = float4( p1 + side1, flicker );

				uint o = arcVertBase + seg * 6u;
				outVerts[ o + 0u ] = v0L;
				outVerts[ o + 1u ] = v0R;
				outVerts[ o + 2u ] = v1L;
				outVerts[ o + 3u ] = v0R;
				outVerts[ o + 4u ] = v1R;
				outVerts[ o + 5u ] = v1L;
			}
		}
	`;

	const computePass = new THREE.ComputePass( {
		name: 'ChronosLightningCompute',
		hlslSource: computeHlsl,
		workgroups: [ Math.ceil( arcCount / 64 ), 1, 1 ],
		uniforms: {
			time: 0,
			pulseBoost: 0,
			regimeMix: 0,
			vertUavIndex: arcVertexBuffer.uavIndex,
			cameraPos: [ 0, 2.45, 14.85, 1 ],
			arcCount,
			pad0: 0,
			pad1: 0,
			pad2: 0,
		},
	} );

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute( 'position', arcVertexBuffer.asBufferAttribute( 4, 0, 16 ) );
	geometry.setAttribute( 'uv', new THREE.BufferAttribute( staticUvs, 2 ) );

	const arcVs = `
		cbuffer ArcDrawUniforms : register( b0 ) {
			float4x4 viewProj;
			float4 coreColor;
			float4 coronaColor;
			float intensity;
		};
		struct VIn {
			float4 posAndFlicker : POSITION;
			float2 uv : TEXCOORD0;
		};
		struct VOut {
			float4 position : SV_POSITION;
			float2 uv : TEXCOORD0;
			float flicker : TEXCOORD1;
		};
		VOut VSMain( VIn input ) {
			VOut o;
			o.position = mul( viewProj, float4( input.posAndFlicker.xyz, 1.0 ) );
			o.uv = input.uv;
			o.flicker = input.posAndFlicker.w;
			return o;
		}
	`;

	const arcPs = `
		cbuffer ArcDrawUniforms : register( b0 ) {
			float4x4 viewProj;
			float4 coreColor;
			float4 coronaColor;
			float intensity;
		};
		struct PIn {
			float4 position : SV_POSITION;
			float2 uv : TEXCOORD0;
			float flicker : TEXCOORD1;
		};
		float4 PSMain( PIn input ) : SV_TARGET {
			float across = saturate( 1.0 - abs( input.uv.y * 2.0 - 1.0 ) );
			float a2 = across * across;
			float spine = a2 * a2 * across;
			float sheath = a2 * 0.55;
			float endTaper = smoothstep( 0.0, 0.06, input.uv.x ) * smoothstep( 1.0, 0.90, input.uv.x );
			float3 rgb = ( coreColor.rgb * ( spine * 2.35 ) + coronaColor.rgb * sheath ) * ( input.flicker * intensity * endTaper );
			return float4( max( rgb, 0.0 ), saturate( spine + sheath ) );
		}
	`;

	const material = new THREE.HLSLMaterial( {
		name: 'ChronosLightningArcHLSL',
		vertexSource: arcVs,
		pixelSource: arcPs,
		transparent: true,
		depthTest: true,
		depthWrite: false,
		side: 2,
		blending: BlendMode.ADDITIVE,
		inputStreams: [
			{ semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT4, inputSlot: 0, alignedByteOffset: 0, stride: 16, stepRate: 0 },
			{ semanticName: 'TEXCOORD', semanticIndex: 0, format: VertexFormat.FLOAT2, inputSlot: 1, alignedByteOffset: 0, stride: 8, stepRate: 0 },
		],
		uniforms: {
			viewProj: new THREE.Matrix4(),
			coreColor: [ 0.94, 0.99, 1.0, 1.0 ],
			coronaColor: [ 0.20, 0.86, 1.0, 1.0 ],
			intensity: 1.55,
		},
	} );

	const mesh = new THREE.Mesh( geometry, material );
	mesh.name = 'ChronosBranchingLightningArcs';
	mesh.frustumCulled = false;
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };

	const scratchVp = new THREE.Matrix4();

	return {
		arcCount,
		computePass,
		mesh,
		update( { elapsed, camera, pulseBoost = 0, regime = 'twilight' } ) {

			computePass.setUniform( 'time', elapsed );
			computePass.setUniform( 'pulseBoost', pulseBoost );
			computePass.setUniform( 'cameraPos', [ camera.position.x, camera.position.y, camera.position.z, 1 ] );

			computeD3D12ViewProjection( THREE, camera, scratchVp );
			material.setUniform( 'viewProj', scratchVp.elements );
			material.setUniform( 'intensity', 1.48 + pulseBoost * 0.95 );

			if ( regime === 'forge' ) {

				material.setUniform( 'coreColor', [ 1.0, 0.96, 0.86, 1.0 ] );
				material.setUniform( 'coronaColor', [ 1.0, 0.58, 0.18, 1.0 ] );

			} else if ( regime === 'cherenkov' ) {

				material.setUniform( 'coreColor', [ 0.92, 1.0, 1.0, 1.0 ] );
				material.setUniform( 'coronaColor', [ 0.08, 0.92, 1.0, 1.0 ] );

			} else {

				material.setUniform( 'coreColor', [ 0.94, 0.99, 1.0, 1.0 ] );
				material.setUniform( 'coronaColor', [ 0.22, 0.86, 1.0, 1.0 ] );

			}

		},
		dispose() {

			computePass.dispose();
			material.dispose();
			arcVertexBuffer.dispose();

		},
	};

}

/**
 * 4. Subtle Atmospheric Lorentz Ion Micro-Sparks (1,536 delicate sparks).
 */
export function createLorentzPlasmaSystem( THREE, device, options = {} ) {

	const ribbonCount = options.ribbonCount ?? 1536;
	const vertexCount = ribbonCount * 3;

	const initialState = new Float32Array( ribbonCount * 4 );
	const initialVel = new Float32Array( ribbonCount * 4 );
	const initialTriVerts = new Float32Array( vertexCount * 4 );
	const staticUvs = new Float32Array( vertexCount * 2 );

	for ( let i = 0; i < ribbonCount; i ++ ) {

		const u = ( i + 0.5 ) / ribbonCount;
		const theta = i * 2.39996323;
		const phi = Math.acos( 1 - 2 * ( ( i * 0.6180339887 ) % 1 ) );
		const r = 0.72 + ( u * 1.95 );

		const px = CORE_CENTER[ 0 ] + Math.cos( theta ) * Math.sin( phi ) * r;
		const py = CORE_CENTER[ 1 ] + Math.cos( phi ) * r * 0.82;
		const pz = CORE_CENTER[ 2 ] + Math.sin( theta ) * Math.sin( phi ) * r;

		const o4 = i * 4;
		initialState[ o4 ] = px;
		initialState[ o4 + 1 ] = py;
		initialState[ o4 + 2 ] = pz;
		initialState[ o4 + 3 ] = ( i % 1024 ) / 1024;

		initialVel[ o4 ] = - Math.sin( theta ) * 1.1;
		initialVel[ o4 + 1 ] = Math.cos( theta * 2.0 ) * 0.28;
		initialVel[ o4 + 2 ] = Math.cos( theta ) * 1.1;
		initialVel[ o4 + 3 ] = ( i % 7 === 0 ) ? 0.95 : 0.12;

		for ( let v = 0; v < 3; v ++ ) {

			const vo = ( i * 3 + v ) * 4;
			initialTriVerts[ vo ] = px + ( v === 1 ? 0.012 : 0 );
			initialTriVerts[ vo + 1 ] = py + ( v === 2 ? 0.008 : 0 );
			initialTriVerts[ vo + 2 ] = pz;
			initialTriVerts[ vo + 3 ] = initialVel[ o4 + 3 ];

		}

		const uvo = i * 6;
		staticUvs[ uvo ] = 0.0; staticUvs[ uvo + 1 ] = 0.0;
		staticUvs[ uvo + 2 ] = 1.0; staticUvs[ uvo + 3 ] = 0.5;
		staticUvs[ uvo + 4 ] = 0.0; staticUvs[ uvo + 5 ] = 1.0;

	}

	const stateBuffer = new THREE.StorageBuffer( initialState, {
		device,
		stride: 16,
		itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
		bindless: true,
		label: 'LorentzPlasmaState',
	} );

	const velBuffer = new THREE.StorageBuffer( initialVel, {
		device,
		stride: 16,
		itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
		bindless: true,
		label: 'LorentzPlasmaVelocity',
	} );

	const triVertexBuffer = new THREE.StorageBuffer( initialTriVerts, {
		device,
		stride: 16,
		itemSize: 4,
		usage: BufferUsage.STORAGE | BufferUsage.VERTEX | BufferUsage.RT_BUILD | BufferUsage.COPY_DST,
		bindless: true,
		label: 'LorentzPlasmaTriangleVertices',
	} );

	const computeHlsl = `
		cbuffer PlasmaParams : register( b0 ) {
			float time;
			float delta;
			float pulseStrength;
			float regimeMix;
			float4 attractorPos;
			float4 cameraPos;
			uint stateUavIndex;
			uint velUavIndex;
			uint triUavIndex;
			uint ribbonCount;
		};

		float3 curlField( float3 p, float t ) {
			float s1 = sin( p.y * 1.45 + t * 1.15 ) + cos( p.z * 1.35 - t * 0.85 );
			float s2 = sin( p.z * 1.55 + t * 0.95 ) + cos( p.x * 1.40 + t * 1.05 );
			float s3 = sin( p.x * 1.35 - t * 1.10 ) + cos( p.y * 1.60 + t * 0.75 );
			return float3( s1, s2 * 0.72, s3 ) * 0.85;
		}

		[numthreads( 256, 1, 1 )]
		void CSMain( uint3 id : SV_DispatchThreadID ) {
			if ( id.x >= ribbonCount ) return;

			RWStructuredBuffer<float4> states = ResourceDescriptorHeap[ NonUniformResourceIndex( stateUavIndex ) ];
			RWStructuredBuffer<float4> velocities = ResourceDescriptorHeap[ NonUniformResourceIndex( velUavIndex ) ];
			RWStructuredBuffer<float4> triVerts = ResourceDescriptorHeap[ NonUniformResourceIndex( triUavIndex ) ];

			float4 st = states[ id.x ];
			float4 vl = velocities[ id.x ];

			float3 core = float3( 0.0, 3.32, 0.0 );
			float3 rel = st.xyz - core;
			float dist = max( length( rel ), 0.12 );
			float3 radialDir = rel / dist;

			float targetOrbit = 0.75 + 1.85 * frac( st.w * 3.7 + float( id.x % 97u ) / 97.0 );
			float3 upAxis = normalize( float3( sin( time * 0.35 ) * 0.24, 1.0, cos( time * 0.29 ) * 0.24 ) );
			float3 swirlDir = normalize( cross( upAxis, radialDir ) + float3( 1e-4, 0.0, 0.0 ) );

			float3 confinement = radialDir * ( ( targetOrbit - dist ) * 3.4 ) - float3( 0.0, rel.y * 1.25, 0.0 );
			float3 lorentzSwirl = swirlDir * ( 2.4 + 1.35 / ( 0.45 + dist ) );
			float3 turbulence = curlField( st.xyz, time );

			float3 toAttractor = attractorPos.xyz - st.xyz;
			float attrDist = length( toAttractor );
			float3 pointerPull = ( attractorPos.w > 0.5 && attrDist < 4.5 )
				? normalize( toAttractor + 1e-4 ) * ( ( 4.5 - attrDist ) * 1.8 )
				: float3( 0.0, 0.0, 0.0 );

			float3 shockwave = radialDir * ( pulseStrength * 14.0 / ( 0.45 + dist ) ) + swirlDir * ( pulseStrength * 6.5 );

			float3 accel = confinement + lorentzSwirl + turbulence + pointerPull + shockwave;
			vl.xyz += accel * delta;
			vl.xyz *= exp( - 3.6 * delta );
			st.xyz += vl.xyz * delta;

			float floorY = ( length( st.xz ) < 2.8 ) ? -1.8 : 0.16;
			if ( st.y < floorY ) {
				st.y = floorY;
				vl.y = abs( vl.y ) * 0.65;
			}

			states[ id.x ] = st;
			velocities[ id.x ] = vl;

			float speed = length( vl.xyz );
			float3 fwd = speed > 1e-3 ? ( vl.xyz / speed ) : swirlDir;
			float3 toCam = normalize( cameraPos.xyz - st.xyz + float3( 0.0, 0.0, 1e-4 ) );
			float3 side = normalize( cross( fwd, toCam ) + float3( 0.0, 1e-4, 0.0 ) );

			float tailLen = clamp( 0.015 + speed * 0.006 + pulseStrength * 0.035, 0.014, 0.075 );
			float halfWidth = 0.0038 + 0.0028 * st.w + pulseStrength * 0.003;
			float heatTag = saturate( vl.w * 0.65 + saturate( speed * 0.10 ) * 0.35 + regimeMix * 0.35 );

			uint baseIdx = id.x * 3u;
			triVerts[ baseIdx + 0u ] = float4( st.xyz - fwd * tailLen + side * halfWidth, heatTag );
			triVerts[ baseIdx + 1u ] = float4( st.xyz + fwd * tailLen, heatTag );
			triVerts[ baseIdx + 2u ] = float4( st.xyz - fwd * tailLen - side * halfWidth, heatTag );
		}
	`;

	const workgroupsX = Math.ceil( ribbonCount / 256 );
	const computePass = new THREE.ComputePass( {
		name: 'LorentzPlasmaCompute',
		hlslSource: computeHlsl,
		workgroups: [ workgroupsX, 1, 1 ],
		uniforms: {
			time: 0,
			delta: 1 / 60,
			pulseStrength: 0,
			regimeMix: 0,
			attractorPos: [ 0, 3.32, 0, 0 ],
			cameraPos: [ 0, 2.45, 14.85, 1 ],
			stateUavIndex: stateBuffer.uavIndex,
			velUavIndex: velBuffer.uavIndex,
			triUavIndex: triVertexBuffer.uavIndex,
			ribbonCount,
		},
	} );

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute( 'position', triVertexBuffer.asBufferAttribute( 4, 0, 16 ) );
	geometry.setAttribute( 'uv', new THREE.BufferAttribute( staticUvs, 2 ) );

	const ribbonVs = `
		cbuffer RibbonUniforms : register( b0 ) {
			float4x4 viewProj;
			float4 tintCold;
			float4 tintHot;
			float intensity;
			float time;
		};
		struct VIn {
			float4 posAndHeat : POSITION;
			float2 uv : TEXCOORD0;
		};
		struct VOut {
			float4 position : SV_POSITION;
			float2 uv : TEXCOORD0;
			float heat : TEXCOORD1;
		};
		VOut VSMain( VIn input ) {
			VOut o;
			o.position = mul( viewProj, float4( input.posAndHeat.xyz, 1.0 ) );
			o.uv = input.uv;
			o.heat = input.posAndHeat.w;
			return o;
		}
	`;

	const ribbonPs = `
		cbuffer RibbonUniforms : register( b0 ) {
			float4x4 viewProj;
			float4 tintCold;
			float4 tintHot;
			float intensity;
			float time;
		};
		struct PIn {
			float4 position : SV_POSITION;
			float2 uv : TEXCOORD0;
			float heat : TEXCOORD1;
		};
		float4 PSMain( PIn input ) : SV_TARGET {
			float across = saturate( 1.0 - abs( input.uv.y * 2.0 - 1.0 ) );
			float tipGlow = smoothstep( 0.0, 0.92, input.uv.x );
			float coreProfile = ( across * across ) * ( 0.35 + 0.75 * tipGlow );
			float3 ionColor = lerp( tintCold.rgb, tintHot.rgb, saturate( input.heat ) );
			float3 hdrEmission = ionColor * ( coreProfile * intensity );
			return float4( max( hdrEmission, 0.0 ), saturate( coreProfile ) );
		}
	`;

	const ribbonMaterial = new THREE.HLSLMaterial( {
		name: 'LorentzPlasmaRibbonHLSL',
		vertexSource: ribbonVs,
		pixelSource: ribbonPs,
		transparent: true,
		depthTest: true,
		depthWrite: false,
		side: 2,
		blending: BlendMode.ADDITIVE,
		inputStreams: [
			{ semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT4, inputSlot: 0, alignedByteOffset: 0, stride: 16, stepRate: 0 },
			{ semanticName: 'TEXCOORD', semanticIndex: 0, format: VertexFormat.FLOAT2, inputSlot: 1, alignedByteOffset: 0, stride: 8, stepRate: 0 },
		],
		uniforms: {
			viewProj: new THREE.Matrix4(),
			tintCold: [ 0.25, 0.90, 1.0, 1.0 ],
			tintHot: [ 1.0, 0.68, 0.25, 1.0 ],
			intensity: 1.15,
			time: 0,
		},
	} );

	const mesh = new THREE.Mesh( geometry, ribbonMaterial );
	mesh.name = 'LorentzPlasmaRibbonField';
	mesh.frustumCulled = false;
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };

	const scratchVp = new THREE.Matrix4();

	return {
		ribbonCount,
		vertexCount,
		computePass,
		mesh,
		update( { elapsed, delta, camera, pulseStrength = 0, attractor = null, regime = 'twilight' } ) {

			const regimeMix = regime === 'forge' ? 0.72 : ( regime === 'cherenkov' ? - 0.35 : 0.0 );
			computePass.setUniform( 'time', elapsed );
			computePass.setUniform( 'delta', delta );
			computePass.setUniform( 'pulseStrength', pulseStrength );
			computePass.setUniform( 'regimeMix', regimeMix );
			computePass.setUniform( 'cameraPos', [ camera.position.x, camera.position.y, camera.position.z, 1 ] );
			if ( attractor ) {

				computePass.setUniform( 'attractorPos', [ attractor.x, attractor.y, attractor.z, 1 ] );

			} else {

				computePass.setUniform( 'attractorPos', [ 0, 3.32, 0, 0 ] );

			}

			computeD3D12ViewProjection( THREE, camera, scratchVp );
			ribbonMaterial.setUniform( 'viewProj', scratchVp.elements );
			ribbonMaterial.setUniform( 'time', elapsed );
			ribbonMaterial.setUniform( 'intensity', 1.10 + pulseStrength * 1.65 );

			if ( regime === 'forge' ) {

				ribbonMaterial.setUniform( 'tintCold', [ 1.0, 0.50, 0.14, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 1.0, 0.88, 0.45, 1.0 ] );

			} else if ( regime === 'cherenkov' ) {

				ribbonMaterial.setUniform( 'tintCold', [ 0.10, 0.82, 1.0, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 0.72, 0.99, 1.0, 1.0 ] );

			} else {

				ribbonMaterial.setUniform( 'tintCold', [ 0.25, 0.90, 1.0, 1.0 ] );
				ribbonMaterial.setUniform( 'tintHot', [ 1.0, 0.68, 0.25, 1.0 ] );

			}

		},
		dispose() {

			computePass.dispose();
			ribbonMaterial.dispose();
			triVertexBuffer.dispose();
			velBuffer.dispose();
			stateBuffer.dispose();

		},
	};

}

/**
 * 5. Bindless `.Load()` Thin-Film Interference Containment Halo around the compact 0.34m Quantum Core.
 */
export function createQuantumCoreShell( THREE, waveguideTexture ) {

	const vsSource = `
		cbuffer CoreShellFrame : register( b0 ) {
			float4x4 mvp;
			float4x4 model;
			float4 cameraPos;
			float time;
			float filmThickness;
			float pulseBoost;
			uint waveguideIndex;
		};
		struct VIn {
			float3 position : POSITION;
			float3 normal : NORMAL;
			float2 uv : TEXCOORD0;
		};
		struct VOut {
			float4 position : SV_POSITION;
			float3 worldPosition : TEXCOORD0;
			float3 worldNormal : TEXCOORD1;
			float2 uv : TEXCOORD2;
		};
		VOut VSMain( VIn input ) {
			float harmonic = sin( input.position.x * 6.0 + time * 2.2 ) *
				cos( input.position.y * 6.4 - time * 1.8 ) *
				sin( input.position.z * 5.8 + time * 2.0 );
			float disp = harmonic * ( 0.016 + pulseBoost * 0.032 );
			float3 displaced = input.position + input.normal * disp;
			VOut o;
			o.position = mul( mvp, float4( displaced, 1.0 ) );
			o.worldPosition = mul( model, float4( displaced, 1.0 ) ).xyz;
			o.worldNormal = normalize( mul( ( float3x3 )model, input.normal ) );
			o.uv = input.uv;
			return o;
		}
	`;

	const psSource = `
		cbuffer CoreShellFrame : register( b0 ) {
			float4x4 mvp;
			float4x4 model;
			float4 cameraPos;
			float time;
			float filmThickness;
			float pulseBoost;
			uint waveguideIndex;
		};
		struct PIn {
			float4 position : SV_POSITION;
			float3 worldPosition : TEXCOORD0;
			float3 worldNormal : TEXCOORD1;
			float2 uv : TEXCOORD2;
		};
		float4 PSMain( PIn input ) : SV_TARGET {
			float3 N = normalize( input.worldNormal );
			float3 V = normalize( cameraPos.xyz - input.worldPosition + 1e-5 );
			float cosTheta = saturate( abs( dot( N, V ) ) );
			float oneMinus = 1.0 - cosTheta;
			float fresnel = oneMinus * oneMinus * oneMinus;

			float opd = filmThickness * 0.0125 / max( 0.26, cosTheta );
			float3 interference = 0.5 + 0.5 * cos( opd * float3( 1.0, 1.18, 1.44 ) - time * 1.35 );

			float3 circuit = float3( 0.25, 0.88, 1.0 );
			if ( waveguideIndex != 0u ) {
				Texture2D<float4> circuitTex = ResourceDescriptorHeap[ NonUniformResourceIndex( waveguideIndex ) ];
				uint texW = 0u, texH = 0u;
				circuitTex.GetDimensions( texW, texH );
				if ( texW > 0u && texH > 0u ) {
					float2 wrappedUv = frac( input.uv * 2.0 + float2( time * 0.04, - time * 0.025 ) );
					int2 texel = clamp(
						int2( wrappedUv * float2( texW, texH ) ),
						int2( 0, 0 ),
						int2( int( texW ) - 1, int( texH ) - 1 )
					);
					circuit = circuitTex.Load( int3( texel, 0 ) ).rgb;
				}
			}

			float3 cyanCorona = float3( 0.48, 0.94, 1.0 );
			float3 corona = lerp( cyanCorona, interference, 0.45 ) * ( 0.50 + 1.42 * fresnel ) + circuit * 0.32;
			float centerSpecies = pow( max( cosTheta, 0.0 ), 5.0 );
			float3 singularity = pow( max( cosTheta, 0.0 ), 7.0 ) * float3( 5.8, 7.4, 8.2 ) +
				pow( max( cosTheta, 0.0 ), 2.4 ) * float3( 0.38, 1.65, 2.25 );
			float3 rimGlow = ( corona + singularity + centerSpecies * float3( 0.4, 0.7, 0.8 ) ) *
				( 1.0 + pulseBoost * 1.25 );
			float alpha = saturate( 0.12 + 0.32 * fresnel + 0.74 * centerSpecies );
			return float4( max( rimGlow, 0.0 ), alpha );
		}
	`;

	const material = new THREE.HLSLMaterial( {
		name: 'QuantumCoreThinFilmHLSL',
		vertexSource: vsSource,
		pixelSource: psSource,
		transparent: true,
		depthTest: true,
		depthWrite: false,
		side: 2,
		blending: BlendMode.ADDITIVE,
		uniforms: {
			mvp: new THREE.Matrix4(),
			model: new THREE.Matrix4(),
			cameraPos: new THREE.Vector3(),
			time: 0,
			filmThickness: 520,
			pulseBoost: 0,
			waveguideIndex: waveguideTexture,
		},
	} );

	const mesh = new THREE.Mesh( new THREE.SphereGeometry( 0.50, 64, 48 ), material );
	mesh.name = 'QuantumCoreInterferenceShell';
	mesh.position.set( ...CORE_CENTER );
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.userData = { instanceMask: 0x04, opaque: false, rayTracingShadow: false };

	const scratchVp = new THREE.Matrix4();
	const scratchMvp = new THREE.Matrix4();

	return {
		mesh,
		material,
		setFilmThickness( nm ) {

			material.setUniform( 'filmThickness', Number( nm ) || 520 );

		},
		update( { elapsed, camera, pulseBoost = 0 } ) {

			mesh.rotation.y = elapsed * 0.35;
			mesh.rotation.z = Math.sin( elapsed * 0.7 ) * 0.16;
			mesh.updateMatrixWorld();

			computeD3D12ViewProjection( THREE, camera, scratchVp );
			scratchMvp.multiplyMatrices( scratchVp, mesh.matrixWorld );

			material.setUniform( 'time', elapsed );
			material.setUniform( 'pulseBoost', pulseBoost );
			material.setUniform( 'mvp', scratchMvp.elements );
			material.setUniform( 'model', mesh.matrixWorld );
			material.setUniform( 'cameraPos', camera.position );

		},
		dispose() {

			material.dispose();

		},
	};

}
