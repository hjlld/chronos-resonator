import type {
  NativeGpuDevice, ShaderDiagnostic, ShaderReflection, ShaderResource,
} from '@casimir-gpu/gpu';
import type { GpuResourceCache, HLSLMaterial, HLSLMaterialOptions } from '../../index.js';
import type { GLSLChunkOptions } from './ShaderChunkExpander.js';

/**
 * Configuration values accepted by shader security.
 */

export interface ShaderSecurityOptions {
  /**
   * Whether validate syntax and types is enforced during evaluation.
   */

  readonly validateSyntaxAndTypes: true;
  /**
   * Whether enforce robust bounds clamping is enforced during evaluation.
   */

  readonly enforceRobustBoundsClamping: true;
  /**
   * Whether reject unsafe extensions is enforced during evaluation.
   */

  readonly rejectUnsafeExtensions: true;
  /**
   * The max Source Bytes value in bytes for ShaderSecurityOptions.
   */

  readonly maxSourceBytes: number;
  /**
   * max loop depth bound used by ShaderSecurityOptions.
   */

  readonly maxLoopDepth: number;
}

/**
 * Configuration values accepted by normalized shader security.
 */

export interface NormalizedShaderSecurityOptions extends ShaderSecurityOptions {
  /**
   * Text identifier or label for `errors`.
   */

  readonly errors: readonly string[];
}

/**
 * Exported package constant.
 */

export const SHADER_TRANSPILER_SECURITY: ShaderSecurityOptions;

/**
 * Normalizes and validates shader-translation security limits.
 */

export function normalizeShaderSecurityOptions(
  value?: Partial<ShaderSecurityOptions> | null,
): NormalizedShaderSecurityOptions;

/**
 * Type used for glslsource language values in the Casimir SDK.
 */

export type GLSLSourceLanguage = 'glsl' | 'glsl-es-300' | 'wgsl';
/**
 * Type used for glslshader stage values in the Casimir SDK.
 */

export type GLSLShaderStage = 'vertex' | 'fragment' | 'compute';

/**
 * Structured native record returned or accepted by this facade.
 */

export interface TranspileShaderRequest extends GLSLChunkOptions {
  /**
   * Source value consumed by this operation.
   */

  source: string;
  /**
   * Source lang stored by this object.
   */

  sourceLang?: GLSLSourceLanguage;
  /**
   * Stage stored by this object.
   */

  stage: GLSLShaderStage;
  /**
   * Shader entry-point name compiled for this stage.
   */

  entryPoint?: string;
  /**
   * Security stored by this object.
   */

  security?: Partial<ShaderSecurityOptions>;
  /**
   * Wait for compile stored by this object.
   */

  waitForCompile?: boolean;
}

/**
 * Structured native record returned or accepted by this facade.
 */

export interface ShaderCompatDiagnostic {
  /**
   * Ok stored by this object.
   */

  readonly ok: boolean;
  /**
   * Selected state of `status`.
   */

  readonly status:
    | 'queued'
    | 'compiled'
    | 'invalid-argument'
    | 'security-rejected'
    | 'source-too-large'
    | 'unsafe-extension-rejected'
    | 'loop-depth-exceeded'
    | 'native-submit-error'
    | 'native-submit-rejected'
    | 'compile-failed';
  /**
   * Human-readable diagnostic describing the operation result or failure.
   */

  readonly message?: string;
  /**
   * Text identifier or label for `backendUsed`.
   */

  readonly backendUsed: string;
  /**
   * Cache hit stored by this object.
   */

  readonly cacheHit: boolean;
  /**
   * Text identifier or label for `sourceSha256`.
   */

  readonly sourceSha256?: string;
  /**
   * The source Bytes value in bytes for ShaderCompatDiagnostic.
   */

  readonly sourceBytes?: number;
  /**
   * Numeric setting or measurement for `loopDepth`.
   */

  readonly loopDepth?: number;
  /**
   * Selected state of `diagnostic`.
   */

  readonly diagnostic?: ShaderDiagnostic | null;
  /** Security policy errors that rejected the source. */
  readonly securityErrors?: readonly string[];
}

/**
 * Value returned by this operation.
 */

export interface TranspileShaderResult {
  /**
   * Ok stored by this object.
   */

  readonly ok: boolean;
  /**
   * Native shader GPU resource used by TranspileShaderResult.
   */

  readonly shader: ShaderResource | null;
  /**
   * Selected state of `reflection`.
   */

  readonly reflection: ShaderReflection | null;
  /**
   * Structured diagnostics from the most recent operation.
   */

  readonly diagnostics: ShaderCompatDiagnostic;
}

/**
 * Configuration values accepted by glslcompat.
 */

export interface GLSLCompatOptions {
  /**
   * Preprocessor definitions applied when compiling shaders.
   */

  defines?: Readonly<Record<string, string | number | boolean>>;
}

/**
 * Type used for create glslmaterial options values in the Casimir SDK.
 */

export type CreateGLSLMaterialOptions = Omit<HLSLMaterialOptions, 'defines'> &
  GLSLChunkOptions & {
  vertexShader: string;
  fragmentShader: string;
  sourceLang?: GLSLSourceLanguage;
  vertexEntry?: string;
  fragmentEntry?: string;
  security?: Partial<ShaderSecurityOptions>;
  cache?: GpuResourceCache | null;
};

/**
 * Translates supported GLSL or WGSL shaders into native HLSL materials.
 */

export class GLSLCompat {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {NativeGpuDevice} device - Native Casimir GPU device that owns and executes the resource.
   * @param {GLSLCompatOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(device: NativeGpuDevice, options?: GLSLCompatOptions);
  /**
   * Native Casimir GPU device that owns and executes the resource.
   */

  readonly device: NativeGpuDevice;
  /**
   * Native tuning and limit overrides applied to the call.
   */

  readonly options: GLSLCompatOptions;
  /**
   * Numeric setting or measurement for `cacheSize`.
   */

  readonly cacheSize: number;
  /**
   * Releases or resets resources owned by this type.
   * @returns {this} Returns this instance for method chaining.
   */
  clearCache(): this;
  /**
   * Transpile shader using the native resources bound to the owning object.
   * @param {TranspileShaderRequest} request - Request used by this call.
   * @returns {Promise<TranspileShaderResult>}
   */
  transpileShader(request: TranspileShaderRequest): Promise<TranspileShaderResult>;
  /**
   * Creates a material for GLSLCompat.
   * @param {CreateGLSLMaterialOptions} options - Native tuning and limit overrides applied to the call.
   * @returns {Promise<HLSLMaterial>}
   */
  createMaterial(options: CreateGLSLMaterialOptions): Promise<HLSLMaterial>;
}

export { expandGLSLChunks, GLSL_BUILTIN_CHUNKS } from './ShaderChunkExpander.js';
export default GLSLCompat;
