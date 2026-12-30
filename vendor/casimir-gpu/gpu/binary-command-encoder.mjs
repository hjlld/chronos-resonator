import {
	BARRIER_KINDS, BARRIER_RESOURCE_KINDS, COMBINERS, COMPOSITE_MODES, CONST_FLAG_EXPLICIT_SYNC,
	CONST_FLAG_INDIRECT_STRIDE_20, OP, QUEUES, RESOURCE_STATES, SHADING_RATES, constants, count, handle,
} from './binary-command-common.mjs';
import { installBinaryCommandResourceMethods } from './binary-command-resource-methods.mjs';
import { textureFormatEnum } from './src/helpers.mjs';

/** Encodes GPU work into a compact binary command stream. */
export class BinaryCommandEncoder {

	/**
		* Creates an encoder whose completed stream is sent to a submit callback.
		* @param {(bytes: Uint8Array, active?: boolean) => boolean | void} submit - Receives encoded bytes and the active submission flag.
		*/
	constructor( submit ) {

		this._submit = submit;
		this._capacity = 64 * 1024;
		this._buffer = new ArrayBuffer( this._capacity );
		this._view = new DataView( this._buffer );
		this._byteView = new Uint8Array( this._buffer );
		this._cursor = 0;
		this._commandStart = 0;
		this._closed = false;

	}

	_ensure( additional ) {

		const required = this._cursor + additional;
		if ( required <= this._capacity ) return;
		while ( this._capacity < required ) this._capacity *= 2;
		const replacement = new ArrayBuffer( this._capacity );
		new Uint8Array( replacement ).set( this._byteView.subarray( 0, this._cursor ) );
		this._buffer = replacement;
		this._view = new DataView( replacement );
		this._byteView = new Uint8Array( replacement );

	}

	_begin( op ) {

		this._ensure( 8 );
		this._commandStart = this._cursor;
		this._view.setUint32( this._cursor, op, true );
		this._view.setUint32( this._cursor + 4, 0, true );
		this._cursor += 8;
		return this;

	}

	_push( op ) {

		if ( this._closed ) throw new Error( 'Command encoder is closed' );
		if ( this._view.getUint32( this._commandStart, true ) !== op ) throw new Error( 'Command header does not match opcode' );
		const byteLength = this._cursor - this._commandStart;
		if ( ( byteLength & 3 ) !== 0 ) throw new RangeError( 'Binary command payload is not 4-byte aligned' );
		this._view.setUint32( this._commandStart + 4, byteLength, true );
		return this;

	}

	_u32( value ) {

		this._ensure( 4 ); this._view.setUint32( this._cursor, Number( value ) >>> 0, true );
		this._cursor += 4; return this;

	}

	_i32( value ) {

		this._ensure( 4 ); this._view.setInt32( this._cursor, Number( value ) | 0, true );
		this._cursor += 4; return this;

	}

	_f32( value ) {

		this._ensure( 4 ); this._view.setFloat32( this._cursor, Number( value ), true );
		this._cursor += 4; return this;

	}

	_u64( value ) {

		this._ensure( 8 ); this._view.setBigUint64( this._cursor, BigInt( value ), true );
		this._cursor += 8; return this;

	}

	_bytes( value ) {

		const bytes = value instanceof Uint8Array ? value : new Uint8Array( value );
		this._ensure( bytes.byteLength );
		this._byteView.set( bytes, this._cursor ); this._cursor += bytes.byteLength;
		return this;

	}

	_floats( values = [], length = values.length, fallback = 0 ) {

		for ( let index = 0; index < length; index ++ ) this._f32( values[ index ] ?? fallback );
		return this;

	}

	/**
		* Encodes a compute dispatch.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["dispatchCompute"]>[0]} [desc] - Pipeline, descriptor handles, workgroups, and constants.
		* @returns {this} This encoder.
		*/
	dispatchCompute( desc = {} ) {

		const workgroups = desc.workgroups || [ desc.x ?? 1, desc.y ?? 1, desc.z ?? 1 ];
		const payload = this._begin( OP.DISPATCH_COMPUTE )._u32( handle( desc.pipeline ) );
		const srvs = desc.srvs || [];
		const uavs = desc.uavs || [];
		for ( let index = 0; index < 8; index ++ ) payload._u32( handle( srvs[ index ] ) );
		for ( let index = 0; index < 8; index ++ ) payload._u32( handle( uavs[ index ] ) );
		payload._u32( count( workgroups[ 0 ], 1 ) )._u32( count( workgroups[ 1 ], 1 ) )._u32( count( workgroups[ 2 ], 1 ) );
		constants( payload, desc.constants, desc.explicitSync === true || desc.sync === 'explicit' );
		return this._push( OP.DISPATCH_COMPUTE );

	}

