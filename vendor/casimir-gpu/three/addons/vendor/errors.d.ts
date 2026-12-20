/**
 * Error raised when a feature requires a different graphics backend.
 */

export class UnsupportedBackendError extends Error {
  /**
   * Code stored by this object.
   */

  readonly code: 'UNSUPPORTED_BACKEND';
  /**
   * Text identifier or label for `feature`.
   */

  readonly feature: string;
  /**
   * Graphics backend selected for the resource or operation.
   */

  readonly backend: string;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {string} feature - Feature used by this call.
   * @param {string} [backend] - Native backend requested for shader compilation or execution.
   * @param {string} [expected] - Expected used by this call.
   */
  constructor(feature: string, backend?: string, expected?: string);
}
/**
 * Error raised when the active adapter lacks a required capability.
 */

export class UnsupportedCapabilityError extends Error {
  /**
   * Code stored by this object.
   */

  readonly code: 'UNSUPPORTED_CAPABILITY';
  /**
   * Text identifier or label for `feature`.
   */

  readonly feature: string;
  /**
   * Text identifier or label for `reason`.
   */

  readonly reason: string;
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {string} feature - Feature used by this call.
   * @param {string} [reason] - Reason used by this call.
   */
  constructor(feature: string, reason?: string);
}
/**
 * Error raised when an effect lacks required G-buffer guides.
 */

export class MissingGuideBufferError extends Error {
  /**
   * Code stored by this object.
   */

  readonly code: 'MISSING_GBUFFER_GUIDE';
  /**
   * Text identifier or label for `feature`.
   */

  readonly feature: string;
  /**
   * Text identifier or label for `missing`.
   */

  readonly missing: string[];
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {string} feature - Feature used by this call.
   * @param {string[]} [missing] - Missing used by this call.
   */
  constructor(feature: string, missing?: string[]);
}
