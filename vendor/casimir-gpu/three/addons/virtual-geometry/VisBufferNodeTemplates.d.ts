import type { VisBufferUniformBinding } from './VisBufferHLSLNodeBuilder.d.ts';

/** Default zero-displacement WPO HLSL function when a material has no WPO. */
export const VG_DEFAULT_WPO_FN_HLSL: string;

/** Shared HLSL preamble for custom TSL/HLSL VisBuffer tile resolve shaders. */
export const VISBUF_RESOLVE_DECODE_HLSL: string;

/** Builds a WPO Hardware Mesh Shader (ms_6_6) sharing VgEvalWpoOffset with Resolve. */
export function buildWpoHwMeshHlsl( wpoFnHlsl: string ): string;

/** Packs live TSL/HLSL user uniform values into a byte buffer matching VisBufferHLSLNodeBuilder layout. */
export function packVisBufferUserUniforms(
	bindings: VisBufferUniformBinding[],
	bufferBytes: number,
	textureIndexer?: ( ( texture: unknown ) => number ) | null,
): Uint8Array;
