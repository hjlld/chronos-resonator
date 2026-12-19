import { BinaryCommandEncoder } from '@casimir-gpu/gpu/binary-command-encoder';
import { createLegacyCommandEncoder } from './legacy-encoder.mjs';
import { makeResource, normalizeStencilCompare, normalizeStencilOp, unwrap } from './helpers.mjs';
import {
	BlendMode, BlasFlags, CullMode, DepthFunc, GpuTextureFormat,
} from './constants.mjs';

const formatNames = Object.freeze( {
	'rgba8unorm': GpuTextureFormat.RGBA8_UNORM,
	'rgba16float': GpuTextureFormat.RGBA16_FLOAT,
	'r32float': GpuTextureFormat.R32_FLOAT,
	'rg16float': GpuTextureFormat.RG16_FLOAT,
	'bgra8unorm': GpuTextureFormat.BGRA8_UNORM,
	'r32uint': GpuTextureFormat.R32_UINT,
	'rg32uint': GpuTextureFormat.RG32_UINT,
	'r8uint': GpuTextureFormat.R8_UINT,
	'd32float': GpuTextureFormat.D32_FLOAT,
	'depth32float': GpuTextureFormat.D32_FLOAT,
	'bc6h-uf16': GpuTextureFormat.BC6H_UF16,
	'bc7-unorm': GpuTextureFormat.BC7_UNORM,
	'bc1-unorm': GpuTextureFormat.BC1_UNORM,
	'bc1-unorm-srgb': GpuTextureFormat.BC1_UNORM_SRGB,
	'bc3-unorm': GpuTextureFormat.BC3_UNORM,
	'bc3-unorm-srgb': GpuTextureFormat.BC3_UNORM_SRGB,
	'bc4-unorm': GpuTextureFormat.BC4_UNORM,
	'bc5-unorm': GpuTextureFormat.BC5_UNORM,
	'bc7-unorm-srgb': GpuTextureFormat.BC7_UNORM_SRGB,
	'bc2-unorm': GpuTextureFormat.BC2_UNORM,
	'bc2-unorm-srgb': GpuTextureFormat.BC2_UNORM_SRGB,
	'bc6h-sf16': GpuTextureFormat.BC6H_SF16,
	'rgba8unorm-srgb': GpuTextureFormat.RGBA8_UNORM_SRGB,
	'depth32float-stencil8': GpuTextureFormat.D32_FLOAT_S8X24_UINT,
	'd32float-s8uint': GpuTextureFormat.D32_FLOAT_S8X24_UINT,
	'rgba32float': GpuTextureFormat.RGBA32_FLOAT,
	'rg32float': GpuTextureFormat.RG32_FLOAT,
	'none': GpuTextureFormat.INVALID,
	'invalid': GpuTextureFormat.INVALID,
} );

function enumValue( value, names, fallback ) {

	if ( typeof value === 'number' && Number.isFinite( value ) ) return value;
	if ( typeof value === 'string' && names[ value.toLowerCase() ] !== undefined ) return names[ value.toLowerCase() ];
	return fallback;

}

function textureFormat( value, fallback ) {

	if ( typeof value === 'number' && Number.isFinite( value ) ) return value;
	return typeof value === 'string' && formatNames[ value.toLowerCase() ] !== undefined
		? formatNames[ value.toLowerCase() ] : fallback;

}

function enabled( value, fallback = false ) {

	if ( value === true || value === 1 ) return true;
	if ( value === false || value === 0 ) return false;
	return fallback;

}

