const OP = Object.freeze( {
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
} );

const COMPOSITE_MODES = Object.freeze( { replace: 0, alpha: 1, additive: 2, multiply: 3 } );
const SHADING_RATES = Object.freeze( {
	'1x1': 0, '1x2': 1, '2x1': 4, '2x2': 5, '2x4': 6, '4x2': 9, '4x4': 10,
} );
const COMBINERS = Object.freeze( {
	passthrough: 0, override: 1, min: 2, max: 3, sum: 4,
	0: 0, 1: 1, 2: 2, 3: 3, 4: 4,
} );
const DENOISERS = Object.freeze( { temporal: 0, fsr3: 1, dlss_rr: 2, dlss_sr: 3 } );
const QUEUES = Object.freeze( { direct: 0, compute: 1, async: 1 } );

function handle( value ) {

	if ( value && typeof value === 'object' ) return Number( value.handle || value.id ) >>> 0;
	return Number( value || 0 ) >>> 0;

}

function count( value, fallback = 0, max = Number.MAX_SAFE_INTEGER ) {

	const number = Number( value ?? fallback );
	if ( ! Number.isFinite( number ) ) return fallback;
	return Math.min( max, Math.max( 0, Math.trunc( number ) ) );

}

function fixedBytes( value, length ) {

	const out = new Uint8Array( length );
	out.set( new TextEncoder().encode( String( value ?? '' ) ).subarray( 0, length - 1 ) );
	return out;

}

class Writer {

	constructor() {

		this.buffer = new ArrayBuffer( 320 ); this.view = new DataView( this.buffer );
		this.bytesView = new Uint8Array( this.buffer ); this.length = 0;

	}
	_ensure( additional ) {

		const required = this.length + additional;
		if ( required <= this.buffer.byteLength ) return;
		let capacity = this.buffer.byteLength;
		while ( capacity < required ) capacity *= 2;
		const replacement = new ArrayBuffer( capacity );
		new Uint8Array( replacement ).set( this.bytesView.subarray( 0, this.length ) );
		this.buffer = replacement; this.view = new DataView( replacement );
		this.bytesView = new Uint8Array( replacement );

	}
	bytes( value ) {

		const bytes = value instanceof Uint8Array ? value : new Uint8Array( value );
		this._ensure( bytes.byteLength );
		this.bytesView.set( bytes, this.length ); this.length += bytes.byteLength;
		return this;

	}
	u32( value ) {

		this._ensure( 4 ); this.view.setUint32( this.length, Number( value ) >>> 0, true );
		this.length += 4; return this;

	}
	i32( value ) {

		this._ensure( 4 ); this.view.setInt32( this.length, Number( value ) | 0, true );
		this.length += 4; return this;

	}
	f32( value ) {

		this._ensure( 4 ); this.view.setFloat32( this.length, Number( value ), true );
		this.length += 4; return this;

	}
	u64( value ) {

		this._ensure( 8 ); this.view.setBigUint64( this.length, BigInt( value ), true );
		this.length += 8; return this;

	}
	floats( values = [], length = values.length, fallback = 0 ) {

		for ( let index = 0; index < length; index ++ ) {

			this.f32( values[ index ] ?? fallback );

		}

		return this;

	}
	finish() {

		return this.bytesView.slice( 0, this.length );

	}

}

function constants( writer, values ) {

	const words = values ? Array.from( values ) : [];
	writer.u32( count( words.length, 0, 64 ) );
	for ( let index = 0; index < 64; index ++ ) writer.u32( words[ index ] ?? 0 );

}

function command( op, payload ) {

	const body = payload instanceof Writer ? payload.finish() : payload;
	if ( ( body.byteLength & 3 ) !== 0 ) throw new RangeError( 'Binary command payload is not 4-byte aligned' );
	const out = new Uint8Array( 8 + body.byteLength );
	const view = new DataView( out.buffer );
	view.setUint32( 0, op, true );
	view.setUint32( 4, out.byteLength, true );
	out.set( body, 8 );
	return out;

}

/** Encodes GPU work into a compact binary command stream. */
export class BinaryCommandEncoder {

	/**
		* Creates an encoder whose completed stream is sent to a submit callback.
		* @param {(bytes: Uint8Array, active?: boolean) => boolean | void} submit - Receives encoded bytes and the active submission flag.
		*/
	constructor( submit ) {

		this._submit = submit;
		this._commands = [];
		this._closed = false;

	}

