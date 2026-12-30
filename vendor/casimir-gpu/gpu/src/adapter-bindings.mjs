import { unwrap } from './helpers.mjs';


export function installAdapterBindings( device, context ) {

	const descriptorIndexCache = new WeakMap();
	Object.assign( device, {
		/**
			* Resets native device state and invalidates cached generations.
			* @function
			* @name reset
			* @memberof NativeGpuDevice#
			* @instance
			*/
		reset() {

			return context.raw ? !! context.raw.reset() : false;

		},

		/**
			* Returns the current device reset generation.
			* @function
			* @name getResetGeneration
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {number} Computed numeric value.
			*/
		getResetGeneration() {

			if ( ! context.raw || typeof context.raw.getResetGeneration !== 'function' ) return 0;
			return Number( context.raw.getResetGeneration() ) >>> 0;

		},

		getUploadQueueStats() {

			if ( context.raw && typeof context.raw.getUploadQueueStats === 'function' ) {

				return context.raw.getUploadQueueStats();

			}

			return { valid: false, usedBytes: 0, capacityBytes: 128 * 1024 * 1024, freeBytes: 128 * 1024 * 1024 };

		},

		getLastSubmitStatus() {

			if ( context.raw && typeof context.raw.getLastSubmitStatus === 'function' ) {

				return context.raw.getLastSubmitStatus();

			}

			return { code: 0, name: 'ok' };

		},

		async flushUploadQueue( options = {} ) {

			const maxFrames = Math.max( 1, Math.trunc( Number( options.maxFrames ) || 30 ) );
			for ( let step = 0; step < maxFrames; step ++ ) {

				device._flushPendingBinaryCommands?.();
				device.pumpFrame?.();
				const stats = device.getUploadQueueStats();
				if ( ! stats.valid || stats.usedBytes === 0 ) return true;
				await new Promise( ( resolve ) => typeof requestAnimationFrame === 'function'
					? requestAnimationFrame( () => resolve() ) : setTimeout( resolve, 4 ) );

			}

			const stats = device.getUploadQueueStats();
			return ! stats.valid || stats.usedBytes === 0;

		},

		/**
			* Returns backend, limits, features, and vendor support information.
			* @function
			* @name getAdapterInfo
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {void} Pushes the scope without returning a value.
			*/
		getAdapterInfo() {

			if ( context.raw ) {

				const info = context.raw.getAdapterInfo();
				if ( info && typeof info === 'object' && info.features ) {

					return {
						...info,
						features: {
							...info.features,
							dxr12: Number( info.dxrTier ) >= 12,
							shaderExecutionReordering: Boolean( info.apiSupport?.rtExtensions?.ser ),
							opacityMicroMaps: Boolean( info.apiSupport?.rtExtensions?.omm ),
							asyncBvhBuild: Boolean( info.features.dxr && info.features.asyncCompute ),
						},
					};

				}

				return info;

			}

			return {
				valid: false,
				vendorId: 0,
				api: 'none',
				dxrTier: 0,
				shaderModel: 0,
				maxBufferBytesMB: 0,
				activeResourceCount: 0,
				framesExecuted: 0,
				deviceName: 'Standard Browser (Native GPU Unavailable)',
				features: {
					dxr: false,
					dxr12: false,
					shaderExecutionReordering: false,
					opacityMicroMaps: false,
					asyncBvhBuild: false,
					dlss: false,
					dlssRayReconstruction: false,
					dlssFrameGen: false,
					reflex: false,
					fsr3: false,
					fsr3FrameGen: false,
					dxcJit: false,
					meshShader: false,
					bindlessSm66: false,
					int64TypedAtomics: false,
					int64GroupSharedAtomics: false,
					int64DescriptorHeapAtomics: false,
					waveOps: false,
					nativeFp16: false,
					vrsTier2: false,
					asyncCompute: false,
					executeIndirectCount: false,
					directStorage: false,
					rov: false,
					conservativeRaster: false,
					videoEncode: false,
					videoDecode: false,
				},
				vendor: {
					slVersion: '',
					dlssVersion: '',
					dlssRrVersion: '',
					fsrUpscaleVersion: '',
					fsrFrameGenVersion: '',
					reflexMode: 0,
					dlssSrEvaluated: false,
					dlssRrEvaluated: false,
					fsr3Evaluated: false,
				},
				apiSupport: {
					compute: false,
					bufferUav: false,
					textureWrite: false,
					dxrRayQuery: false,
					webGpuZeroCopy: false,
					restirDi: false,
					restirGi: false,
					bindlessSm66: false,
					meshShader: false,
					executeIndirectCount: false,
					vrsTier2: false,
					asyncCompute: false,
					transientPool: false,
					directStorage: false,
					videoEncode: false,
					videoDecode: false,
					rtpso: false,
					rtExtensions: { ser: false, omm: false },
					directStorageBackend: 'unavailable',
					gdeflateSupported: false,
				},
				limits: {
					maxBufferBytesMB: 0,
					maxConstantDwords: 64,
					resourceBindingTier: 0,
					shadingRateImageTileSize: 0,
					maxSrvDescriptors: 0,
					maxUavDescriptors: 0,
					maxBindlessResources: 0,
				},
			};

		},

		/**
			* Returns the latest compilation diagnostic for a shader.
			* @param {ShaderResource} shader - Shader resource.
			* @function
			* @name getLastShaderDiag
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {void} Pushes the scope without returning a value.
			*/
		getLastShaderDiag( shader = null ) {

			const expected = unwrap( shader ) || context.state.lastCreatedShader;
			const diag = context.raw ? context.raw.getLastShaderDiag() : {
				seq: 0, shaderHandle: 0, ok: true, warningCount: 0, message: '',
			};
			if ( expected && Number( diag?.shaderHandle ) !== expected ) {

				const reflection = context.raw?.getShaderReflection?.( expected );
				if ( reflection?.ok === true && Number( reflection.shaderHandle ?? expected ) === Number( expected ) ) {

					return { seq: 1, shaderHandle: expected, ok: true, warningCount: 0, message: '' };

				}

				if ( reflection?.ok === false && reflection.failed === true ) {

					return { seq: 1, shaderHandle: expected, ok: false, warningCount: 0,
						message: String( reflection.error || 'Shader compilation failed' ) };

				}

				return {
					...diag,
					ok: false,
					expectedShaderHandle: expected,
					staleDiagnostic: true,
					message: `Shader diagnostic belongs to handle ${diag?.shaderHandle ?? 0}, not ${expected}`,
				};

			}

			return diag;

		},


		async waitForShader( shader, options = {} ) {

			const maxFrames = Math.max( 1, Math.trunc( Number( options.maxFrames ) || 240 ) );
			const label = String( options.label || 'Shader' );
			let lastDiagnostic = null;
			for ( let frame = 0; frame < maxFrames; frame ++ ) {

				const diagnostic = device.getLastShaderDiag( shader );
				lastDiagnostic = diagnostic;
				if ( diagnostic?.ok === true && ! diagnostic.staleDiagnostic ) {

					return { diagnostic, reflection: device.getShaderReflection( shader ) };

				}

				if ( diagnostic?.ok === false && ! diagnostic.staleDiagnostic ) {

					const error = new Error( `${label} compilation failed: ${diagnostic.message || diagnostic.error || 'unknown DXC error'}` );
					error.name = 'ShaderCompilationError'; error.diagnostic = diagnostic; throw error;

				}

				device.pumpFrame();
				// Shader diagnostics arrive through an asynchronous native DXC
				// channel. Polling at uncapped requestAnimationFrame cadence can
				// flood pumpFrame before the GPU process has drained that channel,
				// so keep a small wall-clock delay independent of BeginFrame rate.
				await new Promise( ( resolve ) => setTimeout( resolve, 4 ) );

			}

			const error = new Error( `${label} compilation diagnostic timed out` );
			error.name = 'ShaderCompilationError'; error.diagnostic = lastDiagnostic; throw error;

		},


		getShaderReflection( shader ) {

			if ( ! context.raw || typeof context.raw.getShaderReflection !== 'function' ) return null;
			return context.raw.getShaderReflection( unwrap( shader ) );

		},


		getLastError() {

			if ( context.raw ) return context.raw.getLastError();
			return {
				seq: 0,
				code: 'E_OK',
				category: 'validation',
				phase: '',
				context: '',
				message: '',
			};

		},


		getErrorHistory( sinceSeq = 0 ) {

			if ( context.raw && typeof context.raw.getErrorHistory === 'function' ) {

				return context.raw.getErrorHistory( Math.max( 0, Number( sinceSeq ) || 0 ) );

			}

			return { errorSeq: 0, recentErrors: [] };

		},

		/**
			* Clears the reported device error.
			* @function
			* @name clearLastError
			* @memberof NativeGpuDevice#
			* @instance
			*/
		clearLastError() {

			if ( ! context.raw || typeof context.raw.clearLastError !== 'function' ) return false;
			return !! context.raw.clearLastError();

		},

		/**
			* Returns a bindless descriptor index for a resource view.
			* @param {ResourceRef|number} handle - Resource handle.
			* @param {string} viewType - Descriptor view type.
			* @function
			* @name getDescriptorIndex
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {number} Computed numeric value.
			*/
		getDescriptorIndex( handle, viewType = 'srv', mipLevel ) {

			if ( ! context.raw || typeof context.raw.getDescriptorIndex !== 'function' ) return 0;
			const nativeHandle = unwrap( handle );
			if ( ! nativeHandle ) {

				throw new Error(
					`getDescriptorIndex received an empty resource handle (${viewType})`,
				);

			}

			const kind = viewType === 'uav' ? 'uav' : 'srv';
			const cacheable = handle && typeof handle === 'object' && Number( handle.handle ) > 0;
			const extensible = cacheable && Object.isExtensible( handle );
			let external = cacheable && ! extensible ? descriptorIndexCache.get( handle ) : null;
			if ( mipLevel !== undefined && mipLevel !== null ) {

				if ( ! Number.isInteger( mipLevel ) || mipLevel < 0 ) {

					throw new RangeError( 'getDescriptorIndex mipLevel must be a non-negative integer' );

				}

				const property = kind === 'uav' ? '_casimirMipUav' : '_casimirMipSrv';
				const cache = cacheable ? ( extensible ? handle[ property ] : external?.[ property ] ) : null;
				if ( ( extensible ? handle._casimirMipDescRaw === context.raw : Boolean( external ) ) &&
					Array.isArray( cache ) && Number.isInteger( cache[ mipLevel ] ) ) {

					return cache[ mipLevel ];

				}

				const index = context.raw.getDescriptorIndex( nativeHandle, kind, mipLevel );
				if ( cacheable ) {

					if ( extensible ) {

						if ( handle._casimirMipDescRaw !== context.raw || ! Array.isArray( cache ) ) {

							handle[ property ] = []; handle._casimirMipDescRaw = context.raw;

						}

						handle[ property ][ mipLevel ] = index;

					} else {

						if ( ! external ) {

							external = {}; descriptorIndexCache.set( handle, external );

						}

						if ( ! Array.isArray( external[ property ] ) ) external[ property ] = [];
						external[ property ][ mipLevel ] = index;

					}

				}

				return index;

			}

			const property = kind === 'uav' ? '_casimirUavIndex' : '_casimirSrvIndex';
			const cached = extensible ? handle[ property ] : external?.[ property ];
			if ( ( extensible ? handle._casimirDescRaw === context.raw : Boolean( external ) ) &&
				Number.isInteger( cached ) ) {

				return cached;

			}

			const index = context.raw.getDescriptorIndex( nativeHandle, kind );
			if ( cacheable ) {

				if ( extensible ) {

					handle[ property ] = index; handle._casimirDescRaw = context.raw;

				} else {

					if ( ! external ) {

						external = {}; descriptorIndexCache.set( handle, external );

					}

					external[ property ] = index;

				}

			}

			return index;

		},

		/**
			* Pushes a filtering device validation scope.
			* @param {string} filter - Diagnostic filter.
			* @function
			* @name pushErrorScope
			* @memberof NativeGpuDevice#
			* @instance
			* @returns {void} Pushes the scope without returning a value.
			*/
		pushErrorScope( filter = 'validation' ) {

			if ( context.raw && typeof context.raw.pushErrorScope === 'function' ) {

				context.raw.pushErrorScope( filter );

			} else {

				context.state.fallbackScopes.push( filter );

			}

		},


		popErrorScope( waitFrames = 3 ) {

			if ( context.raw && typeof context.raw.popErrorScope === 'function' ) {

				return context.raw.popErrorScope( waitFrames );

			}

			context.state.fallbackScopes.pop();
			return Promise.resolve( null );

		},

	} );

}
