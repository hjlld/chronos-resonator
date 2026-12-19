import {
	BlendMode, CBufferPacker, CullMode, DepthFunc, GpuTextureFormat, VertexFormat,
} from '@casimir-gpu/gpu';
import { waitNextFrame, waitShaderDiagnostic } from './UniformPacker.mjs';
import { packBuiltinDraw, packLegacyBuiltinUniforms } from './BuiltinUniformEncoder.mjs';

/** @typedef {{ key: string; stride: number }} PipelineVariant */

const VERTEX_FLAGS = Object.freeze( {
	HAS_VERTEX_COLOR: 1, HAS_NORMAL: 2, HAS_UV: 4, HAS_SKIN: 8,
} );
/** Whether a material is handled by the built-in mesh pipeline family. */
export function isBuiltinMaterial( material ) {

	return material?.isMeshBasicMaterial || material?.isMeshStandardMaterial || material?.isMeshPhysicalMaterial ||
		material?.isMeshLambertMaterial || material?.isMeshPhongMaterial || material?.isMeshNormalMaterial ||
		material?.isMeshDepthMaterial;

}

/** Resolves Three.js material side and primitive type to the native raster cull mode. */
export function builtinCullMode( object, material ) {

	if ( object?.isLine || object?.isLineSegments || object?.isLineLoop || material?.side === 2 ) return CullMode.NONE;
	if ( material?.side === 1 ) return CullMode.FRONT;
	return CullMode.BACK;

}

function vertexInputElement( semantic, slot, format, view, stepRate = 0 ) {

	return { semanticName: semantic, semanticIndex: 0, format, inputSlot: slot, alignedByteOffset: 0,
		stride: view.stride, stepRate, attributeName: view.name };

}

export function builtinVariant( record ) {

	const streams = [], features = { positionFloat4: false, colorFloat3: false };
	let flags = 0, slot = 0;
	const add = ( semantic, name, format ) => {

		const view = record.attributes.get( name );
		if ( ! view ) return null;
		const stream = vertexInputElement( semantic, slot ++, format, view, view.attribute?.isInstancedBufferAttribute ? 1 : 0 );
		streams.push( stream ); return stream;

	};

	const position = record.attributes.get( 'position' );
	if ( ! position || ( position.itemSize !== 3 && position.itemSize !== 4 ) ) {

		throw new Error( 'Builtin materials require a float3 or float4 position attribute' );

	}

	features.positionFloat4 = position.itemSize === 4;
	add( 'POSITION', 'position', features.positionFloat4 ? VertexFormat.FLOAT4 : VertexFormat.FLOAT3 );
	if ( record.attributes.get( 'normal' )?.itemSize === 3 ) {

		add( 'NORMAL', 'normal', VertexFormat.FLOAT3 ); flags |= VERTEX_FLAGS.HAS_NORMAL;

	}

	if ( record.attributes.get( 'uv' )?.itemSize === 2 ) {

		add( 'TEXCOORD', 'uv', VertexFormat.FLOAT2 ); flags |= VERTEX_FLAGS.HAS_UV;

	}

	const color = record.attributes.get( 'color' );
	if ( color && ( color.itemSize === 3 || color.itemSize === 4 ) ) {

		features.colorFloat3 = color.itemSize === 3;
		add( 'COLOR', 'color', features.colorFloat3 ? VertexFormat.FLOAT3 : VertexFormat.FLOAT4 );
		flags |= VERTEX_FLAGS.HAS_VERTEX_COLOR;

	}

	const indices = record.attributes.get( 'skinIndex' ), weights = record.attributes.get( 'skinWeight' );
	if ( indices?.itemSize === 4 && indices.attribute?.array instanceof Uint32Array &&
		weights?.itemSize === 4 && weights.attribute?.array instanceof Float32Array ) {

		add( 'BLENDINDICES', 'skinIndex', VertexFormat.UINT4 );
		add( 'BLENDWEIGHTS', 'skinWeight', VertexFormat.FLOAT4 );
		flags |= VERTEX_FLAGS.HAS_SKIN;

	}

	const key = `${features.positionFloat4 ? 4 : 3}:${features.colorFloat3 ? 3 : 4}:${flags}:` +
		streams.map( ( s ) => `${s.attributeName}/${s.format}/${s.stride}/${s.stepRate}` ).join( ',' );
	return { key, streams, flags, ...features };

}

