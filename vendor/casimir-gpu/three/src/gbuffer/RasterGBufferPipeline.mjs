import {
	BlendMode, BufferUsage, CullMode, GpuTextureFormat,
} from '@casimir-gpu/gpu';
import { depthClearOf, depthCompareOf } from '../internal/renderer/DepthConvention.mjs';
import { builtinCullMode, builtinVariant } from '../renderer/BuiltinPipelines.mjs';
import { waitNextFrame, waitShaderDiagnostic } from '../renderer/UniformPacker.mjs';

const STRIDE = 512;
const STRIDE_WORDS = STRIDE / 4;
const VERTEX = `
cbuffer RasterUniforms : register(b0) {
	float4x4 model; float4x4 previousModel;
	float4x4 viewProj; float4x4 previousViewProj;
	float4 baseColor; float4 materialParams; uint4 resourceParams;
	float4x4 unjitteredViewProj; float4x4 previousUnjitteredViewProj;
};
struct Input {
	#if defined(RASTER_POSITION_FLOAT4)
	float4 position : POSITION;
	#else
	float3 position : POSITION;
	#endif
	#if defined(RASTER_HAS_NORMAL)
	float3 normal : NORMAL;
	#endif
};
struct Output {
	float4 position : SV_POSITION;
	float3 worldNormal : NORMAL0;
	float2 motion : TEXCOORD0;
	float4 baseColor : COLOR0;
	float4 material : TEXCOORD1;
};
Output VSMain(Input input, uint instanceId : SV_InstanceID) {
	#if defined(RASTER_POSITION_FLOAT4)
	float4 local = input.position;
	#else
	float4 local = float4(input.position, 1.0f);
	#endif
	float3 localNormal = float3(0.0f, 0.0f, 1.0f);
	#if defined(RASTER_HAS_NORMAL)
	localNormal = input.normal;
	#endif
	float4x4 world = model;
	float4x4 previousWorld = previousModel;
	if (resourceParams.x != 0u) {
		StructuredBuffer<float4x4> instances =
			ResourceDescriptorHeap[NonUniformResourceIndex(resourceParams.x)];
		float4x4 instance = instances[instanceId];
		world = mul(instance, world);
		previousWorld = mul(instance, previousWorld);
		if (resourceParams.y != 0u) {
			StructuredBuffer<float4x4> previousInstances =
				ResourceDescriptorHeap[NonUniformResourceIndex(resourceParams.y)];
			previousWorld = previousInstances[resourceParams.z + instanceId];
		}
	}
	float4 worldPosition = mul(world, local);
	float4 clip = mul(viewProj, worldPosition);
	float4 stableClip = mul(unjitteredViewProj, worldPosition);
	float4 previousStableClip = mul(previousUnjitteredViewProj, mul(previousWorld, local));
	float2 currentUv = stableClip.xy / max(stableClip.w, 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
	float2 previousUv = previousStableClip.xy / max(previousStableClip.w, 1.0e-6f) * float2(0.5f, -0.5f) + 0.5f;
	Output output;
	output.position = clip;
	output.worldNormal = normalize(mul((float3x3)world, localNormal));
	output.motion = previousUv - currentUv;
	output.baseColor = baseColor;
	output.material = materialParams;
	return output;
}`;
const FRAGMENT = `
struct Input {
	float4 position : SV_POSITION;
	float3 worldNormal : NORMAL0;
	float2 motion : TEXCOORD0;
	float4 baseColor : COLOR0;
	float4 material : TEXCOORD1;
};
struct Output {
	float4 normalRoughness : SV_TARGET0;
	float4 albedoMetallic : SV_TARGET1;
	float2 motion : SV_TARGET2;
	float depth : SV_TARGET3;
};
Output PSMain(Input input) {
	float3 normal = normalize(input.worldNormal);
	if (dot(normal, input.worldNormal) < 0.0f) normal = -normal;
	Output output;
	output.normalRoughness = float4(normal * 0.5f + 0.5f, input.material.x);
	output.albedoMetallic = float4(input.baseColor.rgb, input.material.y);
	output.motion = input.motion;
	output.depth = saturate(input.position.z);
	return output;
}`;

