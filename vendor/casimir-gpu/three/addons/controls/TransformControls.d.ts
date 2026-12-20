import { Camera, Object3D } from '@casimir-gpu/three';

/** Editable translate, rotate, and scale gizmo for one Object3D. */
export class TransformControls extends Object3D {
  /** Creates a gizmo bound to one camera and pointer surface. */
  constructor(camera: Camera, domElement?: HTMLElement);
  /** Whether pointer manipulation is active. */
  enabled: boolean;
  /** Attaches the gizmo to an object and returns this control. */
  attach(object: Object3D): this;
  /** Detaches the current object and returns this control. */
  detach(): this;
  /** Returns the Object3D added to the scene to render the gizmo. */
  getHelper(): Object3D;
  /** Selects translate, rotate, or scale interaction. */
  setMode(mode: 'translate' | 'rotate' | 'scale'): void;
}
