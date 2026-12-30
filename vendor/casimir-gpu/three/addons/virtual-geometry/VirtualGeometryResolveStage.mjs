import {
	BarrierKind,
	BarrierResourceKind,
	ResourceState,
} from '@casimir-gpu/gpu';

/**
 * Synchronizes UAV atomic counters into the dedicated INDIRECT_ARGUMENT dispatchArgs buffer.
 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
 * @param {import('./VirtualGeometryPass.mjs').VirtualGeometryPass} pass - Owning VirtualGeometryPass.
 * @param {Uint32Array} u32 - Mutable 64-word frame constant buffer.
 * @param {number} baseFlags - Base frame flags word.
 * @param {number} mode - SyncArgsCS mode (0..5).
 * @param {boolean} [transitionArgsToIndirect=true] - Whether to transition dispatchArgs to INDIRECT_ARGUMENT.
 * @returns {void}
 */
export function recordVirtualGeometrySyncArgs( encoder, pass, u32, baseFlags, mode, transitionArgsToIndirect = true ) {

	const argsUav = pass.device.getDescriptorIndex( pass._buffers.dispatchArgs, 'uav' );
	encoder.barrier( [
		{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: pass._buffers.counters },
		{ kind: BarrierKind.TRANSITION, buffer: pass._buffers.dispatchArgs, state: ResourceState.UNORDERED_ACCESS },
		{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: pass._buffers.dispatchArgs },
	] );
	u32[ 35 ] = argsUav;
	u32[ 39 ] = ( baseFlags & ~ 0xe0 ) | ( ( mode & 7 ) << 5 );
	encoder.dispatchCompute( {
		pipeline: pass._pipelines.syncArgs, workgroups: [ 1, 1, 1 ],
		constants: Array.from( u32 ), explicitSync: true,
	} );
	const postBarriers = [];
	if ( mode === 0 || mode === 3 || mode === 5 ) {

		postBarriers.push( {
			kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: pass._buffers.counters,
		} );

	}

	if ( transitionArgsToIndirect ) {

		postBarriers.push( {
			kind: BarrierKind.TRANSITION, buffer: pass._buffers.dispatchArgs, state: ResourceState.INDIRECT_ARGUMENT,
		} );

	} else {

		postBarriers.push( {
			kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: pass._buffers.dispatchArgs,
		} );

	}

	if ( postBarriers.length > 0 ) encoder.barrier( postBarriers );

	u32[ 39 ] = baseFlags;

}

/**
 * Records hybrid SW Compute + HW Mesh Shader (opaque and optional alpha-masked) rasterization.
 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
 * @param {import('./VirtualGeometryPass.mjs').VirtualGeometryPass} pass - Owning VirtualGeometryPass.
 * @param {Uint32Array} u32 - Mutable 64-word frame constant buffer.
 * @param {number} baseFlags - Base frame flags word.
 * @param {number} width - Viewport width in pixels.
 * @param {number} height - Viewport height in pixels.
 * @param {boolean} clearTargets - True for Main Pass, false for Post Pass preservation.
 * @param {boolean} hasMasked - True when alpha-masked clusters exist in the scene.
 * @param {import('@casimir-gpu/gpu').GpuResource<'pipeline'> | null} [wpoPso=null] - Optional shared WPO mesh pipeline.
 * @param {number} [elapsedTimeBits=0] - IEEE-754 bit pattern of current elapsed time for WPO evaluation.
 * @returns {void}
 */
