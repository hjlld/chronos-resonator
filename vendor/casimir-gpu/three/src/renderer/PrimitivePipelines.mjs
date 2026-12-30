import { BlendMode, BufferUsage, CullMode, GpuTextureFormat, VertexFormat } from '@casimir-gpu/gpu';
import { depthCompareOf, remapProjectionToD3D12 } from '../internal/renderer/DepthConvention.mjs';
import { waitShaderDiagnostic } from './UniformPacker.mjs';

const VERTEX = `
cbuffer DrawUniforms : register(b0) {
		float4x4 model;
		float4x4 viewProj;
		float4 baseColor;
		float4 materialParams;
};
struct VertexInput {
		float3 position : POSITION;
		#if defined(PRIMITIVE_COLOR_FLOAT3)
		float3 color : COLOR0;
		#else
		float4 color : COLOR0;
		#endif
};
struct VertexOutput {
		float4 position : SV_POSITION;
		float4 color : COLOR0;
};
VertexOutput VSMain(VertexInput input) {
		VertexOutput output;
		output.position = mul(viewProj, mul(model, float4(input.position, 1.0f)));
		#if defined(PRIMITIVE_COLOR)
		#if defined(PRIMITIVE_COLOR_FLOAT3)
		float4 color = float4(input.color, 1.0f);
		#else
		float4 color = input.color;
		#endif
		output.color = baseColor * color;
		#else
		output.color = baseColor;
		#endif
		return output;
}`;

const PIXEL = `
struct VertexOutput {
		float4 position : SV_POSITION;
		float4 color : COLOR0;
};
float4 PSMain(VertexOutput input) : SV_TARGET {
		clip(input.color.a - 0.0001f);
		return input.color;
}`;

const SPRITE_VERTEX = `
cbuffer DrawUniforms : register(b0) {
		float4x4 model;
		float4x4 viewProj;
		float4 baseColor;
		float4 materialParams;
		float4 cameraRight;
		float4 cameraUp;
		uint baseMapIndex;
};
struct VertexInput {
		float3 position : POSITION;
		float2 uv : TEXCOORD0;
};
struct VertexOutput {
		float4 position : SV_POSITION;
		float2 uv : TEXCOORD0;
		float4 color : COLOR0;
};
VertexOutput VSMain(VertexInput input) {
		VertexOutput output;
		float2 p = input.position.xy;
		float rotation = materialParams.x;
		float s = sin(rotation), c = cos(rotation);
		p = float2(p.x * c - p.y * s, p.x * s + p.y * c);
		float3 center = mul(model, float4(0.0f, 0.0f, 0.0f, 1.0f)).xyz;
		float sx = length(mul(model, float4(1.0f, 0.0f, 0.0f, 0.0f)).xyz);
		float sy = length(mul(model, float4(0.0f, 1.0f, 0.0f, 0.0f)).xyz);
		float3 world = center + cameraRight.xyz * p.x * sx + cameraUp.xyz * p.y * sy;
		output.position = mul(viewProj, float4(world, 1.0f));
		output.uv = input.uv;
		output.color = baseColor;
		return output;
}`;

const SPRITE_PIXEL = `
cbuffer DrawUniforms : register(b0) {
		float4x4 model;
		float4x4 viewProj;
		float4 baseColor;
		float4 materialParams;
		float4 cameraRight;
		float4 cameraUp;
		uint baseMapIndex;
};
struct VertexOutput {
		float4 position : SV_POSITION;
		float2 uv : TEXCOORD0;
		float4 color : COLOR0;
};
float4 PSMain(VertexOutput input) : SV_TARGET {
		float4 color = input.color;
		if (baseMapIndex != 0u) {
		Texture2D<float4> map = ResourceDescriptorHeap[NonUniformResourceIndex(baseMapIndex)];
		uint width = 1u, height = 1u; map.GetDimensions(width, height);
		uint2 pixel = min(uint2(saturate(input.uv) * float2(width, height)), uint2(width - 1u, height - 1u));
		color *= map.Load(int3(pixel, 0));
		}
		return color;
}`;

async function settlePipeline( device ) {

	device.pumpFrame?.();
	await new Promise( ( resolve ) => requestAnimationFrame( () => resolve() ) );
	device.pumpFrame?.();

}