function normalizeGraphicsPipeline( desc ) {

	const cullNames = { none: CullMode.NONE, front: CullMode.FRONT, back: CullMode.BACK };
	const blendNames = { opaque: BlendMode.OPAQUE, alpha: BlendMode.ALPHA, additive: BlendMode.ADDITIVE };
	const topologyNames = {
		'triangle-list': 0, 'triangle-strip': 1, 'line-list': 2, 'line-strip': 3, 'point-list': 4,
	};
	const depthTest = enabled( desc.depthTest ?? desc.depthStencil?.depthEnable, false );
	const depthWrite = enabled( desc.depthWrite ?? desc.depthStencil?.depthWriteEnable, false );
	const colorFormatValue = desc.colorFormat ?? desc.colorFormats?.[ 0 ];
	const depthFormatValue = desc.depthFormat;
	const fragmentShader = desc.fragmentShader ?? desc.pixelShader;
	return {
		...desc,
		fragmentShader: unwrap( fragmentShader ),
		colorFormat: textureFormat( colorFormatValue, GpuTextureFormat.RGBA8_UNORM ),
		depthFormat: textureFormat( depthFormatValue,
			depthTest ? GpuTextureFormat.D32_FLOAT : GpuTextureFormat.INVALID ),
		cullMode: enumValue( desc.cullMode,
			cullNames, CullMode.NONE ),
		blendMode: enumValue( desc.blendMode,
			blendNames, BlendMode.OPAQUE ),
		topology: typeof desc.topology === 'string'
			? topologyNames[ desc.topology ] ?? 0 : Number( desc.topology ) || 0,
		depthFunc: enumValue( desc.depthFunc ?? desc.depthCompare ?? desc.depthStencil?.depthFunc,
			{ never: DepthFunc.NEVER, less: DepthFunc.LESS, equal: DepthFunc.EQUAL,
				'less-equal': DepthFunc.LESS_EQUAL, greater: DepthFunc.GREATER,
				'not-equal': DepthFunc.NOT_EQUAL, 'greater-equal': DepthFunc.GREATER_EQUAL,
				always: DepthFunc.ALWAYS }, DepthFunc.LESS ),
		depthTest,
		depthWrite,
	};

}


