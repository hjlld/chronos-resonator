import {
	BlendMode, BufferUsage, CullMode, DepthFunc, GpuTextureFormat,
} from '@casimir-gpu/gpu';
import { HLSLMaterial } from '../../src/renderer/HLSLMaterial.mjs';
import { packUniforms, waitNextFrame } from '../../src/renderer/UniformPacker.mjs';
import { expandGLSLChunks } from './ShaderChunkExpander.mjs';
import { sha256Hex } from './Sha256.mjs';

const MAX_SOURCE_BYTES = 262144;
const MAX_LOOP_DEPTH = 32;
const encoder = new TextEncoder();

/**
		* Security limits enforced for supported GLSL and WGSL shader translation.
		* @type {typeof import('@casimir-gpu/three/addons/compat/GLSLCompat').SHADER_TRANSPILER_SECURITY}
		*/
export const SHADER_TRANSPILER_SECURITY = Object.freeze( {
	validateSyntaxAndTypes: true,
	enforceRobustBoundsClamping: true,
	rejectUnsafeExtensions: true,
	maxSourceBytes: MAX_SOURCE_BYTES,
	maxLoopDepth: MAX_LOOP_DEPTH,
} );

function normalizeStage( value ) {

	const stage = String( value || '' ).toLowerCase();
	if ( stage === 'vertex' || stage === 'fragment' || stage === 'compute' ) return stage;
	throw new TypeError( `Unsupported shader stage: ${value}` );

}

function normalizeSourceLanguage( value ) {

	const language = String( value || 'glsl' ).toLowerCase();
	if ( language === 'glsl' || language === 'glsl-es-300' || language === 'wgsl' ) return language;
	throw new TypeError( `Unsupported shader source language: ${value}` );

}

/**
		* Normalizes and validates shader-translation security limits.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/compat/GLSLCompat').normalizeShaderSecurityOptions>[0]} [value] - Optional limits.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/compat/GLSLCompat').normalizeShaderSecurityOptions>} Frozen settings and validation errors.
		*/
export function normalizeShaderSecurityOptions( value = {} ) {

	if ( value == null ) value = {};
	if ( typeof value !== 'object' || Array.isArray( value ) ) {

		return Object.freeze( { ...SHADER_TRANSPILER_SECURITY,
			errors: Object.freeze( [ 'security must be an object' ] ) } );

	}

	const options = { ...SHADER_TRANSPILER_SECURITY, ...value };
	const errors = [];
	for ( const key of [ 'validateSyntaxAndTypes', 'enforceRobustBoundsClamping', 'rejectUnsafeExtensions' ] ) {

		if ( options[ key ] !== true ) errors.push( `${key} cannot be disabled` );

	}

	const maxSourceBytes = Number( options.maxSourceBytes );
	const maxLoopDepth = Number( options.maxLoopDepth );
	if ( ! Number.isInteger( maxSourceBytes ) || maxSourceBytes < 1 || maxSourceBytes > MAX_SOURCE_BYTES ) {

		errors.push( `maxSourceBytes must be an integer in [1, ${MAX_SOURCE_BYTES}]` );

	}

	if ( ! Number.isInteger( maxLoopDepth ) || maxLoopDepth < 1 || maxLoopDepth > MAX_LOOP_DEPTH ) {

		errors.push( `maxLoopDepth must be an integer in [1, ${MAX_LOOP_DEPTH}]` );

	}

	return Object.freeze( {
		validateSyntaxAndTypes: true,
		enforceRobustBoundsClamping: true,
		rejectUnsafeExtensions: true,
		maxSourceBytes,
		maxLoopDepth,
		errors: Object.freeze( errors ),
	} );

}