function variantOf( record ) {

	const position = record.attributes.get( 'position' ); const color = record.attributes.get( 'color' );
	if ( position?.itemSize !== 3 ) throw new Error( 'Native line and point pipelines require float3 positions' );
	const streams = [ { semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT3, inputSlot: 0,
		alignedByteOffset: 0, stride: position.stride, stepRate: 0, attributeName: 'position' } ];
	const result = { streams, color: false, colorFloat3: false };
	if ( color && ( color.itemSize === 3 || color.itemSize === 4 ) ) {

		result.color = true; result.colorFloat3 = color.itemSize === 3;
		streams.push( { semanticName: 'COLOR', semanticIndex: 0,
			format: color.itemSize === 3 ? VertexFormat.FLOAT3 : VertexFormat.FLOAT4,
			inputSlot: 1, alignedByteOffset: 0, stride: color.stride, stepRate: 0, attributeName: 'color' } );

	}

	result.key = `${result.color ? result.colorFloat3 ? 3 : 4 : 0}`;
	return result;

}

/** HLSL pipelines for D3D12 line-list, line-strip, and point-list primitives. */
export class PrimitivePipelines {

	/** Creates a primitive pipeline cache for one native device. */
	constructor( device, renderer = null ) {

		this.device = device; this.renderer = renderer; this._fragment = null; this._variants = new Map();
		this._spritePipelines = null; this._disposed = false;

	}
	async _shader( source, stage, label ) {

		const shader = this.device.createShaderModule( { source, stage, entryPoint: stage === 'vertex' ? 'VSMain' : 'PSMain',
			target: stage === 'vertex' ? 'vs_6_6' : 'ps_6_6' } );
		await waitShaderDiagnostic( this.device, shader, label ); return shader;

	}
	async _variant( descriptor ) {

		const key = descriptor.key; if ( this._variants.has( key ) ) return this._variants.get( key );
		const defines = `${descriptor.color ? '#define PRIMITIVE_COLOR 1\n' : ''}` +
			`${descriptor.colorFloat3 ? '#define PRIMITIVE_COLOR_FLOAT3 1\n' : ''}`;
		const vertex = await this._shader( defines + VERTEX, 'vertex', 'Primitive vertex' );
		const pipelines = {};
		for ( const topology of [ 'triangle-list' ] ) {

			for ( const blend of [ BlendMode.OPAQUE, BlendMode.ALPHA ] ) {

				const errorBefore = Number( this.device.getLastError?.().seq ?? 0 );
				const pipeline = this.device.createGraphicsPipeline( { vertexShader: vertex, fragmentShader: this._fragment,
					inputStreams: descriptor.streams.map( ( { attributeName: _attributeName, ...stream } ) => stream ),
					colorFormat: GpuTextureFormat.RGBA16_FLOAT, depthFormat: GpuTextureFormat.D32_FLOAT,
					depthTest: 1, depthWrite: blend === BlendMode.OPAQUE ? 1 : 0, depthFunc: depthCompareOf( this.renderer ),
					cullMode: CullMode.FRONT, blendMode: blend } );
				await settlePipeline( this.device );
				const lastError = this.device.getLastError?.();
				if ( ! pipeline?.handle || Number( lastError?.seq ?? 0 ) > errorBefore ) {

					throw new Error( `Primitive pipeline creation failed: ${topology} (${blend}): ${lastError?.message || ''}` );

				}

				pipelines[ `${topology}:${blend === BlendMode.ALPHA ? 'alpha' : 'opaque'}` ] = pipeline;

			}

		}

		const result = { ...descriptor, vertex, pipelines }; this._variants.set( key, result ); return result;

	}
	/** Compiles the shared fragment stage. */
	async compile() {

		if ( this._fragment ) return; this._fragment = await this._shader( PIXEL, 'fragment', 'Primitive fragment' );

	}
	/** Compiles the optional camera-facing sprite stages and PSOs. */
	async compileSprite() {

		if ( this._spritePipelines ) return; await this.compile();
		const vertex = await this._shader( SPRITE_VERTEX, 'vertex', 'Sprite vertex' );
		const fragment = await this._shader( SPRITE_PIXEL, 'fragment', 'Sprite fragment' );
		this._spritePipelines = {};
		for ( const blend of [ BlendMode.OPAQUE, BlendMode.ALPHA ] ) {

			const errorBefore = Number( this.device.getLastError?.().seq ?? 0 );
			const pipeline = this.device.createGraphicsPipeline( { vertexShader: vertex, fragmentShader: fragment,
				inputStreams: [ { semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT3, inputSlot: 0,
					alignedByteOffset: 0, stride: 12, stepRate: 0 },
				{ semanticName: 'TEXCOORD', semanticIndex: 0, format: VertexFormat.FLOAT2, inputSlot: 1,
					alignedByteOffset: 0, stride: 8, stepRate: 0 } ],
				topology: 'triangle-list', colorFormat: GpuTextureFormat.RGBA16_FLOAT, depthFormat: GpuTextureFormat.D32_FLOAT,
				depthTest: 1, depthWrite: blend === BlendMode.OPAQUE ? 1 : 0, depthFunc: depthCompareOf( this.renderer ),
				cullMode: CullMode.FRONT, blendMode: blend } );
			await settlePipeline( this.device );
			if ( ! pipeline?.handle || Number( this.device.getLastError?.().seq ?? 0 ) > errorBefore ) throw new Error( 'Sprite pipeline creation failed' );
			this._spritePipelines[ blend === BlendMode.ALPHA ? 'alpha' : 'opaque' ] = pipeline;

		}

		this._spriteVertex = vertex; this._spriteFragment = fragment;

	}
	/** Prepares one geometry variant. */
	async prepare( record ) {

		await this.compile(); return this._variant( variantOf( record ) );

	}
	/** Packs model, projection, color, and opacity for one primitive draw. */
	pack( variant, values ) {

		const bytes = new Uint8Array( 256 ), view = new DataView( bytes.buffer );
		for ( let index = 0; index < 16; index ++ ) {

			view.setFloat32( index * 4, values.model[ index ], true );
			view.setFloat32( 64 + index * 4, values.viewProj[ index ], true );

		}

		for ( let index = 0; index < 4; index ++ ) {

			view.setFloat32( 128 + index * 4, values.baseColor[ index ], true );
			view.setFloat32( 144 + index * 4, values.materialParams[ index ], true );

		}

		return bytes;

	}
	/** Releases every pipeline and shader owned by this cache. */
	dispose() {

		if ( this._disposed ) return; this._disposed = true;
		for ( const variant of this._variants.values() ) {

			for ( const pipeline of Object.values( variant.pipelines ) ) this.device.destroy( pipeline );
			this.device.destroy( variant.vertex );

		}

		if ( this._fragment ) this.device.destroy( this._fragment );
		for ( const pipeline of Object.values( this._spritePipelines || {} ) ) this.device.destroy( pipeline );
		if ( this._spriteVertex ) this.device.destroy( this._spriteVertex );
		if ( this._spriteFragment ) this.device.destroy( this._spriteFragment );
		this._variants.clear(); this._fragment = null;

	}

}

