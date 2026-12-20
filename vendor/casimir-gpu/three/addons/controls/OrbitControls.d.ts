import type { Camera, Vector3 } from '@casimir-gpu/three';

/**
 * Structured native record returned or accepted by this facade.
 */

export interface OrbitControlsPointerEvent {
  /**
   * Numeric setting or measurement for `pointerId`.
   */

  pointerId?: number;
  /**
   * Text identifier or label for `pointerType`.
   */

  pointerType?: 'mouse' | 'pen' | 'touch';
  /**
   * Numeric setting or measurement for `button`.
   */

  button?: number;
  /**
   * Numeric setting or measurement for `buttons`.
   */

  buttons?: number;
  /**
   * Numeric setting or measurement for `clientX`.
   */

  clientX?: number;
  /**
   * Numeric setting or measurement for `clientY`.
   */

  clientY?: number;
  /**
   * Numeric setting or measurement for `deltaY`.
   */

  deltaY?: number;
  /**
   * Numeric setting or measurement for `deltaMode`.
   */

  deltaMode?: number;
  /**
   * Shift key stored by this object.
   */

  shiftKey?: boolean;
  /**
   * Callback that handles prevent default for OrbitControlsPointerEvent.
   */

  preventDefault?: () => void;
}

/**
 * Structured native record returned or accepted by this facade.
 */

export interface OrbitControlsElement {
  /**
   * Numeric setting or measurement for `clientHeight`.
   */

  clientHeight?: number;
  /**
   * Adds the supplied input to this OrbitControlsElement.
   * @param {string} type - Kind or type selected for this value.
   * @param {(event: OrbitControlsPointerEvent) => void} listener - Callback that handles listener for this operation.
   * @param {AddEventListenerOptions | boolean} [options] - Native tuning and limit overrides applied to the call.
   * @returns {void} Completes without returning a value.
   */
  addEventListener(type: string, listener: (event: OrbitControlsPointerEvent) => void, options?: AddEventListenerOptions | boolean): void;
  /**
   * Removes the identified item from this OrbitControlsElement.
   * @param {string} type - Kind or type selected for this value.
   * @param {(event: OrbitControlsPointerEvent) => void} listener - Callback that handles listener for this operation.
   * @param {EventListenerOptions | boolean} [options] - Native tuning and limit overrides applied to the call.
   * @returns {void} Completes without returning a value.
   */
  removeEventListener(type: string, listener: (event: OrbitControlsPointerEvent) => void, options?: EventListenerOptions | boolean): void;
}

/**
 * Orbiting camera controller with rotate, pan, zoom, touch, damping, and optional auto-rotation.
 */

export class OrbitControls {
  /**
   * Creates the native wrapper and prepares its resource bindings.
   * @param {Camera} camera - Camera supplying view and projection state.
   * @param {OrbitControlsElement | null} [domElement] - DOM element that receives pointer and wheel events.
   */
  constructor(camera: Camera, domElement?: OrbitControlsElement | null);
  /**
   * Scene object affected by this operation.
   */

  readonly object: Camera;
  /**
   * Selected state of `domElement`.
   */

  domElement: OrbitControlsElement | null;
  /**
   * Destination or target selected for this operation.
   */

  readonly target: Vector3;
  /**
   * Whether the feature is active.
   */

  enabled: boolean;
  /**
   * Enable rotate stored by this object.
   */

  enableRotate: boolean;
  /**
   * Enable zoom stored by this object.
   */

  enableZoom: boolean;
  /**
   * Enable pan stored by this object.
   */

  enablePan: boolean;
  /**
   * Enable damping stored by this object.
   */

  enableDamping: boolean;
  /**
   * Numeric setting or measurement for `dampingFactor`.
   */

  dampingFactor: number;
  /**
   * Auto rotate stored by this object.
   */

  autoRotate: boolean;
  /**
   * Numeric setting or measurement for `autoRotateSpeed`.
   */

  autoRotateSpeed: number;
  /**
   * min distance bound used by OrbitControls.
   */

  minDistance: number;
  /**
   * max distance bound used by OrbitControls.
   */

  maxDistance: number;
  /**
   * min polar angle bound used by OrbitControls.
   */

  minPolarAngle: number;
  /**
   * max polar angle bound used by OrbitControls.
   */

  maxPolarAngle: number;
  /**
   * min azimuth angle bound used by OrbitControls.
   */

  minAzimuthAngle: number;
  /**
   * max azimuth angle bound used by OrbitControls.
   */

  maxAzimuthAngle: number;
  /**
   * Numeric setting or measurement for `rotateSpeed`.
   */

  rotateSpeed: number;
  /**
   * Numeric setting or measurement for `zoomSpeed`.
   */

  zoomSpeed: number;
  /**
   * Numeric setting or measurement for `panSpeed`.
   */

  panSpeed: number;
  /**
   * Screen space panning stored by this object.
   */

  screenSpacePanning: boolean;
  /**
   * Text identifier or label for `mouseButtons`.
   */

  readonly mouseButtons: Readonly<{ LEFT: string; MIDDLE: string; RIGHT: string }>;
  /**
   * Connects this input to a downstream render stage.
   * @param {OrbitControlsElement | null} [element] - Element used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  connect(element?: OrbitControlsElement | null): this;
  /**
   * Disconnects this stage from its downstream consumers.
   * @returns {this} Returns this instance for method chaining.
   */
  disconnect(): this;
  /**
   * Pointer down using the native resources bound to the owning object.
   * @param {OrbitControlsPointerEvent} event - Event used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  pointerDown(event: OrbitControlsPointerEvent): this;
  /**
   * Pointer move using the native resources bound to the owning object.
   * @param {OrbitControlsPointerEvent} event - Event used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  pointerMove(event: OrbitControlsPointerEvent): this;
  /**
   * Pointer up using the native resources bound to the owning object.
   * @param {OrbitControlsPointerEvent} event - Event used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  pointerUp(event: OrbitControlsPointerEvent): this;
  /**
   * Wheel using the native resources bound to the owning object.
   * @param {OrbitControlsPointerEvent} event - Event used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  wheel(event: OrbitControlsPointerEvent): this;
  /**
   * Rotates the object by the supplied angular amount.
   * @param {number} deltaX - Delta x used by this call.
   * @param {number} deltaY - Delta y used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  rotate(deltaX: number, deltaY: number): this;
  /**
   * Moves the camera along its viewing direction.
   * @param {number} scale - Scale factors applied on each axis.
   * @returns {this} Returns this instance for method chaining.
   */
  dolly(scale: number): this;
  /**
   * Translates the camera in its local image plane.
   * @param {number} deltaX - Delta x used by this call.
   * @param {number} deltaY - Delta y used by this call.
   * @returns {this} Returns this instance for method chaining.
   */
  pan(deltaX: number, deltaY: number): this;
  /**
   * Updates the  state of this OrbitControls.
   * @param {number} [deltaSeconds] - Elapsed time in seconds.
   * @returns {boolean} Returns true when the native operation accepts the request.
   */
  update(deltaSeconds?: number): boolean;
  /**
   * Releases native resources held by this OrbitControls.
   * @returns {void} Completes without returning a value.
   */
  dispose(): void;
}

export default OrbitControls;