function withoutComments( source ) {

	return source
		.replace( /\/\*[\s\S]*?\*\//g, ' ' )
		.replace( /\/\/[^\r\n]*/g, ' ' );

}

function maximumLoopDepth( source ) {

	const tokens = withoutComments( source ).match( /for|while|do|\{|\}/g ) || [];
	const braces = [];
	let pendingLoops = 0;
	let current = 0;
	let maximum = 0;
	for ( const token of tokens ) {

		if ( token === 'for' || token === 'while' || token === 'do' ) pendingLoops ++;
		else if ( token === '{' ) {

			current += pendingLoops;
			braces.push( current );
			pendingLoops = 0;

		} else if ( token === '}' ) {

			current = Math.max( 0, braces.pop() ?? current - 1 );

		}

		maximum = Math.max( maximum, current + pendingLoops );

	}

	return maximum;

}

function rejection( status, message, extra = {} ) {

	const diagnostic = Object.freeze( {
		ok: false, status, backendUsed: 'none', cacheHit: false,
		message, ...extra,
	} );
	return Object.freeze( { ok: false, shader: null, reflection: null, diagnostics: diagnostic } );

}

function diagnosticFailed( diagnostic ) {

	return ! diagnostic || diagnostic.ok === false || diagnostic.success === false ||
		Number( diagnostic.errorCount ) > 0;

}

function shaderHandle( shader ) {

	return Number( shader?.handle ?? shader ?? 0 ) >>> 0;

}

class CompatMaterial extends HLSLMaterial {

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
			depthFunc: this.depthFunc ?? DepthFunc.LESS_EQUAL, blendMode: this.blending ?? BlendMode.OPAQUE,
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

/** Translates supported GLSL or WGSL shaders into native HLSL materials. */
export class GLSLCompat {

	/**
		* Creates a translator for a native device.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/compat/GLSLCompat').GLSLCompat>[0]} device - Native graphics device.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/compat/GLSLCompat').GLSLCompat>[1]} [options] - Translation and security settings.
		* @throws {TypeError} When the device is unsuitable.
		*/
	constructor( device, options = {} ) {

		if ( ! device?.isNative || typeof device.createShaderModule !== 'function' ) {

			throw new TypeError( 'GLSLCompat requires a native GPU device' );

		}

		this.device = device;
		this.options = options;
		this._cache = new Map();

	}

	/**
		* Number of cached translation results.
		* @type {number}
		*/
	get cacheSize() {

		return this._cache.size;

	}
	/**
		* Clears translated-shader results.
		* @returns {this} This translator.
		*/
	clearCache() {

		this._cache.clear(); return this;

	}

	/**
		* Validates and translates one shader stage.
		* @param {Parameters<import('@casimir-gpu/three/addons/compat/GLSLCompat').GLSLCompat["transpileShader"]>[0]} [request] - Source language, stage, entry point, and shader source.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/compat/GLSLCompat').GLSLCompat["transpileShader"]>} Native shader, reflection, diagnostic, and cache status.
		*/
	async transpileShader( request = {} ) {

		if ( typeof request.source !== 'string' || ! request.source.trim() ) {

			return rejection( 'invalid-argument', 'shader source is empty' );

		}

		let sourceLang;
		let stage;
		let entryPoint;
		let expandedSource;
		try {

			sourceLang = normalizeSourceLanguage( request.sourceLang );
			stage = normalizeStage( request.stage );
			entryPoint = String( request.entryPoint || 'main' );
			if ( ! /^[A-Za-z_][A-Za-z0-9_]*$/.test( entryPoint ) ) {

				return rejection( 'invalid-argument', 'entryPoint must be an identifier' );

			}

			expandedSource = expandGLSLChunks( request.source, {
				chunks: request.chunks, defines: { ...( this.options.defines || {} ), ...( request.defines || {} ) },
			} );

		} catch ( error ) {

			return rejection( 'invalid-argument', String( error?.message || error ) );

		}

		const security = normalizeShaderSecurityOptions( request.security );
		if ( security.errors.length ) {

			return rejection( 'security-rejected', security.errors.join( '; ' ), { securityErrors: security.errors } );

		}

		const bytes = encoder.encode( expandedSource );
		if ( bytes.byteLength > security.maxSourceBytes ) {

			return rejection( 'source-too-large',
				`shader source exceeds maxSourceBytes (${bytes.byteLength} > ${security.maxSourceBytes})`,
				{ sourceBytes: bytes.byteLength, maxSourceBytes: security.maxSourceBytes } );

		}

		if ( security.rejectUnsafeExtensions && /^\s*#\s*extension\b/m.test( expandedSource ) ) {

			return rejection( 'unsafe-extension-rejected', '#extension directives are forbidden by security policy' );

		}

		const loopDepth = maximumLoopDepth( expandedSource );
		if ( loopDepth > security.maxLoopDepth ) {

			return rejection( 'loop-depth-exceeded',
				`shader loop depth exceeds maxLoopDepth (${loopDepth} > ${security.maxLoopDepth})`,
				{ loopDepth, maxLoopDepth: security.maxLoopDepth } );

		}

		const sourceSha256 = await sha256Hex( bytes );
		const policy = {
			validateSyntaxAndTypes: true,
			enforceRobustBoundsClamping: security.enforceRobustBoundsClamping,
			rejectUnsafeExtensions: security.rejectUnsafeExtensions,
			maxSourceBytes: security.maxSourceBytes,
			maxLoopDepth: security.maxLoopDepth,
		};
		const cacheKey = [ sourceSha256, sourceLang, 'hlsl-sm66', stage, entryPoint,
			JSON.stringify( policy ) ].join( ':' );
		const cached = this._cache.get( cacheKey );
		if ( cached ) {

			return Object.freeze( { ...cached, diagnostics: Object.freeze( { ...cached.diagnostics, cacheHit: true } ) } );

		}

		let shader;
		try {

			shader = this.device.createShaderModule( {
				source: expandedSource, sourceLang, targetLang: 'hlsl-sm66',
				stage, entryPoint, security: policy,
			} );

		} catch ( error ) {

			return rejection( 'native-submit-error', String( error?.message || error ), { sourceSha256 } );

		}

		if ( ! shaderHandle( shader ) ) {

			return rejection( 'native-submit-rejected',
				String( this.device.getLastError?.()?.message || 'createShaderModule rejected request' ), { sourceSha256 } );

		}

		let diagnostic = null;
		let reflection = null;
		if ( request.waitForCompile !== false ) {

			try {

				const waited = await this.device.waitForShader( shader, { label: `GLSLCompat ${stage}` } );
				diagnostic = waited?.diagnostic ?? waited;
				reflection = waited?.reflection ?? this.device.getShaderReflection?.( shader ) ?? null;

			} catch ( error ) {

				diagnostic = error?.diagnostic ?? { ok: false, message: String( error?.message || error ) };

			}

			if ( diagnosticFailed( diagnostic ) ) {

				return rejection( 'compile-failed',
					String( diagnostic?.message || diagnostic?.error || 'DXC compilation failed' ),
					{ sourceSha256, diagnostic } );

			}

		} else {

			diagnostic = this.device.getLastShaderDiag?.( shader ) ?? { ok: true, pending: true };
			reflection = this.device.getShaderReflection?.( shader ) ?? null;

		}

		const result = Object.freeze( {
			ok: true,
			shader,
			reflection,
			diagnostics: Object.freeze( {
				ok: true, status: request.waitForCompile === false ? 'queued' : 'compiled',
				backendUsed: 'native-shader-transpiler-dxc', cacheHit: false,
				sourceSha256, sourceBytes: bytes.byteLength, loopDepth, security: policy,
				diagnostic,
			} ),
		} );
		this._cache.set( cacheKey, result );
		return result;

	}

	/**
		* Creates a material from GLSL vertex and fragment sources.
		* @param {Parameters<import('@casimir-gpu/three/addons/compat/GLSLCompat').GLSLCompat["createMaterial"]>[0]} [options] - Material settings and shader sources.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/compat/GLSLCompat').GLSLCompat["createMaterial"]>} Material with native compiled shader state.
		* @throws {TypeError} When a required shader source is missing.
		*/
	async createMaterial( options = {} ) {

		for ( const stage of [ 'vertexShader', 'fragmentShader' ] ) {

			if ( typeof options[ stage ] !== 'string' || ! options[ stage ].trim() ) {

				throw new TypeError( `GLSLCompat.createMaterial requires ${stage}` );

			}

		}

		const common = {
			sourceLang: options.sourceLang, chunks: options.chunks, defines: options.defines,
			security: options.security,
		};
		const vertex = await this.transpileShader( { ...common, stage: 'vertex',
			source: options.vertexShader, entryPoint: options.vertexEntry || 'main' } );
		if ( ! vertex.ok ) throw Object.assign( new Error( vertex.diagnostics.message ), vertex );
		const fragment = await this.transpileShader( { ...common, stage: 'fragment',
			source: options.fragmentShader, entryPoint: options.fragmentEntry || 'main' } );
		if ( ! fragment.ok ) {

			this.device.destroy?.( vertex.shader );
			throw Object.assign( new Error( fragment.diagnostics.message ), fragment );

		}

		const material = new CompatMaterial( options, {
			device: this.device,
			vertexShader: vertex.shader, fragmentShader: fragment.shader,
			vertexReflection: vertex.reflection, fragmentReflection: fragment.reflection,
		} );
		material.compat = this;
		material.compatDiagnostics = Object.freeze( { vertex: vertex.diagnostics, fragment: fragment.diagnostics } );
		try {

			await material.compile( this.device, options.cache ?? null );

		} catch ( error ) {

			this.device.destroy?.( vertex.shader );
			this.device.destroy?.( fragment.shader );
			throw error;

		}

		return material;

	}

}

export { expandGLSLChunks, GLSL_BUILTIN_CHUNKS } from './ShaderChunkExpander.mjs';
export default GLSLCompat;