	/**
		* Encodes an explicit batch of resource transition, per-resource UAV, or aliasing barriers.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["barrier"]>[0]} entries - Barrier descriptors.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["barrier"]>[1]} [options] - Target queue hint.
		* @returns {this} This encoder.
		*/
	barrier( entries = [], options = {} ) {

		if ( ! Array.isArray( entries ) || entries.length === 0 ) return this;
		const queue = QUEUES[ String( options.queue ?? 'direct' ).toLowerCase() ] ?? count( options.queue );
		const limited = entries.length > 256 ? entries.slice( 0, 256 ) : entries;
		const payload = this._begin( OP.RESOURCE_BARRIER )._u32( limited.length )._u32( queue );
		for ( const entry of limited ) {

			const kind = typeof entry.kind === 'number'
				? entry.kind : ( BARRIER_KINDS[ String( entry.kind ?? 'transition' ).toLowerCase() ] ?? 0 );
			const res = entry.resource ?? entry.texture ?? entry.buffer ?? entry.tlas;
			let resKind = typeof entry.resourceKind === 'number'
				? entry.resourceKind
				: BARRIER_RESOURCE_KINDS[ String( entry.resourceKind ?? '' ).toLowerCase() ];
			if ( resKind === undefined ) {

				resKind = entry.buffer || res?.kind === 'buffer' || res?.isStorageBuffer ? 1
					: ( entry.tlas || res?.kind === 'tlas' ? 2 : 0 );

			}

			const rawState = entry.stateAfter ?? entry.state;
			const stateAfter = typeof rawState === 'number'
				? rawState
				: ( RESOURCE_STATES[ String( rawState ?? 'common' ).toLowerCase() ] ?? 0 );
			const subresource = entry.subresource === undefined || entry.subresource === null
				? 0xffffffff : count( entry.subresource );
			payload._u32( kind )._u32( resKind )._u32( handle( res ) )
				._u32( subresource )._u32( stateAfter )._u32( 0 );

		}

		return this._push( OP.RESOURCE_BARRIER );

	}

	/**
		* Zero-CPU GPU clear of a raw bindless UAV buffer.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["clearUavUint"]>[0]} buffer - Raw bindless storage buffer.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["clearUavUint"]>[1]} [values] - Four uint32 clear values.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["clearUavUint"]>[2]} [options] - Target queue hint.
		* @returns {this} This encoder.
		*/
	clearUavUint( buffer, values = [ 0, 0, 0, 0 ], options = {} ) {

		const queue = QUEUES[ String( options.queue ?? 'direct' ).toLowerCase() ] ?? count( options.queue );
		const payload = this._begin( OP.CLEAR_UAV_UINT )._u32( handle( buffer ) )._u32( queue );
		for ( let i = 0; i < 4; i ++ ) payload._u32( values?.[ i ] ?? 0 );
		return this._push( OP.CLEAR_UAV_UINT );

	}

	/**
		* Zero-fills a 4-byte-aligned sub-range of any raw or structured GPU buffer on the GPU timeline.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["clearBuffer"]>[0]} buffer - Destination GPU buffer.
		* @param {number} [offsetBytes=0] - 4-byte aligned byte offset into the buffer.
		* @param {number} [sizeBytes=0] - 4-byte aligned byte length to clear (0 clears to the end of the buffer).
		* @param {Record<string, unknown>} [options] - Target queue hint (`direct` or `compute`).
		* @returns {this} This encoder.
		*/
	clearBuffer( buffer, offsetBytes = 0, sizeBytes = 0, options = {} ) {

		const queue = QUEUES[ String( options.queue ?? 'direct' ).toLowerCase() ] ?? count( options.queue );
		this._begin( OP.CLEAR_BUFFER )
			._u32( handle( buffer ) )
			._u32( count( offsetBytes ) )
			._u32( count( sizeBytes ) )
			._u32( queue );
		return this._push( OP.CLEAR_BUFFER );

	}