const COMMON = `
cbuffer DrawUniforms : register(b0) {
		float4x4 model;
		float4x4 viewProj;
		float4 baseColor;
		float4 materialParams; // roughness, metalness, packed normal scale, instanceMatrixIndex bits
		float4 emissive;
		float4 ambient;
		float4 cameraPos;
		float4 extendedParams; // phong shininess, clearcoat, clearcoatRoughness, ior
		uint baseMapIndex;
		uint normalMapIndex;
		uint roughnessMapIndex;
		uint metalnessMapIndex;
		uint emissiveMapIndex;
		uint lightsIndex;
		uint lightCount; // low 16: count, high 16: environment intensity * 256
		uint flags; // low 16: vertex flags, high 16: environment map descriptor index
};
struct LightData {
		float4 positionRange;
		float4 directionIntensity;
		float4 colorType; // rgb, type: 0 directional, 1 point, 2 spot
		float4 spot;
};
struct VertexInput {
		#if defined(BUILTIN_POSITION_FLOAT4)
		float4 position : POSITION;
		#else
		float3 position : POSITION;
		#endif
		#if defined(BUILTIN_HAS_NORMAL)
		float3 normal : NORMAL;
		#endif
		#if defined(BUILTIN_HAS_UV)
		float2 uv : TEXCOORD0;
		#endif
		#if defined(BUILTIN_HAS_COLOR)
		#if defined(BUILTIN_COLOR_FLOAT3)
		float3 color : COLOR0;
		#else
		float4 color : COLOR0;
		#endif
		#endif
		#if defined(BUILTIN_HAS_SKIN)
		uint4 blendIndices : BLENDINDICES0;
		float4 blendWeights : BLENDWEIGHTS0;
		#endif
};
struct VertexOutput {
		float4 position : SV_POSITION;
		float3 worldPosition : TEXCOORD0;
		float3 worldNormal : TEXCOORD1;
		float2 uv : TEXCOORD2;
		float4 color : COLOR0;
};
VertexOutput VSMain(VertexInput input, uint instanceId : SV_InstanceID) {
		#if defined(BUILTIN_POSITION_FLOAT4)
		float4 local = input.position;
		#else
		float4 local = float4(input.position, 1.0f);
		#endif
		float3 localNormal = float3(0.0f, 0.0f, 1.0f);
		#if defined(BUILTIN_HAS_NORMAL)
		localNormal = input.normal;
		#endif
		#if defined(BUILTIN_HAS_SKIN)
		uint skinIndex = asuint(ambient.w);
		if (skinIndex != 0u) {
		StructuredBuffer<float4x4> bones = ResourceDescriptorHeap[NonUniformResourceIndex(skinIndex)];
		float4 skinned = float4(0.0f, 0.0f, 0.0f, 0.0f);
		float4 skinnedNormal = float4(0.0f, 0.0f, 0.0f, 0.0f);
		[unroll] for (uint i = 0u; i < 4u; ++i) {
		float w = input.blendWeights[i];
		float4x4 bone = bones[input.blendIndices[i]];
		skinned += w * mul(bone, local);
		skinnedNormal += w * mul(bone, float4(localNormal, 0.0f));
		}
		local = float4(skinned.xyz, local.w);
		localNormal = skinnedNormal.xyz;
		}
		#endif
		float4x4 world = model;
		uint instanceIndex = asuint(materialParams.w);
		if (instanceIndex != 0u) {
		StructuredBuffer<float4x4> instances = ResourceDescriptorHeap[NonUniformResourceIndex(instanceIndex)];
		world = mul(instances[instanceId], world);
		}
		float4 worldPosition = mul(world, local);
		VertexOutput output;
		output.position = mul(viewProj, worldPosition);
		output.worldPosition = worldPosition.xyz;
		output.worldNormal = normalize(mul((float3x3)world, localNormal));
		float2 localUv = float2(0.0f, 0.0f);
		#if defined(BUILTIN_HAS_UV)
		localUv = input.uv;
		#endif
		float4 inputColor = float4(1.0f, 1.0f, 1.0f, 1.0f);
		#if defined(BUILTIN_HAS_COLOR)
		#if defined(BUILTIN_COLOR_FLOAT3)
		inputColor = float4(input.color, 1.0f);
		#else
		inputColor = input.color;
		#endif
		#endif
		uint instanceColorIndex = asuint(cameraPos.w);
		if (instanceColorIndex != 0u) {
		ByteAddressBuffer instanceColors = ResourceDescriptorHeap[NonUniformResourceIndex(instanceColorIndex)];
		uint colorOffset = instanceId * 12u;
		inputColor.rgb *= float3(asfloat(instanceColors.Load(colorOffset)), asfloat(instanceColors.Load(colorOffset + 4u)), asfloat(instanceColors.Load(colorOffset + 8u)));
		}
		output.uv = localUv;
		output.color = inputColor;
		return output;
}
`;
const PBR_HELPER = `
SamplerState CasimirLinearWrapSampler : register(s0);
float4 sampleTexture(uint index, float2 uv) {
		Texture2D<float4> texture = ResourceDescriptorHeap[NonUniformResourceIndex(index)];
		return texture.SampleLevel(CasimirLinearWrapSampler, float2(uv.x, 1.0f - uv.y), 0.0f);
}
float3 loadRgb(uint index, float2 uv, float3 fallback) {
		if (index == 0u) return fallback;
		return sampleTexture(index, uv).rgb;
}
float4 loadRgba(uint index, float2 uv, float4 fallback) {
		if (index == 0u) return fallback;
		return sampleTexture(index, uv);
}
float3 perturbNormal(VertexOutput input, float2 uv, float3 geometricNormal, float2 scale) {
		float3 sampled = sampleTexture(normalMapIndex, uv).xyz * 2.0f - 1.0f;
		sampled.xy *= scale;
		float3 dp1 = ddx(input.worldPosition);
		float3 dp2 = ddy(input.worldPosition);
		float2 duv1 = ddx(float2(uv.x, 1.0f - uv.y));
		float2 duv2 = ddy(float2(uv.x, 1.0f - uv.y));
		float3 dp2perp = cross(dp2, geometricNormal);
		float3 dp1perp = cross(geometricNormal, dp1);
		float3 tangent = dp2perp * duv1.x + dp1perp * duv2.x;
		float3 bitangent = dp2perp * duv1.y + dp1perp * duv2.y;
		float determinant = max(dot(tangent, tangent), dot(bitangent, bitangent));
		if (determinant <= 1.0e-6f) return geometricNormal;
		return normalize(tangent * sampled.x + bitangent * sampled.y + geometricNormal * sampled.z);
}
float2 packedNormalScale() {
		uint bits = asuint(materialParams.z);
		return float2(
		(float((bits & 0xffffu)) - 32768.0f) * 0.000244140625f,
		(float((bits >> 16u)) - 32768.0f) * 0.000244140625f);
}
float packedEnvironmentIntensity() {
		return float(lightCount >> 16u) * 0.00390625f;
}
float3 sampleEnvironmentDirection(uint index, float3 direction, float level) {
		float3 d = normalize(direction);
		float2 eqUv = float2(atan2(d.z, d.x) * 0.15915494f + 0.5f,
		acos(clamp(d.y, -1.0f, 1.0f)) * 0.31830989f);
		Texture2D<float4> envTex = ResourceDescriptorHeap[NonUniformResourceIndex(index)];
		return envTex.SampleLevel(CasimirLinearWrapSampler, eqUv, level).rgb *
		packedEnvironmentIntensity();
}
float3 sampleDiffuseIrradiance(uint index, float3 n) {
		float3 up = abs(n.y) < 0.94f ? float3(0.0f, 1.0f, 0.0f) : float3(1.0f, 0.0f, 0.0f);
		float3 t = normalize(cross(up, n));
		float3 b = cross(n, t);
		const float2 dirs[7] = {
			float2( 0.7071f,  0.0000f),
			float2(-0.7071f,  0.0000f),
			float2( 0.0000f,  0.7071f),
			float2( 0.0000f, -0.7071f),
			float2( 0.6124f,  0.6124f),
			float2(-0.6124f,  0.6124f),
			float2( 0.0000f, -0.8400f)
		};
		float3 sum = min(sampleEnvironmentDirection(index, n, 0.0f), 0.45f) * 0.16f;
		[unroll] for (uint k = 0u; k < 7u; ++k) {
			float2 d2 = dirs[k];
			float z = sqrt(max(0.0f, 1.0f - dot(d2, d2)));
			float3 dir = normalize(t * d2.x + b * d2.y + n * z);
			sum += min(sampleEnvironmentDirection(index, dir, 0.0f), 0.45f) * 0.12f;
		}
		return sum * 0.38f;
}
float3 sampleRoughEnvironment(uint index, float3 refl, float roughness) {
		float spread = roughness * roughness * 0.34f;
		if (spread < 0.004f) return sampleEnvironmentDirection(index, refl, 0.0f);
		float3 up = abs(refl.y) < 0.94f ? float3(0.0f, 1.0f, 0.0f) : float3(1.0f, 0.0f, 0.0f);
		float3 t = normalize(cross(up, refl));
		float3 b = cross(refl, t);
		float peakClamp = lerp(8.0f, 0.55f, saturate(roughness * 1.25f));
		float3 s = min(sampleEnvironmentDirection(index, refl, 0.0f), peakClamp) * 0.36f;
		s += min(sampleEnvironmentDirection(index, normalize(refl + t * spread), 0.0f), peakClamp) * 0.16f;
		s += min(sampleEnvironmentDirection(index, normalize(refl - t * spread), 0.0f), peakClamp) * 0.16f;
		s += min(sampleEnvironmentDirection(index, normalize(refl + b * spread), 0.0f), peakClamp) * 0.16f;
		s += min(sampleEnvironmentDirection(index, normalize(refl - b * spread), 0.0f), peakClamp) * 0.16f;
		return s;
}
float3 shadePbr(VertexOutput input, float3 base, float roughness, float metalness, float3 emission, float3 n) {
		float3 view = normalize(cameraPos.xyz - input.worldPosition);
		uint envMapIndex = flags >> 16u;
		float3 result = emission + ambient.rgb * base * (1.0f - metalness * 0.75f);
		float normalVisibility = max(dot(n, view), 0.0001f);
		float3 f0 = lerp(float3(0.04f, 0.04f, 0.04f), base, metalness);
		float3 iblFresnel = f0 + (max(float3(1.0f - roughness, 1.0f - roughness, 1.0f - roughness),
		f0) - f0) * pow(1.0f - normalVisibility, 5.0f);
		float3 reflection = reflect(-view, n);
		if (envMapIndex == 0xffffu) {
		float skyT = saturate(reflection.y * 0.5f + 0.5f);
		float3 environment = lerp(float3(0.06f, 0.07f, 0.09f),
		float3(0.38f, 0.44f, 0.54f), skyT) +
		max(ambient.rgb, float3(0.08f, 0.09f, 0.11f)) * 0.6f;
		result += environment * iblFresnel * (1.0f - 0.55f * roughness);
		} else {
		float3 envSpecular = sampleRoughEnvironment(envMapIndex, reflection, roughness);
		float3 envDiffuse = sampleDiffuseIrradiance(envMapIndex, n);
		result += (1.0f - iblFresnel) * (1.0f - metalness) * base * envDiffuse +
		iblFresnel * envSpecular * (1.0f - 0.42f * roughness);
		}
		uint count = min(lightCount & 0xffffu, 128u);
		if (count == 0u || lightsIndex == 0u) return result;
		StructuredBuffer<LightData> lights = ResourceDescriptorHeap[NonUniformResourceIndex(lightsIndex)];
		[loop] for (uint i = 0u; i < count; ++i) {
		LightData light = lights[i];
		float3 toLight = light.positionRange.xyz - input.worldPosition;
		float distance = length(toLight);
		float3 l = light.directionIntensity.xyz;
		float attenuation = light.directionIntensity.w;
		if (light.colorType.w < 0.5f) {
		if (l.y > 0.15f && input.worldPosition.y < 10.65f) {
			float tRoof = (10.85f - input.worldPosition.y) / l.y;
			float2 roofXZ = input.worldPosition.xz + l.xz * tRoof;
			float roofVis = 1.0f - smoothstep(3.35f, 4.75f, length(roofXZ));
			if (input.worldPosition.y < 6.1f) {
				float tCrane = (6.45f - input.worldPosition.y) / l.y;
				float2 craneXZ = input.worldPosition.xz + l.xz * tCrane;
				float girderOcc = (1.0f - smoothstep(0.32f, 0.68f, abs(craneXZ.y))) * (1.0f - smoothstep(7.8f, 8.8f, abs(craneXZ.x)));
				roofVis *= (1.0f - girderOcc * 0.60f);
			}
			attenuation *= roofVis;
		}
		} else {
		l = toLight / max(distance, 0.0001f);
		float range = light.positionRange.w;
		float distFalloff = 1.0f / max(distance * distance, 0.04f);
		if (range > 0.0f) {
			float dRatio = saturate(distance / range);
			float dRatio2 = dRatio * dRatio;
			float win = saturate(1.0f - dRatio2 * dRatio2);
			distFalloff *= win * win;
		}
		attenuation = light.directionIntensity.w * distFalloff;
		if (light.colorType.w > 1.5f) {
			float cone = dot(-l, normalize(light.spot.xyz));
			attenuation *= smoothstep(light.spot.z, light.spot.y, cone);
		}
		}
		float ndl = saturate(dot(n, l));
		float3 h = normalize(l + view);
		float ndh = saturate(dot(n, h));
		float ndv = normalVisibility;
		float a = max(roughness * roughness, 0.0025f), a2 = a * a;
		float d = ndh * ndh * (a2 - 1.0f) + 1.0f;
		float distribution = a2 / (3.14159265f * d * d);
		float k = (roughness + 1.0f) * (roughness + 1.0f) * 0.125f;
		float geometry = (ndl / (ndl * (1.0f - k) + k)) * (ndv / (ndv * (1.0f - k) + k));
		float3 fresnel = f0 + (1.0f - f0) * pow(1.0f - saturate(dot(h, view)), 5.0f);
		float3 diffuse = base * (1.0f - metalness) / 3.14159265f;
		float3 radiance = light.colorType.rgb * attenuation * ndl;
		result += (diffuse + distribution * geometry * fresnel / max(4.0f * ndv, 0.0001f)) * radiance;
		}
		return result;
}
`;
const BASIC_PS = `
float4 PSMain(VertexOutput input) : SV_TARGET {
		float4 color = baseColor * input.color;
		if (baseMapIndex != 0u) {
		color *= loadRgba(baseMapIndex, input.uv, float4(1.0f, 1.0f, 1.0f, 1.0f));
		}
		clip(color.a - emissive.w);
		return color;
}`;
const STANDARD_PS = `
float4 PSMain(VertexOutput input) : SV_TARGET {
		float3 base = baseColor.rgb * input.color.rgb;
		if (baseMapIndex != 0u) base *= loadRgb(baseMapIndex, input.uv, float3(1.0f, 1.0f, 1.0f));
		float sampledAlpha = baseMapIndex != 0u ? loadRgba(baseMapIndex, input.uv,
		float4(1.0f, 1.0f, 1.0f, 1.0f)).a : 1.0f;
		clip(baseColor.a * input.color.a * sampledAlpha - emissive.w);
		float roughness = saturate(materialParams.x);
		float metalness = saturate(materialParams.y);
		if (roughnessMapIndex != 0u) roughness *= loadRgb(roughnessMapIndex, input.uv, float3(1.0f, 1.0f, 1.0f)).r;
		if (metalnessMapIndex != 0u) metalness *= loadRgb(metalnessMapIndex, input.uv, float3(1.0f, 1.0f, 1.0f)).r;
		float3 emission = emissive.rgb;
		if (emissiveMapIndex != 0u) emission *= loadRgb(emissiveMapIndex, input.uv, float3(1.0f, 1.0f, 1.0f));
		float3 normal = normalize(input.worldNormal);
		if (normalMapIndex != 0u) normal = perturbNormal(input, input.uv, normal, packedNormalScale());
		float3 color = shadePbr(input, base, max(roughness, 0.04f), metalness, emission, normal);
		float clearcoat = saturate(extendedParams.y);
		if (clearcoat > 0.0f) {
		float ior = max(extendedParams.w, 1.0f);
		float f0 = pow((ior - 1.0f) / (ior + 1.0f), 2.0f);
		float ndv = saturate(dot(normal, normalize(cameraPos.xyz - input.worldPosition)));
		float coatRoughness = saturate(extendedParams.z);
		float coat = f0 + (1.0f - f0) * pow(1.0f - ndv, 5.0f);
		color += clearcoat * coat * (0.25f + 0.75f * (1.0f - coatRoughness)) * float3(1.0f, 1.0f, 1.0f);
		}
		return float4(color, baseColor.a * input.color.a);
}`;
const NORMAL_PS = `
struct VertexOutput {
		float4 position : SV_POSITION;
		float3 worldPosition : TEXCOORD0;
		float3 worldNormal : TEXCOORD1;
		float2 uv : TEXCOORD2;
		float4 color : COLOR0;
};
float4 PSMain(VertexOutput input) : SV_TARGET {
		return float4(normalize(input.worldNormal) * 0.5f + 0.5f, input.color.a);
}`;
const DEPTH_PS = `
struct VertexOutput {
		float4 position : SV_POSITION;
		float3 worldPosition : TEXCOORD0;
		float3 worldNormal : TEXCOORD1;
		float2 uv : TEXCOORD2;
		float4 color : COLOR0;
};
float4 PSMain(VertexOutput input) : SV_TARGET {
		float depth = saturate(input.position.z);
		return float4(depth, depth, depth, input.color.a);
}`;
const BASIC_WITH_HELPER = COMMON.replace( 'VertexOutput VSMain', PBR_HELPER + '\nVertexOutput VSMain' );
const STANDARD_WITH_HELPER = COMMON.replace( 'VertexOutput VSMain', PBR_HELPER + '\nVertexOutput VSMain' );