export { variantOf as primitiveVariant };

/** Converts a Three camera to the D3D12 [0,1] clip-space view-projection matrix. */
export function primitiveViewProjection( camera, reversedZ = true ) {

	camera.updateMatrixWorld();
	const projection = remapProjectionToD3D12( camera.projectionMatrix.clone(), reversedZ );
	return projection.multiply( camera.matrixWorldInverse ).elements;

}

/** Creates or updates one primitive draw's model and color constants. */
export function preparePrimitiveDraw( renderer, object, material, frame, geometry ) {

	const variant = variantOf( geometry ), blend = material.transparent ? 'alpha' : 'opaque';
	const topology = 'triangle-list';
	const compiled = renderer.primitivePipelines._variants.get( variant.key );
	const pipeline = compiled?.pipelines[ `${topology}:${blend}` ];
	if ( ! pipeline ) throw new Error( 'Primitive pipeline is not ready; await renderer.ready(scene)' );
	const base = material.color ?? { r: 1, g: 1, b: 1 };
	const bytes = renderer.primitivePipelines.pack( variant, {
		model: object.matrixWorld.elements, viewProj: primitiveViewProjection( frame.camera, renderer.reversedDepthBuffer !== false ),
		baseColor: [ base.r, base.g, base.b, material.opacity ?? 1 ], materialParams: [ 0, 0, 0, 0 ],
	} );
	let entry = renderer._uniforms.get( object )?.get( material );
	if ( ! entry || entry.bytes < bytes.byteLength ) {

		if ( entry?.buffer ) {

			renderer.device.destroy( entry.buffer ); renderer._uniformEntries.delete( entry.buffer );

		}

		entry = { buffer: renderer.device.createBuffer( { sizeBytes: bytes.byteLength,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: `${material.type} primitive uniforms` } ),
		bytes: bytes.byteLength };
		if ( ! renderer._uniforms.has( object ) ) renderer._uniforms.set( object, new Map() );
		renderer._uniforms.get( object ).set( material, entry ); renderer._uniformEntries.add( entry.buffer );

	}

	if ( ! renderer.device.writeBuffer( entry.buffer, 0, bytes ) ) throw new Error( 'NativeRenderer primitive uniform upload failed' );
	return { pipeline, cbvHandles: [ entry.buffer ], vertexInputs: variant.streams };

}

