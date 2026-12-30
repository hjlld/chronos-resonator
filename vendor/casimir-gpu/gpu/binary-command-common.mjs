export const OP = Object.freeze( {
	UPDATE_TLAS: 9,
	DISPATCH_COMPUTE: 11,
	RUN_DENOISER: 12,
	COMPOSITE_CANVAS: 13,
	RUN_RESTIR_DI: 15,
	RUN_RESTIR_GI: 16,
	CREATE_BLAS: 7,
	BEGIN_RENDER_PASS: 20,
	END_RENDER_PASS: 21,
	DISPATCH_MESH: 22,
	EXECUTE_INDIRECT: 23,
	QUEUE_SIGNAL: 25,
	QUEUE_WAIT: 26,
	DISPATCH_ASYNC_COMPUTE: 27,
	CREATE_TRANSIENT_TEXTURE: 28,
	DISPATCH_RAYS: 30,
	ACQUIRE_TRANSIENT_TEXTURE: 37,
	RELEASE_TRANSIENT_TEXTURE: 38,
	TIMESTAMP_MARKER: 39,
	UPDATE_BLAS: 40,
	READBACK_BUFFER: 41,
	SET_VIEWPORT_SCISSOR: 43,
	DRAW_INDEXED: 45,
	SET_REFLEX_MODE: 46,
	STEP_VIDEO_TEXTURE: 47,
	COPY_BUFFER_TO_TEXTURE: 48,
	SET_FRAME_GENERATION_INPUTS: 50,
	RESOURCE_BARRIER: 51,
	CLEAR_UAV_UINT: 52,
	EXECUTE_INDIRECT_DRAW_INDEXED: 53,
	CLEAR_BUFFER: 54,
} );

export const CONST_FLAG_EXPLICIT_SYNC = 0x80000000;
export const CONST_FLAG_INDIRECT_STRIDE_20 = 0x40000000;

export const RESOURCE_STATES = Object.freeze( {
	common: 0,
	shader_read_all: 1, srv: 1, read: 1,
	shader_read_non_pixel: 2, srv_compute: 2, compute_read: 2,
	shader_read_pixel: 3, srv_pixel: 3,
	unordered_access: 4, uav: 4, write: 4,
	render_target: 5, rtv: 5,
	depth_write: 6, dsv: 6,
	depth_read: 7,
	indirect_argument: 8, indirect: 8,
	copy_src: 9,
	copy_dst: 10,
	vertex_and_cbv: 11,
	index_buffer: 12,
} );

export const BARRIER_KINDS = Object.freeze( { transition: 0, uav: 1, aliasing: 2 } );
export const BARRIER_RESOURCE_KINDS = Object.freeze( { texture: 0, buffer: 1, tlas: 2 } );

export const COMPOSITE_MODES = Object.freeze( { replace: 0, alpha: 1, additive: 2, multiply: 3 } );
export const SHADING_RATES = Object.freeze( {
	'1x1': 0, '1x2': 1, '2x1': 4, '2x2': 5, '2x4': 6, '4x2': 9, '4x4': 10,
} );
export const COMBINERS = Object.freeze( {
	passthrough: 0, override: 1, min: 2, max: 3, sum: 4,
	0: 0, 1: 1, 2: 2, 3: 3, 4: 4,
} );
export const DENOISERS = Object.freeze( { temporal: 0, fsr3: 1, dlss_rr: 2, dlss_sr: 3 } );
export const QUEUES = Object.freeze( { direct: 0, compute: 1, async: 1 } );

export function handle( value ) {

	if ( value && typeof value === 'object' ) return Number( value.handle || value.id ) >>> 0;
	return Number( value || 0 ) >>> 0;

}

export function count( value, fallback = 0, max = Number.MAX_SAFE_INTEGER ) {

	const number = Number( value ?? fallback );
	if ( ! Number.isFinite( number ) ) return fallback;
	return Math.min( max, Math.max( 0, Math.trunc( number ) ) );

}

export function fixedBytes( value, length ) {

	const out = new Uint8Array( length );
	out.set( new TextEncoder().encode( String( value ?? '' ) ).subarray( 0, length - 1 ) );
	return out;

}

export function constants( writer, values, explicitSync = false ) {

	const n = count( values?.length, 0, 64 );
	writer._u32( explicitSync ? ( ( n | CONST_FLAG_EXPLICIT_SYNC ) >>> 0 ) : n );
	for ( let index = 0; index < 64; index ++ ) writer._u32( values?.[ index ] ?? 0 );

}
