const DEFAULT_TITLE = 'Rendering Offline Video';

/**
		* Progress values accepted by the offline export overlay.
		* @typedef {{ message?: string; current?: number; total?: number; indeterminate?: boolean; elapsedMs?: number }} OfflineExportUiUpdate
		*/

function formatElapsed( milliseconds ) {

	if ( ! Number.isFinite( milliseconds ) || milliseconds < 0 ) return '--:--';
	const total = Math.ceil( milliseconds / 1000 );
	return `${String( Math.floor( total / 60 ) ).padStart( 2, '0' )}:${
		String( total % 60 ).padStart( 2, '0' )}`;

}

/**
		* Optional DOM progress surface and requestAnimationFrame gate for export.
		* The original animation-frame functions are restored exactly on close().
		*/
export class OfflineExportUi {

	/**
		* Creates the progress UI.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/exporters/OfflineExportUi').OfflineExportUi>[0]} [options] - Title, overlay, and animation-frame suppression settings.
		*/
	constructor( options = {} ) {

		this.title = String( options.title || DEFAULT_TITLE );
		this.showOverlay = options.showOverlay !== false &&
		!! globalThis.document?.body;
		this.pauseAnimationFrames = options.pauseAnimationFrames !== false;
		this.overlayShown = false;
		this.rafCallbacksSuppressed = 0;
		this._overlay = null;
		this._message = null;
		this._progress = null;
		this._detail = null;
		this._guard = null;

	}

	/**
		* Opens the progress overlay and pauses page animation callbacks.
		* @param {string} [message='Preparing'] - Initial status.
		*/
	open( message = 'Preparing' ) {

		this._installRafGuard();
		if ( ! this.showOverlay || this._overlay ) return;
		const document = globalThis.document;
		const overlay = document.createElement( 'div' );
		overlay.dataset.casimirExportOverlay = 'true';
		overlay.setAttribute( 'role', 'dialog' );
		overlay.setAttribute( 'aria-modal', 'true' );
		overlay.setAttribute( 'aria-live', 'polite' );
		Object.assign( overlay.style, {
			position: 'fixed', inset: '0', zIndex: '2147483647',
			display: 'flex', alignItems: 'center', justifyContent: 'center',
			padding: '24px', color: '#f7f9ff', background: 'rgba(5,8,15,.94)',
			fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif',
			pointerEvents: 'all', userSelect: 'none',
		} );
		const panel = document.createElement( 'section' );
		Object.assign( panel.style, {
			width: 'min(520px,100%)', padding: '28px', border: '1px solid #506b9c',
			borderRadius: '14px', background: '#111b2d', boxSizing: 'border-box',
		} );
		const heading = document.createElement( 'h2' );
		heading.textContent = this.title;
		Object.assign( heading.style, { margin: '0 0 18px', fontSize: '20px' } );
		this._message = document.createElement( 'p' );
		this._progress = document.createElement( 'progress' );
		this._progress.style.width = '100%';
		this._detail = document.createElement( 'p' );
		Object.assign( this._detail.style, {
			margin: '10px 0 0', color: '#aebdd8', fontSize: '13px',
		} );
		panel.append( heading, this._message, this._progress, this._detail );
		overlay.append( panel );
		document.body.append( overlay );
		this._overlay = overlay;
		this.overlayShown = true;
		this.update( { message } );

	}

	/**
		* Updates status, progress, and elapsed time.
		* @param {OfflineExportUiUpdate} [options] - Status and progress values.
		*/
	update( options = {} ) {

		const { message, current = 0, total = 0, indeterminate = false,
			elapsedMs = 0 } = options;
		if ( ! this._overlay ) return;
		if ( message !== undefined ) this._message.textContent = String( message );
		this._progress.toggleAttribute( 'data-indeterminate', indeterminate );
		this._progress.max = Math.max( 1, Number( total ) || 1 );
		this._progress.value = indeterminate
			? 0 : Math.max( 0, Number( current ) || 0 );
		this._detail.textContent = indeterminate
			? `Elapsed ${formatElapsed( elapsedMs )}`
			: `${Math.max( 0, Number( current ) || 0 )} / ${
				Math.max( 0, Number( total ) || 0 )}  ·  ${formatElapsed( elapsedMs )}`;

	}

	_installRafGuard() {

		if ( ! this.pauseAnimationFrames || this._guard ||
			typeof globalThis.requestAnimationFrame !== 'function' ) return;
		const owner = globalThis;
		const hadOwn = Object.prototype.hasOwnProperty.call(
			owner, 'requestAnimationFrame',
		);
		const request = owner.requestAnimationFrame;
		const cancel = typeof owner.cancelAnimationFrame === 'function'
			? owner.cancelAnimationFrame : null;
		const descriptor = hadOwn
			? Object.getOwnPropertyDescriptor( owner, 'requestAnimationFrame' ) : null;
		const queued = new Map();
		const cancelled = new Set();
		let nextId = - 1;
		const guardedRequest = ( callback ) => {

			if ( typeof callback !== 'function' ) {

				throw new TypeError( 'requestAnimationFrame requires a callback' );

			}

			const token = nextId --;
			queued.set( token, callback );
			this.rafCallbacksSuppressed ++;
			return token;

		};

		const guardedCancel = ( token ) => {

			if ( queued.delete( token ) ) {

				cancelled.add( token );
				this.rafCallbacksSuppressed = Math.max(
					0, this.rafCallbacksSuppressed - 1,
				);
				return;

			}

			cancel?.call( owner, token );

		};

		this._guard = {
			owner, hadOwn, descriptor, request, cancel, queued, cancelled,
			guardedRequest, guardedCancel,
		};
		owner.requestAnimationFrame = guardedRequest;
		owner.cancelAnimationFrame = guardedCancel;

	}

	_releaseRafGuard() {

		const guard = this._guard;
		if ( ! guard ) return;
		this._guard = null;
		const {
			owner, hadOwn, descriptor, request, cancel, queued, cancelled,
		} = guard;
		if ( hadOwn && descriptor ) {

			Object.defineProperty( owner, 'requestAnimationFrame', descriptor );

		} else {

			delete owner.requestAnimationFrame;

		}

		if ( cancel ) owner.cancelAnimationFrame = cancel;
		else delete owner.cancelAnimationFrame;
		const pending = [ ...queued.entries() ];
		queued.clear();
		for ( const [ token, callback ] of pending ) {

			request.call( owner, ( time ) => {

				if ( ! cancelled.has( token ) ) callback( time );

			} );

		}

		this.rafCallbacksSuppressed = 0;

	}

	/** Removes the overlay and restores animation-frame functions. */
	close() {

		try {

			this._overlay?.remove();

		} catch {
			// DOM teardown must not hide the export result or original error.
		}

		this._overlay = null;
		this.overlayShown = false;
		this._releaseRafGuard();

	}

}

export default OfflineExportUi;