function firstMaterial( object ) {

	return Array.isArray( object.material ) ? object.material.find( ( entry ) => entry?.visible !== false ) : object.material;

}

function supported( object ) {

	const material = firstMaterial( object );
	return object?.isMesh === true && object.isMeshletMesh !== true && object.isSkinnedMesh !== true &&
		material && ( material.isMeshBasicMaterial === true || material.isMeshStandardMaterial === true ||
			material.isMeshPhongMaterial === true ) && Number( material.alphaTest ) <= 0;

}

/** Fixed-function multi-RTV G-buffer path for raster-only scenes. */
export class RasterGBufferPipeline {

	constructor( device, renderer ) {

		this.device = device;
		this.renderer = renderer;
		this.compiled = false;
		this.active = false;
		this._variants = new Map();
		this._pipelineCache = new Map();
		this._previousModels = new WeakMap();
		this._previousInstances = new Map();
		this._previousViewProj = null;
		this._previousUnjitteredViewProj = null;
		this._currentViewProj = new Float32Array( 16 );
		this._ring = null;
		this._ringCapacity = 0;
		this._floatView = null;
		this._uintView = null;
		this._drawOffsets = new WeakMap();
		this._world = new Float32Array( 16 );
		this.device._rasterGBuffer = this;

	}

	_variant( object ) {

		let variant = this._variants.get( object );
		if ( ! variant ) {

			variant = builtinVariant( this.renderer.cache.getGeometry( object ) );
			this._variants.set( object, variant );

		}

		return variant;

	}

	async compile( scene ) {

		if ( this.compiled ) return;
		const variants = new Map();
		scene?.traverseVisible?.( ( object ) => {

			if ( supported( object ) ) {

				const variant = this._variant( object );
				variants.set( variant.key, variant );

			}

		} );
		for ( const variant of variants.values() ) await this._compileVariant( variant );
		this.compiled = true;

	}

	async _compileVariant( variant ) {

		const defines = `${variant.positionFloat4 ? '#define RASTER_POSITION_FLOAT4 1\n' : ''}` +
			`${variant.flags & 2 ? '#define RASTER_HAS_NORMAL 1\n' : ''}`;
		const vertex = this.device.createShaderModule( {
			source: defines + VERTEX, stage: 'vertex', entryPoint: 'VSMain', target: 'vs_6_6',
		} );
		const fragment = this.device.createShaderModule( {
			source: FRAGMENT, stage: 'fragment', entryPoint: 'PSMain', target: 'ps_6_6',
		} );
		await waitShaderDiagnostic( this.device, vertex, 'RasterGBuffer vertex' );
		await waitShaderDiagnostic( this.device, fragment, 'RasterGBuffer fragment' );
		const inputStreams = variant.streams
			.filter( ( stream ) => stream.semanticName === 'POSITION' || stream.semanticName === 'NORMAL' )
			.map( ( stream, inputSlot ) => ( { ...stream, inputSlot } ) );
		for ( const cullMode of [ CullMode.BACK, CullMode.FRONT, CullMode.NONE ] ) {

			const pipeline = this.device.createGraphicsPipeline( {
				vertexShader: vertex, fragmentShader: fragment, inputStreams, cullMode,
				depthTest: 1, depthWrite: 1, depthFunc: depthCompareOf( this.renderer ), blendMode: BlendMode.OPAQUE,
				colorFormat: GpuTextureFormat.RGBA16_FLOAT,
				colorFormats: [ GpuTextureFormat.RGBA16_FLOAT, GpuTextureFormat.RGBA16_FLOAT,
					GpuTextureFormat.RG16_FLOAT, GpuTextureFormat.R32_FLOAT ],
				depthFormat: GpuTextureFormat.D32_FLOAT,
			} );
			if ( ! pipeline?.handle ) throw new Error( 'RasterGBufferPipeline creation failed' );
			this._pipelineCache.set( `${variant.key}:${cullMode}`, pipeline );

		}

		await waitNextFrame( this.device );
		this._variants.set( variant.key, { variant, vertex, fragment, inputStreams } );

	}