	/**
		* Begins a render pass and configures attachments.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["beginRenderPass"]>[0]} [desc] - Color, depth, stencil, and optional shading-rate state.
		* @returns {this} This encoder.
		*/
	beginRenderPass( desc = {} ) {

		const colors = desc.colors || desc.colorAttachments || [];
		const colorCount = count( colors.length, 0, 4 );
		const depthHandle = handle( desc.depth?.texture || desc.depth );
		const payload = this._begin( OP.BEGIN_RENDER_PASS )._u32( colorCount );
		for ( let index = 0; index < 4; index ++ ) payload._u32( handle( colors[ index ]?.texture ) );
		for ( let index = 0; index < 4; index ++ ) payload._u32( colors[ index ]?.loadOp === 'clear' ? 1 : 0 );
		for ( let index = 0; index < 4; index ++ ) payload._floats( colors[ index ]?.clear || [ 0, 0, 0, 1 ], 4 );
		payload._u32( depthHandle )
			._u32( ( desc.depth?.loadOp ?? desc.depthLoadOp ) === 'clear' ? 1 : 0 )
			._f32( desc.depth?.clear ?? desc.depthClear ?? 1 );
		const vrs = desc.vrs || desc;
		payload._u32( handle( vrs.texture || vrs.shadingRateImage ) )
			._u32( SHADING_RATES[ vrs.baseRate || vrs.baseShadingRate || '1x1' ] ??
			Number( vrs.baseShadingRate || 0 ) )
			._u32( COMBINERS[ vrs.combiner ?? vrs.shadingRateCombiner ?? 0 ] ?? 0 );
		const stencil = desc.stencil || {};
		payload._u32( ( stencil.loadOp ?? desc.stencilLoadOp ) === 'clear' ? 1 : 0 )
			._u32( stencil.clear ?? desc.stencilClear ?? 0 );
		const renderWidth = Math.max( 0, Math.trunc( Number( desc.width ?? desc.renderWidth ?? 0 ) || 0 ) );
		const renderHeight = Math.max( 0, Math.trunc( Number( desc.height ?? desc.renderHeight ?? 0 ) || 0 ) );
		const colorLayers = [ 0, 1, 2, 3 ].map( ( i ) => count( colors[ i ]?.arrayLayer ) );
		const colorMips = [ 0, 1, 2, 3 ].map( ( i ) => count( colors[ i ]?.mipLevel ) );
		const depthLayer = count( desc.depth?.arrayLayer );
		const depthMip = count( desc.depth?.mipLevel );
		const hasSubresource = depthLayer > 0 || depthMip > 0 ||
			colorLayers.some( ( v ) => v > 0 ) || colorMips.some( ( v ) => v > 0 );
		if ( hasSubresource ) {

			payload._u32( renderWidth )._u32( renderHeight );
			for ( let i = 0; i < 4; i ++ ) payload._u32( colorLayers[ i ] );
			for ( let i = 0; i < 4; i ++ ) payload._u32( colorMips[ i ] );
			payload._u32( depthLayer )._u32( depthMip );

		} else if ( colorCount === 0 && depthHandle === 0 && renderWidth > 0 && renderHeight > 0 ) {

			payload._u32( renderWidth )._u32( renderHeight );

		}

		return this._push( OP.BEGIN_RENDER_PASS );

	}

