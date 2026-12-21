import { EventDispatcher } from '../../src/events.mjs';
import { MathUtils, Quaternion, Spherical, Vector3 } from '../../src/math.mjs';

const TWO_PI = Math.PI * 2;
const EPSILON = 1e-6;
const POLAR_EPSILON = 1e-4;

function finite( value, fallback ) {

	const number = Number( value );
	return Number.isFinite( number ) ? number : fallback;

}

function clientCoordinates( event ) {

	if ( event?.clientX != null || event?.clientY != null ) {

		return [ finite( event.clientX, 0 ), finite( event.clientY, 0 ) ];

	}

	const touch = event?.touches?.[ 0 ] || event?.changedTouches?.[ 0 ];
	return [ finite( touch?.clientX, 0 ), finite( touch?.clientY, 0 ) ];

}

function elementHeight( element ) {

	return Math.max( 1, finite( element?.clientHeight ?? element?.height, 720 ) );

}

/** Orbiting camera controller with rotate, pan, zoom, touch, damping, and optional auto-rotation. */
export class OrbitControls extends EventDispatcher {

	/**
		* Creates controls for a camera.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/controls/OrbitControls').OrbitControls>[0]} camera - Camera with position and quaternion.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/controls/OrbitControls').OrbitControls>[1]} [domElement] - Element that receives input events.
		* @throws {TypeError} When the camera is invalid.
		*/
	constructor( camera, domElement = null ) {

		super();
		if ( ! camera?.position || ! camera?.quaternion ) {

			throw new TypeError( 'OrbitControls requires a camera with position and quaternion' );

		}

		this.object = camera;
		this.domElement = domElement;
		this.target = new Vector3();
		this.enabled = true;
		this.enableRotate = true;
		this.enableZoom = true;
		this.enablePan = true;
		this.enableDamping = false;
		this.dampingFactor = 0.05;
		this.autoRotate = false;
		this.autoRotateSpeed = 2;
		this.minDistance = 0;
		this.maxDistance = Infinity;
		this.minPolarAngle = 0;
		this.maxPolarAngle = Math.PI;
		this.minAzimuthAngle = - Infinity;
		this.maxAzimuthAngle = Infinity;
		this.rotateSpeed = 1;
		this.zoomSpeed = 1;
		this.panSpeed = 1;
		this.screenSpacePanning = true;
		this.mouseButtons = Object.freeze( {
			LEFT: 'rotate', MIDDLE: 'dolly-pan', RIGHT: 'pan',
		} );
		this._spherical = new Spherical();
		this._sphericalDelta = new Spherical();
		this._panOffset = new Vector3();
		this._scale = 1;
		this._pointers = new Map();
		this._lastPinchDistance = 0;
		this._lastPinchCenter = [ 0, 0 ];
		this._connected = false;
		this._disposed = false;
		this._onPointerDown = ( event ) => this.pointerDown( event );
		this._onPointerMove = ( event ) => this.pointerMove( event );
		this._onPointerUp = ( event ) => this.pointerUp( event );
		this._onWheel = ( event ) => this.wheel( event );
		this._onContextMenu = ( event ) => event?.preventDefault?.();
		this._syncFromCamera();
		this.connect( domElement );

	}

	/**
		* Connects input listeners to an element.
		* @param {Parameters<import('@casimir-gpu/three/addons/controls/OrbitControls').OrbitControls["connect"]>[0]} [element] - Input target.
		* @returns {this} These controls.
		*/
	connect( element = this.domElement ) {

		this.disconnect();
		this.domElement = element;
		if ( ! element?.addEventListener ) return this;
		element.addEventListener( 'pointerdown', this._onPointerDown );
		element.addEventListener( 'pointermove', this._onPointerMove );
		element.addEventListener( 'pointerup', this._onPointerUp );
		element.addEventListener( 'pointercancel', this._onPointerUp );
		element.addEventListener( 'wheel', this._onWheel, { passive: false } );
		element.addEventListener( 'contextmenu', this._onContextMenu );
		this._connected = true;
		return this;

	}

	/**
		* Disconnects input listeners.
		* @returns {this|undefined} These controls when a connection existed.
		*/
	disconnect() {

		if ( ! this._connected || ! this.domElement?.removeEventListener ) return this;
		this.domElement.removeEventListener( 'pointerdown', this._onPointerDown );
		this.domElement.removeEventListener( 'pointermove', this._onPointerMove );
		this.domElement.removeEventListener( 'pointerup', this._onPointerUp );
		this.domElement.removeEventListener( 'pointercancel', this._onPointerUp );
		this.domElement.removeEventListener( 'wheel', this._onWheel );
		this.domElement.removeEventListener( 'contextmenu', this._onContextMenu );
		this._connected = false;
		return this;

	}