export function recordVirtualGeometryRasterStage(
	encoder, pass, u32, baseFlags, width, height, clearTargets, hasMasked, wpoPso = null, elapsedTimeBits = 0,
) {

	const dev = pass.device;
	recordVirtualGeometrySyncArgs( encoder, pass, u32, baseFlags, 2, true );
	const useMaskedOrWpo = hasMasked || Boolean( wpoPso );
	const barriers = [
		{ kind: BarrierKind.TRANSITION, buffer: pass._buffers.visibleClusters, state: ResourceState.SHADER_READ_ALL },
		{ kind: BarrierKind.TRANSITION, buffer: pass._buffers.swQueue, state: ResourceState.SHADER_READ_ALL },
		{ kind: BarrierKind.TRANSITION, buffer: pass._buffers.hwQueue, state: ResourceState.SHADER_READ_ALL },
	];
	if ( useMaskedOrWpo ) {

		barriers.push( { kind: BarrierKind.TRANSITION, buffer: pass._buffers.hwMaskedQueue, state: ResourceState.SHADER_READ_ALL } );

	}

	encoder.barrier( barriers );
	u32[ 30 ] = dev.getDescriptorIndex( pass._buffers.visibleClusters, 'srv' );
	u32[ 32 ] = dev.getDescriptorIndex( pass._buffers.swQueue, 'srv' );
	u32[ 33 ] = dev.getDescriptorIndex( pass._buffers.hwQueue, 'srv' );
	u32[ 34 ] = pass._visBuf ? dev.getDescriptorIndex( pass._visBuf, 'uav' ) : 0;
	u32[ 45 ] = dev.getDescriptorIndex( pass._buffers.activeInstances, 'srv' );
	u32[ 46 ] = pass.materialTable.srvIndex;
	u32[ 47 ] = elapsedTimeBits >>> 0;
	const opaqueConstants = Array.from( u32 );

	let maskedConstants = null;
	if ( useMaskedOrWpo ) {

		u32[ 33 ] = dev.getDescriptorIndex( pass._buffers.hwMaskedQueue, 'srv' );
		maskedConstants = Array.from( u32 );
		u32[ 33 ] = dev.getDescriptorIndex( pass._buffers.hwQueue, 'srv' );

	}

	if ( pass.useInt64Atomics ) {

		encoder.barrier( [
			{ kind: BarrierKind.TRANSITION, buffer: pass._visBuf, state: ResourceState.UNORDERED_ACCESS },
			{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: pass._visBuf },
		] );
		encoder.executeIndirect( {
			kind: 'compute', pipeline: pass._pipelines.swRaster,
			argsBuffer: pass._buffers.dispatchArgs, argsOffsetBytes: 0,
			maxCommandCount: 1, constants: opaqueConstants, explicitSync: true,
		} );
		encoder.barrier( [
			{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: pass._visBuf },
		] );
		encoder.beginRenderPass( { colors: [], depth: null, width, height } );
		encoder.setViewportScissor( { x: 0, y: 0, width, height } );
		encoder.executeIndirect( {
			kind: 'mesh', pipeline: pass._pipelines.hwInt64Mesh,
			argsBuffer: pass._buffers.dispatchArgs, argsOffsetBytes: 16,
			maxCommandCount: 1, constants: opaqueConstants, explicitSync: true,
		} );
		const secondaryPso = wpoPso || pass._pipelines.hwMaskedInt64Mesh;
		if ( useMaskedOrWpo && secondaryPso ) {

			encoder.executeIndirect( {
				kind: 'mesh', pipeline: secondaryPso,
				argsBuffer: pass._buffers.dispatchArgs, argsOffsetBytes: 96,
				maxCommandCount: 1, constants: maskedConstants, explicitSync: true,
			} );

		}

		encoder.endRenderPass();
		encoder.barrier( [
			{ kind: BarrierKind.TRANSITION, buffer: pass._visBuf, state: ResourceState.SHADER_READ_ALL },
		] );

	} else {

		const op = clearTargets ? 'clear' : 'load';
		encoder.beginRenderPass( {
			colors: [ { texture: pass._fallbackVisId, loadOp: op, clear: [ 0, 0, 0, 0 ] } ],
			depth: { texture: pass._fallbackDepth, loadOp: op, clear: 0 },
		} );
		encoder.setViewportScissor( { x: 0, y: 0, width, height } );
		encoder.executeIndirect( {
			kind: 'mesh', pipeline: pass._pipelines.hwFallbackMesh,
			argsBuffer: pass._buffers.dispatchArgs, argsOffsetBytes: 16,
			maxCommandCount: 1, constants: opaqueConstants, explicitSync: true,
		} );
		const secondaryPso = wpoPso || pass._pipelines.hwMaskedFallbackMesh;
		if ( useMaskedOrWpo && secondaryPso ) {

			encoder.executeIndirect( {
				kind: 'mesh', pipeline: secondaryPso,
				argsBuffer: pass._buffers.dispatchArgs, argsOffsetBytes: 96,
				maxCommandCount: 1, constants: maskedConstants, explicitSync: true,
			} );

		}

		encoder.endRenderPass();

	}

}

function resolveEnvInfo( scene, renderer ) {

	const env = scene?.environment || null;
	if ( ! env ) return { srv: 0xffff, isCube: 0, intensity: 1.0 };
	const srv = renderer?._textureIndex?.( env ) ?? env.bindlessSrvIndex ?? 0;
	if ( ! srv ) return { srv: 0xffff, isCube: 0, intensity: 1.0 };
	const isCube = env.isCubeTexture === true || env.mapping === 301 || env.mapping === 302 ? 1 : 0;
	const intensity = typeof scene?.environmentIntensity === 'number' ? scene.environmentIntensity : 1.0;
	return { srv, isCube, intensity };

}