	_ensureRing( count ) {

		if ( this._ringCapacity >= count ) return;
		let capacity = Math.max( 64, this._ringCapacity || 0 );
		while ( capacity < count ) capacity *= 2;
		if ( this._ring ) this.device.destroy( this._ring );
		this._ring = this.device.createBuffer( { sizeBytes: capacity * STRIDE,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'Raster G-buffer uniform ring' } );
		if ( ! this._ring?.handle ) throw new Error( 'RasterGBufferPipeline uniform allocation failed' );
		this._floatView = new Float32Array( capacity * STRIDE_WORDS );
		this._uintView = new Uint32Array( this._floatView.buffer );
		this._ringCapacity = capacity;

	}

	_packPreviousInstances( object, count ) {

		if ( ! object.isInstancedMesh || ! count ) return { index: 0, base: 0 };
		const bytes = count * 16 * 4;
		let cache = this._previousInstances.get( object );
		if ( ! cache || cache.count !== count ) {

			if ( cache?.buffer ) this.device.destroy( cache.buffer );
			const buffer = this.device.createBuffer( { sizeBytes: bytes,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, structureStride: 64,
				bindless: true, label: 'Raster G-buffer previous instances' } );
			if ( ! buffer?.handle ) throw new Error( 'RasterGBufferPipeline previous-instance allocation failed' );
			cache = { count, buffer, previous: new Float32Array( count * 16 ),
				current: new Float32Array( count * 16 ), initialized: false };
			this._previousInstances.set( object, cache );

		}

		const local = object.instanceMatrix?.array, parent = object.matrixWorld.elements;
		for ( let instance = 0; instance < count; instance ++ ) {

			const offset = instance * 16;
			for ( let column = 0; column < 4; column ++ ) for ( let row = 0; row < 4; row ++ ) {

				let value = 0;
				for ( let k = 0; k < 4; k ++ ) {

					value += local[ offset + k * 4 + row ] * parent[ column * 4 + k ];

				}

				cache.current[ offset + column * 4 + row ] = value;

			}

		}

		if ( ! cache.initialized ) {

			cache.previous.set( cache.current );
			cache.initialized = true;

		}

		if ( ! this.device.writeBuffer( cache.buffer, 0, cache.previous ) ) {

			throw new Error( 'RasterGBufferPipeline previous-instance upload failed' );

		}

		cache.previous.set( cache.current );
		return { index: this.device.getDescriptorIndex( cache.buffer, 'srv' ), base: 0 };

	}

	_packObject( object, base, frame ) {

		const material = firstMaterial( object ), floatView = this._floatView, uintView = this._uintView;
		const current = object.matrixWorld.elements;
		let previous = this._previousModels.get( object );
		if ( ! previous ) {

			previous = new Float32Array( current );
			this._previousModels.set( object, previous );

		}

		floatView.set( current, base );
		floatView.set( previous, base + 16 );
		floatView.set( frame.viewProj, base + 32 );
		floatView.set( this._previousViewProj || frame.viewProj, base + 48 );
		floatView.set( frame.unjitteredViewProj, base + 76 );
		floatView.set( this._previousUnjitteredViewProj || frame.unjitteredViewProj, base + 92 );
		const color = material.color || { r: 1, g: 1, b: 1 };
		floatView[ base + 64 ] = color.r; floatView[ base + 65 ] = color.g; floatView[ base + 66 ] = color.b;
		floatView[ base + 67 ] = material.opacity ?? 1;
		floatView[ base + 68 ] = material.roughness ?? 1; floatView[ base + 69 ] = material.metalness ?? 0;
		floatView[ base + 70 ] = material.alphaTest ?? 0;
		const geometry = this.renderer.cache.getGeometry( object );
		uintView[ base + 72 ] = geometry?.instanceMatrix
			? this.renderer.cache.getDescriptorIndex( geometry.instanceMatrix, 'srv' ) : 0;
		const instanceCount = object.isInstancedMesh
			? Math.max( 0, Math.min( object.count ?? 0, object.geometry?.instanceCount ?? Infinity ) ) : 0;
		const previousInstances = this._packPreviousInstances( object, instanceCount );
		uintView[ base + 73 ] = previousInstances.index;
		uintView[ base + 74 ] = previousInstances.base;
		previous.set( current );
		this._drawOffsets.set( object, base * 4 );

	}