	/**
		* Ends the active render pass.
		* @returns {this} This encoder.
		*/
	endRenderPass() {

		return this._push( OP.END_RENDER_PASS, this._begin( OP.END_RENDER_PASS ) );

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
		return this._push( OP.SET_VIEWPORT_SCISSOR, this._begin( OP.SET_VIEWPORT_SCISSOR )
			._f32( x )._f32( y )._f32( width )._f32( height )._f32( desc.minDepth ?? 0 )._f32( desc.maxDepth ?? 1 )
			._i32( desc.scissorLeft ?? 0 )._i32( desc.scissorTop ?? 0 )
			._i32( desc.scissorRight ?? x + width )._i32( desc.scissorBottom ?? y + height ) );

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
		const vbCount = count( vHandles.length, 0, 16 );
		const payload = this._begin( OP.DRAW_INDEXED )._u32( handle( desc.pipeline ) )._u32( vbCount );
		for ( let index = 0; index < 8; index ++ ) payload._u32( handle( vHandles[ index ] ) );
		for ( let index = 0; index < 8; index ++ ) payload._u32( count( vOffsets[ index ] ) );
		for ( let index = 0; index < 8; index ++ ) payload._u32( count( vStrides[ index ] ) );
		payload._u32( handle( desc.indexBuffer || desc.indexBufferHandle ) )
			._u32( desc.indexFormat === 1 || desc.indexFormat === 'uint32' ? 1 : 0 )
			._u32( count( desc.indexOffsetBytes ) )._u32( count( desc.indexCount ?? desc.indexOrVertexCount ) )
			._u32( count( desc.instanceCount, 1 ) )._u32( count( desc.firstIndex ?? desc.firstIndexOrVertex ) )
			._i32( count( desc.baseVertex ) );
		for ( let index = 0; index < 8; index ++ ) payload._u32( desc.instanceBuffer && ( index === 3 || index === 7 )
			? handle( desc.instanceBuffer ) : handle( desc.cbvHandles?.[ index ] ) );
		for ( let index = 0; index < 8; index ++ ) payload._u32( count( desc.instanceBuffer && index === 3
			? desc.instanceBufferOffset : desc.cbvOffsets?.[ index ] ) );
		const srvs = desc.srvs || desc.srvTextures;
		for ( let index = 0; index < 16; index ++ ) payload._u32( handle( srvs?.[ index ] ) );
		for ( let index = 0; index < 16; index ++ ) payload._u32( count( desc.samplerModes?.[ index ] ) );
		if ( vbCount > 8 ) {

			for ( let index = 8; index < 16; index ++ ) payload._u32( handle( vHandles[ index ] ) );
			for ( let index = 8; index < 16; index ++ ) payload._u32( count( vOffsets[ index ] ) );
			for ( let index = 8; index < 16; index ++ ) payload._u32( count( vStrides[ index ] ) );

		}

		return this._push( OP.DRAW_INDEXED );

	}

	/**
		* Encodes a mesh-shader dispatch.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["dispatchMesh"]>[0]} [desc] - Pipeline, thread groups, and constants.
		* @returns {this} This encoder.
		*/
	dispatchMesh( desc = {} ) {

		const workgroups = desc.workgroups || [ desc.x ?? 1, desc.y ?? 1, desc.z ?? 1 ];
		const payload = this._begin( OP.DISPATCH_MESH )._u32( handle( desc.pipeline ) )
			._u32( count( workgroups[ 0 ], 1 ) )._u32( count( workgroups[ 1 ], 1 ) )._u32( count( workgroups[ 2 ], 1 ) );
		constants( payload, desc.constants, desc.explicitSync === true || desc.sync === 'explicit' );
		return this._push( OP.DISPATCH_MESH );

	}

	/**
		* Encodes compute work for asynchronous queue submission.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["dispatchAsyncCompute"]>[0]} [desc] - Pipeline, thread groups, and constants.
		* @returns {this} This encoder.
		*/
	dispatchAsyncCompute( desc = {} ) {

		const workgroups = desc.workgroups || [ desc.x ?? 1, desc.y ?? 1, desc.z ?? 1 ];
		const payload = this._begin( OP.DISPATCH_ASYNC_COMPUTE )._u32( handle( desc.pipeline ) )
			._u32( count( workgroups[ 0 ], 1 ) )._u32( count( workgroups[ 1 ], 1 ) )._u32( count( workgroups[ 2 ], 1 ) );
		constants( payload, desc.constants, desc.explicitSync === true || desc.sync === 'explicit' );
		return this._push( OP.DISPATCH_ASYNC_COMPUTE );

	}

	/**
		* Encodes a ray-tracing dispatch.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["dispatchRays"]>[0]} [desc] - Pipeline, output, dimensions, and constants.
		* @returns {this} This encoder.
		*/
	dispatchRays( desc = {} ) {

		const output = desc.outputTexture ?? desc.output;
		const outputHandle = output?.kind === 'buffer' || output?.isStorageBuffer ? 0 : handle( output );
		const payload = this._begin( OP.DISPATCH_RAYS )._u32( handle( desc.pipeline ) )._u32( outputHandle )
			._u32( count( desc.width ) )._u32( count( desc.height ) )._u32( count( desc.depth, 1 ) );
		constants( payload, desc.constants, desc.explicitSync === true || desc.sync === 'explicit' );
		return this._push( OP.DISPATCH_RAYS );

	}

