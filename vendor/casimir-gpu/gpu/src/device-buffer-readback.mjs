import { BinaryCommandEncoder } from '@casimir-gpu/gpu/binary-command-encoder';
import { unwrap } from './helpers.mjs';

/** Installs asynchronous buffer readback orchestration on a native device. */
export function installBufferReadbackBindings( device, context ) {

	class ReadbackBindings {

		async _waitBufferReadbackAsync( requestId, nativeSize, options = {} ) {

			const maxAttempts = Math.max( 1, Math.trunc( Number( options.maxAttempts ) || 180 ) );
			const intervalMs = Math.max( 0, Number( options.intervalMs ) || 16 );
			let previousGeneration = device._presentGeneration;
			const activeRenderLoop = previousGeneration > 0;
			const fallbackIdleThreshold = activeRenderLoop ? 8 : 2;
			let idlePolls = 0;
			for ( let attempt = 0; attempt < maxAttempts; attempt ++ ) {

				if ( options.frameTask?.error ) throw options.frameTask.error;
				const result = context.raw.getBufferReadback();
				if ( result && Number( result.requestId ) === requestId ) {

					if ( Number( result.status ) === 2 ) throw new Error( 'Native GPU readback failed' );
					if ( Number( result.status ) === 1 ) {

						const data = result.data instanceof Uint8Array
							? result.data.slice( 0, nativeSize )
							: Uint8Array.from( result.data || [] ).slice( 0, nativeSize );
						if ( data.byteLength !== nativeSize ) throw new Error( 'Native GPU returned a short readback' );
						return data;

					}

				}

				// Hidden/occluded windows may stop producing animation frames even
				// while the native GPU queue can make progress. Poll on a timer so
				// readback never depends on compositor-driven rAF.
				await new Promise( ( resolve ) => setTimeout( resolve, intervalMs ) );
				// An active render loop advances the queue by itself. Only a headless
				// caller, which never submits frames, needs to service it here.
				if ( device._presentGeneration === previousGeneration ) idlePolls ++;
				else {

					previousGeneration = device._presentGeneration; idlePolls = 0;

				}

				if ( idlePolls >= fallbackIdleThreshold ) {

					const entry = options.frameTask;
					if ( entry && ! entry.consumed && ! entry.cancelled ) {

						const encoder = new BinaryCommandEncoder(
							( bytes, active ) => device.submitBinaryCommands( bytes, active ) );
						device._executeFrameTask( entry, encoder );
						if ( ! entry.consumed || ! encoder.submit( 'defer' ) ) {

							throw entry.error || new Error( 'Native GPU rejected the fallback readback command' );

						}

					}

					if ( typeof device.pumpNativeQueue === 'function' ) device.pumpNativeQueue();
					else device.pumpFrame();
					idlePolls = 0; previousGeneration = device._presentGeneration;

				}

			}

			throw new Error( `Buffer readback request ${requestId} timed out` );

		}

		async readbackBufferAsync( buffer, offsetBytes = 0, sizeBytes = 0, options = {} ) {

			const nativeBuffer = unwrap( buffer );
			const nativeOffset = Math.max( 0, Math.trunc( Number( offsetBytes ) || 0 ) );
			const nativeSize = Math.max( 0, Math.trunc( Number( sizeBytes ) || 0 ) );
			const requestId = Number( options.requestId ) || ( ( Math.random() * 0xFFFFFFFF ) >>> 0 ) || 1;
			if ( ! context.raw || ! nativeBuffer || ! nativeSize ||
			typeof context.raw.submitBinaryCommands !== 'function' ) {

				throw new Error( 'Buffer readback requires an initialized native GPU device' );

			}

			// Serialize IPC buffer readbacks per device so concurrent callers
			// (e.g. streaming feedback + stats telemetry) never overwrite the
			// single native readback result slot or drop a requestId.
			const prev = device._readbackChain || Promise.resolve();
			const run = async () => {

				const frameTask = device._enqueueFrameTask( ( frameEncoder ) =>
					frameEncoder.readbackBuffer( nativeBuffer, {
						offsetBytes: nativeOffset, dataBytes: nativeSize, requestId,
					} ) );
				try {

					return await device._waitBufferReadbackAsync( requestId, nativeSize, {
						...options, frameTask,
					} );

				} finally {

					frameTask.cancelled = true;

				}

			};

			const next = prev.then( run, run );
			device._readbackChain = next.catch( () => {} );
			return next;

		}

	}

	Object.defineProperties( device, Object.getOwnPropertyDescriptors( ReadbackBindings.prototype ) );

}