	_push( op, payload ) {

		if ( this._closed ) throw new Error( 'Command encoder is closed' );
		this._commands.push( command( op, payload ) );
		return this;

	}

	/**
		* Encodes a compute dispatch.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["dispatchCompute"]>[0]} [desc] - Pipeline, descriptor handles, workgroups, and constants.
		* @returns {this} This encoder.
		*/
	dispatchCompute( desc = {} ) {

		const workgroups = desc.workgroups || [ desc.x ?? 1, desc.y ?? 1, desc.z ?? 1 ];
		const payload = new Writer().u32( handle( desc.pipeline ) );
		const srvs = desc.srvs || [];
		const uavs = desc.uavs || [];
		for ( let index = 0; index < 8; index ++ ) payload.u32( handle( srvs[ index ] ) );
		for ( let index = 0; index < 8; index ++ ) payload.u32( handle( uavs[ index ] ) );
		payload.u32( count( workgroups[ 0 ], 1 ) ).u32( count( workgroups[ 1 ], 1 ) ).u32( count( workgroups[ 2 ], 1 ) );
		constants( payload, desc.constants );
		return this._push( OP.DISPATCH_COMPUTE, payload );

	}

	/**
		* Begins a render pass and configures attachments.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["beginRenderPass"]>[0]} [desc] - Color, depth, stencil, and optional shading-rate state.
		* @returns {this} This encoder.
		*/
	beginRenderPass( desc = {} ) {

		const colors = desc.colors || desc.colorAttachments || [];
		const payload = new Writer().u32( count( colors.length, 0, 4 ) );
		for ( let index = 0; index < 4; index ++ ) payload.u32( handle( colors[ index ]?.texture ) );
		for ( let index = 0; index < 4; index ++ ) payload.u32( colors[ index ]?.loadOp === 'clear' ? 1 : 0 );
		for ( let index = 0; index < 4; index ++ ) payload.floats( colors[ index ]?.clear || [ 0, 0, 0, 1 ], 4 );
		payload.u32( handle( desc.depth?.texture || desc.depth ) )
			.u32( ( desc.depth?.loadOp ?? desc.depthLoadOp ) === 'clear' ? 1 : 0 )
			.f32( desc.depth?.clear ?? desc.depthClear ?? 1 );
		const vrs = desc.vrs || desc;
		payload.u32( handle( vrs.texture || vrs.shadingRateImage ) )
			.u32( SHADING_RATES[ vrs.baseRate || vrs.baseShadingRate || '1x1' ] ??
			Number( vrs.baseShadingRate || 0 ) )
			.u32( COMBINERS[ vrs.combiner ?? vrs.shadingRateCombiner ?? 0 ] ?? 0 );
		const stencil = desc.stencil || {};
		payload.u32( ( stencil.loadOp ?? desc.stencilLoadOp ) === 'clear' ? 1 : 0 )
			.u32( stencil.clear ?? desc.stencilClear ?? 0 );
		return this._push( OP.BEGIN_RENDER_PASS, payload );

	}

	/**
		* Ends the active render pass.
		* @returns {this} This encoder.
		*/
	endRenderPass() {

		return this._push( OP.END_RENDER_PASS, new Writer() );

	}

	/**
		* Sets viewport, depth range, and scissor rectangle.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["setViewportScissor"]>[0]} [desc] - Viewport and scissor bounds.
		* @returns {this} This encoder.
		*/
	setViewportScissor( desc = {} ) {

		const x = Number( desc.x ?? 0 );
		const y = Number( desc.y ?? 0 );
		const width = Number( desc.width ?? 1 );
		const height = Number( desc.height ?? 1 );
		return this._push( OP.SET_VIEWPORT_SCISSOR, new Writer()
			.f32( x ).f32( y ).f32( width ).f32( height ).f32( desc.minDepth ?? 0 ).f32( desc.maxDepth ?? 1 )
			.i32( desc.scissorLeft ?? 0 ).i32( desc.scissorTop ?? 0 )
			.i32( desc.scissorRight ?? x + width ).i32( desc.scissorBottom ?? y + height ) );

	}