	/**
		* Encodes an indirect compute, mesh, or bindless indexed-draw dispatch.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["executeIndirect"]>[0]} [desc] - Pipeline, argument buffer, and count buffer.
		* @returns {this} This encoder.
		*/
	executeIndirect( desc = {} ) {

		if ( desc.kind === 'drawIndexed' || desc.kind === 'draw' || desc.kind === 2 ) {

			return this.executeIndirectDrawIndexed( desc );

		}

		const kind = desc.kind === 'mesh' || desc.kind === 'dispatchMesh' || desc.kind === 1 ? 1 : 0;
		const payload = this._begin( OP.EXECUTE_INDIRECT )._u32( kind )._u32( handle( desc.pipeline ) )
			._u32( handle( desc.argsBuffer ) )._u32( count( desc.argsOffsetBytes ) )
			._u32( count( desc.maxCommandCount, 1 ) )._u32( handle( desc.countBuffer ) )
			._u32( count( desc.countOffsetBytes ) );
		constants( payload, desc.constants, desc.explicitSync === true || desc.sync === 'explicit' );
		return this._push( OP.EXECUTE_INDIRECT );

	}

	/**
		* Encodes a GPU-driven bindless DrawIndexed ExecuteIndirect (24-byte Casimir stride by default, or 20-byte standard D3D12/WebGPU stride when `argsStride === 20`).
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["executeIndirectDrawIndexed"]>[0]} [desc] - Bindless graphics pipeline, index buffer, args/count buffers, stride, and constants.
		* @returns {this} This encoder.
		*/
	executeIndirectDrawIndexed( desc = {} ) {

		const payload = this._begin( OP.EXECUTE_INDIRECT_DRAW_INDEXED )
			._u32( handle( desc.pipeline ) )
			._u32( handle( desc.indexBuffer ?? desc.indexBufferHandle ) )
			._u32( desc.indexFormat === 1 || desc.indexFormat === 'uint32' ? 1 : 0 )
			._u32( count( desc.indexOffsetBytes ) )
			._u32( handle( desc.argsBuffer ) )
			._u32( count( desc.argsOffsetBytes ) )
			._u32( count( desc.maxCommandCount, 1 ) )
			._u32( handle( desc.countBuffer ) )
			._u32( count( desc.countOffsetBytes ) );
		const n = count( desc.constants?.length, 0, 64 );
		let flags = n;
		if ( desc.explicitSync === true || desc.sync === 'explicit' ) flags = ( flags | CONST_FLAG_EXPLICIT_SYNC ) >>> 0;
		if ( Number( desc.argsStride ) === 20 || desc.drawId === false ) flags = ( flags | CONST_FLAG_INDIRECT_STRIDE_20 ) >>> 0;
		payload._u32( flags );
		for ( let index = 0; index < 64; index ++ ) payload._u32( desc.constants?.[ index ] ?? 0 );
		return this._push( OP.EXECUTE_INDIRECT_DRAW_INDEXED );

	}

	/**
		* Signals a fence from a queue.
		* @param {string|number} queue - Queue name or index.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["queueSignal"]>[1]} fence - Fence resource or handle.
		* @param {number} [value=0] - Timeline value.
		* @returns {this} This encoder.
		*/
	queueSignal( queue, fence, value = 0 ) {

		return this._push( OP.QUEUE_SIGNAL, this._begin( OP.QUEUE_SIGNAL )
			._u32( QUEUES[ String( queue ).toLowerCase() ] ?? count( queue ) )._u32( handle( fence ) )._u64( value ) );

	}

	/**
		* Makes a queue wait for a fence value.
		* @param {string|number} queue - Queue name or index.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["queueWait"]>[1]} fence - Fence resource or handle.
		* @param {number} [value=0] - Timeline value.
		* @returns {this} This encoder.
		*/
	queueWait( queue, fence, value = 0 ) {

		return this._push( OP.QUEUE_WAIT, this._begin( OP.QUEUE_WAIT )
			._u32( QUEUES[ String( queue ).toLowerCase() ] ?? count( queue ) )._u32( handle( fence ) )._u64( value ) );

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
		return this._push( OP.COMPOSITE_CANVAS, this._begin( OP.COMPOSITE_CANVAS )._u32( handle( desc.source ) )
			._u32( mode )._f32( desc.opacity ?? 1 )._u32( 0 ) );

	}