export function installDeviceBindings( device, context ) {

	Object.assign( device, {

		// Readback polling uses this to tell an active render loop from a
		// headless caller that must service the queue itself.
		_presentGeneration: 0,
		_frameTaskQueue: [],
		_enqueueFrameTask( task ) {

			const entry = { task, consumed: false, cancelled: false, error: null };
			device._frameTaskQueue.push( entry );
			return entry;

		},
		_executeFrameTask( entry, encoder ) {

			if ( ! entry || entry.consumed || entry.cancelled ) return;
			try {

				entry.task( encoder ); entry.consumed = true;

			} catch ( error ) {

				entry.error = error;

			}

		},
		_drainFrameTasks( encoder ) {

			const pending = device._frameTaskQueue.splice( 0 );
			for ( const entry of pending ) device._executeFrameTask( entry, encoder );

		},

		getMemoryStats() {

			if ( context.raw && typeof context.raw.getMemoryStats === 'function' ) return context.raw.getMemoryStats();
			return {
				valid: false,
				transientHeapBytes: 0,
				transientSavedBytes: 0,
				textureCommittedBytes: 0,
				videoMemoryBudgetBytes: 0,
				videoMemoryUsageBytes: 0,
			};

		},


		getPassTimings() {

			if ( ! context.raw || typeof context.raw.getPassTimings !== 'function' ) return null;
			return context.raw.getPassTimings();

		},

		/**
			* Sets the physical size of the target canvas.
			* @param {number} width - Width in pixels.
			* @param {number} height - Height in pixels.
			* @function
			* @name setTargetCanvasSize
			* @memberof NativeGpuDevice#
			* @instance
			*/
		setTargetCanvasSize( width, height ) {

			if ( ! context.raw || typeof context.raw.setTargetCanvasSize !== 'function' ) return false;
			return !! context.raw.setTargetCanvasSize(
				Math.max( 0, Math.trunc( Number( width ) || 0 ) ),
				Math.max( 0, Math.trunc( Number( height ) || 0 ) ),
			);

		},


		writeTexture( texture, desc = {}, data ) {

			if ( ! context.raw ) return false;
			const rawWrite = context.raw.writeTexture;
			if ( typeof rawWrite !== 'function' ) return false;
			return !! rawWrite(
				unwrap( texture ),
				{
					mipLevel: desc.mipLevel || 0,
					arrayLayer: desc.arrayLayer || 0,
					originX: desc.originX || 0,
					originY: desc.originY || 0,
					width: desc.width || 0,
					height: desc.height || 0,
					bytesPerRow: desc.bytesPerRow || 0,
				},
				data,
			);

		},


		importWebGPUTexture( gpuTexture ) {

			if ( ! context.raw || ! gpuTexture ) return makeResource( context.raw, 'texture', 0 );
			const h = typeof context.raw.importWebGPUTexture === 'function'
				? context.raw.importWebGPUTexture( gpuTexture )
				: 0;
			return makeResource( context.raw, 'texture', h );

		},


		importWebGPUBuffer( gpuBuffer ) {

			if ( ! context.raw || ! gpuBuffer ) return makeResource( context.raw, 'buffer', 0 );
			const h = typeof context.raw.importWebGPUBuffer === 'function'
				? context.raw.importWebGPUBuffer( gpuBuffer )
				: 0;
			return makeResource( context.raw, 'buffer', h );

		},

		/**
			* Wraps an external GPU resource by label or type.
			* @param {string} label - Human-readable diagnostic label.
			* @param {boolean} isBuffer - Whether the imported resource is a buffer.
			* @function
			* @name importWebGpuResource
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {Resource} Created or resolved instance.
			*/
		importWebGpuResource( label, isBuffer = false ) {

			if ( ! context.raw || typeof context.raw.importWebGpuResource !== 'function' ) {

				return makeResource( context.raw, isBuffer ? 'buffer' : 'texture', 0 );

			}

			const h = context.raw.importWebGpuResource( String( label || '' ), !! isBuffer );
			return makeResource( context.raw, isBuffer ? 'buffer' : 'texture', h );

		},


		createShaderModule( desc = {} ) {

			const h = context.raw ? context.raw.createShaderModule( desc ) : 0;
			context.state.lastCreatedShader = Number( h ) >>> 0;
			return makeResource( context.raw, 'shader', h );

		},

		/**
			* Imports a shared Direct3D 11 texture.
			* @function
			* @name importD3D11SharedTexture
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {TextureResource} Created or resolved instance.
			*/
		importD3D11SharedTexture() {

			if ( ! context.raw || typeof context.raw.importD3D11SharedTexture !== 'function' ) {

				return makeResource( context.raw, 'texture', 0 );

			}

			return makeResource( context.raw, 'texture', context.raw.importD3D11SharedTexture() );

		},


		createGraphicsPipeline( desc = {} ) {

			if ( ! context.raw || typeof context.raw.createGraphicsPipeline !== 'function' ) {

				return makeResource( context.raw, 'pipeline', 0 );

			}

			const normalized = normalizeGraphicsPipeline( desc );
			const h = context.raw.createGraphicsPipeline( {
				...normalized,
				vertexShader: unwrap( desc.vertexShader ),
				inputStreams: Array.isArray( desc.inputStreams )
					? desc.inputStreams.map( ( stream ) => ( {
						semanticName: String( stream?.semanticName || '' ),
						semanticIndex: Number( stream?.semanticIndex ) || 0,
						format: Number( stream?.format ) || 0,
						inputSlot: Number( stream?.inputSlot ) || 0,
						alignedByteOffset: Number( stream?.alignedByteOffset ) || 0,
						stride: Number( stream?.stride ) || 0,
						stepRate: Number( stream?.stepRate ) || 0,
					} ) )
					: [],
			} );
			return makeResource( context.raw, 'pipeline', h );

		},


		createBLAS( desc = {} ) {

			const flags = ( desc.flags || 0 ) |
			( desc.allowUpdate ? BlasFlags.ALLOW_UPDATE : 0 );
			const h = context.raw
				? context.raw.createBLAS( {
					vertexBuffer: unwrap( desc.vertexBuffer ),
					vertexCount: desc.vertexCount || 0,
					vertexStride: desc.vertexStride || 12,
					vertexByteOffset: desc.vertexByteOffset || 0,
					indexBuffer: unwrap( desc.indexBuffer ),
					indexByteOffset: desc.indexByteOffset || 0,
					indexCount: desc.indexCount || 0,
					flags,
					opaque: desc.opaque !== false,
					geometryFlags: desc.geometryFlags,
				} )
				: 0;
			return makeResource( context.raw, 'blas', h );

		},


		createTLAS( desc = {} ) {

			const instances = ( desc.instances || [] ).map( ( inst ) => ( {
				blas: unwrap( inst.blas ),
				instanceId: inst.instanceId ?? 0,
				mask: inst.mask ?? 0xFF,
				flags: inst.flags ?? 0,
				transform: inst.transform ? Array.from( inst.transform ) : [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 ],
			} ) );
			const h = context.raw ? context.raw.createTLAS( { instances } ) : 0;
			return makeResource( context.raw, 'tlas', h );

		},


		updateTLAS( tlas, instances = [] ) {

			if ( ! context.raw ) return false;
			const mapped = instances.map( ( inst ) => ( {
				blas: unwrap( inst.blas ),
				instanceId: inst.instanceId ?? 0,
				mask: inst.mask ?? 0xFF,
				flags: inst.flags ?? 0,
				transform: inst.transform ? Array.from( inst.transform ) : [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 ],
			} ) );
			return !! context.raw.updateTLAS( unwrap( tlas ), mapped );

		},


		getBufferReadback() {

			if ( ! context.raw || typeof context.raw.getBufferReadback !== 'function' ) {

				return null;

			}

			const result = context.raw.getBufferReadback();
			if ( ! result || ! result.valid ) return result ?? null;
			return {
				...result,
				data: Uint8Array.from( result.data ?? [] ),
			};

		},


		async _waitBufferReadbackAsync( requestId, nativeSize, options = {} ) {

			const maxAttempts = Math.max( 1, Math.trunc( Number( options.maxAttempts ) || 180 ) );
			const intervalMs = Math.max( 0, Number( options.intervalMs ) || 16 );
			let previousGeneration = device._presentGeneration;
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

				await new Promise( ( resolve ) => typeof requestAnimationFrame === 'function'
					? requestAnimationFrame( () => resolve() ) : setTimeout( resolve, intervalMs ) );
				// An active render loop advances the queue by itself. Only a headless
				// caller, which never submits frames, needs to service it here.
				if ( device._presentGeneration === previousGeneration ) idlePolls ++;
				else {

					previousGeneration = device._presentGeneration; idlePolls = 0;

				}

				if ( idlePolls >= 2 ) {

					const entry = options.frameTask;
					if ( entry && ! entry.consumed && ! entry.cancelled ) {

						const encoder = new BinaryCommandEncoder(
							( bytes, active ) => context.raw.submitBinaryCommands( bytes, active ) );
						device._executeFrameTask( entry, encoder );
						if ( ! entry.consumed || ! encoder.submit( false ) ) {

							throw entry.error || new Error( 'Native GPU rejected the fallback readback command' );

						}

					}

					device.pumpFrame(); idlePolls = 0; previousGeneration = device._presentGeneration;

				}

			}

			throw new Error( `Buffer readback request ${requestId} timed out` );

		},

		async readbackBufferAsync( buffer, offsetBytes = 0, sizeBytes = 0, options = {} ) {

			const nativeBuffer = unwrap( buffer );
			const nativeOffset = Math.max( 0, Math.trunc( Number( offsetBytes ) || 0 ) );
			const nativeSize = Math.max( 0, Math.trunc( Number( sizeBytes ) || 0 ) );
			const requestId = Number( options.requestId ) || ( ( Math.random() * 0xFFFFFFFF ) >>> 0 ) || 1;
			if ( ! context.raw || ! nativeBuffer || ! nativeSize ||
			typeof context.raw.submitBinaryCommands !== 'function' ) {

				throw new Error( 'Buffer readback requires an initialized native GPU device' );

			}

			const frameTask = device._enqueueFrameTask( ( frameEncoder ) =>
				frameEncoder.readbackBuffer( nativeBuffer, {
					offsetBytes: nativeOffset, dataBytes: nativeSize, requestId,
				} ) );
			return device._waitBufferReadbackAsync( requestId, nativeSize, {
				...options, frameTask,
			} );

		},


		createComputePipeline( desc = {} ) {

			const h = context.raw ? context.raw.createComputePipeline( {
				shader: unwrap( desc.shader ),
				bindless: desc.bindless ? 1 : 0,
			} ) : 0;
			return makeResource( context.raw, 'pipeline', h );

		},


		createMeshPipeline( desc = {} ) {

			const h = context.raw ? context.raw.createMeshPipeline( {
				asShader: unwrap( desc.asShader ),
				meshShader: unwrap( desc.meshShader ),
				pixelShader: unwrap( desc.pixelShader ?? desc.fragmentShader ),
				colorFormats: desc.colorFormats || [ 'bgra8unorm' ],
				depthFormat: desc.depthFormat || 'invalid',
				blendMode: desc.blendMode || 'replace',
				cullMode: desc.cullMode || 'none',
				depthWrite: !! desc.depthWrite,
				depthCompare: desc.depthCompare || 'less',
				rasterFlags: desc.rasterFlags || 0,
				depthBias: Math.trunc( Number( desc.depthBias ) || 0 ),
				slopeScaledDepthBias: Number( desc.slopeScaledDepthBias ) || 0,
				depthBiasClamp: Number( desc.depthBiasClamp ) || 0,
				colorWrite: desc.colorWrite !== false,
				disableColorWrite: desc.disableColorWrite === true,
				stencilEnable: !! ( desc.stencilEnable ?? desc.stencilWrite ),
				stencilWrite: desc.stencilWrite === true,
				stencilReadMask: Number( desc.stencilReadMask ?? 0xFF ) & 0xFF,
				stencilWriteMask: Number( desc.stencilWriteMask ?? 0xFF ) & 0xFF,
				stencilRef: Number( desc.stencilRef ?? 0 ) & 0xFF,
				stencilFunc: normalizeStencilCompare(
					desc.stencilFunc ?? desc.depthCompare, 'always' ),
				stencilFailOp: normalizeStencilOp(
					desc.stencilFailOp ?? desc.stencilFail, 'keep' ),
				stencilDepthFailOp: normalizeStencilOp(
					desc.stencilDepthFailOp ?? desc.stencilZFail, 'keep' ),
				stencilPassOp: normalizeStencilOp(
					desc.stencilPassOp ?? desc.stencilZPass, 'keep' ),
			} ) : 0;
			return makeResource( context.raw, 'pipeline', h );

		},

		/**
			* Destroys a native resource.
			* @param {number} resource - GPU resource.
			* @function
			* @name destroy
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {boolean} Whether the condition holds.
			*/
		destroy( resource ) {

			if ( ! resource ) return false;
			if ( typeof resource === 'object' && typeof resource.destroy === 'function' ) {

				return resource.destroy();

			}

			return context.raw ? !! context.raw.destroy( unwrap( resource ) ) : false;

		},

		/** Returns decoder readiness when the native device exposes frame status. */
		getVideoTextureStatus( resource ) {

			if ( ! context.raw || typeof context.raw.getVideoTextureStatus !== 'function' ) return null;
			return context.raw.getVideoTextureStatus( unwrap( resource ) );

		},



		createCommandEncoder( options = {} ) {

			if ( options.binary !== false ) {

				return new BinaryCommandEncoder( ( bytes, active ) =>
					context.raw?.submitBinaryCommands ? device.submitBinaryCommands( bytes, active ) : false );

			}

			return createLegacyCommandEncoder( device, context );

		},

		/**
			* Submits object-form command records.
			* @param {Array|ArrayBufferView} commands - Recorded commands.
			* @param {boolean} active - Active submission flag.
			* @function
			* @name submitCommands
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {boolean} Whether the condition holds.
			*/
		submitCommands( commands, active = true ) {

			if ( ! context.raw || typeof context.raw.submitCommands !== 'function' ) return false;
			const normalized = ( commands || [] ).map( ( command ) => {

				if ( ! command || typeof command !== 'object' ) return command;
				const out = { ...command };
				if ( Array.isArray( out.workgroups ) ) {

					out.x = Math.max( 1, out.workgroups[ 0 ] | 0 );
					out.y = Math.max( 1, out.workgroups[ 1 ] | 0 );
					out.z = Math.max( 1, out.workgroups[ 2 ] | 0 );
					delete out.workgroups;

				}

				const handleFields = [
					'pipeline', 'handle', 'source', 'colorIn', 'depth', 'mvec',
					'diffAlbedo', 'specAlbedo', 'normalRough', 'colorOut', 'tlas',
					'lightsBuffer', 'output', 'argsBuffer', 'countBuffer',
					'vertexBuffer', 'indexBuffer', 'buffer',
				];
				for ( const key of handleFields ) {

					if ( out[ key ] != null ) out[ key ] = unwrap( out[ key ] );

				}

				if ( Array.isArray( out.srvs ) ) out.srvs = out.srvs.map( unwrap );
				if ( Array.isArray( out.uavs ) ) out.uavs = out.uavs.map( unwrap );
				return out;

			} );
			const accepted = !! context.raw.submitCommands( normalized, !! active );
			if ( accepted ) device.pumpFrame();
			return accepted;

		},

		/**
			* Submits a binary command stream.
			* @param {Array|ArrayBufferView} commands - Recorded commands.
			* @param {boolean} active - Active submission flag.
			* @function
			* @name submitBinaryCommands
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {boolean} Whether the condition holds.
			*/
		submitBinaryCommands( commands, active = true ) {

			if ( ! context.raw || typeof context.raw.submitBinaryCommands !== 'function' ) return false;
			const isArrayBuffer =
			typeof ArrayBuffer !== 'undefined' && commands instanceof ArrayBuffer;
			const isView =
			typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView( commands );
			if ( ! isArrayBuffer && ! isView ) return false;
			const deferred = active === 'defer';
			const accepted = !! context.raw.submitBinaryCommands( commands, active !== false );
			if ( accepted && active !== false ) device._presentGeneration ++;
			// Inactive side-queue submissions (readback/picking) must not service
			// the canvas. The next active render frame drains them naturally.
			if ( accepted && ! deferred && active !== false ) device.pumpFrame();
			return accepted;

		},
	} );

}