	/**
		* Starts tracking a pointer or touch interaction.
		* @param {Parameters<import('@casimir-gpu/three/addons/controls/OrbitControls').OrbitControls["pointerDown"]>[0]} event - Pointer or touch event.
		* @returns {this|undefined} These controls when enabled.
		*/
	pointerDown( event ) {

		if ( ! this.enabled || this._disposed ) return this;
		const [ x, y ] = clientCoordinates( event );
		const id = finite( event?.pointerId ?? event?.touchId ?? event?.identifier, 0 );
		const button = finite( event?.button, 0 );
		const touch = event?.pointerType === 'touch' || event?.touches != null;
		const mode = touch ? 'touch' : button === 2 ? 'pan' : button === 1 ? 'dolly-pan' : 'rotate';
		this._pointers.set( id, { x, y, mode } );
		event?.preventDefault?.();
		return this;

	}

	/**
		* Applies an active pointer movement to rotate, pan, or zoom.
		* @param {Parameters<import('@casimir-gpu/three/addons/controls/OrbitControls').OrbitControls["pointerMove"]>[0]} event - Pointer or touch event.
		* @returns {this|undefined} These controls when enabled and tracked.
		*/
	pointerMove( event ) {

		if ( ! this.enabled || this._disposed ) return this;
		const id = finite( event?.pointerId ?? event?.touchId ?? event?.identifier, 0 );
		const pointer = this._pointers.get( id );
		if ( ! pointer ) return this;
		const [ x, y ] = clientCoordinates( event );
		const dx = x - pointer.x;
		const dy = y - pointer.y;
		pointer.x = x;
		pointer.y = y;
		if ( pointer.mode === 'rotate' ) {

			this.rotate( dx, dy );

		} else if ( pointer.mode === 'pan' ) {

			this.pan( dx, dy );

		} else if ( pointer.mode === 'touch' ) {

			if ( this._pointers.size > 1 ) this._moveTwoPointers();
			else this.rotate( dx, dy );

		} else if ( pointer.mode === 'dolly-pan' ) {

			this.dolly( Math.exp( dy * 0.01 * this.zoomSpeed ) );
			if ( event?.shiftKey ) this.pan( dx, dy );

		}

		event?.preventDefault?.();
		return this;

	}

	/**
		* Ends tracking for a pointer or touch.
		* @param {Parameters<import('@casimir-gpu/three/addons/controls/OrbitControls').OrbitControls["pointerUp"]>[0]} event - Pointer or touch event.
		* @returns {this} These controls.
		*/
	pointerUp( event ) {

		const id = finite( event?.pointerId ?? event?.touchId ?? event?.identifier, 0 );
		this._pointers.delete( id );
		this._lastPinchDistance = 0;
		return this;

	}

	/**
		* Applies a mouse-wheel zoom gesture.
		* @param {Parameters<import('@casimir-gpu/three/addons/controls/OrbitControls').OrbitControls["wheel"]>[0]} event - Wheel event.
		* @returns {this|undefined} These controls when zoom is enabled.
		*/
	wheel( event ) {

		if ( ! this.enabled || ! this.enableZoom || this._disposed ) return this;
		let delta = finite( event?.deltaY, 0 );
		if ( event?.deltaMode === 1 ) delta *= 16;
		if ( event?.deltaMode === 2 ) delta *= elementHeight( this.domElement );
		this.dolly( Math.exp( delta * 0.001 * this.zoomSpeed ) );
		event?.preventDefault?.();
		return this;

	}

	/**
		* Queues a camera rotation.
		* @param {number} deltaX - Horizontal movement in pixels.
		* @param {number} deltaY - Vertical movement in pixels.
		* @returns {this|undefined} These controls when rotation is enabled.
		*/
	rotate( deltaX, deltaY ) {

		if ( ! this.enableRotate ) return this;
		const scale = TWO_PI / elementHeight( this.domElement );
		this._sphericalDelta.theta -= finite( deltaX, 0 ) * scale * this.rotateSpeed;
		this._sphericalDelta.phi -= finite( deltaY, 0 ) * scale * this.rotateSpeed;
		return this;

	}

	/**
		* Queues a radial zoom factor.
		* @param {number} scale - Positive multiplicative scale.
		* @returns {this|undefined} These controls when zoom is enabled.
		*/
	dolly( scale ) {

		if ( ! this.enableZoom ) return this;
		const value = finite( scale, 1 );
		if ( value > 0 ) this._scale *= value;
		return this;

	}

	/**
		* Queues a camera-target translation.
		* @param {number} deltaX - Horizontal movement in pixels.
		* @param {number} deltaY - Vertical movement in pixels.
		* @returns {this|undefined} These controls when panning is enabled.
		*/
	pan( deltaX, deltaY ) {

		if ( ! this.enablePan ) return this;
		const height = elementHeight( this.domElement );
		const distance = Math.max( EPSILON, this._spherical.radius );
		const fov = finite( this.object.fov, 50 ) * Math.PI / 180;
		const worldPerPixel = this.object.isPerspectiveCamera
			? 2 * distance * Math.tan( fov * 0.5 ) / height
			: 2 * finite( this.object.top, 1 ) * 2 / height;
		const right = new Vector3( 1, 0, 0 ).applyQuaternion( this.object.quaternion );
		const up = new Vector3( 0, 1, 0 ).applyQuaternion( this.object.quaternion );
		if ( ! this.screenSpacePanning ) {

			up.set( 0, 1, 0 ).applyQuaternion( this.object.quaternion );

		}

		this._panOffset.addScaledVector( right, - finite( deltaX, 0 ) * worldPerPixel * this.panSpeed );
		this._panOffset.addScaledVector( up, finite( deltaY, 0 ) * worldPerPixel * this.panSpeed );
		return this;

	}

