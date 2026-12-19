import {
	BlendMode, BufferUsage, CullMode, GpuTextureFormat,
} from '@casimir-gpu/gpu';
import { waitNextFrame, waitShaderDiagnostic } from '../renderer/UniformPacker.mjs';

const VERTEX = `
struct Output { float4 position : SV_POSITION; float2 uv : TEXCOORD0; };
Output VSMain(uint id : SV_VertexID) {
		float2 corner = float2((id << 1) & 2u, id & 2u);
		Output output;
		output.uv = corner;
		output.position = float4(corner.x * 2.0f - 1.0f, 1.0f - corner.y * 2.0f, 0.0f, 1.0f);
		return output;
}`;
const PIXEL = `
cbuffer BlitParams : register(b0) {
		uint sourceIndex;
		uint sourceWidth;
		uint sourceHeight;
		uint padding;
};
struct Input { float4 position : SV_POSITION; float2 uv : TEXCOORD0; };
float4 PSMain(Input input) : SV_TARGET {
		Texture2D<float4> source =
		ResourceDescriptorHeap[NonUniformResourceIndex(sourceIndex)];
		int2 coordinate = int2(saturate(input.uv) * float2(sourceWidth, sourceHeight));
		return source.Load(int3(coordinate, 0));
}`;

/** Displays a ray-tracing pass output in an inset viewport of a frame target. */
export class RayTracingBlitPass {

	/**
		* Creates a blit pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').RayTracingBlitPass>[0]} tracingPass - Pass that supplies the source texture.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').RayTracingBlitPass>[1]} frameTarget - Destination color target.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').RayTracingBlitPass>[2]} [options] - Identifier, target dimensions, and margin.
		*/
	constructor( tracingPass, frameTarget, options = {} ) {

		this.isRayTracingBlitPass = true;
		this.isRenderPass = true;
		this.id = options.id || 'RayTracingBlit';
		this.name = options.name || this.id;
		this.tracingPass = tracingPass;
		this.frameTarget = frameTarget;
		this.width = Math.max( 1, Math.trunc( Number( options.targetWidth ) || 640 ) );
		this.height = Math.max( 1, Math.trunc( Number( options.targetHeight ) || 480 ) );
		this.margin = Math.max( 0, Math.trunc( Number( options.margin ) || 0 ) );
		this._compiled = null;

	}

	/**
		* Compiles fullscreen vertex and pixel shaders and allocates draw resources.
		* @param {Parameters<import('@casimir-gpu/three').RayTracingBlitPass["compile"]>[0]} device - Native graphics device.
		* @returns {ReturnType<import('@casimir-gpu/three').RayTracingBlitPass["compile"]>} Compiled pipeline and buffers.
		* @throws {Error} When creation fails.
		*/
	async compile( device ) {

		if ( this._compiled?.device === device ) return this._compiled;
		const vertexShader = device.createShaderModule( {
			source: VERTEX, stage: 'vertex', entryPoint: 'VSMain', target: 'vs_6_6',
		} );
		const fragmentShader = device.createShaderModule( {
			source: PIXEL, stage: 'fragment', entryPoint: 'PSMain', target: 'ps_6_6',
		} );
		await waitShaderDiagnostic( device, vertexShader, 'RayTracingBlit vertex' );
		await waitShaderDiagnostic( device, fragmentShader, 'RayTracingBlit pixel' );
		const errorBefore = Number( device.getLastError?.()?.seq ?? 0 );
		const pipeline = device.createGraphicsPipeline( {
			vertexShader, fragmentShader, inputStreams: [],
			colorFormat: GpuTextureFormat.RGBA16_FLOAT,
			depthFormat: GpuTextureFormat.INVALID,
			depthTest: 0, depthWrite: 0, cullMode: CullMode.NONE, blendMode: BlendMode.OPAQUE,
		} );
		const uniformBuffer = device.createBuffer( {
			sizeBytes: 256, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			label: 'RayTracingBlit uniforms',
		} );
		const indexData = new Uint16Array( [ 0, 1, 2, 0, 2, 3 ] );
		const indexBuffer = device.createBuffer( {
			sizeBytes: indexData.byteLength, usage: BufferUsage.INDEX | BufferUsage.COPY_DST,
			label: 'RayTracingBlit indices',
		} );
		if ( ! pipeline?.handle || ! uniformBuffer?.handle || ! indexBuffer?.handle ||
			! device.writeBuffer( indexBuffer, 0, indexData ) ) {

			throw new Error( 'RayTracingBlit failed to create its fullscreen viewport pipeline' );

		}

		await waitNextFrame( device );
		const lastError = device.getLastError?.();
		if ( Number( lastError?.seq ?? 0 ) > errorBefore ) {

			throw new Error( `RayTracingBlit pipeline failed${lastError?.message ? `: ${lastError.message}` : ''}` );

		}

		this._compiled = {
			device, vertexShader, fragmentShader, pipeline, uniformBuffer, indexBuffer,
		};
		return this._compiled;

	}

	/**
		* Records the inset blit into the destination target.
		* @param {Parameters<import('@casimir-gpu/three').RayTracingBlitPass["record"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three').RayTracingBlitPass["record"]>[1]} [context] - Optional fallback frame target.
		* @returns {this} This pass.
		* @throws {Error} When compilation or source output is unavailable.
		*/
	record( encoder, context = {} ) {

		if ( ! this._compiled ) throw new Error( 'RayTracingBlitPass must be compiled first' );
		const source = this.tracingPass.outputResource || this.tracingPass._outputResource?.();
		if ( ! source?.handle ) throw new Error( 'RayTracingBlitPass has no source texture' );
		const target = this.frameTarget || context.frameTarget;
		const device = this._compiled.device;
		const width = this.tracingPass.width, height = this.tracingPass.height;
		const originX = Math.max( 0, this.width - width - this.margin );
		const originY = Math.max( 0, this.height - height - this.margin );
		device.writeBuffer( this._compiled.uniformBuffer, 0,
			new Uint32Array( [ device.getDescriptorIndex( source, 'srv' ), width, height, 0 ] ) );
		encoder.beginRenderPass( { colors: [ { texture: target, loadOp: 'load' } ] } );
		encoder.setViewportScissor( {
			x: originX, y: originY, width, height,
			scissorLeft: originX, scissorTop: originY,
			scissorRight: originX + width, scissorBottom: originY + height,
		} );
		encoder.drawIndexed( {
			pipeline: this._compiled.pipeline, vertexBuffers: [],
			indexBuffer: this._compiled.indexBuffer, indexFormat: 'uint16', indexCount: 6,
			instanceCount: 1, firstIndex: 0, cbvHandles: [ this._compiled.uniformBuffer ],
			cbvOffsets: [ 0 ],
		} );
		encoder.endRenderPass();
		return this;

	}

	/** Destroys pipeline, buffers, and shader resources. */
	dispose() {

		if ( ! this._compiled ) return;
		const device = this._compiled.device;
		for ( const resource of [
			this._compiled.pipeline, this._compiled.uniformBuffer, this._compiled.indexBuffer,
			this._compiled.vertexShader, this._compiled.fragmentShader,
		] ) device.destroy( resource );
		this._compiled = null;

	}

}
