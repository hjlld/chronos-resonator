import {
	BlendMode, BufferUsage, CullMode, DepthFunc, GpuTextureFormat, VertexFormat,
} from '@casimir-gpu/gpu';
import { Material, Texture } from '../materials.mjs';
import { StorageBuffer } from './StorageBuffer.mjs';
import {
	macroPrelude, packUniforms, selectMaterialCBuffer, waitNextFrame, waitShaderDiagnostic,
} from './UniformPacker.mjs';

function mergeStageReflections( vertex, fragment, preferred ) {

	const vertexCBuffer = selectMaterialCBuffer( vertex, preferred );
	const fragmentCBuffer = selectMaterialCBuffer( fragment, preferred );
	const template = fragmentCBuffer || vertexCBuffer;
	if ( ! template ) return vertex?.cbuffers?.length ? vertex : fragment;

	const variables = new Map();
	for ( const variable of [ ...( vertexCBuffer?.vars || [] ), ...( fragmentCBuffer?.vars || [] ) ] ) {

		const current = variables.get( variable.name );
		if ( ! current || Number( variable.sizeBytes ) > Number( current.sizeBytes ) ) variables.set( variable.name, variable );

	}

	const vars = [ ...variables.values() ].sort( ( a, b ) =>
		Number( a.startOffset ) - Number( b.startOffset ) );
	const variableEnd = vars.reduce( ( maximum, variable ) => Math.max( maximum,
		Number( variable.startOffset ) + Number( variable.sizeBytes ) ), 0 );
	const merged = {
		...template,
		sizeBytes: Math.max( Number( vertexCBuffer?.sizeBytes ) || 0,
			Number( fragmentCBuffer?.sizeBytes ) || 0, variableEnd ),
		vars,
	};
	const source = fragment ? fragment : vertex;
	const cbuffers = [ ...( source?.cbuffers || [] ) ];
	const index = cbuffers.findIndex( ( cbuffer ) => cbuffer.name === template.name );
	if ( index >= 0 ) cbuffers[ index ] = merged;
	else cbuffers.push( merged );
	return { ...source, cbuffers };

}

function sourcePair( options ) {

	if ( options.vertexSource !== undefined || options.fragmentSource !== undefined ||
		options.pixelSource !== undefined ) {

		return { vertex: String( options.vertexSource || '' ),
			fragment: String( options.fragmentSource || options.pixelSource || '' ) };

	}

	const source = String( options.hlslSource || '' );
	if ( ! source ) throw new TypeError( 'HLSLMaterial requires vertexSource/fragmentSource or hlslSource' );
	return { vertex: source, fragment: source };

}

/** Material compiled from HLSL vertex and pixel entry points with reflected uniform packing. */
export class HLSLMaterial extends Material {

