import { packUniforms, waitShaderDiagnostic } from './UniformPacker.mjs';

function groups( value = [ 1, 1, 1 ] ) {

	const source = Number.isFinite( value ) ? [ value, 1, 1 ] : value;
	return [ 0, 1, 2 ].map( ( i ) => Math.max( 1, Math.trunc( Number( source[ i ] ) || 1 ) ) );

}

/** Reusable HLSL compute pass with uniforms, push constants, and direct or asynchronous dispatch. */
export class ComputePass {

	/**
		* Creates a compute pass.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').ComputePass>[0]} options - HLSL source, entry point, uniforms, workgroups, defines, and queue settings.
		* @throws {TypeError} When HLSL source is missing.
		*/
	constructor( options = {} ) {

		if ( ! options.hlslSource ) throw new TypeError( 'ComputePass requires hlslSource' );
		this.isComputePass = true; this.type = 'ComputePass';
		this.name = options.name || options.id || 'ComputePass';
		this.hlslSource = String( options.hlslSource ); this.entryPoint = options.entryPoint || 'CSMain';
		this.uniforms = { ...( options.uniforms || {} ) }; this.pushConstants = options.pushConstants ?? options.constants ?? null;
		this.workgroups = groups( options.workgroups || [ 1, 1, 1 ] ); this.asyncCompute = options.asyncCompute === true;
		this.bindless = options.bindless !== false; this.defines = { ...( options.defines || {} ) };
		this.cbufferName = options.cbufferName ?? null;
		this.reads = Array.isArray( options.reads ) ? options.reads : null;
		this.writes = Array.isArray( options.writes ) ? options.writes : null;
		this.explicitSync = options.explicitSync === true;
		this._compiled = null; this._device = null;

	}
	/**
		* Sets a named uniform value.
		* @param {string} name - Uniform name.
		* @param {import('@casimir-gpu/three').UniformValue} value - Uniform value.
		* @returns {this} This pass.
		*/
	setUniform( name, value ) {

		this.uniforms[ name ] = value; return this;

	}
	/**
		* Compiles the shader and pipeline and packs reflected uniforms.
		* @param {Parameters<import('@casimir-gpu/three').ComputePass["compile"]>[0]} device - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/three').ComputePass["compile"]>[1]} [cache=null] - Resource cache for uniform buffers.
		* @returns {ReturnType<import('@casimir-gpu/three').ComputePass["compile"]>} Compiled shader, pipeline, reflection, and constants.
		* @throws {Error} When the device is nonnative or pipeline creation fails.
		*/
	async compile( device, cache = null ) {

		if ( ! device?.isNative ) throw new Error( 'ComputePass.compile requires a native GPU device' );
		if ( this._compiled?.device === device ) return this._compiled;
		const prelude = Object.entries( this.defines ).map( ( [ k, v ] ) => `#define ${k} ${v}\n` ).join( '' );
		const shader = device.createShaderModule( { source: prelude + this.hlslSource, stage: 'compute', entryPoint: this.entryPoint, target: 'cs_6_6' } );
		await waitShaderDiagnostic( device, shader, 'ComputePass' );
		const reflection = device.getShaderReflection( shader );
		const packed = reflection?.cbuffers?.length ? packUniforms( reflection, this.uniforms, device, cache, this.cbufferName ) : null;
		const pipeline = device.createComputePipeline( { shader, bindless: this.bindless } );
		if ( ! pipeline?.handle ) throw new Error( 'ComputePass pipeline creation failed' );
		this._device = device;
		this._compiled = { device, cache, shader, pipeline, reflection, packed };
		return this._compiled;

	}
	/**
		* Returns explicit push constants or packs live uniforms into root-constant words.
		* @param {Readonly<Record<string, any>>} [overrides] - Constant overrides or reflected uniform values.
		* @returns {ArrayLike<number>|null} Constant values or null.
		*/
	constants( overrides = {} ) {

		const explicit = overrides.pushConstants ?? this.pushConstants;
		if ( explicit !== undefined && explicit !== null ) return explicit;
		const constants = overrides.constants;
		if ( constants !== undefined && constants !== null && (
			Array.isArray( constants ) || ArrayBuffer.isView( constants ) ) ) return constants;
		const compiled = this._compiled;
		if ( ! compiled?.reflection?.cbuffers?.length ) return null;
		const uniformOverrides = constants && typeof constants === 'object' ? constants : {};
		const packed = packUniforms( compiled.reflection, { ...this.uniforms, ...uniformOverrides },
			compiled.device, compiled.cache, this.cbufferName );
		const length = Math.ceil( packed.bytes.byteLength / 4 );
		const words = new Uint32Array( length );
		const bytes = new Uint8Array( words.buffer );
		bytes.set( packed.bytes );
		return words;

	}
	/**
		* Records a direct or asynchronous dispatch.
		* @param {Parameters<import('@casimir-gpu/three').ComputePass["record"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three').ComputePass["record"]>[1]} [overrides] - Workgroups, constants, and queue settings.
		* @returns {ReturnType<import('@casimir-gpu/three').ComputePass["record"]>} The supplied encoder.
		* @throws {Error} When the pass is not compiled.
		*/
	record( encoder, overrides = {} ) {

		if ( ! this._compiled ) throw new Error( 'ComputePass must be compiled before recording' );
		const descriptor = {
			pipeline: this._compiled.pipeline,
			workgroups: groups( overrides.workgroups ?? this.workgroups ),
			constants: this.constants( overrides ),
			explicitSync: overrides.explicitSync ?? this.explicitSync,
		};
		const asynchronous = overrides.asyncCompute ?? this.asyncCompute;
		return asynchronous ? encoder.dispatchAsyncCompute( descriptor ) : encoder.dispatchCompute( descriptor );

	}
	/**
		* Records and submits one compute dispatch.
		* @param {Parameters<import('@casimir-gpu/three').ComputePass["dispatch"]>[0]} rendererOrEncoder - Renderer, device, or command encoder.
		* @param {number[]} [workgroups] - Thread-group dimensions.
		* @param {Parameters<import('@casimir-gpu/three').ComputePass["dispatch"]>[2]} [overrides] - Dispatch overrides.
		* @returns {boolean} Whether submission succeeded.
		*/
	dispatch( rendererOrEncoder, workgroups = this.workgroups, overrides = {} ) {

		const device = rendererOrEncoder?.device ?? ( typeof rendererOrEncoder?.createCommandEncoder === 'function' ? rendererOrEncoder : this._device );
		const encoder = typeof rendererOrEncoder?.dispatchCompute === 'function'
			? rendererOrEncoder
			: device?.createCommandEncoder?.();
		if ( ! encoder?.dispatchCompute ) return false;
		this.record( encoder, { ...overrides, workgroups } );
		const active = overrides.immediate === true;
		return typeof encoder.submit === 'function' ? encoder.submit( active ) === true : true;

	}
	/** Releases compiled shader and pipeline resources. */
	dispose() {

		this._device?.destroy( this._compiled?.pipeline ); this._device?.destroy( this._compiled?.shader );
		this._compiled = null; this._device = null;

	}

}