/**
 * Records the fullscreen Standard-Z Depth Export pass (1.0 - z_rev -> depthTarget)
 * so NativeRenderer forward meshes, transparent passes, DXR, and DLSS share exact depth.
 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
 * @param {import('./VirtualGeometryResolveStage.d.ts').VirtualGeometryDepthExportParams} params - Depth export inputs.
 * @returns {boolean} True when depth export was recorded.
 */
export function recordVirtualGeometryDepthExport( encoder, params ) {

	const { device, pipeline, depthTarget, srcSrv, width, height, useInt64Atomics, reversedDepthBuffer = true } = params;
	if ( ! pipeline || ! depthTarget || ! srcSrv ) return false;
	void device;
	const flags = ( useInt64Atomics ? 1 : 0 ) | ( reversedDepthBuffer ? 0 : 2 );
	encoder.beginRenderPass( {
		colors: [],
		depth: { texture: depthTarget, loadOp: 'clear', clear: reversedDepthBuffer ? 0 : 1 },
	} );
	encoder.setViewportScissor( { x: 0, y: 0, width, height } );
	encoder.dispatchMesh( {
		pipeline,
		workgroups: [ 1, 1, 1 ],
		constants: [ srcSrv, width, height, flags ],
		explicitSync: true,
	} );
	encoder.endRenderPass();
	return true;

}

/**
 * Records the Bin 0 Bindless Uber-PBR Deferred Resolve Compute Pass outputting HDR color
 * and optional Casimir G-Buffer targets (normalRoughness, albedoMetallic, motionVectors).
 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
 * @param {import('./VirtualGeometryResolveStage.d.ts').VirtualGeometryPbrResolveParams} params - Resolve inputs and targets.
 * @returns {boolean} True when PBR resolve was recorded.
 */
