/**
 * Configuration values accepted by offline export ui.
 */

export interface OfflineExportUiOptions {
  /**
   * Visible title presented with the progress overlay.
   */

  title?: string;
  /**
   * Show overlay stored by this object.
   */

  showOverlay?: boolean;
  /**
   * Pause animation frames stored by this object.
   */

  pauseAnimationFrames?: boolean;
}

/**
 * Human-readable diagnostic describing the operation result or failure.
 */

export interface OfflineExportProgress {
  /**
   * Human-readable diagnostic describing the operation result or failure.
   */

  message?: string;
  /**
   * Numeric setting or measurement for `current`.
   */

  current?: number;
  /**
   * Numeric setting or measurement for `total`.
   */

  total?: number;
  /**
   * indeterminate bound used by OfflineExportProgress.
   */

  indeterminate?: boolean;
  /**
   * elapsed time in milliseconds.
   */

  elapsedMs?: number;
}

/**
 * Optional DOM progress surface and requestAnimationFrame gate for export.
 */

export class OfflineExportUi {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {OfflineExportUiOptions} [options] - Native tuning and limit overrides applied to the call.
   */
  constructor(options?: OfflineExportUiOptions);
  /**
   * Visible title presented with the progress overlay.
   */

  readonly title: string;
  /**
   * Whether the progress overlay was displayed during export.
   */

  readonly overlayShown: boolean;
  /**
   * Number of page animation callbacks suppressed while exporting.
   */

  readonly rafCallbacksSuppressed: number;
  /**
   * Opens the stream and prepares its native resource for use.
   * @param {string} [message] - Message used by this call.
   * @returns {void} Completes without returning a value.
   */
  open(message?: string): void;
  /**
   * Updates the  state of this OfflineExportUi.
   * @param {OfflineExportProgress} [progress] - Progress used by this call.
   * @returns {void} Completes without returning a value.
   */
  update(progress?: OfflineExportProgress): void;
  /**
   * Releases resources and closes the stream or device scope.
   * @returns {void} Completes without returning a value.
   */
  close(): void;
}

export default OfflineExportUi;