	/**
		* Encodes preallocation of a pooled transient texture.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["createTransientTexture"]>[0]} [desc] - Size, format, usage, and lifetime bounds.
		* @returns {this} This encoder.
		*/
	createTransientTexture( desc = {} ) {

		return this._push( OP.CREATE_TRANSIENT_TEXTURE,
			this._begin( OP.CREATE_TRANSIENT_TEXTURE )._u32( handle( desc.handle || desc.texture ) )
				._u32( count( desc.width ) )._u32( count( desc.height ) )
				._u32( textureFormatEnum( desc.format ) )._u32( desc.usage )
				._u32( count( desc.mipLevels, 1 ) )._u32( count( desc.arrayLayers, 1 ) )._u32( desc.bindlessToken ?? 0 )
				._u32( desc.aliasGroup ?? 0 )._u32( count( desc.lifetimeStartPass ) )._u32( count( desc.lifetimeEndPass ) ) );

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

		return this._push( OP.SET_REFLEX_MODE, this._begin( OP.SET_REFLEX_MODE )._u32( numeric )._u32( 0 ) );

	}

	/**
	 * Publishes native D3D12 depth, motion-vector, and camera guides for frame generation.
	 * @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["setFrameGenerationInputs"]>[0]} inputs - Render-resolution guides and camera state.
	 * @returns {this} This encoder.
	 */
	setFrameGenerationInputs( inputs ) {

		if ( ! inputs?.depth || ! inputs?.motionVectors ) {

			throw new TypeError( 'Frame generation requires depth and motionVectors textures' );

		}

		const view = inputs.viewMatrix || new Float32Array( 16 );
		const projection = inputs.projectionMatrix || new Float32Array( 16 );
		const position = inputs.cameraPosition || new Float32Array( 3 );
		const payload = this._begin( OP.SET_FRAME_GENERATION_INPUTS )
			._u32( handle( inputs.depth ) )._u32( handle( inputs.motionVectors ) )
			._u32( count( inputs.renderWidth, 1 ) )._u32( count( inputs.renderHeight, 1 ) )
			._f32( Number( inputs.jitterX ) || 0 )._f32( Number( inputs.jitterY ) || 0 )
			._f32( Number( inputs.frameTimeDeltaMs ) || 1000 / 60 )
			._f32( Number( inputs.cameraNear ) || 0.08 )._f32( Number( inputs.cameraFar ) || 140 )
			._f32( Number( inputs.cameraFovVertical ) || Math.PI / 4 )
			._u32( inputs.reset === true ? 1 : 0 )
			._u32( inputs.depthInverted === false ? 0 : 1 );
		for ( let index = 0; index < 16; index ++ ) payload._f32( Number( view[ index ] ) || 0 );
		for ( let index = 0; index < 16; index ++ ) payload._f32( Number( projection[ index ] ) || 0 );
		payload._f32( Number( position.x ?? position[ 0 ] ) || 0 )
			._f32( Number( position.y ?? position[ 1 ] ) || 0 )
			._f32( Number( position.z ?? position[ 2 ] ) || 0 )._f32( 1 );
		return this._push( OP.SET_FRAME_GENERATION_INPUTS );

	}

	/**
		* Advances a hardware video texture.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["stepVideoTexture"]>[0]} texture - Video texture or handle.
		* @param {Parameters<import('@casimir-gpu/gpu').BinaryCommandEncoder["stepVideoTexture"]>[1]} [options] - Frame index, loop, and playback time.
		* @returns {this} This encoder.
		*/
	stepVideoTexture( texture, options = {} ) {

		const loop = options.loop === true ? 1 : 0;
		return this._push( OP.STEP_VIDEO_TEXTURE, this._begin( OP.STEP_VIDEO_TEXTURE )
			._u32( handle( texture ) )._u32( count( options.frameIndex ) )
			._u32( loop )._f32( Number.isFinite( Number( options.playbackTimeSec ) )
				? Number( options.playbackTimeSec ) : 0 ) );

	}

	/**
		* Number of command bytes encoded so far in this encoder.
		* @type {number}
		*/
	get byteLength() {

		return this._cursor;

	}

	/**
		* Closes the encoder and returns all recorded commands.
		* @returns {Uint8Array} Encoded command bytes.
		*/
	finish() {

		this._closed = true;
		return this._byteView.subarray( 0, this._cursor );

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

installBinaryCommandResourceMethods( BinaryCommandEncoder );
