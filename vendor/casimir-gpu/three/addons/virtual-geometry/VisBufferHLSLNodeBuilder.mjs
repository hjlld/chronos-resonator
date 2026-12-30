import { BoxGeometry, Mesh, PerspectiveCamera } from '../../src/scene.mjs';
import { HLSLNodeBuilder } from '../../src/tsl/HLSLNodeBuilder.mjs';
import {
	VG_DEFAULT_WPO_FN_HLSL,
	VISBUF_RESOLVE_DECODE_HLSL,
	buildWpoHwMeshHlsl,
} from './VisBufferNodeTemplates.mjs';

export { buildWpoHwMeshHlsl };

const UNIFORM_TYPE_LAYOUT = Object.freeze( {
	float: { bytes: 4, load: ( off ) => `asfloat(userBuf.Load(${off}u))` },
	int: { bytes: 4, load: ( off ) => `asint(userBuf.Load(${off}u))` },
	uint: { bytes: 4, load: ( off ) => `userBuf.Load(${off}u)` },
	bool: { bytes: 4, load: ( off ) => `(userBuf.Load(${off}u) != 0u)` },
	vec2: { bytes: 8, load: ( off ) => `asfloat(userBuf.Load2(${off}u))` },
	vec3: { bytes: 12, load: ( off ) => `asfloat(userBuf.Load3(${off}u))` },
	color: { bytes: 12, load: ( off ) => `asfloat(userBuf.Load3(${off}u))` },
	vec4: { bytes: 16, load: ( off ) => `asfloat(userBuf.Load4(${off}u))` },
	mat4: {
		bytes: 64,
		load: ( off ) => `float4x4(asfloat(userBuf.Load4(${off}u)), asfloat(userBuf.Load4(${off + 16}u)), asfloat(userBuf.Load4(${off + 32}u)), asfloat(userBuf.Load4(${off + 48}u)))`,
	},
} );

/**
 * Lowers upstream Three.js TSL NodeMaterial and custom HLSLMaterial shaders into
 * SM 6.6 cs_6_6 VisBuffer 8x8-Tile Resolve shaders with analytic SampleGrad derivatives
 * and optional shared WPO (World Position Offset) for raster + resolve bit-exactness.
 */
export class VisBufferHLSLNodeBuilder extends HLSLNodeBuilder {

	/**
	 * Creates a VisBufferHLSLNodeBuilder for one TSL NodeMaterial.
	 * @param {import('../../index.d.ts').Material} material - Three.js NodeMaterial (e.g. MeshStandardNodeMaterial).
	 * @param {Record<string, unknown>} [renderer={}] - NativeRenderer or compatible facade.
	 * @param {import('./VisBufferHLSLNodeBuilder.d.ts').VisBufferNodeBuilderOptions} [options={}] - Binning and WPO options.
	 */
	constructor( material, renderer = {}, options = {} ) {

		const proxyMesh = new Mesh( new BoxGeometry(), material );
		super( proxyMesh, renderer );
		this.camera = options.camera || new PerspectiveCamera( 60, 16 / 9, 0.1, 1000 );
		this.useInt64VisBuf = options.useInt64VisBuf !== false;
		this.wpoHlsl = typeof material?.vgWpoHlsl === 'string' ? material.vgWpoHlsl : null;
		this.maxWpoDisplacement = Math.max( 0, Number( material?.maxWpoDisplacement ) || 0 );
		this.uniformBindings = [];
		this.uniformBufferBytes = 16;
		this.resolveShader = '';
		this.wpoMeshShader = null;

	}

	_buildUserUniformLoads( declaredNames ) {

		this.uniformBindings = [];
		let byteOffset = 0;
		const lines = [];
		const uniforms = this._getAllUniforms();
		for ( const u of uniforms ) {

			if ( declaredNames.has( u.name ) ) continue;
			declaredNames.add( u.name );
			const isResource = u.type === 'texture' || u.type === 'depthTexture' || u.type === 'cubeTexture' ||
				u.type === 'texture3D' || u.type === 'storageTexture' || u.type === 'buffer' ||
				u.type === 'storageBuffer' || u.type === 'indirectStorageBuffer';
			if ( isResource ) {

				this.uniformBindings.push( { name: u.name, type: u.type, node: u.node, byteOffset, bytes: 4, isResource: true } );
				lines.push( `\tuint ${u.name}_srvIndex = (binSrvs.y != 0u) ? userBuf.Load(${byteOffset}u) : 0u;` );
				byteOffset += 4;
				continue;

			}

			const layout = UNIFORM_TYPE_LAYOUT[ u.type ] || UNIFORM_TYPE_LAYOUT.float;
			if ( layout.bytes >= 16 && ( byteOffset & 15 ) !== 0 ) byteOffset = ( byteOffset + 15 ) & ~ 15;
			this.uniformBindings.push( { name: u.name, type: u.type, node: u.node, byteOffset, bytes: layout.bytes, isResource: false } );
			const hlslType = this.getType( u.type );
			lines.push( `\t${hlslType} ${u.name} = (binSrvs.y != 0u) ? ${layout.load( byteOffset )} : (${hlslType})0;` );
			byteOffset += layout.bytes;

		}

		this.uniformBufferBytes = Math.max( 16, ( byteOffset + 15 ) & ~ 15 );
		return lines.join( '\n' );

	}