	/**
		* Encodes an indexed draw with vertex, index, constants, and shader resources.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["drawIndexed"]>[0]} [desc] - Draw state and resource handles.
		* @returns {this} This encoder.
		*/
	drawIndexed( desc = {} ) {

		const vertices = desc.vertexBuffers || [];
		const vHandles = desc.vertexBufferHandles || vertices.map( ( entry ) => entry?.buffer ?? entry );
		const vOffsets = desc.vertexBufferOffsets || vertices.map( ( entry ) => entry?.offset ?? entry?.offsetBytes ?? 0 );
		const vStrides = desc.vertexBufferStrides || vertices.map( ( entry ) => entry?.stride ?? entry?.strideBytes ?? 0 );
		const payload = new Writer().u32( handle( desc.pipeline ) ).u32( count( vHandles.length, 0, 8 ) );
		for ( let index = 0; index < 8; index ++ ) payload.u32( handle( vHandles[ index ] ) );
		for ( let index = 0; index < 8; index ++ ) payload.u32( count( vOffsets[ index ] ) );
		for ( let index = 0; index < 8; index ++ ) payload.u32( count( vStrides[ index ] ) );
		payload.u32( handle( desc.indexBuffer || desc.indexBufferHandle ) )
			.u32( desc.indexFormat === 1 || desc.indexFormat === 'uint32' ? 1 : 0 )
			.u32( count( desc.indexOffsetBytes ) ).u32( count( desc.indexCount ?? desc.indexOrVertexCount ) )
			.u32( count( desc.instanceCount, 1 ) ).u32( count( desc.firstIndex ?? desc.firstIndexOrVertex ) )
			.i32( count( desc.baseVertex ) );
		for ( let index = 0; index < 8; index ++ ) payload.u32( desc.instanceBuffer && ( index === 3 || index === 7 )
			? handle( desc.instanceBuffer ) : handle( desc.cbvHandles?.[ index ] ) );
		for ( let index = 0; index < 8; index ++ ) payload.u32( count( desc.instanceBuffer && index === 3
			? desc.instanceBufferOffset : desc.cbvOffsets?.[ index ] ) );
		const srvs = desc.srvs || desc.srvTextures;
		for ( let index = 0; index < 16; index ++ ) payload.u32( handle( srvs?.[ index ] ) );
		for ( let index = 0; index < 16; index ++ ) payload.u32( count( desc.samplerModes?.[ index ] ) );
		return this._push( OP.DRAW_INDEXED, payload );

	}

	/**
		* Encodes a mesh-shader dispatch.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["dispatchMesh"]>[0]} [desc] - Pipeline, thread groups, and constants.
		* @returns {this} This encoder.
		*/
	dispatchMesh( desc = {} ) {

		const workgroups = desc.workgroups || [ desc.x ?? 1, desc.y ?? 1, desc.z ?? 1 ];
		const payload = new Writer().u32( handle( desc.pipeline ) )
			.u32( count( workgroups[ 0 ], 1 ) ).u32( count( workgroups[ 1 ], 1 ) ).u32( count( workgroups[ 2 ], 1 ) );
		constants( payload, desc.constants );
		return this._push( OP.DISPATCH_MESH, payload );

	}

	/**
		* Encodes compute work for asynchronous queue submission.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["dispatchAsyncCompute"]>[0]} [desc] - Pipeline, thread groups, and constants.
		* @returns {this} This encoder.
		*/
	dispatchAsyncCompute( desc = {} ) {

		const workgroups = desc.workgroups || [ desc.x ?? 1, desc.y ?? 1, desc.z ?? 1 ];
		const payload = new Writer().u32( handle( desc.pipeline ) )
			.u32( count( workgroups[ 0 ], 1 ) ).u32( count( workgroups[ 1 ], 1 ) ).u32( count( workgroups[ 2 ], 1 ) );
		constants( payload, desc.constants );
		return this._push( OP.DISPATCH_ASYNC_COMPUTE, payload );

	}

	/**
		* Encodes a ray-tracing dispatch.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["dispatchRays"]>[0]} [desc] - Pipeline, output, dimensions, and constants.
		* @returns {this} This encoder.
		*/
	dispatchRays( desc = {} ) {

		const output = desc.outputTexture ?? desc.output;
		const outputHandle = output?.kind === 'buffer' || output?.isStorageBuffer ? 0 : handle( output );
		const payload = new Writer().u32( handle( desc.pipeline ) ).u32( outputHandle )
			.u32( count( desc.width ) ).u32( count( desc.height ) ).u32( count( desc.depth, 1 ) );
		constants( payload, desc.constants );
		return this._push( OP.DISPATCH_RAYS, payload );

	}

