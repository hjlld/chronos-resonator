import {
	BarrierKind, BarrierResourceKind, BlendMode, BufferUsage, CullMode,
	GpuTextureFormat, ResourceState, TextureUsage, VertexFormat,
} from '@casimir-gpu/gpu';
import { Matrix4, Vector3 } from '../../src/math.mjs';
import { isForwardObject, materialsAreVisible } from '../../src/internal/renderer/NativeRendererDraw.mjs';
import { depthClearOf, depthCompareOf, isReversedZ, remapProjectionToD3D12 } from '../../src/internal/renderer/DepthConvention.mjs';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';

const SHADOW_DEPTH_VS = `
cbuffer ShadowDrawUniforms : register(b0) {
	float4x4 model;
	float4x4 lightViewProj;
	uint instanceMatrixIndex;
	uint _pad0;
	uint _pad1;
	uint _pad2;
};
struct VSIn {
	float3 position : POSITION;
};
float4 VSMain(VSIn input, uint instanceId : SV_InstanceID) : SV_POSITION {
	float4x4 world = model;
	if (instanceMatrixIndex != 0u) {
		StructuredBuffer<float4x4> instances = ResourceDescriptorHeap[instanceMatrixIndex];
		world = mul(instances[instanceId], world);
	}
	return mul(lightViewProj, mul(world, float4(input.position, 1.0f)));
}
`;

const SHADOW_DEPTH_PS = `
void PSMain() {}
`;

const _lightView = new Matrix4();
const _lightProj = new Matrix4();
const _invCam = new Matrix4();
const _corner = new Vector3();
const _center = new Vector3();
const _lightPos = new Vector3();
const _lightTarget = new Vector3();
const _lightDir = new Vector3();
const _up = new Vector3();

function computeCascadeSplits( near, far, count, lambda ) {

	const splits = new Float32Array( 4 );
	const ratio = far / Math.max( near, 1e-4 );
	for ( let i = 0; i < count; i ++ ) {

		const p = ( i + 1 ) / count;
		const logSplit = near * Math.pow( ratio, p );
		const linSplit = near + ( far - near ) * p;
		splits[ i ] = lambda * logSplit + ( 1 - lambda ) * linSplit;

	}

	return splits;

}

function buildCascadeMatrix( camera, lightDir, nearD, farD, resolution, reversedZ, out ) {

	const fovRad = ( ( camera.fov || 60 ) * Math.PI ) / 180;
	const aspect = camera.aspect || 1;
	const tanHalfY = Math.tan( fovRad * 0.5 );
	const tanHalfX = tanHalfY * aspect;
	_invCam.copy( camera.matrixWorld );
	const corners = [];
	for ( const d of [ nearD, farD ] ) {

		const y = d * tanHalfY;
		const x = d * tanHalfX;
		for ( const sx of [ - 1, 1 ] ) {

			for ( const sy of [ - 1, 1 ] ) {

				corners.push( _corner.set( sx * x, sy * y, - d ).applyMatrix4( _invCam ).clone() );

			}

		}

	}

	_center.set( 0, 0, 0 );
	for ( const c of corners ) _center.add( c );
	_center.multiplyScalar( 1 / corners.length );
	let radius = 0;
	for ( const c of corners ) radius = Math.max( radius, c.distanceTo( _center ) );
	radius = Math.ceil( radius * 16 ) / 16;

	_up.set( 0, 1, 0 );
	if ( Math.abs( lightDir.y ) > 0.99 ) _up.set( 0, 0, 1 );
	_lightPos.copy( _center ).addScaledVector( lightDir, radius * 2.5 );
	_lightView.lookAt( _lightPos, _center, _up );
	_lightView.setPosition( _lightPos );
	_lightView.invert();

	const worldUnitsPerTexel = ( radius * 2 ) / Math.max( 1, resolution );
	_corner.copy( _center ).applyMatrix4( _lightView );
	_corner.x = Math.floor( _corner.x / worldUnitsPerTexel ) * worldUnitsPerTexel;
	_corner.y = Math.floor( _corner.y / worldUnitsPerTexel ) * worldUnitsPerTexel;
	const minX = _corner.x - radius, maxX = _corner.x + radius;
	const minY = _corner.y - radius, maxY = _corner.y + radius;
	const nearZ = 0.1, farZ = radius * 6.0;
	_lightProj.makeOrthographic( minX, maxX, maxY, minY, nearZ, farZ );
	remapProjectionToD3D12( _lightProj, reversedZ );
	return out.multiplyMatrices( _lightProj, _lightView );

}