export function recordVirtualGeometryPbrResolve( encoder, params ) {

	const {
		device, pipeline, frameTarget, gBuffer, width, height,
		viewProjRevZ, prevViewProj, cameraPos, clearRgb,
		visSrv, fallbackDepthSrv, visibleClustersSrv, activeInstancesSrv,
		poolSrvTableIndex, materialsSrv, slotSizeBytes,
		scene, renderer, contextLights, jitter, prevJitter,
		scratchU32, scratchF32,
	} = params;
	if ( ! pipeline || ! frameTarget ) return false;

	const frameLights = contextLights || renderer?._currentFrame?.lights || null;
	const lightsSrv = Math.max( 0, Math.trunc( Number( frameLights?.srvIndex ) || 0 ) );
	const lightCount = Math.max( 0, Math.trunc( Number( frameLights?.count ) || 0 ) );
	const ambient = renderer?._currentFrame?.ambient || frameLights?.ambient || [ 0.06, 0.06, 0.06 ];
	const env = resolveEnvInfo( scene, renderer );

	const nrTex = gBuffer?.normalRoughness || null;
	const amTex = gBuffer?.albedoMetallic || null;
	const mvTex = gBuffer?.motionVectors || null;

	const barriers = [
		{ kind: BarrierKind.TRANSITION, texture: frameTarget, state: ResourceState.UNORDERED_ACCESS },
	];
	if ( nrTex ) barriers.push( { kind: BarrierKind.TRANSITION, texture: nrTex, state: ResourceState.UNORDERED_ACCESS } );
	if ( amTex ) barriers.push( { kind: BarrierKind.TRANSITION, texture: amTex, state: ResourceState.UNORDERED_ACCESS } );
	if ( mvTex ) barriers.push( { kind: BarrierKind.TRANSITION, texture: mvTex, state: ResourceState.UNORDERED_ACCESS } );
	encoder.barrier( barriers );

	scratchF32.set( viewProjRevZ, 0 );
	scratchF32.set( prevViewProj || viewProjRevZ, 16 );
	scratchF32[ 32 ] = cameraPos.x;
	scratchF32[ 33 ] = cameraPos.y;
	scratchF32[ 34 ] = cameraPos.z;
	scratchF32[ 35 ] = env.intensity;
	scratchF32[ 36 ] = Number( ambient[ 0 ] ) || 0.06;
	scratchF32[ 37 ] = Number( ambient[ 1 ] ) || 0.06;
	scratchF32[ 38 ] = Number( ambient[ 2 ] ) || 0.06;
	scratchF32[ 39 ] = clearRgb[ 0 ];
	scratchF32[ 40 ] = clearRgb[ 1 ];
	scratchF32[ 41 ] = clearRgb[ 2 ];
	scratchF32[ 42 ] = width;
	scratchF32[ 43 ] = height;

	scratchU32[ 44 ] = visSrv;
	scratchU32[ 45 ] = fallbackDepthSrv;
	scratchU32[ 46 ] = visibleClustersSrv;
	scratchU32[ 47 ] = activeInstancesSrv;
	scratchU32[ 48 ] = poolSrvTableIndex;
	scratchU32[ 49 ] = materialsSrv;
	scratchU32[ 50 ] = lightsSrv;
	scratchU32[ 51 ] = slotSizeBytes;
	scratchU32[ 52 ] = device.getDescriptorIndex( frameTarget, 'uav' );
	scratchU32[ 53 ] = nrTex ? device.getDescriptorIndex( nrTex, 'uav' ) : 0;
	scratchU32[ 54 ] = amTex ? device.getDescriptorIndex( amTex, 'uav' ) : 0;
	scratchU32[ 55 ] = mvTex ? device.getDescriptorIndex( mvTex, 'uav' ) : 0;
	const splitBit = renderer?._currentFrame?.splitLightingActive === true ? 2 : 0;
	scratchU32[ 56 ] = lightCount;
	scratchU32[ 57 ] = env.srv;
	scratchU32[ 58 ] = ( env.isCube ? 1 : 0 ) | splitBit;
	scratchU32[ 59 ] = 0;

	const invW = 1.0 / Math.max( 1, width );
	const invH = 1.0 / Math.max( 1, height );
	scratchF32[ 60 ] = ( Number( jitter?.[ 0 ] ) || 0 ) * invW;
	scratchF32[ 61 ] = ( Number( jitter?.[ 1 ] ) || 0 ) * invH;
	scratchF32[ 62 ] = ( Number( prevJitter?.[ 0 ] ) || 0 ) * invW;
	scratchF32[ 63 ] = ( Number( prevJitter?.[ 1 ] ) || 0 ) * invH;

	encoder.dispatchCompute( {
		pipeline,
		workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
		constants: Array.from( scratchU32 ),
		explicitSync: true,
	} );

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
 * Records Stage 4 output shading: Standard-Z Depth Export plus either tiled multi-bin
 * resolve (TSL/HLSL), single-dispatch Bin 0 Uber-PBR resolve, or debug visualization.
 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
 * @param {import('./VirtualGeometryPass.mjs').VirtualGeometryPass} pass - Owning VirtualGeometryPass.
 * @param {import('./VirtualGeometryResolveStage.d.ts').VirtualGeometryOutputStageParams} opts - Frame output parameters.
 * @returns {void}
 */
export function recordVirtualGeometryOutputStage( encoder, pass, opts ) {

	const {
		context, u32, width, height, viewProjRevZ, hzbSrcSrv,
		clearRgb, texIndexer, hasCustomBins, elapsedTime, deltaTime,
	} = opts;
	const { scene, frameTarget, gBuffer, lights, renderer, renderState } = context;
	const dev = pass.device;

	const depthTarget = context.depthTarget || gBuffer?.depth || renderer?._depthTarget || null;
	if ( pass.exportDepth && depthTarget && pass._pipelines.depthExport ) {

		recordVirtualGeometryDepthExport( encoder, {
			device: dev, pipeline: pass._pipelines.depthExport, depthTarget,
			srcSrv: hzbSrcSrv, width, height, useInt64Atomics: pass.useInt64Atomics,
			reversedDepthBuffer: renderer?.reversedDepthBuffer !== false,
		} );

	}

	if ( ! frameTarget ) return;
	if ( pass.renderMode === 'pbr' ) {

		const visSrv = pass.useInt64Atomics
			? dev.getDescriptorIndex( pass._visBuf, 'srv' )
			: dev.getDescriptorIndex( pass._fallbackVisId, 'srv' );
		const fbDepthSrv = pass.useInt64Atomics ? 0 : dev.getDescriptorIndex( pass._fallbackDepth, 'srv' );
		const currJitter = renderState?.jitter || [ 0, 0 ];

		if ( hasCustomBins && pass.materialBins ) {

			pass.materialBins.syncUniforms( texIndexer );
			const frameLights = lights || renderer?._currentFrame?.lights || null;
			const ambient = renderer?._currentFrame?.ambient || frameLights?.ambient || [ 0.06, 0.06, 0.06 ];
			const envTex = scene?.environment || null;
			const envSrv = envTex ? ( texIndexer( envTex ) || envTex.bindlessSrvIndex || 0xffff ) : 0xffff;
			pass.materialBins.recordTiledResolve( encoder, {
				width, height, visSrv, fallbackDepthSrv: fbDepthSrv,
				visibleClustersSrv: dev.getDescriptorIndex( pass._buffers.visibleClusters, 'srv' ),
				activeInstancesSrv: dev.getDescriptorIndex( pass._buffers.activeInstances, 'srv' ),
				poolSrvTableIndex: pass.pagePool.poolSrvTableIndex,
				materialsSrv: pass.materialTable.srvIndex,
				slotSizeBytes: pass.pagePool.slotSizeBytes,
				frameTarget, gBuffer: gBuffer || renderState?.gBuffer,
				clearRgb, viewProjRevZ, prevViewProj: pass._prevViewProjRevZ || viewProjRevZ,
				cameraPos: pass._cameraPos, ambient,
				lightsSrv: Math.max( 0, Math.trunc( Number( frameLights?.srvIndex ) || 0 ) ),
				lightCount: Math.max( 0, Math.trunc( Number( frameLights?.count ) || 0 ) ),
				envSrv, envIsCube: ( envTex?.isCubeTexture ? 1 : 0 ) | ( renderer?._currentFrame?.splitLightingActive === true ? 2 : 0 ),
				envIntensity: typeof scene?.environmentIntensity === 'number' ? scene.environmentIntensity : 1.0,
				elapsedTime, prevTime: pass._prevTime, deltaTime,
				jitter: currJitter, prevJitter: pass._prevJitter,
				scratchU32: pass._resolveConstants, scratchF32: pass._resolveConstantsF32,
			} );

		} else {

			recordVirtualGeometryPbrResolve( encoder, {
				device: dev, pipeline: pass._pipelines.pbrResolve, frameTarget, gBuffer: gBuffer || renderState?.gBuffer,
				width, height, viewProjRevZ, prevViewProj: pass._prevViewProjRevZ || viewProjRevZ,
				cameraPos: pass._cameraPos, clearRgb, visSrv, fallbackDepthSrv: fbDepthSrv,
				visibleClustersSrv: dev.getDescriptorIndex( pass._buffers.visibleClusters, 'srv' ),
				activeInstancesSrv: dev.getDescriptorIndex( pass._buffers.activeInstances, 'srv' ),
				poolSrvTableIndex: pass.pagePool.poolSrvTableIndex,
				materialsSrv: pass.materialTable.srvIndex,
				slotSizeBytes: pass.pagePool.slotSizeBytes,
				scene, renderer, contextLights: lights || null,
				jitter: currJitter, prevJitter: pass._prevJitter,
				scratchU32: pass._resolveConstants, scratchF32: pass._resolveConstantsF32,
			} );

		}

		pass._prevJitter = [ Number( currJitter[ 0 ] ) || 0, Number( currJitter[ 1 ] ) || 0 ];

	} else {

		u32[ 34 ] = pass.useInt64Atomics ? dev.getDescriptorIndex( pass._visBuf, 'srv' ) : 0;
		u32[ 35 ] = dev.getDescriptorIndex( frameTarget, 'uav' );
		u32[ 40 ] = pass._fallbackVisId ? dev.getDescriptorIndex( pass._fallbackVisId, 'srv' ) : 0;
		u32[ 41 ] = pass._fallbackDepth ? dev.getDescriptorIndex( pass._fallbackDepth, 'srv' ) : 0;
		encoder.barrier( [ { kind: BarrierKind.TRANSITION, texture: frameTarget, state: ResourceState.UNORDERED_ACCESS } ] );
		encoder.dispatchCompute( {
			pipeline: pass._pipelines.debugVisualize,
			workgroups: [ Math.ceil( width / 8 ), Math.ceil( height / 8 ), 1 ],
			constants: Array.from( u32 ), explicitSync: true,
		} );
		encoder.barrier( [ { kind: BarrierKind.TRANSITION, texture: frameTarget, state: ResourceState.SHADER_READ_ALL } ] );

	}

	if ( renderState && renderState.offscreen !== true &&
		( ! renderer?._renderState || renderState === renderer._renderState ) ) {

		renderState.targetsPrepopulated = true;

	}

}