	_moveTwoPointers() {

		const points = Array.from( this._pointers.values() );
		if ( points.length < 2 ) return;
		const [ a, b ] = points;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const distance = Math.hypot( dx, dy );
		const center = [ ( a.x + b.x ) * 0.5, ( a.y + b.y ) * 0.5 ];
		if ( this._lastPinchDistance > 0 ) {

			this.dolly( this._lastPinchDistance / Math.max( EPSILON, distance ) );
			this.pan( center[ 0 ] - this._lastPinchCenter[ 0 ], center[ 1 ] - this._lastPinchCenter[ 1 ] );

		}

		this._lastPinchDistance = distance;
		this._lastPinchCenter = center;

	}

	_syncFromCamera() {

		const offset = this.object.position.clone().sub( this.target );
		this._spherical.setFromVector3( offset );

	}

	/**
		* Applies queued input, constraints, damping, and auto-rotation to the camera.
		* @param {number} [deltaSeconds] - Elapsed time.
		* @returns {boolean} Whether the camera moved.
		*/
	update( deltaSeconds = 1 / 60 ) {

		if ( this._disposed ) return false;
		const dt = Math.max( 0, finite( deltaSeconds, 1 / 60 ) );
		this._syncFromCamera();
		const damping = this.enableDamping
			? MathUtils.clamp( finite( this.dampingFactor, 0.05 ), 0, 1 )
			: 1;
		if ( this.autoRotate && dt > 0 ) {

			this._sphericalDelta.theta -= TWO_PI / 60 * this.autoRotateSpeed * dt;

		}

		const beforeTheta = this._spherical.theta;
		const beforePhi = this._spherical.phi;
		const beforeRadius = this._spherical.radius;
		const beforeTarget = this.target.clone();
		this._spherical.theta += this._sphericalDelta.theta;
		this._spherical.phi += this._sphericalDelta.phi;
		const minPhi = Math.max( POLAR_EPSILON, finite( this.minPolarAngle, POLAR_EPSILON ) );
		const maxPhi = Math.min( Math.PI - POLAR_EPSILON, finite( this.maxPolarAngle, Math.PI - POLAR_EPSILON ) );
		this._spherical.phi = MathUtils.clamp( this._spherical.phi, minPhi, Math.max( minPhi, maxPhi ) );
		this._spherical.theta = MathUtils.clamp(
			this._spherical.theta, this.minAzimuthAngle, this.maxAzimuthAngle,
		);
		this._spherical.radius *= this._scale;
		this._spherical.radius = MathUtils.clamp( this._spherical.radius, this.minDistance, this.maxDistance );
		this._scale = 1;
		this.target.addScaledVector( this._panOffset, 1 );
		if ( this.enableDamping ) {

			this._sphericalDelta.theta *= damping;
			this._sphericalDelta.phi *= damping;
			this._panOffset.multiplyScalar( damping );

		} else {

			this._sphericalDelta.set( 0, 0, 0 );
			this._panOffset.set( 0, 0, 0 );
			this._scale = 1;

		}

		const sinPhi = Math.sin( this._spherical.phi );
		const offset = new Vector3(
			this._spherical.radius * sinPhi * Math.sin( this._spherical.theta ),
			this._spherical.radius * Math.cos( this._spherical.phi ),
			this._spherical.radius * sinPhi * Math.cos( this._spherical.theta ),
		);
		this.object.position.copy( this.target ).add( offset );
		this.object.lookAt?.( this.target );
		if ( this.object.isCamera ) this.object.updateMatrixWorld?.( true );
		const moved = Math.abs( beforeTheta - this._spherical.theta ) > EPSILON ||
		Math.abs( beforePhi - this._spherical.phi ) > EPSILON ||
		Math.abs( beforeRadius - this._spherical.radius ) > EPSILON ||
		beforeTarget.distanceToSquared( this.target ) > EPSILON * EPSILON;
		if ( moved ) this.dispatchEvent( { type: 'change' } );
		return moved;

	}

	/** Disconnects listeners and clears control state. */
	dispose() {

		if ( this._disposed ) return;
		this.disconnect();
		this._pointers.clear();
		this._sphericalDelta.set( 0, 0, 0 );
		this._panOffset.set( 0, 0, 0 );
		this._disposed = true;

	}

}

export default OrbitControls;