/**
 * Atomic, opt-in Cascaded Shadow Map (CSM) raster pass for DirectionalLight shadows.
 * Renders depth-only cascades into a native D3D12 D32_FLOAT Texture2DArray and publishes
 * cascade matrices, splits, and bindless SRV indices onto the pass and RenderGraph state.
 */
export class ShadowMapPass {

	/**
	 * Creates a ShadowMapPass.
	 * @param {import('./ShadowMapPass.d.ts').ShadowMapPassOptions} [options] - Light, cascade count, resolution, split lambda, and bias settings.
	 */
	constructor( options = {} ) {

		this.isRenderPass = true;
		this.type = 'ShadowMapPass';
		this.id = options.id || 'ShadowMapPass';
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.dependencies = Array.isArray( options.dependencies ) ? [ ...options.dependencies ] : [];
		this.light = options.light || null;
		this.cascades = Math.max( 1, Math.min( 4, Math.trunc( Number( options.cascades ) || 4 ) ) );
		this.resolution = Math.max( 256, Math.min( 4096, Math.trunc( Number( options.resolution ) || 2048 ) ) );
		this.lambda = Math.max( 0, Math.min( 1, Number( options.lambda ?? 0.75 ) ) );
		this.maxDistance = Math.max( 1, Number( options.maxDistance ?? 250 ) );
		this.bias = Number( options.bias ?? 0.0005 );
		this.normalBias = Number( options.normalBias ?? 0.02 );
		this.cascadeMatrices = new Float32Array( this.cascades * 16 );
		this.cascadeSplits = new Float32Array( 4 );
		this.shadowTexture = null;
		this.paramsBuffer = null;
		this.srvIndex = 0;
		this.paramsSrvIndex = 0;
		this._device = null;
		this._renderer = null;
		this._pipeline = null;
		this._vs = null;
		this._ps = null;
		this._drawRing = null;
		this._drawRingCap = 0;
		this._drawFloats = null;
		this._drawUints = null;
		this._paramsData = new Float32Array( 80 );
		this._registered = false;

	}

	/**
	 * Attaches this pass ahead of OpaqueForwardPass in the renderer's RenderGraph.
	 * @param {import('../../src/renderer/NativeRenderer.mjs').NativeRenderer} renderer - Active NativeRenderer.
	 * @param {Record<string, any>} [options] - Optional RenderGraph insertion target.
	 * @returns {this} This pass instance.
	 */
	attach( renderer, options = {} ) {

		this._renderer = renderer;
		if ( ! this._registered && renderer?.renderGraph ) {

			const before = options.before || 'OpaqueForwardPass';
			const declaration = { id: this.id, name: this.name, pass: this, dependencies: this.dependencies };
			try {

				renderer.renderGraph.insertPassBefore( before, declaration );

			} catch {

				renderer.renderGraph.addPass( declaration );

			}

			this._registered = true;

		}

		return this;

	}