	/**
		* Encodes an indirect draw or mesh dispatch.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["executeIndirect"]>[0]} [desc] - Pipeline, argument buffer, and count buffer.
		* @returns {this} This encoder.
		*/
	executeIndirect( desc = {} ) {

		const kind = desc.kind === 'mesh' || desc.kind === 1 ? 1 : 0;
		const payload = new Writer().u32( kind ).u32( handle( desc.pipeline ) )
			.u32( handle( desc.argsBuffer ) ).u32( count( desc.argsOffsetBytes ) )
			.u32( count( desc.maxCommandCount, 1 ) ).u32( handle( desc.countBuffer ) )
			.u32( count( desc.countOffsetBytes ) );
		constants( payload, desc.constants );
		return this._push( OP.EXECUTE_INDIRECT, payload );

	}

	/**
		* Signals a fence from a queue.
		* @param {string|number} queue - Queue name or index.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["queueSignal"]>[1]} fence - Fence resource or handle.
		* @param {number} [value=0] - Timeline value.
		* @returns {this} This encoder.
		*/
	queueSignal( queue, fence, value = 0 ) {

		return this._push( OP.QUEUE_SIGNAL, new Writer()
			.u32( QUEUES[ String( queue ).toLowerCase() ] ?? count( queue ) ).u32( handle( fence ) ).u64( value ) );

	}

	/**
		* Makes a queue wait for a fence value.
		* @param {string|number} queue - Queue name or index.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["queueWait"]>[1]} fence - Fence resource or handle.
		* @param {number} [value=0] - Timeline value.
		* @returns {this} This encoder.
		*/
	queueWait( queue, fence, value = 0 ) {

		return this._push( OP.QUEUE_WAIT, new Writer()
			.u32( QUEUES[ String( queue ).toLowerCase() ] ?? count( queue ) ).u32( handle( fence ) ).u64( value ) );

	}

	/**
		* Acquires a pooled transient texture for a pass.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["acquireTransientTexture"]>[0]} texture - Texture resource or handle.
		* @returns {this} This encoder.
		*/
	acquireTransientTexture( texture ) {

		return this._push( OP.ACQUIRE_TRANSIENT_TEXTURE, new Writer().u32( handle( texture ) ).u32( 0 ) );

	}

	/**
		* Releases a transient texture back to its pool.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["releaseTransientTexture"]>[0]} texture - Texture resource or handle.
		* @returns {this} This encoder.
		*/
	releaseTransientTexture( texture ) {

		return this._push( OP.RELEASE_TRANSIENT_TEXTURE, new Writer().u32( handle( texture ) ).u32( 0 ) );

	}

	/**
		* Adds a named GPU timestamp marker.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["timestampMarker"]>[0]} [desc] - Pass identifier, phase, and marker name.
		* @returns {this} This encoder.
		*/
	timestampMarker( desc = {} ) {

		return this._push( OP.TIMESTAMP_MARKER, new Writer().u32( desc.passId ).u32( desc.phase === 'end' ? 1 : 0 )
			.bytes( fixedBytes( desc.name, 32 ) ) );

	}

	/**
		* Encodes creation of a bottom-level acceleration structure.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["createBLAS"]>[0]} [desc] - Geometry buffers, counts, offsets, and flags.
		* @returns {this} This encoder.
		*/
	createBLAS( desc = {} ) {

		return this._push( OP.CREATE_BLAS, new Writer().u32( handle( desc.handle || desc.blas ) )
			.u32( handle( desc.vertexBuffer ) ).u32( count( desc.vertexCount ) ).u32( count( desc.vertexStride, 12 ) )
			.u32( handle( desc.indexBuffer ) ).u32( count( desc.indexCount ) ).u32( desc.flags ?? 0 )
			.u32( count( desc.vertexByteOffset ) ).u32( count( desc.indexByteOffset ) ).u32( count( desc.geometryFlags ) ) );

	}

	/**
		* Updates an existing bottom-level acceleration structure.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateBLAS"]>[0]} blas - Acceleration structure or handle.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateBLAS"]>[1]} [desc] - Replacement geometry data.
		* @returns {this} This encoder.
		*/
	updateBLAS( blas, desc = {} ) {

		const geometryFlags = desc.geometryFlags ??
		( desc.opaque === false ? 1 : 0 );
		return this._push( OP.UPDATE_BLAS, new Writer().u32( handle( blas ) )
			.u32( handle( desc.vertexBuffer ) ).u32( count( desc.vertexCount ) ).u32( count( desc.vertexStride, 12 ) )
			.u32( handle( desc.indexBuffer ) ).u32( count( desc.indexCount ) ).u32( count( desc.vertexByteOffset ) )
			.u32( count( desc.indexByteOffset ) ).u32( count( geometryFlags ) ) );

	}

