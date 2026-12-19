
export function createLegacyCommandEncoder( device, context ) {

	const ops = [];
	const enc = {
		updateBLAS( blas, desc = {} ) {

			ops.push( {
				op: 'updateBLAS',
				handle: unwrap( blas ),
				vertexBuffer: unwrap( desc.vertexBuffer ),
				vertexCount: desc.vertexCount || 0,
				vertexStride: desc.vertexStride || 12,
				vertexByteOffset: desc.vertexByteOffset || 0,
				indexBuffer: unwrap( desc.indexBuffer ),
				indexByteOffset: desc.indexByteOffset || 0,
				indexCount: desc.indexCount || 0,
				geometryFlags: desc.geometryFlags || 0,
				opaque: desc.opaque !== false,
			} );
			return enc;

		},
		updateTLAS( tlas, instances = [] ) {

			ops.push( {
				op: 'updateTLAS',
				handle: unwrap( tlas ),
				instances: instances.map( ( inst ) => ( {
					blas: unwrap( inst.blas ),
					instanceId: inst.instanceId ?? 0,
					mask: inst.mask ?? 0xFF,
					flags: inst.flags ?? 0,
					transform: inst.transform ? Array.from( inst.transform ) : [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 ],
				} ) ),
			} );
			return enc;

		},
		readbackBuffer( buffer, desc = {} ) {

			ops.push( {
				op: 'readbackBuffer',
				buffer: unwrap( buffer ),
				offsetBytes: desc.offsetBytes || 0,
				dataBytes: desc.dataBytes || 0,
				requestId: desc.requestId || 0,
			} );
			return enc;

		},
		dispatchCompute( desc = {} ) {

			const wg = desc.workgroups || [ desc.x || 1, desc.y || 1, desc.z || 1 ];
			ops.push( {
				op: 'dispatch',
				pipeline: unwrap( desc.pipeline ),
				srvs: ( desc.srvs || [] ).map( unwrap ),
				uavs: ( desc.uavs || [] ).map( unwrap ),
				x: Math.max( 1, wg[ 0 ] | 0 ),
				y: Math.max( 1, wg[ 1 ] | 0 ),
				z: Math.max( 1, wg[ 2 ] | 0 ),
				constants: desc.constants || null,
			} );
			return enc;

		},
		beginRenderPass( desc = {} ) {

			ops.push( {
				op: 'beginPass',
				colors: ( desc.colors || [] ).map( ( c ) => ( {
					texture: unwrap( c.texture ),
					loadOp: c.loadOp || 'load',
					clear: c.clear || [ 0, 0, 0, 1 ],
				} ) ),
				depth: desc.depth ? {
					texture: unwrap( desc.depth.texture ),
					loadOp: desc.depth.loadOp || 'load',
					clear: desc.depth.clear ?? 1,
				} : null,
				stencil: {
					loadOp: desc.stencil?.loadOp ?? desc.stencilLoadOp ?? 'load',
					clear: Number(
						desc.stencil?.clear ?? desc.stencilClear ?? 0 ) & 0xFF,
				},
				vrs: desc.vrs ? {
					texture: unwrap( desc.vrs.texture ),
					baseRate: desc.vrs.baseRate || '1x1',
					combiner: desc.vrs.combiner || 0,
				} : null,
			} );
			return enc;

		},
		endRenderPass() {

			ops.push( { op: 'endPass' } );
			return enc;

		},
		setViewportScissor( desc = {} ) {

			ops.push( {
				op: 'setViewportScissor',
				x: Number( desc.x ) || 0,
				y: Number( desc.y ) || 0,
				width: Number( desc.width ) || 1,
				height: Number( desc.height ) || 1,
				minDepth: Number( desc.minDepth ) || 0,
				maxDepth: Number.isFinite( Number( desc.maxDepth ) )
					? Number( desc.maxDepth )
					: 1,
				scissorLeft: Math.trunc( Number( desc.scissorLeft ) || 0 ),
				scissorTop: Math.trunc( Number( desc.scissorTop ) || 0 ),
				scissorRight: Math.trunc(
					Number( desc.scissorRight ) ||
				( ( Number( desc.x ) || 0 ) + ( Number( desc.width ) || 1 ) ),
				),
				scissorBottom: Math.trunc(
					Number( desc.scissorBottom ) ||
				( ( Number( desc.y ) || 0 ) + ( Number( desc.height ) || 1 ) ),
				),
			} );
			return enc;

		},
		dispatchMesh( desc = {} ) {

			const wg = desc.workgroups || [ 1, 1, 1 ];
			ops.push( {
				op: 'dispatchMesh',
				pipeline: unwrap( desc.pipeline ),
				x: wg[ 0 ] || 1,
				y: wg[ 1 ] || 1,
				z: wg[ 2 ] || 1,
				constants: desc.constants || null,
			} );
			return enc;

		},
		drawIndexedCustom( desc = {} ) {

			ops.push( {
				op: 'drawIndexedCustom',
				pipeline: unwrap( desc.pipeline ),
				vertexBuffers: ( desc.vertexBuffers || [] ).map( unwrap ),
				vertexBufferOffsets: Array.from( desc.vertexBufferOffsets || [] ),
				vertexBufferStrides: Array.from( desc.vertexBufferStrides || [] ),
				indexBuffer: unwrap( desc.indexBuffer ),
				indexFormat: desc.indexFormat || 0,
				indexOffsetBytes: desc.indexOffsetBytes || 0,
				indexOrVertexCount: desc.indexOrVertexCount || 0,
				instanceCount: desc.instanceCount ?? 1,
				firstIndexOrVertex: desc.firstIndexOrVertex || 0,
				baseVertex: desc.baseVertex || 0,
				cbvHandles: Array.from(
					{ length: 8 },
					( _, index ) => unwrap( desc.cbvHandles?.[ index ] ) ?? 0,
				),
				cbvOffsets: Array.from(
					{ length: 8 }, ( _, index ) => desc.cbvOffsets?.[ index ] || 0,
				),
				srvTextures: ( desc.srvTextures || [] ).map( unwrap ),
				samplerModes: Array.from( desc.samplerModes || [] ),
			} );
			return enc;

		},
		executeIndirect( desc = {} ) {

			ops.push( {
				op: 'executeIndirect',
				kind: desc.kind || 'compute',
				pipeline: unwrap( desc.pipeline ),
				argsBuffer: unwrap( desc.argsBuffer ),
				argsOffsetBytes: desc.argsOffsetBytes || 0,
				maxCommandCount: desc.maxCommandCount || 1,
				countBuffer: unwrap( desc.countBuffer ),
				countOffsetBytes: desc.countOffsetBytes || 0,
				constants: desc.constants || null,
			} );
			return enc;

		},
		queueSignal( queue, fence, value = 0 ) {

			ops.push( { op: 'queueSignal', queue, fence: unwrap( fence ), value } );
			return enc;

		},
		queueWait( queue, fence, value ) {

			ops.push( { op: 'queueWait', queue, fence: unwrap( fence ), value: value || 0 } );
			return enc;

		},
		dispatchAsyncCompute( desc = {} ) {

			const wg = desc.workgroups || [ 1, 1, 1 ];
			ops.push( {
				op: 'dispatchAsync',
				pipeline: unwrap( desc.pipeline ),
				x: wg[ 0 ] || 1,
				y: wg[ 1 ] || 1,
				z: wg[ 2 ] || 1,
				constants: desc.constants || null,
			} );
			return enc;

		},
		acquireTransientTexture( texture ) {

			ops.push( { op: 'acquireTransient', texture: unwrap( texture ) } );
			return enc;

		},
		releaseTransientTexture( texture ) {

			ops.push( { op: 'releaseTransient', texture: unwrap( texture ) } );
			return enc;

		},
		dispatchRays( desc = {} ) {

			ops.push( {
				op: 'dispatchRays',
				pipeline: unwrap( desc.pipeline ),
				output: unwrap( desc.output ),
				width: desc.width || 0,
				height: desc.height || 0,
				depth: desc.depth || 1,
				constants: desc.constants || null,
			} );
			return enc;

		},
		runDenoiserPass( desc = {} ) {

			ops.push( {
				op: 'denoise',
				backend: desc.backend || 'temporal',
				colorIn: unwrap( desc.colorIn ),
				depth: unwrap( desc.depth ),
				mvec: unwrap( desc.mvec ),
				diffAlbedo: unwrap( desc.diffAlbedo ),
				specAlbedo: unwrap( desc.specAlbedo ),
				normalRough: unwrap( desc.normalRough ),
				colorOut: unwrap( desc.colorOut ),
				resetHistory: desc.resetHistory ? 1 : 0,
				jitterX: desc.jitterX || 0,
				jitterY: desc.jitterY || 0,
				frameTimeDeltaMs: desc.frameTimeDeltaMs || 16.67,
				sharpness: desc.sharpness || 0,
				specHitDist: unwrap( desc.specHitDist ),
				depthInverted: desc.depthInverted ? 1 : 0,
				dlssMode: desc.dlssMode || 1,
				hasCameraMatrices: desc.viewMatrix && desc.projMatrix ? 1 : 0,
				viewMatrix: desc.viewMatrix ? Array.from( desc.viewMatrix ) : [],
				projMatrix: desc.projMatrix ? Array.from( desc.projMatrix ) : [],
				prevViewMatrix: desc.prevViewMatrix
					? Array.from( desc.prevViewMatrix )
					: [],
				prevProjMatrix: desc.prevProjMatrix
					? Array.from( desc.prevProjMatrix )
					: [],
				cameraPos: desc.cameraPos ? Array.from( desc.cameraPos ) : [],
			} );
			return enc;

		},
		runRestirDiPass( desc = {} ) {

			ops.push( {
				op: 'restirDi',
				tlas: unwrap( desc.tlas ),
				lightsBuffer: unwrap( desc.lightsBuffer ),
				colorOut: unwrap( desc.colorOut ),
				lightCount: desc.lightCount || 1,
				invViewProj: desc.invViewProj ? Array.from( desc.invViewProj ) : [],
				cameraPos: desc.cameraPos ? Array.from( desc.cameraPos ) : [ 0, 2, 6 ],
				useCanvasDepth: desc.useCanvasDepth ? 1 : 0,
				resetHistory: desc.resetHistory ? 1 : 0,
				splitCompare: desc.splitCompare ? 1 : 0,
				splitRatio: desc.splitRatio ?? 0.35,
				ambient: desc.ambient ?? 0.04,
				exposure: desc.exposure ?? 1.15,
				bias: desc.bias ?? 0.03,
			} );
			return enc;

		},
		runRestirGiPass( desc = {} ) {

			ops.push( {
				op: 'restirGi',
				tlas: unwrap( desc.tlas ),
				colorOut: unwrap( desc.colorOut ),
				invViewProj: desc.invViewProj ? Array.from( desc.invViewProj ) : [],
				cameraPos: desc.cameraPos ? Array.from( desc.cameraPos ) : [ 0, 2, 6 ],
				sunDir: desc.sunDir ? Array.from( desc.sunDir ) : [ 0.35, 0.85, 0.35 ],
				skyIntensity: desc.skyIntensity ?? 0.4,
				giStrength: desc.giStrength ?? 1.15,
				useCanvasDepth: desc.useCanvasDepth ? 1 : 0,
				resetHistory: desc.resetHistory ? 1 : 0,
				splitCompare: desc.splitCompare ? 1 : 0,
				splitRatio: desc.splitRatio ?? 0.38,
				exposure: desc.exposure ?? 1.05,
				bias: desc.bias ?? 0.025,
			} );
			return enc;

		},
		compositeToCanvas( desc = {} ) {

			ops.push( {
				op: 'composite',
				source: unwrap( desc.source ),
				mode: desc.mode || 'replace',
				opacity: desc.opacity === undefined ? 1.0 : desc.opacity,
			} );
			return enc;

		},
		submit( active = true ) {

			if ( ! context.raw ) return false;
			return device.submitCommands( ops, !! active );

		},
	};
	return enc;

}