	/**
		* Creates an HLSL material.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').HLSLMaterial>[0]} [options] - Shader sources, entry points, defines, uniforms, and input layout.
		* @throws {TypeError} When shader source is missing.
		*/
	constructor( options = {} ) {

		super();
		this.isHLSLMaterial = true; this.type = 'HLSLMaterial';
		const pair = sourcePair( options );
		this.vertexSource = pair.vertex; this.fragmentSource = pair.fragment;
		this.pixelSource = options.pixelSource ?? pair.fragment;
		this.hlslSource = options.hlslSource ?? null;
		this.vertexEntry = options.vertexEntry ?? 'VSMain'; this.fragmentEntry = options.fragmentEntry ?? 'PSMain';
		this.pixelEntry = options.pixelEntry ?? this.fragmentEntry;
		this.cbufferName = options.cbufferName ?? null; this.defines = { ...( options.defines || {} ) };
		this.uniforms = { ...( options.uniforms || {} ) };
		this.inputStreams = options.inputStreams ?? [
			{ semanticName: 'POSITION', semanticIndex: 0, format: VertexFormat.FLOAT3, inputSlot: 0, alignedByteOffset: 0, stride: 12, stepRate: 0 },
			{ semanticName: 'NORMAL', semanticIndex: 0, format: VertexFormat.FLOAT3, inputSlot: 1, alignedByteOffset: 0, stride: 12, stepRate: 0 },
			{ semanticName: 'TEXCOORD', semanticIndex: 0, format: VertexFormat.FLOAT2, inputSlot: 2, alignedByteOffset: 0, stride: 8, stepRate: 0 },
		];
		this._compiled = null; this._pipeline = null; this._uniformBuffer = null; this._device = null;
		this._uniformsDirty = false; this._compiledVersion = - 1;
		const standard = {};
		for ( const key of [ 'name', 'side', 'transparent', 'opacity', 'blending', 'depthTest', 'depthWrite',
			'depthFunc', 'alphaTest', 'visible', 'userData' ] ) {

			if ( options[ key ] !== undefined ) standard[ key ] = options[ key ];

		}

		this.setValues( standard );

	}
	/**
		* Sets a shader uniform without invalidating a compiled shader or pipeline.
		* @param {string} name - Uniform name.
		* @param {Parameters<import('@casimir-gpu/three').HLSLMaterial["setUniform"]>[1]} value - Uniform value or resource.
		* @returns {this} This material.
		*/
	setUniform( name, value ) {

		this.uniforms[ name ] = value;
		if ( this._compiled?.device === this._device && this._uniformBuffer ) this._uniformsDirty = true;
		else this.needsUpdate = true;
		return this;

	}
	/**
		* Reads a shader uniform.
		* @param {string} name - Uniform name.
		* @returns {ReturnType<import('@casimir-gpu/three').HLSLMaterial["getUniform"]>} Stored value.
		*/
	getUniform( name ) {

		return this.uniforms[ name ];

	}
	/**
		* Repacks live uniforms with cached DXC reflection and updates the existing buffer.
		* @param {Parameters<import('@casimir-gpu/three').HLSLMaterial["syncUniforms"]>[0]} [device=this._device] - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/three').HLSLMaterial["syncUniforms"]>[1]} [cache=null] - Resource cache for texture uploads.
		* @returns {boolean} Whether an existing uniform buffer was updated.
		* @throws {Error} When packing or the native buffer upload fails.
		*/
	syncUniforms( device = this._device, cache = null ) {

		const compiled = this._compiled;
		if ( ! this._uniformsDirty || ! compiled?.uniformBuffer || ! compiled.reflection ) return false;
		if ( compiled.device !== device ) throw new Error( 'HLSLMaterial.syncUniforms requires the compiled device' );
		const packed = packUniforms( compiled.reflection, this.uniforms, device, cache, this.cbufferName );
		if ( packed.bytes.byteLength > compiled.uniformBufferSize ) throw new Error( 'HLSLMaterial uniform data exceeds the compiled buffer' );
		if ( ! device.writeBuffer( this._uniformBuffer, 0, packed.bytes ) ) throw new Error( 'HLSLMaterial uniform buffer upload failed' );
		compiled.uniformBytes = packed.bytes;
		this._uniformsDirty = false;
		return true;

	}
	/**
		* Compiles shaders, packs uniforms, and creates the graphics pipeline.
		* @param {Parameters<import('@casimir-gpu/three').HLSLMaterial["compile"]>[0]} device - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/three').HLSLMaterial["compile"]>[1]} [cache=null] - Resource cache.
		* @returns {ReturnType<import('@casimir-gpu/three').HLSLMaterial["compile"]>} Compiled shader, reflection, pipeline, and uniform resources.
		* @throws {Error} When compilation or pipeline creation fails.
		*/
	async compile( device, cache = null ) {

		if ( ! device?.isNative ) throw new Error( 'HLSLMaterial.compile requires a native GPU device' );
		if ( this._compiled?.device === device && this._compiledVersion === this.version ) return this._compiled;
		this.disposeGPU();
		const prelude = macroPrelude( this.defines );
		const vertexShader = device.createShaderModule( { source: prelude + this.vertexSource, stage: 'vertex', entryPoint: this.vertexEntry, target: 'vs_6_6' } );
		await waitShaderDiagnostic( device, vertexShader, 'HLSLMaterial vertex' );
		const fragmentShader = device.createShaderModule( { source: prelude + this.fragmentSource, stage: 'fragment', entryPoint: this.fragmentEntry, target: 'ps_6_6' } );
		await waitShaderDiagnostic( device, fragmentShader, 'HLSLMaterial fragment' );
		const vertexReflection = device.getShaderReflection( vertexShader );
		const fragmentReflection = device.getShaderReflection( fragmentShader );
		const reflection = mergeStageReflections( vertexReflection, fragmentReflection, this.cbufferName );
		const reflectedInputs = Array.isArray( vertexReflection?.inputs ) && vertexReflection.inputs.length
			? vertexReflection.inputs : null;
		const matchedInputStreams = reflectedInputs
			? this.inputStreams.filter( ( stream ) => reflectedInputs.some( ( input ) => (
				String( input.semanticName || '' ).toUpperCase() === String( stream.semanticName || '' ).toUpperCase() &&
			Number( input.semanticIndex || 0 ) === Number( stream.semanticIndex || 0 ) ) ) )
			: this.inputStreams;
		const activeInputStreams = matchedInputStreams.map( ( stream, inputSlot ) => ( { ...stream, inputSlot } ) );
		let uniformBuffer = null, uniformBytes = new Uint8Array( 0 );
		if ( reflection?.cbuffers?.length ) {

			const packed = packUniforms( reflection, this.uniforms, device, cache, this.cbufferName );
			uniformBytes = packed.bytes;
			uniformBuffer = device.createBuffer( { sizeBytes: packed.bytes.byteLength, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: `${this.name || 'HLSLMaterial'} uniforms` } );
			if ( ! uniformBuffer?.handle || ! device.writeBuffer( uniformBuffer, 0, packed.bytes ) ) throw new Error( 'HLSLMaterial uniform buffer upload failed' );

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

			const layout = activeInputStreams.map( ( stream ) => `${stream.semanticName}${stream.semanticIndex}=${stream.format}/${stream.stride}` ).join( ',' );
			const signature = ( vertexReflection?.inputs || [] ).map( ( input ) => `${input.semanticName}${input.semanticIndex}:dxgi${input.dxgiFormat}/type${input.componentType}/mask${input.mask}` ).join( ',' );
			throw new Error( `HLSLMaterial pipeline creation failed: ${lastError?.message || ''}; inputs=[${layout}]; signature=[${signature}]` );

		}

		this._device = device; this._uniformBuffer = uniformBuffer; this._pipeline = pipeline;
		this._uniformsDirty = false; this._compiledVersion = this.version;
		this._compiled = { device, vertexShader, fragmentShader, vertexReflection, fragmentReflection, reflection, pipeline, uniformBuffer, uniformBytes,
			uniformBufferSize: uniformBuffer ? uniformBytes.byteLength : 0,
			inputStreams: activeInputStreams.map( ( stream ) => ( { ...stream } ) ) };
		return this._compiled;

	}
	/**
		* Returns pipeline binding state.
		* @param {Array<import('@casimir-gpu/gpu').ResourceRef<import('@casimir-gpu/gpu').BufferResource>>} cbvHandles - Fallback constant-buffer handles; defaults to an empty array.
		* @returns {{ readonly pipeline: import('@casimir-gpu/gpu').PipelineResource | null; readonly cbvHandles: Array<import('@casimir-gpu/gpu').ResourceRef<import('@casimir-gpu/gpu').BufferResource>> }} Pipeline and constant-buffer handles.
		*/
	bind( cbvHandles = [] ) {

		return { pipeline: this._pipeline, cbvHandles: this._uniformBuffer ? [ this._uniformBuffer ] : cbvHandles };

	}
	/** Destroys compiled GPU resources without disposing material state. */
	disposeGPU() {

		for ( const resource of [ this._pipeline, this._uniformBuffer, this._compiled?.fragmentShader, this._compiled?.vertexShader ] ) {

			if ( resource ) this._device?.destroy( resource );

		}

		this._pipeline = this._uniformBuffer = null; this._compiled = null;
		this._uniformsDirty = false; this._compiledVersion = - 1;

	}
	/** Destroys GPU resources and emits the material disposal event. */
	dispose() {

		this.disposeGPU(); super.dispose();

	}

}