/** Compiler and cache for built-in basic, PBR, and transparent pipelines. */
export class BuiltinPipelines {

	/**
		* Creates a compiler.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').BuiltinPipelines>[0]} device - Native graphics device.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').BuiltinPipelines>[1]} cache - Resource cache.
		*/
	constructor( device, cache ) {

		this.device = device; this.cache = cache; this._compiled = null;
		this._building = null;
		this._variantPromises = new Map();

	}
	async _shader( source, stage, entryPoint, label ) {

		const shader = this.device.createShaderModule( { source, stage, entryPoint, target: stage === 'vertex' ? 'vs_6_6' : 'ps_6_6' } );
		await waitShaderDiagnostic( this.device, shader, label );
		return { shader, reflection: this.device.getShaderReflection( shader ) };

	}
	async _pipeline( vs, fs, variant, state, label ) {

		const errorBefore = Number( this.device.getLastError?.()?.seq ?? 0 ); const pipeline = this.device.createGraphicsPipeline( {
			vertexShader: vs.shader, fragmentShader: fs.shader,
			inputStreams: variant.streams.map( ( { attributeName: _attributeName, ...stream } ) => stream ),
			colorFormat: GpuTextureFormat.RGBA16_FLOAT, depthFormat: GpuTextureFormat.D32_FLOAT,
			depthTest: 1, depthWrite: 1, depthFunc: DepthFunc.LESS_EQUAL,
			cullMode: state.cullMode ?? CullMode.BACK, blendMode: state.blendMode ?? BlendMode.OPAQUE,
		} );
		await waitNextFrame( this.device ); const lastError = this.device.getLastError?.();
		if ( ! pipeline?.handle || Number( lastError?.seq ?? 0 ) > errorBefore ) {

			throw new Error( `Builtin pipeline creation failed: ${label}${lastError?.message ? `: ${lastError.message}` : ''}` );

		}

		return pipeline;

	}
	/**
		* Compiles shared built-in shaders and initializes variant storage.
		* @param {ReadonlyArray<PipelineVariant>} [variants] - Reserved variant list.
		* @returns {Promise<import('@casimir-gpu/three').CompiledBuiltinPipelines>} Compiled built-in state.
		*/
	async compile( variants = [] ) {

		if ( this._compiled ) return this._compiled;
		if ( this._building ) return this._building;
		this._building = ( async () => {

			const basic = await this._shader( BASIC_WITH_HELPER + BASIC_PS, 'fragment', 'PSMain', 'Basic fragment' );
			const standard = await this._shader( STANDARD_WITH_HELPER + STANDARD_PS, 'fragment', 'PSMain', 'Standard fragment' );
			this._compiled = { basic, standard, variants: new Map(), pipelines: new Map() };
			this._compiled.normal = await this._shader( NORMAL_PS, 'fragment', 'PSMain', 'Normal fragment' );
			this._compiled.depth = await this._shader( DEPTH_PS, 'fragment', 'PSMain', 'Depth fragment' );
			return this._compiled;

		} )();
		try {

			return await this._building;

		} finally {

			this._building = null;

		}

	}
	async _ensureVariant( variant ) {

		const compiled = await this.compile(); if ( compiled.variants.has( variant.key ) ) return compiled.variants.get( variant.key );
		if ( this._variantPromises.has( variant.key ) ) return this._variantPromises.get( variant.key );
		const promise = ( async () => {

			const defines = `${variant.positionFloat4 ? '#define BUILTIN_POSITION_FLOAT4 1\n' : ''}` +
			`${variant.colorFloat3 ? '#define BUILTIN_COLOR_FLOAT3 1\n' : ''}` +
			`${variant.flags & VERTEX_FLAGS.HAS_NORMAL ? '#define BUILTIN_HAS_NORMAL 1\n' : ''}` +
			`${variant.flags & VERTEX_FLAGS.HAS_UV ? '#define BUILTIN_HAS_UV 1\n' : ''}` +
			`${variant.flags & VERTEX_FLAGS.HAS_VERTEX_COLOR ? '#define BUILTIN_HAS_COLOR 1\n' : ''}` +
			`${variant.flags & VERTEX_FLAGS.HAS_SKIN ? '#define BUILTIN_HAS_SKIN 1\n' : ''}`;
			const vs = await this._shader( defines + COMMON, 'vertex', 'VSMain', 'Builtin vertex' );
			const descriptions = {
				basic: [ compiled.basic, BlendMode.OPAQUE, 'Basic' ],
				standard: [ compiled.standard, BlendMode.OPAQUE, 'Standard' ],
				transparent: [ compiled.standard, BlendMode.ALPHA, 'Transparent' ],
				normal: [ compiled.normal, BlendMode.OPAQUE, 'Normal' ],
				depth: [ compiled.depth, BlendMode.OPAQUE, 'Depth' ],
			};
			const pipelines = {};
			for ( const [ kind, description ] of Object.entries( descriptions ) ) {

				const [ fragment, blendMode, label ] = description;

				for ( const cullMode of [ CullMode.BACK, CullMode.FRONT, CullMode.NONE ] ) {

					const pipeline = await this._pipeline( vs, fragment, variant, { blendMode, cullMode }, `${label} cull=${cullMode}` );
					const key = `${variant.key}:${kind}:${cullMode}`;
					compiled.pipelines.set( key, pipeline );
					if ( cullMode === CullMode.BACK ) pipelines[ kind ] = pipeline;

				}

			}

			const result = { ...variant, vs, pipelines };
			compiled.variants.set( variant.key, result );
			return result;

		} )();
		this._variantPromises.set( variant.key, promise );
		try {

			return await promise;

		} finally {

			this._variantPromises.delete( variant.key );

		}

	}
	/**
		* Compiles every unique geometry variant.
		* @param {ReadonlyArray<PipelineVariant>} [variants] - Variant descriptors.
		* @returns {Promise<import('@casimir-gpu/three').CompiledBuiltinPipelines>} Compiled built-in state.
		*/
	async prepare( variants = [] ) {

		await this.compile(); const unique = new Map( variants.map( ( variant ) => [ variant.key, variant ] ) );
		for ( const variant of unique.values() ) await this._ensureVariant( variant );
		return this._compiled;

	}
	/**
		* Returns a compiled pipeline for a variant and material kind.
		* @param {PipelineVariant} variant - Variant descriptor.
		* @param {string} kind - Basic, standard, or transparent.
		* @param {number} [cullMode] - Native cull-mode enum.
		* @returns {import('@casimir-gpu/gpu').PipelineResource | null} Pipeline resource or null.
		*/
	pipeline( variant, kind, cullMode = CullMode.BACK ) {

		return this._compiled?.pipelines.get( `${variant.key}:${kind}:${cullMode}` ) ?? null;

	}
	/**
		* Returns compiled shared state.
		* @returns {ReturnType<import('@casimir-gpu/three').BuiltinPipelines["ready"]>} Compiled state or null before compilation.
		*/
	ready() {

		return this._compiled;

	}
	/**
		* Packs draw constants using reflected HLSL layout.
		* @param {Parameters<import('@casimir-gpu/three').BuiltinPipelines["pack"]>[0]} values - Named shader constants.
		* @param {Parameters<import('@casimir-gpu/three').BuiltinPipelines["pack"]>[1]} [shaderReflection] - Reflection data for DrawUniforms.
		* @returns {Uint8Array} Packed constant data.
		* @throws {Error} When reflection is unavailable.
		*/
	pack( values, shaderReflection = this._compiled?.variants?.values().next().value?.vs?.reflection ) {

		const cbuffer = shaderReflection?.cbuffers?.find( ( entry ) => entry.name === 'DrawUniforms' );
		if ( ! cbuffer ) throw new Error( 'Builtin DrawUniforms reflection is unavailable' );
		const packed = packLegacyBuiltinUniforms( values );
		const packer = new CBufferPacker( shaderReflection, { cbuffer: cbuffer.name } );
		for ( const variable of cbuffer.vars ) if ( Object.hasOwn( packed, variable.name ) ) packer.set( variable.name, packed[ variable.name ] );
		return packer.toUint8Array();

	}
	/**
	 * Packs a standard draw into a caller-owned frame ring without allocating a
	 * CBufferPacker or intermediate byte array.
	 * @param {Float32Array} float32View - Ring view addressed in 32-bit words.
	 * @param {Uint32Array} uint32View - Integer view over the same ring.
	 * @param {number} baseWordOffset - Destination word offset for this draw.
	 * @param {import('@casimir-gpu/three').Object3D} mesh - Draw object.
	 * @param {import('@casimir-gpu/three').Material} material - Built-in material.
	 * @param {Record<string, unknown>} frame - NativeRenderer frame context.
	 * @param {Record<string, unknown>} resources - Renderer/cache and variant metadata.
	 * @returns {number} Stride in bytes.
	 */
	packInto( float32View, uint32View, baseWordOffset, mesh, material, frame, resources ) {

		return packBuiltinDraw( float32View, uint32View, baseWordOffset, mesh, material, frame, resources );

	}
	/**
	 * 256-byte-aligned byte stride of the reflected DrawUniforms constant buffer.
	 * @type {number}
	 */
	get uniformStride() {

		const reflection = this._compiled?.variants?.values().next().value?.vs?.reflection;
		const cbuffer = reflection?.cbuffers?.find( ( entry ) => entry.name === 'DrawUniforms' );
		if ( cbuffer ) {

			const variableEnd = cbuffer.vars.reduce( ( maximum, variable ) => Math.max(
				maximum, Number( variable.startOffset ) + Number( variable.sizeBytes ),
			), 0 );
			const logical = Math.max( Number( cbuffer.sizeBytes ) || 0, variableEnd );
			return Math.ceil( Math.max( logical, 16 ) / 256 ) * 256;

		}

		return 256;

	}
	/** Destroys compiled shaders and pipelines. */
	dispose() {

		if ( ! this._compiled ) return;
		for ( const p of this._compiled.pipelines.values() ) this.device.destroy( p );
		for ( const variant of this._compiled.variants.values() ) this.device.destroy( variant.vs.shader );
		for ( const s of [ this._compiled.basic, this._compiled.standard, this._compiled.normal, this._compiled.depth ] ) this.device.destroy( s.shader );
		this._compiled = null; this._variantPromises.clear();

	}

}