	/**
	 * Compiles depth-only shadow shaders and allocates the CSM Texture2DArray and params buffer.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('../../src/renderer/NativeRenderer.mjs').NativeRenderer | null} [renderer=null] - Active renderer.
	 * @returns {Promise<this>} Compiled pass instance.
	 */
	async compile( device, renderer = null ) {

		if ( this._pipeline && this._device === device ) return this;
		this._device = device;
		if ( renderer ) this._renderer = renderer;
		this._vs = device.createShaderModule( { source: SHADOW_DEPTH_VS, stage: 'vertex', entryPoint: 'VSMain', target: 'vs_6_6' } );
		this._ps = device.createShaderModule( { source: SHADOW_DEPTH_PS, stage: 'fragment', entryPoint: 'PSMain', target: 'ps_6_6' } );
		await waitShaderDiagnostic( device, this._vs, `${this.name} vertex` );
		await waitShaderDiagnostic( device, this._ps, `${this.name} fragment` );
		this._pipeline = device.createGraphicsPipeline( {
			vertexShader: this._vs, fragmentShader: this._ps,
			inputStreams: [ { semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT3, inputSlot: 0, alignedByteOffset: 0, stride: 12, stepRate: 0 } ],
			cullMode: CullMode.BACK, depthTest: 1, depthWrite: 1,
			depthFunc: depthCompareOf( this._renderer ), blendMode: BlendMode.OPAQUE,
			colorFormatCount: 0, colorFormats: [],
			depthFormat: GpuTextureFormat.D32_FLOAT,
		} );
		if ( ! this._pipeline?.handle ) throw new Error( `${this.name} pipeline creation failed` );
		this.shadowTexture = device.createTexture( {
			width: this.resolution, height: this.resolution, arrayLayers: this.cascades,
			format: GpuTextureFormat.D32_FLOAT,
			usage: TextureUsage.DEPTH_STENCIL | TextureUsage.SAMPLED,
			bindless: true, label: `${this.name} CSM DepthArray`,
		} );
		this.paramsBuffer = device.createBuffer( {
			sizeBytes: this._paramsData.byteLength,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			bindless: true, label: `${this.name} CSM Params`,
		} );
		this.srvIndex = device.getDescriptorIndex( this.shadowTexture, 'srv' );
		this.paramsSrvIndex = device.getDescriptorIndex( this.paramsBuffer, 'srv' );
		await waitNextFrame( device );
		return this;

	}

	_ensureDrawRing( count ) {

		const needed = Math.max( 64, count );
		if ( this._drawRing && this._drawRingCap >= needed ) return;
		if ( this._drawRing ) this._device.destroy( this._drawRing );
		let cap = Math.max( 64, this._drawRingCap || 64 );
		while ( cap < needed ) cap *= 2;
		this._drawRing = this._device.createBuffer( {
			sizeBytes: cap * 256, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			label: `${this.name} Draw Ring`,
		} );
		this._drawRingCap = cap;
		this._drawFloats = new Float32Array( cap * 64 );
		this._drawUints = new Uint32Array( this._drawFloats.buffer );

	}

	_resolveLight( scene ) {

		if ( this.light?.isDirectionalLight ) return this.light;
		let found = null;
		scene?.traverseVisible?.( ( obj ) => {

			if ( ! found && obj.isDirectionalLight === true && obj.castShadow !== false ) found = obj;

		} );
		return found;

	}

