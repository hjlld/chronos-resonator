import {
	BlendMode, CBufferPacker, CullMode, GpuTextureFormat,
} from '@casimir-gpu/gpu';
import { depthCompareOf } from '../internal/renderer/DepthConvention.mjs';
import { macroPrelude, waitNextFrame, waitShaderDiagnostic } from '../renderer/UniformPacker.mjs';
import { MESHLET_SHADER_SOURCES } from './MeshletShaders.mjs';
import { builtinCullMode } from '../renderer/BuiltinPipelines.mjs';

function constantsFromReflection( reflection, values ) {

	const cbuffer = reflection?.cbuffers?.find( ( entry ) => entry.name === 'MeshUniforms' );
	if ( ! cbuffer ) throw new Error( 'Meshlet shader reflection has no MeshUniforms cbuffer' );
	const packer = new CBufferPacker( reflection, { cbuffer: cbuffer.name } );
	for ( const [ name, value ] of Object.entries( values ) ) packer.set( name, value );
	const bytes = packer.toUint8Array();
	const words = new Uint32Array( bytes.buffer, bytes.byteOffset, Math.ceil( bytes.byteLength / 4 ) );
	return Array.from( words );

}

/** Mesh-shader pipeline for meshlet amplification, culling, rasterization, and shading. */
export class MeshletPipeline {

	constructor( device, asset, material, renderer = null ) {

		this.device = device;
		this.asset = asset;
		this.material = material;
		this.renderer = renderer;
		this.shaders = null;
		this.pipeline = null;
		this.reflection = null;
		this._compiling = null;

	}

	/**
		* Compiles amplification, mesh, and pixel shaders and creates the mesh pipeline.
		* @returns {Promise<this>} Compiled pipeline.
		* @throws {Error} When mesh shaders or pipeline creation are unavailable.
		*/
	async compile() {

		if ( this.pipeline ) return this;
		if ( this._compiling ) return this._compiling;
		this._compiling = this._compile();
		try {

			await this._compiling; return this;

		} finally {

			this._compiling = null;

		}

	}

	async _compile() {

		const device = this.device;
		const adapter = device.getAdapterInfo?.();
		const meshSupported = adapter?.features?.meshShader === true ||
		adapter?.apiSupport?.meshShader === true;
		if ( ! meshSupported ) throw new Error( 'MeshletMesh requires hardware mesh shader support' );
		const makeShader = async ( key, stage, entryPoint, target, hlslVersion = 2021, source = null ) => {

			const shader = device.createShaderModule( {
				source: source ?? MESHLET_SHADER_SOURCES[ key ], stage, entryPoint, target,
				hlslVersion, optimizationLevel: 3,
			} );
			await waitShaderDiagnostic( device, shader, `Meshlet ${entryPoint}` );
			return shader;

		};

		const amplification = await makeShader( 'amplification', 'amplification', 'ASMain', 'as_6_6', 2018 );
		const mesh = await makeShader( 'mesh', 'mesh', 'MSMain', 'ms_6_6' );
		const customPixel = this.material?.isHLSLMaterial === true;
		const pixelSource = customPixel
			? macroPrelude( this.material.defines ) + String( this.material.pixelSource || this.material.fragmentSource || '' )
			: null;
		const pixelEntry = customPixel
			? ( this.material.pixelEntry || this.material.fragmentEntry || 'PSMain' ) : 'PSMain';
		if ( customPixel && ! pixelSource.trim() ) throw new Error( 'Meshlet HLSLMaterial requires pixelSource or fragmentSource' );
		const pixel = await makeShader( 'pixel', 'fragment', pixelEntry, 'ps_6_6', 2021, pixelSource );
		this.shaders = { amplification, mesh, pixel };
		this.reflection = device.getShaderReflection( amplification );
		const errorBefore = Number( device.getLastError?.()?.seq ?? 0 );
		const isTransparent = this.material?.transparent === true;
		this.pipeline = device.createMeshPipeline( {
			asShader: amplification, meshShader: mesh, pixelShader: pixel,
			colorFormats: [ GpuTextureFormat.RGBA16_FLOAT ],
			depthFormat: GpuTextureFormat.D32_FLOAT,
			depthWrite: this.material?.depthWrite ?? ! isTransparent,
			depthCompare: this.material?.depthFunc ?? depthCompareOf( this.renderer ), depthTest: true,
			blendMode: isTransparent ? BlendMode.ALPHA : BlendMode.OPAQUE,
			cullMode: builtinCullMode( null, this.material ),
		} );
		await waitNextFrame( device );
		const lastError = device.getLastError?.();
		if ( ! this.pipeline?.handle || Number( lastError?.seq ?? 0 ) > errorBefore ) {

			throw new Error( `Meshlet pipeline creation failed${lastError?.message ? `: ${lastError.message}` : ''}` );

		}

	}


	pack( values ) {

		return constantsFromReflection( this.reflection, values );

	}

	/** Destroys the mesh pipeline and its shaders. */
	dispose() {

		if ( ! this.device ) return;
		this.device.destroy( this.pipeline );
		this.device.destroy( this.shaders?.amplification );
		this.device.destroy( this.shaders?.mesh );
		this.device.destroy( this.shaders?.pixel );
		this.pipeline = null;
		this.shaders = null;

	}

}
