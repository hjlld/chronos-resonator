import {
	BlendMode, BufferUsage, CullMode, DepthFunc, GpuTextureFormat,
} from '@casimir-gpu/gpu';
import { HLSLMaterial } from '../renderer/HLSLMaterial.mjs';
import { packUniforms, waitNextFrame } from '../renderer/UniformPacker.mjs';

export class CompatMaterial extends HLSLMaterial {

	constructor( options, shaders ) {

		super( { ...options, vertexSource: '// native transpiled', fragmentSource: '// native transpiled' } );
		this.compatShaders = shaders;
		this._device = null;
		this._uniformBuffer = null;
		this._pipeline = null;
		this._compiled = null;

	}

	async compile( device, cache = null ) {

		if ( ! device?.isNative ) throw new Error( 'GLSLCompat material requires a native GPU device' );
		if ( this._compiled?.device === device && ! this.needsUpdate ) return this._compiled;
		this.disposeGPU();
		const { vertexShader, fragmentShader, vertexReflection, fragmentReflection } = this.compatShaders;
		const reflection = vertexReflection?.cbuffers?.length ? vertexReflection : fragmentReflection;
		const reflectedInputs = Array.isArray( vertexReflection?.inputs ) && vertexReflection.inputs.length
			? vertexReflection.inputs : null;
		const matched = reflectedInputs
			? this.inputStreams.filter( ( stream ) => reflectedInputs.some( ( input ) => (
				String( input.semanticName || '' ).toUpperCase() === String( stream.semanticName || '' ).toUpperCase() &&
			Number( input.semanticIndex || 0 ) === Number( stream.semanticIndex || 0 ) ) ) )
			: this.inputStreams;
		const activeInputStreams = matched.map( ( stream, inputSlot ) => ( { ...stream, inputSlot } ) );
		let uniformBuffer = null;
		let uniformBytes = new Uint8Array( 0 );
		if ( reflection?.cbuffers?.length ) {

			const packed = packUniforms( reflection, this.uniforms, device, cache, this.cbufferName );
			uniformBytes = packed.bytes;
			uniformBuffer = device.createBuffer( {
				sizeBytes: packed.bytes.byteLength,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				label: `${this.name || 'GLSLCompat'} uniforms`,
			} );
			if ( ! uniformBuffer?.handle || ! device.writeBuffer( uniformBuffer, 0, packed.bytes ) ) {

				throw new Error( 'GLSLCompat material uniform upload failed' );

			}

		}

		const errorBefore = Number( device.getLastError?.()?.seq ?? 0 );
		const pipeline = device.createGraphicsPipeline( {
			vertexShader, fragmentShader, inputStreams: activeInputStreams,
			cullMode: this.side === 0 ? CullMode.BACK : this.side === 1 ? CullMode.FRONT : CullMode.NONE,
			depthTest: this.depthTest ? 1 : 0, depthWrite: this.depthWrite ? 1 : 0,
			depthFunc: this.depthFunc ?? DepthFunc.GREATER_EQUAL, blendMode: this.blending ?? BlendMode.OPAQUE,
			colorFormat: GpuTextureFormat.RGBA16_FLOAT,
			depthFormat: this.depthTest ? GpuTextureFormat.D32_FLOAT : GpuTextureFormat.INVALID,
		} );
		await waitNextFrame( device );
		const lastError = device.getLastError?.();
		if ( ! pipeline?.handle || Number( lastError?.seq ?? 0 ) > errorBefore ) {

			if ( uniformBuffer ) device.destroy( uniformBuffer );
			if ( pipeline ) device.destroy( pipeline );
			throw new Error( `GLSLCompat pipeline creation failed: ${lastError?.message || 'unknown error'}` );

		}

		this._device = device;
		this._uniformBuffer = uniformBuffer;
		this._pipeline = pipeline;
		this.needsUpdate = false;
		this._compiled = {
			device, vertexShader, fragmentShader, vertexReflection, fragmentReflection,
			pipeline, uniformBuffer, uniformBytes,
			inputStreams: activeInputStreams.map( ( stream ) => ( { ...stream } ) ),
		};
		return this._compiled;

	}

	bind( cbvHandles = [] ) {

		return { pipeline: this._pipeline, cbvHandles: this._uniformBuffer ? [ this._uniformBuffer ] : cbvHandles };

	}

	disposeGPU() {

		if ( this._pipeline ) this._device?.destroy( this._pipeline );
		if ( this._uniformBuffer ) this._device?.destroy( this._uniformBuffer );
		this._pipeline = null;
		this._uniformBuffer = null;
		this._compiled = null;

	}

	dispose() {

		this.disposeGPU();
		for ( const shader of [ this.compatShaders.fragmentShader, this.compatShaders.vertexShader ] ) {

			if ( shader?.handle ) this.compatShaders.device?.destroy( shader );

		}

		super.dispose();

	}

}
