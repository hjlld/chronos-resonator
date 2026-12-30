import { CBufferPacker } from '@casimir-gpu/gpu';


export function waitNextFrame( device ) {

	if ( Number( device?._presentGeneration || 0 ) === 0 ) device?.pumpFrame?.();
	else device?.pumpNativeQueue?.();
	return new Promise( ( resolve ) => typeof requestAnimationFrame === 'function'
		? requestAnimationFrame( () => resolve() ) : setTimeout( resolve, 0 ) );

}


export async function waitShaderDiagnostic( device, shader, label = 'shader' ) {

	const stage = /vertex/i.test( label ) ? 'vertex' : /fragment/i.test( label ) ? 'fragment' : /compute/i.test( label ) ? 'compute' : 'shader';
	const shaderHandle = Number( shader?.handle || 0 );
	if ( typeof device?.waitForShader === 'function' ) {

		try { return ( await device.waitForShader( shader, { label } ) ).diagnostic; } catch ( cause ) {

			if ( cause && typeof cause === 'object' ) Object.assign( cause, { name: 'ShaderCompilationError', stage: cause.stage ?? stage, shaderHandle: cause.shaderHandle ?? shaderHandle } );
			throw cause;

		}

	}

	for ( let attempt = 0; attempt < 240; attempt ++ ) {

		const diagnostic = device.getLastShaderDiag( shader );
		if ( diagnostic && Number( diagnostic.shaderHandle ) === shaderHandle && ! diagnostic.staleDiagnostic ) {

			if ( diagnostic.ok === false || diagnostic.success === false || Number( diagnostic.errorCount ) > 0 ) {

				throw Object.assign( new Error( `${label} compilation failed: ${diagnostic.message || diagnostic.error || 'unknown DXC error'}` ),
					{ name: 'ShaderCompilationError', stage, shaderHandle, diagnostic } );

			}

			return diagnostic;

		}

		await new Promise( ( resolve ) => typeof requestAnimationFrame === 'function' ? requestAnimationFrame( () => resolve() ) : setTimeout( resolve, 0 ) );

	}

	throw Object.assign( new Error( `${label} compilation diagnostic timed out` ), { name: 'ShaderCompilationError', stage, shaderHandle } );

}

export function macroPrelude( defines = {} ) {

	const lines = [];
	for ( const [ name, value ] of Object.entries( defines ) ) {

		if ( ! /^[A-Za-z_]\w*$/.test( name ) ) throw new TypeError( `Invalid HLSL define name: ${name}` );
		lines.push( `#define ${name} ${value === true ? 1 : value}` );

	}

	return lines.length ? `${lines.join( '\n' )}\n` : '';

}

export function selectMaterialCBuffer( reflection, preferred ) {

	const cbuffers = reflection?.cbuffers || [];
	return ( preferred && cbuffers.find( ( entry ) => entry.name === preferred ) )
		?? cbuffers.find( ( entry ) => /param|uniform|material|draw|frame/i.test( entry.name ) ) ?? cbuffers[ 0 ] ?? null;

}

export function resolveUniformValue( value, device, cache, view = 'srv' ) {

	if ( value?.isStorageBuffer ) {

		value.ensure( device );
		return device.getDescriptorIndex( value.buffer, 'uav' );

	}

	if ( value?.isTexture ) {

		if ( value.gpuResource ) return device.getDescriptorIndex( value.gpuResource, 'srv' );
		const resource = cache?.ensureTexture?.( value, device );
		if ( ! resource ) throw new Error( 'Texture uniform is not available in the GPU resource cache' );
		value.gpuResource = resource;
		return device.getDescriptorIndex( resource, 'srv' );

	}

	return value;

}

export function packUniforms( reflection, uniforms, device, cache, preferred ) {

	const cbuffer = selectMaterialCBuffer( reflection, preferred );
	if ( ! cbuffer ) return { cbuffer: null, packer: null, bytes: new Uint8Array( 0 ), uniforms: {} };
	const packer = new CBufferPacker( reflection, { cbuffer: cbuffer.name, alignment: 256 } );
	const resolved = {};
	for ( const variable of cbuffer.vars ) {

		const source = uniforms?.[ variable.name ];
		if ( source === undefined ) continue;
		const value = resolveUniformValue( source, device, cache );
		resolved[ variable.name ] = value;
		packer.set( variable.name, value );

	}

	return { cbuffer, packer, bytes: packer.toUint8Array(), uniforms: resolved };

}