	/**
		* Updates top-level instances from bottom-level acceleration structures.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateTLAS"]>[0]} tlas - Top-level structure or handle.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["updateTLAS"]>[1]} [instances] - Instance transforms and descriptors.
		* @returns {this} This encoder.
		*/
	updateTLAS( tlas, instances = [] ) {

		const payload = new Writer().u32( handle( tlas ) ).u32( instances.length ).u32( 0 );
		for ( const instance of instances ) {

			payload.u32( handle( instance.blas ) ).u32( instance.instanceId ?? 0 ).u32( instance.mask ?? 0xFF )
				.u32( instance.flags ?? 0 ).floats( instance.transform || [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 ], 12 );

		}

		return this._push( OP.UPDATE_TLAS, payload );

	}

	/**
		* Requests a buffer readback.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["readbackBuffer"]>[0]} buffer - Source buffer.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["readbackBuffer"]>[1]} [desc] - Byte range and request identifier.
		* @returns {this} This encoder.
		*/
	readbackBuffer( buffer, desc = {} ) {

		return this._push( OP.READBACK_BUFFER, new Writer().u32( handle( buffer ) ).u32( count( desc.offsetBytes ) )
			.u32( count( desc.dataBytes ) ).u32( desc.requestId ?? 0 ) );

	}

	/**
		* Encodes a temporal or vendor denoising pass.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["runDenoiserPass"]>[0]} [desc] - Inputs, outputs, history reset, and camera state.
		* @returns {this} This encoder.
		*/
	runDenoiserPass( desc = {} ) {

		const p = new Writer().u32( DENOISERS[ desc.backend || 'temporal' ] ?? 0 )
			.u32( handle( desc.colorIn ) ).u32( handle( desc.depth ) ).u32( handle( desc.mvec ) )
			.u32( handle( desc.diffAlbedo ) ).u32( handle( desc.specAlbedo ) ).u32( handle( desc.normalRough ) )
			.u32( handle( desc.colorOut ) ).u32( desc.resetHistory ? 1 : 0 )
			.f32( desc.jitterX ?? 0 ).f32( desc.jitterY ?? 0 ).f32( desc.frameTimeDeltaMs ?? 16.67 )
			.u32( handle( desc.specHitDist ) ).u32( desc.depthInverted ? 1 : 0 ).u32( desc.dlssMode ?? 1 )
			.u32( desc.viewMatrix && desc.projMatrix ? 1 : 0 );
		p.floats( desc.viewMatrix, 16 ).floats( desc.projMatrix, 16 )
			.floats( desc.prevViewMatrix, 16 ).floats( desc.prevProjMatrix, 16 )
			.floats( desc.cameraPos, 4 ).f32( desc.sharpness ?? 0 );
		return this._push( OP.RUN_DENOISER, p );

	}

	/**
		* Encodes ReSTIR direct illumination.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["runRestirDiPass"]>[0]} [desc] - Scene, light, output, camera, and sampling settings.
		* @returns {this} This encoder.
		*/
	runRestirDiPass( desc = {} ) {

		const p = new Writer().u32( handle( desc.tlas ) ).u32( handle( desc.lightsBuffer ) ).u32( handle( desc.colorOut ) )
			.u32( count( desc.lightCount, 1 ) ).u32( ( desc.useCanvasDepth ? 1 : 0 ) | ( desc.resetHistory ? 2 : 0 ) |
			( desc.splitCompare ? 4 : 0 ) ).floats( desc.invViewProj, 16 ).floats( desc.cameraPos || [ 0, 2, 6 ], 3 )
			.f32( desc.ambient ?? 0.04 ).f32( desc.exposure ?? 1.15 ).f32( desc.bias ?? 0.03 )
			.f32( desc.splitRatio ?? 0.35 ).u32( 0 );
		return this._push( OP.RUN_RESTIR_DI, p );

	}

	/**
		* Encodes ReSTIR indirect illumination.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["runRestirGiPass"]>[0]} [desc] - Scene, output, camera, and sampling settings.
		* @returns {this} This encoder.
		*/
	runRestirGiPass( desc = {} ) {

		const p = new Writer().u32( handle( desc.tlas ) ).u32( handle( desc.colorOut ) )
			.u32( ( desc.useCanvasDepth ? 1 : 0 ) | ( desc.resetHistory ? 2 : 0 ) | ( desc.splitCompare ? 4 : 0 ) ).u32( 0 )
			.floats( desc.invViewProj, 16 ).floats( desc.cameraPos || [ 0, 2, 6 ], 3 ).f32( desc.skyIntensity ?? 0.4 )
			.floats( desc.sunDir || [ 0.35, 0.85, 0.35 ], 3 ).f32( desc.giStrength ?? 1.15 )
			.f32( desc.exposure ?? 1.05 ).f32( desc.bias ?? 0.025 ).f32( desc.splitRatio ?? 0.38 ).u32( 0 );
		return this._push( OP.RUN_RESTIR_GI, p );

	}

