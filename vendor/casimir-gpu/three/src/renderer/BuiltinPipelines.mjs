import {
	BlendMode, CBufferPacker, CullMode, GpuTextureFormat, VertexFormat,
} from '@casimir-gpu/gpu';
import { depthCompareOf } from '../internal/renderer/DepthConvention.mjs';
import { waitNextFrame, waitShaderDiagnostic } from './UniformPacker.mjs';
import { packBuiltinDraw, packLegacyBuiltinUniforms } from './BuiltinUniformEncoder.mjs';
import {
	BASIC_MRT_PS, BASIC_MRT_WITH_HELPER, BASIC_PS, BASIC_WITH_HELPER, COMMON, DEPTH_PS,
	MRT_PRELUDE, NORMAL_PS, STANDARD_MRT_PS, STANDARD_MRT_WITH_HELPER, STANDARD_PS, STANDARD_WITH_HELPER,
} from './BuiltinPipelineShaders.mjs';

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

/** Compiler and cache for built-in basic, PBR, and transparent pipelines. */
export class BuiltinPipelines {

	/**
		* Creates a compiler.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').BuiltinPipelines>[0]} device - Native graphics device.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').BuiltinPipelines>[1]} cache - Resource cache.
		* @param {import('./NativeRenderer.mjs').NativeRenderer | null} [renderer=null] - Active renderer.
		*/
	constructor( device, cache, renderer = null ) {

		this.device = device; this.cache = cache; this.renderer = renderer; this._compiled = null;
		this._building = null;
		this._variantPromises = new Map();

	}
	async _shader( source, stage, entryPoint, label ) {

		const shader = this.device.createShaderModule( { source, stage, entryPoint, target: stage === 'vertex' ? 'vs_6_6' : 'ps_6_6' } );
		await waitShaderDiagnostic( this.device, shader, label );
		return { shader, reflection: this.device.getShaderReflection( shader ) };

	}
	async _pipeline( vs, fs, variant, state, label ) {

		const errorBefore = Number( this.device.getLastError?.()?.seq ?? 0 );
		const desc = {
			vertexShader: vs.shader, fragmentShader: fs.shader,
			inputStreams: variant.streams.map( ( { attributeName: _attributeName, ...stream } ) => stream ),
			colorFormat: GpuTextureFormat.RGBA16_FLOAT, depthFormat: GpuTextureFormat.D32_FLOAT,
			depthTest: 1, depthWrite: 1, depthFunc: depthCompareOf( this.renderer ),
			cullMode: state.cullMode ?? CullMode.BACK, blendMode: state.blendMode ?? BlendMode.OPAQUE,
		};
		if ( Array.isArray( state.colorFormats ) ) desc.colorFormats = state.colorFormats;
		const pipeline = this.device.createGraphicsPipeline( desc );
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
			const basicMrt = await this._shader( BASIC_MRT_WITH_HELPER + BASIC_MRT_PS, 'fragment', 'PSMain', 'Basic MRT fragment' );
			const standardMrt = await this._shader( STANDARD_MRT_WITH_HELPER + STANDARD_MRT_PS, 'fragment', 'PSMain', 'Standard MRT fragment' );
			this._compiled = { basic, standard, basicMrt, standardMrt, variants: new Map(), pipelines: new Map() };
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
	async _ensureVariant( variant, includeMrt = false ) {

		const compiled = await this.compile();
		const existing = compiled.variants.get( variant.key );
		if ( existing && ( ! includeMrt || existing.mrtReady ) ) return existing;
		const promiseKey = includeMrt ? `${variant.key}:mrt` : variant.key;
		if ( this._variantPromises.has( promiseKey ) ) return this._variantPromises.get( promiseKey );
		const promise = ( async () => {

			const defines = `${variant.positionFloat4 ? '#define BUILTIN_POSITION_FLOAT4 1\n' : ''}` +
			`${variant.colorFloat3 ? '#define BUILTIN_COLOR_FLOAT3 1\n' : ''}` +
			`${variant.flags & VERTEX_FLAGS.HAS_NORMAL ? '#define BUILTIN_HAS_NORMAL 1\n' : ''}` +
			`${variant.flags & VERTEX_FLAGS.HAS_UV ? '#define BUILTIN_HAS_UV 1\n' : ''}` +
			`${variant.flags & VERTEX_FLAGS.HAS_VERTEX_COLOR ? '#define BUILTIN_HAS_COLOR 1\n' : ''}` +
			`${variant.flags & VERTEX_FLAGS.HAS_SKIN ? '#define BUILTIN_HAS_SKIN 1\n' : ''}`;
			const base = existing || ( async () => {

				const vs = await this._shader( defines + COMMON, 'vertex', 'VSMain', 'Builtin vertex' );
				const descriptions = {
					basic: [ compiled.basic, BlendMode.OPAQUE, 'Basic' ],
					basicTransparent: [ compiled.basic, BlendMode.ALPHA, 'Basic transparent' ],
					basicAdditive: [ compiled.basic, BlendMode.ADDITIVE, 'Basic additive' ],
					standard: [ compiled.standard, BlendMode.OPAQUE, 'Standard' ],
					transparent: [ compiled.standard, BlendMode.ALPHA, 'Transparent' ],
					standardAdditive: [ compiled.standard, BlendMode.ADDITIVE, 'Standard additive' ],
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

				const created = { ...variant, vs, pipelines, mrtReady: false, mrtVs: null };
				compiled.variants.set( variant.key, created );
				return created;

			} )();
			const result = await base;
			if ( includeMrt && ! result.mrtReady ) {

				const mrtVs = await this._shader( MRT_PRELUDE + defines + COMMON, 'vertex', 'VSMain', 'Builtin MRT vertex' );
				const mrtFormats = [
					GpuTextureFormat.RGBA16_FLOAT,
					GpuTextureFormat.RGBA16_FLOAT,
					GpuTextureFormat.RGBA8_UNORM,
					GpuTextureFormat.RG16_FLOAT,
				];
				const mrtDescs = {
					basicMrt: [ compiled.basicMrt, BlendMode.OPAQUE, 'Basic MRT' ],
					standardMrt: [ compiled.standardMrt, BlendMode.OPAQUE, 'Standard MRT' ],
				};
				for ( const [ kind, description ] of Object.entries( mrtDescs ) ) {

					const [ fragment, blendMode, label ] = description;
					for ( const cullMode of [ CullMode.BACK, CullMode.FRONT, CullMode.NONE ] ) {

						const pipeline = await this._pipeline( mrtVs, fragment, variant,
							{ blendMode, cullMode, colorFormats: mrtFormats }, `${label} cull=${cullMode}` );
						const key = `${variant.key}:${kind}:${cullMode}`;
						compiled.pipelines.set( key, pipeline );
						if ( cullMode === CullMode.BACK ) result.pipelines[ kind ] = pipeline;

					}

				}

				result.mrtVs = mrtVs;
				result.mrtReady = true;

			}

			return result;

		} )();
		this._variantPromises.set( promiseKey, promise );
		try {

			return await promise;

		} finally {

			this._variantPromises.delete( promiseKey );

		}

	}
	/**
		* Compiles every unique geometry variant.
		* @param {ReadonlyArray<PipelineVariant>} [variants] - Variant descriptors.
		* @param {Record<string, boolean>} [options] - Optional MRT compilation toggle.
		* @returns {Promise<import('@casimir-gpu/three').CompiledBuiltinPipelines>} Compiled built-in state.
		*/
	async prepare( variants = [], options = {} ) {

		await this.compile(); const unique = new Map( variants.map( ( variant ) => [ variant.key, variant ] ) );
		const includeMrt = options.includeMrt === true;
		for ( const variant of unique.values() ) await this._ensureVariant( variant, includeMrt );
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
		* Whether single-pass MRT variants are compiled and ready for all prepared geometry layouts.
		* @returns {boolean} True when every prepared variant has MRT pipelines compiled.
		*/
	hasMrt() {

		if ( ! this._compiled?.standardMrt ) return false;
		for ( const variant of this._compiled.variants.values() ) {

			if ( ! variant.mrtReady ) return false;

		}

		return true;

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
		for ( const variant of this._compiled.variants.values() ) {

			this.device.destroy( variant.vs.shader );
			if ( variant.mrtVs?.shader ) this.device.destroy( variant.mrtVs.shader );

		}

		for ( const s of [ this._compiled.basic, this._compiled.standard, this._compiled.basicMrt,
			this._compiled.standardMrt, this._compiled.normal, this._compiled.depth ] ) {

			if ( s?.shader ) this.device.destroy( s.shader );

		}

		this._compiled = null; this._variantPromises.clear();

	}

}