	/**
	 * Records all cascade depth passes and publishes shadow map descriptors to context.renderState.shadowMap.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - Frame context.
	 * @returns {this} This pass instance.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled || ! this._pipeline?.handle ) return this;
		const renderer = context.renderer || this._renderer;
		const scene = context.scene;
		const camera = context.camera;
		if ( ! renderer || ! scene || ! camera ) return this;
		const light = this._resolveLight( scene );
		if ( ! light ) return this;

		light.updateWorldMatrix?.( true, false );
		light.target?.updateWorldMatrix?.( true, false );
		light.getWorldPosition?.( _lightPos );
		light.target?.getWorldPosition?.( _lightTarget ) ?? _lightTarget.set( 0, 0, 0 );
		_lightDir.subVectors( _lightPos, _lightTarget ).normalize();

		const near = Math.max( 0.01, Number( camera.near ) || 0.1 );
		const far = Math.min( Number( camera.far ) || this.maxDistance, this.maxDistance );
		const splits = computeCascadeSplits( near, far, this.cascades, this.lambda );
		this.cascadeSplits.set( splits );

		const reversedZ = isReversedZ( renderer );
		const tmpMat = new Matrix4();
		let prevSplit = near;
		for ( let c = 0; c < this.cascades; c ++ ) {

			buildCascadeMatrix( camera, _lightDir, prevSplit, splits[ c ], this.resolution, reversedZ, tmpMat );
			this.cascadeMatrices.set( tmpMat.elements, c * 16 );
			prevSplit = splits[ c ];

		}

		const casters = [];
		scene.traverseVisible( ( obj ) => {

			if ( obj.castShadow === false || ! isForwardObject( obj ) || ! materialsAreVisible( obj.material ) ) return;
			if ( obj.geometry?.isBufferGeometry ) casters.push( obj );

		} );

		const totalDraws = casters.length * this.cascades;
		if ( totalDraws > 0 ) {

			this._ensureDrawRing( totalDraws );
			let drawIdx = 0;
			const drawMeta = [];
			for ( let c = 0; c < this.cascades; c ++ ) {

				const vpSlice = this.cascadeMatrices.subarray( c * 16, c * 16 + 16 );
				for ( const obj of casters ) {

					const geo = renderer.cache.getGeometry( obj );
					const pos = geo?.attributes?.get( 'position' );
					if ( ! pos || ! geo.index ) continue;
					const off = drawIdx * 64;
					this._drawFloats.set( obj.matrixWorld.elements, off );
					this._drawFloats.set( vpSlice, off + 16 );
					this._drawUints[ off + 32 ] = geo.instanceMatrix ? renderer.cache.getDescriptorIndex( geo.instanceMatrix, 'srv' ) : 0;
					const instCount = obj.isInstancedMesh
						? Math.max( 0, Math.min( obj.count ?? 0, obj.geometry?.instanceCount ?? Infinity ) )
						: ( obj.geometry?.isInstancedBufferGeometry ? Math.max( 0, obj.geometry.instanceCount ?? 0 ) : 1 );
					drawMeta.push( { cascade: c, offset: drawIdx * 256, pos, index: geo.index, instCount } );
					drawIdx ++;

				}

			}

			if ( drawIdx > 0 ) {

				this._device.writeBuffer( this._drawRing, 0, new Uint8Array( this._drawFloats.buffer, 0, drawIdx * 256 ) );
				const dClear = depthClearOf( renderer );
				for ( let c = 0; c < this.cascades; c ++ ) {

					encoder.beginRenderPass( {
						colors: [],
						depth: { texture: this.shadowTexture, loadOp: 'clear', clear: dClear, arrayLayer: c },
					} );
					encoder.setViewportScissor( {
						x: 0, y: 0, width: this.resolution, height: this.resolution,
						scissorLeft: 0, scissorTop: 0, scissorRight: this.resolution, scissorBottom: this.resolution,
					} );
					for ( const d of drawMeta ) {

						if ( d.cascade !== c || d.instCount <= 0 ) continue;
						encoder.drawIndexed( {
							pipeline: this._pipeline,
							vertexBuffers: [ { buffer: d.pos.resource, offset: d.pos.offset, stride: d.pos.stride } ],
							indexBuffer: d.index.resource, indexFormat: d.index.format,
							indexCount: d.index.count, indexOffsetBytes: d.index.offset || 0,
							instanceCount: d.instCount,
							cbvHandles: [ this._drawRing ], cbvOffsets: [ d.offset, 0, 0, 0, 0, 0, 0, 0 ],
						} );

					}

					encoder.endRenderPass();

				}

			}

		}

		encoder.barrier?.( [ {
			kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.TEXTURE,
			resource: this.shadowTexture, stateAfter: ResourceState.SHADER_READ_ALL,
		} ] );

		this._paramsData.fill( 0 );
		this._paramsData.set( this.cascadeMatrices, 0 );
		this._paramsData.set( this.cascadeSplits, 64 );
		this._paramsData[ 68 ] = this.cascades;
		this._paramsData[ 69 ] = this.resolution;
		this._paramsData[ 70 ] = this.bias;
		this._paramsData[ 71 ] = this.normalBias;
		this._device.writeBuffer( this.paramsBuffer, 0, this._paramsData );

		if ( context.renderState ) {

			context.renderState.shadowMap = {
				texture: this.shadowTexture,
				srvIndex: this.srvIndex,
				paramsBuffer: this.paramsBuffer,
				paramsSrvIndex: this.paramsSrvIndex,
				cascadeCount: this.cascades,
				cascadeMatrices: this.cascadeMatrices,
				cascadeSplits: this.cascadeSplits,
				resolution: this.resolution,
				bias: this.bias,
				normalBias: this.normalBias,
			};

		}

		return this;

	}

	/** Releases all GPU resources owned by this shadow pass. */
	dispose() {

		for ( const res of [ this.shadowTexture, this.paramsBuffer, this._drawRing, this._pipeline, this._vs, this._ps ] ) {

			if ( res?.handle ) this._device?.destroy?.( res );

		}

		this.shadowTexture = this.paramsBuffer = this._drawRing = this._pipeline = this._vs = this._ps = null;

	}

}

