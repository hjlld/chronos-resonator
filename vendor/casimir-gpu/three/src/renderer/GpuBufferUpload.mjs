import { recordUploadBytes, writeWithUploadRetry } from '../internal/renderer/ResourceUploadBackpressure.mjs';

function bytesOf( data ) {

	if ( data instanceof ArrayBuffer ) return new Uint8Array( data );
	if ( ArrayBuffer.isView( data ) ) return new Uint8Array( data.buffer, data.byteOffset, data.byteLength );
	return Uint8Array.from( data || [] );

}

/** Creates a cache-owned buffer and uploads 4-byte aligned bytes. */
export function uploadCacheBuffer( cache, desc, data ) {

	const requestedBytes = Math.max( 1, Math.trunc( Number( desc.sizeBytes ) || 0 ) );
	const uploadBytes = Math.ceil( requestedBytes / 4 ) * 4;
	const resource = cache.device.createBuffer( { ...desc, sizeBytes: uploadBytes } );
	if ( ! resource?.handle ) throw new Error( `GpuResourceCache failed to create ${desc.label || 'buffer'}` );
	cache.info.buffers ++;
	if ( data ) {

		const bytes = data instanceof Uint8Array ? data : bytesOf( data );
		const padded = bytes.byteLength % 4 ? new Uint8Array( Math.ceil( bytes.byteLength / 4 ) * 4 ) : bytes;
		if ( padded !== bytes ) padded.set( bytes );
		const written = writeWithUploadRetry( cache.device,
			() => cache.device.writeBuffer( resource, 0, padded ) );
		if ( ! written ) {

			cache.device.destroy( resource ); cache.info.buffers --;
			throw new Error( `GpuResourceCache failed to upload ${desc.label || 'buffer'}` );

		}

		recordUploadBytes( cache, padded.byteLength );

	}

	return resource;

}
