/**
 * Configuration values accepted by glslchunk.
 */

export interface GLSLChunkOptions {
  /**
   * Text identifier or label for `chunks`.
   */

  chunks?: Readonly<Record<string, string>>;
  /**
   * Preprocessor definitions applied when compiling shaders.
   */

  defines?: Readonly<Record<string, string | number | boolean>>;
}

/**
 * Exported package constant.
 */

export const GLSL_BUILTIN_CHUNKS: Readonly<Record<
  | 'common'
  | 'packing'
  | 'uv_pars_vertex'
  | 'uv_pars_fragment'
  | 'color_pars_vertex'
  | 'color_pars_fragment'
  | 'tonemapping_pars_fragment'
  | 'colorspace_pars_fragment'
  | 'fog_pars_vertex'
  | 'fog_pars_fragment',
  string
>>;

/**
 * Expand local, built-in or caller-supplied GLSL chunks and literal defines.
 */

export function expandGLSLChunks(source: string, options?: GLSLChunkOptions): string;