/** Prepares the camera-facing sprite pipeline and its reflected constants. */
export function prepareSpriteDraw( renderer, object, material, frame ) {

	const pipeline = renderer.primitivePipelines._spritePipelines?.[ material.transparent ? 'alpha' : 'opaque' ];
	if ( ! pipeline ) throw new Error( 'Sprite pipeline is not ready; await renderer.ready(scene)' );
	const camera = frame.camera; camera.updateMatrixWorld();
	const right = camera.matrixWorld.elements, base = material.color ?? { r: 1, g: 1, b: 1 };
	const mapIndex = material.map ? renderer._textureIndex( material.map ) : 0;
	const values = { model: object.matrixWorld.elements, viewProj: primitiveViewProjection( camera, renderer.reversedDepthBuffer !== false ),
		baseColor: [ base.r, base.g, base.b, material.opacity ?? 1 ], materialParams: [ material.rotation ?? 0, 0, 0, 0 ],
		cameraRight: [ right[ 0 ], right[ 1 ], right[ 2 ], 0 ], cameraUp: [ right[ 4 ], right[ 5 ], right[ 6 ], 0 ],
		baseMapIndex: mapIndex };
	const bytes = new Uint8Array( 256 ), view = new DataView( bytes.buffer );
	for ( let index = 0; index < 16; index ++ ) {

		view.setFloat32( index * 4, values.model[ index ], true );
		view.setFloat32( 64 + index * 4, values.viewProj[ index ], true );

	}

	for ( let index = 0; index < 4; index ++ ) {

		view.setFloat32( 128 + index * 4, values.baseColor[ index ], true );
		view.setFloat32( 144 + index * 4, values.materialParams[ index ], true );
		view.setFloat32( 160 + index * 4, values.cameraRight[ index ], true );
		view.setFloat32( 176 + index * 4, values.cameraUp[ index ], true );

	}

	view.setUint32( 192, values.baseMapIndex, true );
	let entry = renderer._uniforms.get( object )?.get( material );
	if ( ! entry || entry.bytes < bytes.byteLength ) {

		if ( entry?.buffer ) {

			renderer.device.destroy( entry.buffer ); renderer._uniformEntries.delete( entry.buffer );

		}

		entry = { buffer: renderer.device.createBuffer( { sizeBytes: bytes.byteLength,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'Sprite uniforms' } ), bytes: bytes.byteLength };
		if ( ! renderer._uniforms.has( object ) ) renderer._uniforms.set( object, new Map() );
		renderer._uniforms.get( object ).set( material, entry ); renderer._uniformEntries.add( entry.buffer );

	}

	if ( ! renderer.device.writeBuffer( entry.buffer, 0, bytes ) ) throw new Error( 'Sprite uniform upload failed' );
	return { pipeline, cbvHandles: [ entry.buffer ], vertexInputs: [ { semanticName: 'POSITION', attributeName: 'position' },
		{ semanticName: 'TEXCOORD', attributeName: 'uv' } ] };

}

/** Compiles unique primitive and sprite pipeline variants for a scene. */
export async function preparePrimitivePipelines( renderer, records ) {

	const prepared = new Set();
	if ( records.includes( null ) ) await renderer.primitivePipelines.compileSprite();
	for ( const record of records ) {

		if ( ! record ) continue;
		const key = variantOf( record ).key;
		if ( prepared.has( key ) ) continue;
		prepared.add( key ); await renderer.primitivePipelines.prepare( record );

	}

}