/**
 * Atomic SM 6.6 HLSL helper for sampling the CSM Texture2DArray and params buffer
 * published to `context.renderState.shadowMap` using unified `space4` comparison samplers.
 * @type {string}
 */
export const SHADOW_MAP_CSM_HLSL = `
SamplerComparisonState CasimirCsmCmpGreater : register( s7, space4 );
SamplerComparisonState CasimirCsmCmpLessEqual : register( s4, space4 );

float CasimirSampleShadowMapCSM( uint shadowSrv, uint paramsSrv, float3 worldPos, float3 worldNormal, float viewDepth, bool reversedZ ) {
	if ( shadowSrv == 0u || paramsSrv == 0u ) return 1.0f;
	ByteAddressBuffer params = ResourceDescriptorHeap[ NonUniformResourceIndex( paramsSrv ) ];
	uint cascades = asuint( asfloat( params.Load( 68u * 4u ) ) );
	float cascadeCountF = asfloat( params.Load( 68u * 4u ) );
	uint count = min( 4u, max( 1u, uint( cascadeCountF ) ) );
	float bias = asfloat( params.Load( 70u * 4u ) );
	float normalBias = asfloat( params.Load( 71u * 4u ) );
	float4 splits = asfloat( params.Load4( 64u * 4u ) );
	uint c = count - 1u;
	if ( viewDepth <= splits.x ) c = 0u;
	else if ( count > 1u && viewDepth <= splits.y ) c = 1u;
	else if ( count > 2u && viewDepth <= splits.z ) c = 2u;
	uint matOff = c * 64u;
	float4 c0 = asfloat( params.Load4( matOff + 0u ) );
	float4 c1 = asfloat( params.Load4( matOff + 16u ) );
	float4 c2 = asfloat( params.Load4( matOff + 32u ) );
	float4 c3 = asfloat( params.Load4( matOff + 48u ) );
	float3 p = worldPos + worldNormal * normalBias;
	float4 clip = c0 * p.x + c1 * p.y + c2 * p.z + c3;
	float3 ndc = clip.xyz / max( abs( clip.w ), 1e-6f );
	float2 uv = float2( ndc.x * 0.5f + 0.5f, 0.5f - ndc.y * 0.5f );
	if ( any( uv < 0.0f ) || any( uv > 1.0f ) || ndc.z < 0.0f || ndc.z > 1.0f ) return 1.0f;
	Texture2DArray<float> shadowMap = ResourceDescriptorHeap[ NonUniformResourceIndex( shadowSrv ) ];
	float cmpZ = reversedZ ? saturate( ndc.z + bias ) : saturate( ndc.z - bias );
	return reversedZ
		? shadowMap.SampleCmpLevelZero( CasimirCsmCmpGreater, float3( uv, float( c ) ), cmpZ )
		: shadowMap.SampleCmpLevelZero( CasimirCsmCmpLessEqual, float3( uv, float( c ) ), cmpZ );
}
`;