	/**
	 * Overrides HLSLNodeBuilder.buildCode() to emit a tiled cs_6_6 VisBuffer Resolve shader
	 * and optional bit-exact WPO HW Mesh Shader.
	 * @returns {void}
	 */
	buildCode() {

		const vertex = this._emitFlow( 'vertex' );
		const fragment = this._emitFlow( 'fragment' );
		// Populate non-interpolated vertex vars before emitting declarations.
		this.getVaryings( 'vertex' );
		this.getVaryings( 'fragment' );

		const declared = new Set();
		const stageVars = [ ...( this.vars.vertex || [] ), ...( this.vars.fragment || [] ) ];
		const uniqueVars = [];
		for ( const v of stageVars ) {

			if ( declared.has( v.name ) ) continue;
			declared.add( v.name );
			uniqueVars.push( v );

		}

		const interpolated = [ ...new Map(
			this.varyings.filter( ( v ) => v.needsInterpolation === true ).map( ( v ) => [ v.name, v ] ),
		).values() ];
		const varyingInits = [];
		for ( const v of interpolated ) {

			if ( declared.has( v.name ) ) continue;
			declared.add( v.name );
			varyingInits.push( `\t${this.getType( v.type )} ${v.name} = (${this.getType( v.type )})0;` );

		}

		const builtins = [
			[ 'modelMatrix', 'float4x4', 'inst.model' ],
			[ 'viewMatrix', 'float4x4', 'float4x4(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1)' ],
			[ 'projectionMatrix', 'float4x4', 'viewProjRevZ' ],
			[ 'modelViewMatrix', 'float4x4', 'inst.model' ],
			[ 'normalMatrix', 'float3x3', '(float3x3)inst.model' ],
			[ 'cameraPosition', 'float4', 'float4(cameraPosEnv.xyz, 1.0f)' ],
			[ 'time', 'float', 'ambientTime.w' ],
			[ 'deltaTime', 'float', 'timeViewport.y' ],
			[ 'lightsIndex', 'uint', 'srvs1.z' ],
			[ 'lightCount', 'uint', 'lighting.x' ],
			[ 'ambientColor', 'float4', 'float4(ambientTime.xyz, 1.0f)' ],
		];
		const builtinInits = [];
		for ( const [ name, type, init ] of builtins ) {

			if ( declared.has( name ) ) continue;
			declared.add( name );
			builtinInits.push( `\t${type} ${name} = ${init};` );

		}

		const uniformLoads = this._buildUserUniformLoads( declared );
		const attrInits = [];
		for ( const attr of this.getAttributesArray() ) {

			if ( declared.has( attr.name ) ) continue;
			declared.add( attr.name );
			const t = this.getType( attr.type );
			const val = attr.name === 'position' ? 'localPos'
				: attr.name === 'normal' ? 'localN'
					: attr.name === 'uv' ? 'uvCoord'
						: attr.name === 'color' ? `(${t})1` : `(${t})0`;
			attrInits.push( `\t${t} ${attr.name} = ${val};` );

		}

		const varDecls = uniqueVars.map( ( v ) => `\t${this.getType( v.type )} ${v.name} = (${this.getType( v.type )})0;` ).join( '\n' );
		const fragResult = this.format( fragment.result, this.flowNodes.fragment.at( - 1 ).getNodeType( this ), 'vec4' );
		const wpoDef = this.wpoHlsl || VG_DEFAULT_WPO_FN_HLSL;

		const customBody = `
	uint casimirVertexIndex = vertA;
	uint casimirInstanceIndex = inst.localInstanceIdx;
	float2 casimirFragCoord = float2(px) + 0.5f;
	bool casimirFrontFacing = true;
	ByteAddressBuffer userBuf = ResourceDescriptorHeap[NonUniformResourceIndex(max(binSrvs.y, 1u))];
${builtinInits.join( '\n' )}
${uniformLoads}
${attrInits.join( '\n' )}
${varyingInits.join( '\n' )}
${varDecls}
${vertex.code}
${fragment.code}
	float4 shaded = ${fragResult};
`;
		this.resolveShader = assembleVisBufferBinResolveHlsl( {
			useInt64VisBuf: this.useInt64VisBuf,
			wpoDef,
			extraStructsAndCodes: `${this.getStructs( 'vertex' )}\n${this.getStructs( 'fragment' )}\n${this.getCodes( 'vertex' )}\n${this.getCodes( 'fragment' )}`,
			surfaceBody: customBody,
		} );
		this.wpoMeshShader = this.wpoHlsl ? buildWpoHwMeshHlsl( this.wpoHlsl ) : null;

	}

