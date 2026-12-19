const MAX_INCLUDE_DEPTH = 32;
const INCLUDE_RE = /^\s*#include\s*[<"]([A-Za-z_][A-Za-z0-9_.-]*)[>"]\s*$/;
const DEFINE_RE = /^\s*#define\s+([A-Za-z_][A-Za-z0-9_]*)\s+([^\r\n]+?)\s*$/;

const BUILTIN_CHUNKS = Object.freeze( {
	common: `
#define PI 3.14159265358979323846
#define PI2 6.28318530717958647692
#define EPSILON 1.0e-6
float saturate(float value) { return clamp(value, 0.0, 1.0); }
vec3 saturate(vec3 value) { return clamp(value, vec3(0.0), vec3(1.0)); }
`,
	packing: `
float unpackUnorm4x8(uint value) { return float(value & 255u) / 255.0; }
uint packUnorm4x8(float value) { return uint(round(clamp(value, 0.0, 1.0) * 255.0)); }
`,
	uv_pars_vertex: `
out vec2 vUv;
`,
	uv_pars_fragment: `
in vec2 vUv;
`,
	color_pars_vertex: `
out vec4 vColor;
`,
	color_pars_fragment: `
in vec4 vColor;
`,
	tonemapping_pars_fragment: `
vec3 saturateRGB(vec3 value) { return clamp(value, vec3(0.0), vec3(1.0)); }
vec3 linearToSRGB(vec3 value) {
		vec3 low = value * 12.92;
		vec3 high = 1.055 * pow(max(value, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
		return mix(low, high, step(vec3(0.0031308), value));
}
vec3 toneMapACES(vec3 value) {
		value = max(value, vec3(0.0));
		return saturateRGB((value * (2.51 * value + 0.03)) /
		(value * (2.43 * value + 0.59) + 0.14));
}
`,
	colorspace_pars_fragment: `
vec3 linearToSRGBColorSpace(vec3 value) {
		vec3 low = value * 12.92;
		vec3 high = 1.055 * pow(max(value, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
		return mix(low, high, step(vec3(0.0031308), value));
}
vec3 sRGBColorSpaceToLinear(vec3 value) {
		vec3 low = value / 12.92;
		vec3 high = pow((value + 0.055) / 1.055, vec3(2.4));
		return mix(low, high, step(vec3(0.04045), value));
}
`,
	fog_pars_vertex: `
out float vFogDepth;
`,
	fog_pars_fragment: `
uniform vec3 fogColor;
uniform float fogNear;
uniform float fogFar;
in float vFogDepth;
float computeFogFactor(float near, float far) {
		return smoothstep(near, far, vFogDepth);
}
`,
} );

function chunkText( chunks, name ) {

	if ( chunks && Object.prototype.hasOwnProperty.call( chunks, name ) ) {

		const value = chunks[ name ];
		if ( typeof value !== 'string' ) {

			throw new TypeError( `GLSL chunk "${name}" must be a string` );

		}

		return value;

	}

	if ( Object.prototype.hasOwnProperty.call( BUILTIN_CHUNKS, name ) ) {

		return BUILTIN_CHUNKS[ name ];

	}

	throw new RangeError( `Unknown GLSL chunk "${name}"` );

}

function expandIncludes( source, chunks, stack ) {

	if ( stack.length > MAX_INCLUDE_DEPTH ) {

		throw new RangeError( `GLSL include depth exceeds ${MAX_INCLUDE_DEPTH}` );

	}

	const output = [];
	for ( const line of source.split( /\r?\n/ ) ) {

		const match = INCLUDE_RE.exec( line );
		if ( ! match ) {

			output.push( line );
			continue;

		}

		const name = match[ 1 ];
		if ( stack.includes( name ) ) {

			throw new RangeError( `GLSL include cycle: ${[ ...stack, name ].join( ' -> ' )}` );

		}

		output.push( expandIncludes( chunkText( chunks, name ), chunks, [ ...stack, name ] ) );

	}

	return output.join( '\n' );

}

function normalizeDefines( defines ) {

	if ( defines == null ) return [];
	if ( typeof defines !== 'object' || Array.isArray( defines ) ) {

		throw new TypeError( 'GLSL defines must be an object' );

	}

	const entries = [];
	for ( const [ name, input ] of Object.entries( defines ) ) {

		if ( ! /^[A-Za-z_][A-Za-z0-9_]*$/.test( name ) ) {

			throw new TypeError( `Invalid GLSL define name: ${name}` );

		}

		const value = input === true ? '1' : input === false ? '0' : String( input );
		if ( ! value.trim() || /[\r\n]/.test( value ) ) {

			throw new TypeError( `Invalid GLSL define value for ${name}` );

		}

		entries.push( [ name, value.trim() ] );

	}

	return entries;

}

function expandLiteralDefines( source, initial ) {

	const macros = new Map( initial );
	const lines = source.split( /\r?\n/ );
	const kept = [];
	for ( const line of lines ) {

		const match = DEFINE_RE.exec( line );
		if ( match ) {

			macros.set( match[ 1 ], match[ 2 ].trim() );
			kept.push( line );
			continue;

		}

		kept.push( line );

	}

	let text = kept.join( '\n' );
	for ( let pass = 0; pass < Math.min( 8, macros.size + 1 ); pass ++ ) {

		let replaced = false;
		const linesOut = text.split( /\r?\n/ ).map( ( line ) => {

			if ( /^\s*#/.test( line ) ) return line;
			let next = line;
			for ( const [ name, value ] of macros ) {

				const expression = new RegExp( `\\b${name}\\b`, 'g' );
				next = next.replace( expression, () => {

					replaced = true;
					return `(${value})`;

				} );

			}

			return next;

		} );
		text = linesOut.join( '\n' );
		if ( ! replaced ) break;

	}

	const prelude = initial.map( ( [ name, value ] ) => `#define ${name} ${value}` );
	return prelude.length ? `${prelude.join( '\n' )}\n${text}` : text;

}

/**
		* Expand local, built-in or caller-supplied GLSL chunks and literal defines.
		* Includes are resolved linearly before defines; function-like macros remain
		* directives for the native compiler.
		* @param {string} source - GLSL source text.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/compat/ShaderChunkExpander').expandGLSLChunks>[1]} [options] - Custom chunks and literal defines.
		* @returns {string} Expanded shader source.
		* @throws {TypeError} When source or chunk overrides are invalid.
		*/
export function expandGLSLChunks( source, options = {} ) {

	if ( typeof source !== 'string' ) throw new TypeError( 'GLSL source must be a string' );
	const chunks = options?.chunks;
	if ( chunks != null && ( typeof chunks !== 'object' || Array.isArray( chunks ) ) ) {

		throw new TypeError( 'GLSL chunks must be an object' );

	}

	const expanded = expandIncludes( source, chunks, [] );
	const defines = normalizeDefines( options?.defines );
	return expandLiteralDefines( expanded, defines );

}

/**
		* Built-in GLSL compatibility chunks available to the expander.
		* @type {typeof import('@casimir-gpu/three/addons/compat/ShaderChunkExpander').GLSL_BUILTIN_CHUNKS}
		*/
export const GLSL_BUILTIN_CHUNKS = Object.freeze(
	Object.fromEntries( Object.entries( BUILTIN_CHUNKS ).map( ( [ key, value ] ) => [ key, value.trim() ] ) ),
);