	record( encoder, frame ) {

		if ( ! this.compiled ) throw new Error( 'RasterGBufferPipeline is not compiled' );
		const objects = frame.opaqueObjects.filter( supported );
		if ( ! objects.length ) return null;
		this._ensureRing( objects.length );
		for ( let index = 0; index < objects.length; index ++ ) {

			this._packObject( objects[ index ], index * STRIDE_WORDS, frame );

		}

		const byteLength = objects.length * STRIDE;
		if ( ! this.device.writeBuffer( this._ring, 0,
			new Uint8Array( this._floatView.buffer, 0, byteLength ) ) ) {

			throw new Error( 'RasterGBufferPipeline uniform upload failed' );

		}

		const target = this.renderer.gBufferPipeline.ensureTargets();
		const dClear = depthClearOf( this.renderer );
		encoder.beginRenderPass( {
			colors: [
				{ texture: target.normalRoughness, loadOp: 'clear', clear: [ 0.5, 0.5, 1, 1 ] },
				{ texture: target.albedoMetallic, loadOp: 'clear', clear: [ 0, 0, 0, 0 ] },
				{ texture: target.motionVectors, loadOp: 'clear', clear: [ 0, 0, 0, 1 ] },
				{ texture: target.depth, loadOp: 'clear', clear: [ dClear, dClear, dClear, dClear ] },
			],
			depth: { texture: this.renderer._depthTarget, loadOp: 'clear', clear: dClear },
		} );
		encoder.setViewportScissor( { x: 0, y: 0, width: target.width, height: target.height } );
		for ( const object of objects ) {

			const geometry = this.renderer.cache.getGeometry( object ), material = firstMaterial( object );
			const variant = this._variant( object ), cullMode = builtinCullMode( object, material );
			const pipeline = this._pipelineCache.get( `${variant.key}:${cullMode}` );
			if ( ! pipeline || ! geometry.index ) continue;
			const compiledVariant = this._variants.get( variant.key );
			const vertexBuffers = compiledVariant.inputStreams.map( ( stream ) => {

				const view = geometry.attributes.get( stream.attributeName );
				return { buffer: view.resource, offset: view.offset, stride: view.stride };

			} );
			const count = object.isInstancedMesh
				? Math.max( 0, Math.min( object.count ?? 0, object.geometry?.instanceCount ?? Infinity ) ) : 1;
			encoder.drawIndexed( {
				pipeline, vertexBuffers, indexBuffer: geometry.index.resource,
				indexFormat: geometry.index.format, indexCount: geometry.index.count,
				indexOffsetBytes: geometry.index.offset || 0, instanceCount: count,
				cbvHandles: [ this._ring ], cbvOffsets: [ this._drawOffsets.get( object ) || 0 ],
				cbvSizes: [ STRIDE, 0, 0, 0, 0, 0, 0, 0 ],
			} );

		}

		encoder.endRenderPass();
		this._previousViewProj = Float32Array.from( frame.viewProj );
		this._previousUnjitteredViewProj = Float32Array.from( frame.unjitteredViewProj );
		this.active = true;
		return target;

	}

	/** Marks raster G-buffer recording inactive without releasing resident resources. */
	disable() {

		this.active = false;

	}

	dispose() {

		for ( const entry of this._variants.values() ) {

			if ( entry?.vertex ) this.device.destroy( entry.vertex );
			if ( entry?.fragment ) this.device.destroy( entry.fragment );

		}

		for ( const pipeline of this._pipelineCache.values() ) this.device.destroy( pipeline );
		for ( const entry of this._previousInstances.values() ) this.device.destroy( entry.buffer );
		if ( this._ring ) this.device.destroy( this._ring );
		this._ring = null; this.compiled = false;

	}

}

export { supported as isRasterGBufferObject };