	/**
	 * Builds a tiled cs_6_6 VisBuffer Resolve shader directly from a custom HLSLMaterial
	 * (providing `vgSurfaceHlsl` defining `float4 VgEvalCustomSurface(VgSurfaceInput surf)`
	 * and optional `vgWpoHlsl` defining `VgEvalWpoOffset`).
	 * @param {import('./VisBufferHLSLNodeBuilder.d.ts').CustomHlslBinMaterial} material - Custom HLSL material descriptor.
	 * @param {boolean} [useInt64VisBuf=true] - Whether 64-bit VisBuffer is active.
	 * @returns {import('./VisBufferHLSLNodeBuilder.d.ts').CompiledVisBufferBinShaders} Generated resolve + optional WPO mesh shaders.
	 */
	static buildFromHlslMaterial( material, useInt64VisBuf = true ) {

		const surfaceFn = material.vgSurfaceHlsl || material.fragmentSource || `
float4 VgEvalCustomSurface(VgSurfaceInput surf) {
	return float4(surf.material.baseColor.rgb, surf.material.baseColor.a);
}`;
		const wpoDef = typeof material.vgWpoHlsl === 'string' ? material.vgWpoHlsl : VG_DEFAULT_WPO_FN_HLSL;
		const resolveShader = assembleVisBufferBinResolveHlsl( {
			useInt64VisBuf,
			wpoDef,
			extraStructsAndCodes: surfaceFn,
			surfaceBody: `
	VgSurfaceInput surf;
	surf.worldPosition = worldPos;
	surf.worldNormal = worldNormal;
	surf.localPosition = localPos;
	surf.localNormal = localN;
	surf.uv = uvCoord;
	surf.uvDx = gVgUvDx;
	surf.uvDy = gVgUvDy;
	surf.worldDx = worldDx;
	surf.worldDy = worldDy;
	surf.time = ambientTime.w;
	surf.deltaTime = timeViewport.y;
	surf.instanceId = inst.localInstanceIdx;
	surf.instanceColor = inst.instanceColor.rgb;
	surf.material = mat;
	float4 shaded = VgEvalCustomSurface(surf);`,
		} );
		return {
			resolveShader,
			wpoMeshShader: typeof material.vgWpoHlsl === 'string' ? buildWpoHwMeshHlsl( material.vgWpoHlsl ) : null,
			uniformBindings: [],
			uniformBufferBytes: 16,
			maxWpoDisplacement: Math.max( 0, Number( material.maxWpoDisplacement ) || 0 ),
		};

	}

}