	/**
		* Composites a source texture with a blend mode.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["compositeToCanvas"]>[0]} [desc] - Source, mode, opacity, and alpha policy.
		* @returns {this} This encoder.
		* @throws {TypeError} When the blend mode is unknown.
		*/
	compositeToCanvas( desc = {} ) {

		const requestedMode = desc.mode || 'replace';
		const numeric = typeof requestedMode === 'number' && Number.isInteger( requestedMode ) &&
			requestedMode >= 0 && requestedMode <= 0xffffffff;
		const base = numeric ? requestedMode : COMPOSITE_MODES[ requestedMode ];
		if ( base === undefined ) throw new TypeError( `Unknown composite mode: ${desc.mode}` );
		const mode = ( base | ( desc.preserveSourceAlpha === true ? 1 << 8 : 0 ) ) >>> 0;
		return this._push( OP.COMPOSITE_CANVAS, new Writer().u32( handle( desc.source ) )
			.u32( mode ).f32( desc.opacity ?? 1 ).u32( 0 ) );

	}

	/**
		* Encodes preallocation of a pooled transient texture.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["createTransientTexture"]>[0]} [desc] - Size, format, usage, and lifetime bounds.
		* @returns {this} This encoder.
		*/
	createTransientTexture( desc = {} ) {

		return this._push( OP.CREATE_TRANSIENT_TEXTURE, new Writer().u32( handle( desc.handle || desc.texture ) )
			.u32( count( desc.width ) ).u32( count( desc.height ) ).u32( desc.format ).u32( desc.usage )
			.u32( count( desc.mipLevels, 1 ) ).u32( count( desc.arrayLayers, 1 ) ).u32( desc.bindlessToken ?? 0 )
			.u32( desc.aliasGroup ?? 0 ).u32( count( desc.lifetimeStartPass ) ).u32( count( desc.lifetimeEndPass ) ) );

	}

	/**
		* Sets the Reflex latency mode.
		* @param {string|number} mode - Off, on, boost, or numeric mode.
		* @returns {this} This encoder.
		* @throws {TypeError} When the mode is invalid.
		*/
	setReflexMode( mode ) {

		const numeric = typeof mode === 'string'
			? Object.freeze( { off: 0, on: 1, boost: 2 } )[ mode.toLowerCase() ]
			: Number( mode );
		if ( ! Number.isInteger( numeric ) || numeric < 0 || numeric > 2 ) {

			throw new TypeError( `Invalid Reflex mode: ${mode}` );

		}

		return this._push( OP.SET_REFLEX_MODE, new Writer().u32( numeric ).u32( 0 ) );

	}

	/**
		* Advances a hardware video texture.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["stepVideoTexture"]>[0]} texture - Video texture or handle.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["stepVideoTexture"]>[1]} [options] - Frame index, loop, and playback time.
		* @returns {this} This encoder.
		*/
	stepVideoTexture( texture, options = {} ) {

		const loop = options.loop === true ? 1 : 0;
		return this._push( OP.STEP_VIDEO_TEXTURE, new Writer()
			.u32( handle( texture ) ).u32( count( options.frameIndex ) )
			.u32( loop ).f32( Number.isFinite( Number( options.playbackTimeSec ) )
				? Number( options.playbackTimeSec ) : 0 ) );

	}

	/**
		* Closes the encoder and returns all recorded commands.
		* @returns {Uint8Array} Encoded command bytes.
		*/
	finish() {

		this._closed = true;
		const length = this._commands.reduce( ( sum, bytes ) => sum + bytes.byteLength, 0 );
		const out = new Uint8Array( length );
		let offset = 0;
		for ( const bytes of this._commands ) {

			out.set( bytes, offset ); offset += bytes.byteLength;

		}

		return out;

	}

	/**
		* Finishes and submits the command stream.
		* @param {boolean} [active=true] - Whether to mark the submission active.
		* @returns {boolean | void} Result returned by the submit callback.
		*/
	submit( active = true ) {

		const bytes = this.finish();
		return this._submit( bytes, active );

	}

}
