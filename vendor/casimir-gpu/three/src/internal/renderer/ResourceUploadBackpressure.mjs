import { waitNextFrame } from '../../renderer/UniformPacker.mjs';

export const UPLOAD_FLUSH_THRESHOLD = 16 * 1024 * 1024;

export function recordUploadBytes( cache, bytes ) {

	const size = Math.max( 0, Number( bytes ) || 0 );
	if ( cache && size ) cache._casimirUploadBytesSincePump =
		( cache._casimirUploadBytesSincePump || 0 ) + size;

}

export function flushUploadQueue( device ) {

	device?._flushPendingBinaryCommands?.();
	device?.pumpFrame?.();

}

export function writeWithUploadRetry( device, write ) {

	if ( write() ) return true;
	flushUploadQueue( device );
	return write();

}

export async function pumpUploadBudget( renderer, force = false ) {

	const cache = renderer?.cache, device = renderer?.device;
	if ( ! cache || ! device ) return false;
	const pending = Number( cache._casimirUploadBytesSincePump || 0 );
	const stats = device.getUploadQueueStats?.();
	const used = stats?.valid ? stats.usedBytes : pending;
	if ( ! force && Math.max( pending, used ) < UPLOAD_FLUSH_THRESHOLD ) return false;
	cache._casimirUploadBytesSincePump = 0;
	if ( typeof device.flushUploadQueue === 'function' ) {

		await device.flushUploadQueue();
		return true;

	}

	flushUploadQueue( device );
	await waitNextFrame( device );
	return true;

}