function assembleVisBufferBinResolveHlsl( { useInt64VisBuf, wpoDef, extraStructsAndCodes, surfaceBody } ) {

	const int64Macro = useInt64VisBuf ? '#define VG_USE_INT64_VISBUF 1\n' : '';
	return `${int64Macro}${VISBUF_RESOLVE_DECODE_HLSL}
${wpoDef}
${extraStructsAndCodes}

[numthreads(8, 8, 1)]
void ResolveBinCS(uint3 groupId : SV_GroupID, uint3 gtid : SV_GroupThreadID) {
	uint vw = uint(timeViewport.z);
	uint vh = uint(timeViewport.w);
	uint thisBinId = lighting.w & 0xffu;
	uint maxTilesPerBin = lighting.w >> 8u;
	StructuredBuffer<uint> binTileLists = ResourceDescriptorHeap[NonUniformResourceIndex(binSrvs.x)];
	uint tilePacked = binTileLists[thisBinId * maxTilesPerBin + groupId.x];
	uint2 px = uint2((tilePacked & 0xffffu) * 8u + gtid.x, (tilePacked >> 16u) * 8u + gtid.y);
	if (px.x >= vw || px.y >= vh) return;

	uint visPayload = 0u;
	float depthRevZ = 0.0f;
	#if defined(VG_USE_INT64_VISBUF) && (VG_USE_INT64_VISBUF != 0)
	StructuredBuffer<uint64_t> visBuf = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.x)];
	uint64_t packed = visBuf[VgVisBufIndex(px, vw)];
	visPayload = uint(packed & 0xffffffffull);
	depthRevZ = asfloat(uint(packed >> 32u));
	#else
	Texture2D<uint> visIdTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.x)];
	Texture2D<float> depthTex = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.y)];
	visPayload = visIdTex.Load(int3(px, 0));
	depthRevZ = depthTex.Load(int3(px, 0));
	#endif
	if (visPayload == 0u || depthRevZ <= 0.0f) return;

	uint visClusterId = (visPayload >> 7u) - 1u;
	uint triId = visPayload & 0x7fu;
	StructuredBuffer<VgVisibleCluster> visibleClusters = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.z)];
	StructuredBuffer<VgActiveInstance> activeInsts = ResourceDescriptorHeap[NonUniformResourceIndex(srvs0.w)];
	StructuredBuffer<uint> poolTable = ResourceDescriptorHeap[NonUniformResourceIndex(srvs1.x)];
	StructuredBuffer<VgMaterialRecord> materials = ResourceDescriptorHeap[NonUniformResourceIndex(srvs1.y)];

	VgVisibleCluster vc = visibleClusters[visClusterId];
	VgActiveInstance inst = activeInsts[vc.instanceId];
	uint matSlot = vc.depthAndFlags >> 16u;
	uint matIdx = inst.materialBase + min(matSlot, max(1u, inst.materialCount) - 1u);
	VgMaterialRecord mat = materials[matIdx];
	if (mat.texMaps1.z != thisBinId) return;

	uint pageBase = (vc.pagePoolSlot & 0xfffffu) * srvs1.w;
	ByteAddressBuffer pageBuf = ResourceDescriptorHeap[NonUniformResourceIndex(poolTable[vc.pagePoolSlot >> 20u])];
	uint pageFlags = pageBuf.Load(pageBase + 16u);
	uint clustersOffset = pageBuf.Load(pageBase + 20u);
	uint posOffset = pageBuf.Load(pageBase + 24u);
	uint attrOffset = pageBuf.Load(pageBase + 28u);
	uint triOffset = pageBuf.Load(pageBase + 32u);
	int3 gridBase = asint(pageBuf.Load3(pageBase + 48u));

	uint clOff = pageBase + clustersOffset + vc.localClusterIdx * 64u;
	uint4 clW3 = pageBuf.Load4(clOff + 48u);
	uint vertStart = clW3.y, triStart = clW3.z;

	uint packedTri = pageBuf.Load(pageBase + triOffset + (triStart + triId) * 4u);
	uint vertA = vertStart + (packedTri & 0xffu);
	uint vertB = vertStart + ((packedTri >> 8u) & 0xffu);
	uint vertC = vertStart + ((packedTri >> 16u) & 0xffu);

	float3 n0, n1, n2;
	float2 uv0, uv1, uv2;
	VgDecodeAttr(pageBuf, pageBase, attrOffset, vertA, n0, uv0);
	VgDecodeAttr(pageBuf, pageBase, attrOffset, vertB, n1, uv1);
	VgDecodeAttr(pageBuf, pageBase, attrOffset, vertC, n2, uv2);

	float3 baseLp0 = VgDecodeLocalPos(pageBuf, pageBase, pageFlags, posOffset, gridBase, vertA, inst.quantOriginStep);
	float3 baseLp1 = VgDecodeLocalPos(pageBuf, pageBase, pageFlags, posOffset, gridBase, vertB, inst.quantOriginStep);
	float3 baseLp2 = VgDecodeLocalPos(pageBuf, pageBase, pageFlags, posOffset, gridBase, vertC, inst.quantOriginStep);

	float3 lp0 = baseLp0 + VgEvalWpoOffset(baseLp0, n0, uv0, ambientTime.w, inst.localInstanceIdx);
	float3 lp1 = baseLp1 + VgEvalWpoOffset(baseLp1, n1, uv1, ambientTime.w, inst.localInstanceIdx);
	float3 lp2 = baseLp2 + VgEvalWpoOffset(baseLp2, n2, uv2, ambientTime.w, inst.localInstanceIdx);

	float3 wp0 = mul(inst.model, float4(lp0, 1.0f)).xyz;
	float3 wp1 = mul(inst.model, float4(lp1, 1.0f)).xyz;
	float3 wp2 = mul(inst.model, float4(lp2, 1.0f)).xyz;

	float2 invVp = float2(1.0f / timeViewport.z, 1.0f / timeViewport.w);
	float2 currUv = (float2(px) + 0.5f) * invVp;
	float2 pxNdc = float2(currUv.x * 2.0f - 1.0f, 1.0f - currUv.y * 2.0f);

	float3 bary, dBaryDx, dBaryDy;
	VgAnalyticBarycentrics(
		mul(viewProjRevZ, float4(wp0, 1.0f)),
		mul(viewProjRevZ, float4(wp1, 1.0f)),
		mul(viewProjRevZ, float4(wp2, 1.0f)),
		pxNdc, invVp, bary, dBaryDx, dBaryDy);

	float3 localPos = lp0 * bary.x + lp1 * bary.y + lp2 * bary.z;
	float3 worldPos = wp0 * bary.x + wp1 * bary.y + wp2 * bary.z;
	float3 worldDx = wp0 * dBaryDx.x + wp1 * dBaryDx.y + wp2 * dBaryDx.z;
	float3 worldDy = wp0 * dBaryDy.x + wp1 * dBaryDy.y + wp2 * dBaryDy.z;
	float2 uvCoord = uv0 * bary.x + uv1 * bary.y + uv2 * bary.z;
	float2 uvDxRaw = uv0 * dBaryDx.x + uv1 * dBaryDx.y + uv2 * dBaryDx.z;
	float2 uvDyRaw = uv0 * dBaryDy.x + uv1 * dBaryDy.y + uv2 * dBaryDy.z;
	gVgUvDx = uvDxRaw;
	gVgUvDy = uvDyRaw;
	float3 localN = normalize(n0 * bary.x + n1 * bary.y + n2 * bary.z);
	float3 worldNormal = VgTransformNormal3(inst.model, localN);
	gVgOutNormal = worldNormal;
	gVgOutRoughness = max(saturate(mat.pbrParams.x), 0.04f);
	gVgOutAlbedo = float3(-1.0f, -1.0f, -1.0f);
	gVgOutMetalness = saturate(mat.pbrParams.y);

${surfaceBody}

	RWTexture2D<float4> outColor = ResourceDescriptorHeap[NonUniformResourceIndex(targets.x)];
	outColor[px] = shaded;
	if (targets.y != 0u) {
		RWTexture2D<float4> outNR = ResourceDescriptorHeap[NonUniformResourceIndex(targets.y)];
		outNR[px] = float4(gVgOutNormal * 0.5f + 0.5f, gVgOutRoughness);
	}
	if (targets.z != 0u) {
		RWTexture2D<float4> outAM = ResourceDescriptorHeap[NonUniformResourceIndex(targets.z)];
		float3 outAlb = (gVgOutAlbedo.x >= 0.0f) ? gVgOutAlbedo : saturate(shaded.rgb);
		outAM[px] = float4(outAlb, gVgOutMetalness);
	}
	if (targets.w != 0u) {
		float3 prevLp0 = baseLp0 + VgEvalWpoOffset(baseLp0, n0, uv0, timeViewport.x, inst.localInstanceIdx);
		float3 prevLp1 = baseLp1 + VgEvalWpoOffset(baseLp1, n1, uv1, timeViewport.x, inst.localInstanceIdx);
		float3 prevLp2 = baseLp2 + VgEvalWpoOffset(baseLp2, n2, uv2, timeViewport.x, inst.localInstanceIdx);
		float3 prevLocalPos = prevLp0 * bary.x + prevLp1 * bary.y + prevLp2 * bary.z;
		float4 prevClip = mul(prevViewProj, mul(inst.prevModel, float4(prevLocalPos, 1.0f)));
		float2 prevUv = prevClip.xy / max(abs(prevClip.w), 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
		float2 stableCurrUv = currUv - VgUnpackJitterUv(binSrvs.z, invVp);
		float2 stablePrevUv = prevUv - VgUnpackJitterUv(binSrvs.w, invVp);
		RWTexture2D<float2> outMV = ResourceDescriptorHeap[NonUniformResourceIndex(targets.w)];
		outMV[px] = stablePrevUv - stableCurrUv;
	}
}
`;

}
