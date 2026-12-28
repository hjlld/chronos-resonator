import {
	BarrierKind,
	BarrierResourceKind,
	BufferUsage,
	GpuTextureFormat,
	ResourceState,
} from '@casimir-gpu/gpu';
import { waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import {
	VG_CLASSIFY_TILES_HLSL,
	VG_MAX_MATERIAL_BINS,
	VG_RESET_BIN_ARGS_HLSL,
	VG_SYNC_BIN_ARGS_HLSL,
	buildTiledBin0ResolveHlsl,
} from './VirtualGeometryBinningShaders.mjs';
import {
	VG_HW_MASKED_PS_FALLBACK_HLSL,
	VG_HW_MASKED_PS_INT64_HLSL,
} from './VirtualGeometryRasterShaders.mjs';
import { VisBufferHLSLNodeBuilder } from './VisBufferHLSLNodeBuilder.mjs';
import { packVisBufferUserUniforms } from './VisBufferNodeTemplates.mjs';

function packJitterPx16( jx, jy ) {

	const ix = Math.max( - 32767, Math.min( 32767, Math.round( ( Number( jx ) || 0 ) * 32767 ) ) ) & 0xffff;
	const iy = Math.max( - 32767, Math.min( 32767, Math.round( ( Number( jy ) || 0 ) * 32767 ) ) ) & 0xffff;
	return ( ix | ( iy << 16 ) ) >>> 0;

}

function isCustomVirtualGeometryMaterial( material ) {

	if ( ! material ) return false;
	return material.isNodeMaterial === true ||
		material.isHLSLMaterial === true ||
		typeof material.vgSurfaceHlsl === 'string' ||
		typeof material.vgWpoHlsl === 'string';

}

/**
 * Manages 8x8 Tile Material Binning (Bin 0 Uber-PBR + Bins 1..31 custom TSL NodeMaterial
 * and HLSLMaterial shaders), live uniform sync, and shared WPO mesh pipelines.
 */
export class VirtualGeometryMaterialBins {

	/**
	 * Creates a VirtualGeometryMaterialBins manager.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {boolean} useInt64Atomics - Whether 64-bit VisBuffer mode is active.
	 */
	constructor( device, useInt64Atomics ) {

		this.device = device;
		this.useInt64Atomics = useInt64Atomics === true;
		this.compiled = false;
		this._pipelines = {};
		this._shaders = [];
		this._binCounters = null;
		this._binDispatchArgs = null;
		this._binTileLists = null;
		this._maxTilesPerBin = 0;
		this._wpoPixelShader = null;
		this._materialToBin = new WeakMap();
		this._bins = [];

	}

	/**
	 * Compiles Tile Classifier, Bin Sync, and Bin 0 Tiled Uber-PBR pipelines.
	 * @returns {Promise<this>} Compiled material bin manager.
	 */
	async compile() {

		if ( this.compiled ) return this;
		const makeCompute = async ( label, source, entryPoint ) => {

			const shader = this.device.createShaderModule( {
				source, stage: 'compute', entryPoint, target: 'cs_6_6', hlslVersion: 2021, optimizationLevel: 3,
			} );
			await waitShaderDiagnostic( this.device, shader, label );
			this._shaders.push( shader );
			const pso = this.device.createComputePipeline( { shader, bindless: true } );
			if ( ! pso?.handle ) throw new Error( `Failed creating binning pipeline: ${label}` );
			return pso;

		};

		const int64Def = this.useInt64Atomics ? '#define VG_USE_INT64_VISBUF 1\n' : '';
		this._pipelines.resetBins = await makeCompute( 'VG ResetBinArgsCS', VG_RESET_BIN_ARGS_HLSL, 'ResetBinArgsCS' );
		this._pipelines.syncBins = await makeCompute( 'VG SyncBinArgsCS', VG_SYNC_BIN_ARGS_HLSL, 'SyncBinArgsCS' );
		this._pipelines.classifyTiles = await makeCompute(
			'VG ClassifyMaterialTilesCS', int64Def + VG_CLASSIFY_TILES_HLSL, 'ClassifyMaterialTilesCS',
		);
		this._pipelines.bin0Tiled = await makeCompute(
			'VG PbrResolveTiledCS', int64Def + buildTiledBin0ResolveHlsl(), 'PbrResolveTiledCS',
		);

		this._wpoPixelShader = this.device.createShaderModule( {
			source: this.useInt64Atomics ? VG_HW_MASKED_PS_INT64_HLSL : VG_HW_MASKED_PS_FALLBACK_HLSL,
			stage: 'fragment',
			entryPoint: this.useInt64Atomics ? 'HwRasterMaskedInt64PS' : 'HwRasterMaskedFallbackPS',
			target: 'ps_6_6', hlslVersion: 2021, optimizationLevel: 3,
		} );
		await waitShaderDiagnostic( this.device, this._wpoPixelShader, 'VG WPO PixelShader' );
		this._shaders.push( this._wpoPixelShader );

		this._binCounters = this.device.createBuffer( {
			sizeBytes: VG_MAX_MATERIAL_BINS * 4,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			structureStride: 4, bindless: true, label: 'VG MaterialBin Counters',
		} );
		this._binDispatchArgs = this.device.createBuffer( {
			sizeBytes: VG_MAX_MATERIAL_BINS * 16,
			usage: BufferUsage.STORAGE | BufferUsage.INDIRECT_ARGUMENT | BufferUsage.COPY_DST,
			bindless: true, label: 'VG MaterialBin DispatchArgs',
		} );
		this.compiled = true;
		return this;

	}

	/**
	 * Registers and compiles a custom TSL NodeMaterial or HLSLMaterial into a dedicated bin (1..31).
	 * Standard PBR materials return bin 0 without allocation or shader compilation.
	 * @param {import('../../index.d.ts').Material} material - Material to register.
	 * @param {Record<string, unknown>} [renderer={}] - Optional renderer facade for TSL lowering.
	 * @returns {Promise<number>} Assigned material bin ID (0 for Uber-PBR, 1..31 for custom bins).
	 */
	async registerMaterial( material, renderer = {} ) {

		if ( ! isCustomVirtualGeometryMaterial( material ) ) return 0;
		const existing = this._materialToBin.get( material );
		if ( existing ) return existing.binId;
		if ( this._bins.length >= VG_MAX_MATERIAL_BINS - 1 ) {

			throw new Error( `Exceeded maximum custom Virtual Geometry material bins (${VG_MAX_MATERIAL_BINS - 1})` );

		}

		const binId = this._bins.length + 1;
		let compiled;
		if ( material.isNodeMaterial === true ) {

			const builder = new VisBufferHLSLNodeBuilder( material, renderer, { useInt64VisBuf: this.useInt64Atomics } );
			builder.build();
			compiled = {
				resolveShader: builder.resolveShader,
				wpoMeshShader: builder.wpoMeshShader,
				uniformBindings: builder.uniformBindings,
				uniformBufferBytes: builder.uniformBufferBytes,
				maxWpoDisplacement: builder.maxWpoDisplacement,
			};

		} else {

			compiled = VisBufferHLSLNodeBuilder.buildFromHlslMaterial( material, this.useInt64Atomics );

		}

		const resolveMod = this.device.createShaderModule( {
			source: compiled.resolveShader, stage: 'compute', entryPoint: 'ResolveBinCS',
			target: 'cs_6_6', hlslVersion: 2021, optimizationLevel: 3,
		} );
		await waitShaderDiagnostic( this.device, resolveMod, `VG ResolveBin#${binId}` );
		this._shaders.push( resolveMod );
		const resolvePso = this.device.createComputePipeline( { shader: resolveMod, bindless: true } );

		let wpoPso = null;
		if ( compiled.wpoMeshShader ) {

			const wpoMs = this.device.createShaderModule( {
				source: compiled.wpoMeshShader, stage: 'mesh', entryPoint: 'HwRasterWpoMS',
				target: 'ms_6_6', hlslVersion: 2021, optimizationLevel: 3,
			} );
			await waitShaderDiagnostic( this.device, wpoMs, `VG HwRasterWpoMS#${binId}` );
			this._shaders.push( wpoMs );
			wpoPso = this.useInt64Atomics
				? this.device.createMeshPipeline( {
					meshShader: wpoMs, pixelShader: this._wpoPixelShader,
					colorFormats: [], depthFormat: GpuTextureFormat.INVALID,
					depthWrite: false, blendMode: 'replace', cullMode: 'none',
				} )
				: this.device.createMeshPipeline( {
					meshShader: wpoMs, pixelShader: this._wpoPixelShader,
					colorFormats: [ GpuTextureFormat.R32_UINT ], depthFormat: GpuTextureFormat.D32_FLOAT,
					depthWrite: true, depthCompare: 'greater-equal',
					blendMode: 'replace', cullMode: 'none',
				} );

		}

		let uniformBuffer = null;
		let uniformSrv = 0;
		if ( compiled.uniformBindings.length > 0 ) {

			uniformBuffer = this.device.createBuffer( {
				sizeBytes: compiled.uniformBufferBytes,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				bindless: true, label: `VG Bin#${binId} Uniforms`,
			} );
			uniformSrv = this.device.getDescriptorIndex( uniformBuffer, 'srv' );

		} else if ( material.vgUserBuffer?.handle ) {

			uniformSrv = this.device.getDescriptorIndex( material.vgUserBuffer, 'srv' );

		}

		const record = {
			binId, material, resolvePso, wpoPso,
			resolveShader: compiled.resolveShader,
			wpoMeshShader: compiled.wpoMeshShader,
			uniformBindings: compiled.uniformBindings,
			uniformBufferBytes: compiled.uniformBufferBytes,
			uniformBuffer, uniformSrv,
			maxWpoDisplacement: compiled.maxWpoDisplacement,
		};
		this._bins.push( record );
		this._materialToBin.set( material, record );
		return binId;

	}

	/**
	 * Looks up the assigned bin ID (0 if standard PBR or unregistered).
	 * @param {import('../../index.d.ts').Material} material - Material instance.
	 * @returns {number} Bin index 0..31.
	 */
	getBinId( material ) {

		return this._materialToBin.get( material )?.binId ?? 0;

	}

	/**
	 * Returns all compiled custom material bin records (Bins 1..N).
	 * @returns {import('./VirtualGeometryMaterialBins.d.ts').VirtualGeometryBinEntry[]} Registered custom bins.
	 */
	getCustomBins() {

		return this._bins;

	}

	/**
	 * Returns the first registered WPO mesh pipeline if any material uses WPO, or null.
	 * @returns {import('@casimir-gpu/gpu').GpuResource<'pipeline'> | null} Active WPO mesh pipeline or null.
	 */
	getActiveWpoPipeline() {

		for ( const b of this._bins ) {

			if ( b.wpoPso ) return b.wpoPso;

		}

		return null;

	}

	/**
	 * Ensures tile list buffer capacity matches viewport tile count.
	 * @param {number} width - Viewport width in pixels.
	 * @param {number} height - Viewport height in pixels.
	 * @returns {number} Maximum tiles per bin.
	 */
	ensureTileBuffer( width, height ) {

		const tiles = Math.max( 1, Math.ceil( width / 8 ) * Math.ceil( height / 8 ) );
		if ( this._maxTilesPerBin >= tiles && this._binTileLists ) return this._maxTilesPerBin;
		if ( this._binTileLists ) this.device.destroy( this._binTileLists );
		this._maxTilesPerBin = tiles;
		this._binTileLists = this.device.createBuffer( {
			sizeBytes: tiles * VG_MAX_MATERIAL_BINS * 4,
			usage: BufferUsage.STORAGE, structureStride: 4,
			bindless: true, label: `VG MaterialBin TileLists (${tiles} tiles)`,
		} );
		return this._maxTilesPerBin;

	}

	/**
	 * Uploads live TSL uniform values for all registered custom material bins.
	 * @param {((texture: unknown) => number) | null} [textureIndexer=null] - Bindless texture SRV resolver.
	 * @returns {void}
	 */
	syncUniforms( textureIndexer = null ) {

		for ( const b of this._bins ) {

			if ( b.uniformBuffer && b.uniformBindings.length > 0 ) {

				const bytes = packVisBufferUserUniforms( b.uniformBindings, b.uniformBufferBytes, textureIndexer );
				this.device.writeBuffer( b.uniformBuffer, 0, bytes );

			} else if ( b.material?.vgUserBuffer?.handle ) {

				b.uniformSrv = this.device.getDescriptorIndex( b.material.vgUserBuffer, 'srv' );

			}

		}

	}

	/**
	 * Records 8x8 Tile Classification + Per-Bin ExecuteIndirect Resolve (Bin 0 + Custom Bins 1..N).
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active frame command encoder.
	 * @param {import('./VirtualGeometryMaterialBins.d.ts').VirtualGeometryTiledResolveParams} params - Resolve parameters.
	 * @returns {boolean} True when tiled multi-bin resolve was recorded.
	 */
	recordTiledResolve( encoder, params ) {

		if ( ! this.compiled || ! params.frameTarget ) return false;
		const {
			width, height, visSrv, fallbackDepthSrv, visibleClustersSrv, activeInstancesSrv,
			poolSrvTableIndex, materialsSrv, slotSizeBytes,
			frameTarget, gBuffer, clearRgb, viewProjRevZ, prevViewProj,
			cameraPos, ambient, lightsSrv, lightCount, envSrv, envIsCube, envIntensity,
			elapsedTime, prevTime, deltaTime, jitter, prevJitter, scratchU32, scratchF32,
		} = params;

		const dev = this.device;
		const maxTiles = this.ensureTileBuffer( width, height );
		const nrTex = gBuffer?.normalRoughness || null;
		const amTex = gBuffer?.albedoMetallic || null;
		const mvTex = gBuffer?.motionVectors || null;
		const colorUav = dev.getDescriptorIndex( frameTarget, 'uav' );
		const nrUav = nrTex ? dev.getDescriptorIndex( nrTex, 'uav' ) : 0;
		const amUav = amTex ? dev.getDescriptorIndex( amTex, 'uav' ) : 0;
		const mvUav = mvTex ? dev.getDescriptorIndex( mvTex, 'uav' ) : 0;

		const preBarriers = [
			{ kind: BarrierKind.TRANSITION, buffer: this._binCounters, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._binTileLists, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, buffer: this._binDispatchArgs, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.TRANSITION, texture: frameTarget, state: ResourceState.UNORDERED_ACCESS },
		];
		if ( nrTex ) preBarriers.push( { kind: BarrierKind.TRANSITION, texture: nrTex, state: ResourceState.UNORDERED_ACCESS } );
		if ( amTex ) preBarriers.push( { kind: BarrierKind.TRANSITION, texture: amTex, state: ResourceState.UNORDERED_ACCESS } );
		if ( mvTex ) preBarriers.push( { kind: BarrierKind.TRANSITION, texture: mvTex, state: ResourceState.UNORDERED_ACCESS } );
		encoder.barrier( preBarriers );

		const cU32 = new Uint32Array( 20 );
		const cF32 = new Float32Array( cU32.buffer );
		cU32[ 0 ] = width; cU32[ 1 ] = height; cU32[ 2 ] = maxTiles; cU32[ 3 ] = this._bins.length + 1;
		cU32[ 4 ] = visSrv; cU32[ 5 ] = fallbackDepthSrv; cU32[ 6 ] = visibleClustersSrv; cU32[ 7 ] = activeInstancesSrv;
		cU32[ 8 ] = materialsSrv;
		cU32[ 9 ] = dev.getDescriptorIndex( this._binCounters, 'uav' );
		cU32[ 10 ] = dev.getDescriptorIndex( this._binTileLists, 'uav' );
		cU32[ 11 ] = dev.getDescriptorIndex( this._binDispatchArgs, 'uav' );
		cU32[ 12 ] = colorUav; cU32[ 13 ] = nrUav; cU32[ 14 ] = amUav; cU32[ 15 ] = mvUav;
		cF32[ 16 ] = clearRgb[ 0 ]; cF32[ 17 ] = clearRgb[ 1 ]; cF32[ 18 ] = clearRgb[ 2 ]; cF32[ 19 ] = 1.0;
		const classifyConsts = Array.from( cU32 );

		encoder.dispatchCompute( {
			pipeline: this._pipelines.resetBins, workgroups: [ 1, 1, 1 ], constants: classifyConsts, explicitSync: true,
		} );
		encoder.barrier( [
			{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this._binCounters },
		] );
		encoder.dispatchCompute( {
			pipeline: this._pipelines.classifyTiles,
			workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
			constants: classifyConsts, explicitSync: true,
		} );
		encoder.barrier( [
			{ kind: BarrierKind.TRANSITION, buffer: this._binCounters, state: ResourceState.SHADER_READ_ALL },
			{ kind: BarrierKind.TRANSITION, buffer: this._binTileLists, state: ResourceState.SHADER_READ_ALL },
		] );
		cU32[ 9 ] = dev.getDescriptorIndex( this._binCounters, 'srv' );
		encoder.dispatchCompute( {
			pipeline: this._pipelines.syncBins, workgroups: [ 1, 1, 1 ], constants: Array.from( cU32 ), explicitSync: true,
		} );
		encoder.barrier( [
			{ kind: BarrierKind.TRANSITION, buffer: this._binDispatchArgs, state: ResourceState.INDIRECT_ARGUMENT },
		] );

		const tileListsSrv = dev.getDescriptorIndex( this._binTileLists, 'srv' );

		// 1. Bin 0 (Uber-PBR) via ExecuteIndirect over Bin 0's active tiles.
		scratchF32.set( viewProjRevZ, 0 );
		scratchF32.set( prevViewProj || viewProjRevZ, 16 );
		scratchF32[ 32 ] = cameraPos.x; scratchF32[ 33 ] = cameraPos.y;
		scratchF32[ 34 ] = cameraPos.z; scratchF32[ 35 ] = envIntensity;
		scratchF32[ 36 ] = ambient[ 0 ]; scratchF32[ 37 ] = ambient[ 1 ];
		scratchF32[ 38 ] = ambient[ 2 ]; scratchF32[ 39 ] = clearRgb[ 0 ];
		scratchF32[ 40 ] = clearRgb[ 1 ]; scratchF32[ 41 ] = clearRgb[ 2 ];
		scratchF32[ 42 ] = width; scratchF32[ 43 ] = height;
		scratchU32[ 44 ] = visSrv; scratchU32[ 45 ] = fallbackDepthSrv;
		scratchU32[ 46 ] = visibleClustersSrv; scratchU32[ 47 ] = activeInstancesSrv;
		scratchU32[ 48 ] = poolSrvTableIndex; scratchU32[ 49 ] = materialsSrv;
		scratchU32[ 50 ] = lightsSrv; scratchU32[ 51 ] = slotSizeBytes;
		scratchU32[ 52 ] = colorUav; scratchU32[ 53 ] = nrUav; scratchU32[ 54 ] = amUav; scratchU32[ 55 ] = mvUav;
		scratchU32[ 56 ] = lightCount; scratchU32[ 57 ] = envSrv; scratchU32[ 58 ] = envIsCube;
		const invW = 1.0 / Math.max( 1, width );
		const invH = 1.0 / Math.max( 1, height );
		scratchU32[ 59 ] = ( tileListsSrv & 0xffff ) | ( ( maxTiles & 0xffff ) << 16 );
		scratchF32[ 60 ] = ( Number( jitter?.[ 0 ] ) || 0 ) * invW;
		scratchF32[ 61 ] = ( Number( jitter?.[ 1 ] ) || 0 ) * invH;
		scratchF32[ 62 ] = ( Number( prevJitter?.[ 0 ] ) || 0 ) * invW;
		scratchF32[ 63 ] = ( Number( prevJitter?.[ 1 ] ) || 0 ) * invH;
		encoder.executeIndirect( {
			kind: 'compute', pipeline: this._pipelines.bin0Tiled,
			argsBuffer: this._binDispatchArgs, argsOffsetBytes: 0,
			maxCommandCount: 1, constants: Array.from( scratchU32 ), explicitSync: true,
		} );

		// 2. Bins 1..N (TSL NodeMaterial / HLSLMaterial) via per-bin ExecuteIndirect.
		scratchF32[ 39 ] = elapsedTime;
		scratchF32[ 40 ] = prevTime;
		scratchF32[ 41 ] = deltaTime;
		scratchU32[ 60 ] = tileListsSrv;
		scratchU32[ 62 ] = packJitterPx16( jitter?.[ 0 ], jitter?.[ 1 ] );
		scratchU32[ 63 ] = packJitterPx16( prevJitter?.[ 0 ], prevJitter?.[ 1 ] );
		for ( const bin of this._bins ) {

			scratchU32[ 59 ] = ( bin.binId & 0xff ) | ( ( maxTiles & 0xffffff ) << 8 );
			scratchU32[ 61 ] = bin.uniformSrv;
			encoder.executeIndirect( {
				kind: 'compute', pipeline: bin.resolvePso,
				argsBuffer: this._binDispatchArgs, argsOffsetBytes: bin.binId * 16,
				maxCommandCount: 1, constants: Array.from( scratchU32 ), explicitSync: true,
			} );

		}

		const postBarriers = [
			{ kind: BarrierKind.TRANSITION, texture: frameTarget, state: ResourceState.SHADER_READ_ALL },
		];
		if ( nrTex ) postBarriers.push( { kind: BarrierKind.TRANSITION, texture: nrTex, state: ResourceState.SHADER_READ_ALL } );
		if ( amTex ) postBarriers.push( { kind: BarrierKind.TRANSITION, texture: amTex, state: ResourceState.SHADER_READ_ALL } );
		if ( mvTex ) postBarriers.push( { kind: BarrierKind.TRANSITION, texture: mvTex, state: ResourceState.SHADER_READ_ALL } );
		encoder.barrier( postBarriers );
		return true;

	}

	/**
	 * Releases all binning pipelines, custom bin shaders, uniform buffers, and tile buffers.
	 * @returns {void}
	 */
	dispose() {

		for ( const pso of Object.values( this._pipelines ) ) this.device.destroy( pso );
		for ( const bin of this._bins ) {

			if ( bin.resolvePso ) this.device.destroy( bin.resolvePso );
			if ( bin.wpoPso ) this.device.destroy( bin.wpoPso );
			if ( bin.uniformBuffer ) this.device.destroy( bin.uniformBuffer );

		}

		for ( const s of this._shaders ) this.device.destroy( s );
		if ( this._binCounters ) this.device.destroy( this._binCounters );
		if ( this._binDispatchArgs ) this.device.destroy( this._binDispatchArgs );
		if ( this._binTileLists ) this.device.destroy( this._binTileLists );
		this._pipelines = {};
		this._bins = [];
		this._shaders = [];
		this._binCounters = this._binDispatchArgs = this._binTileLists = null;
		this.compiled = false;

	}

}
