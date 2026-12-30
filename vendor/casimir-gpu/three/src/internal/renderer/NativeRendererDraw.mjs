import { BufferUsage } from '@casimir-gpu/gpu';
import { depthClearOf } from './DepthConvention.mjs';
import { builtinCullMode, builtinVariant, isBuiltinMaterial } from '../../renderer/BuiltinPipelines.mjs';
import { prepareSpriteDraw } from '../../renderer/PrimitivePipelines.mjs';
import { canNodeMaterialMrtSplit } from '../../tsl/HLSLNodeMrtHelper.mjs';

export function rgba( color, alpha = 1 ) {

	if ( typeof color === 'number' ) return [ ( ( color >> 16 ) & 255 ) / 255, ( ( color >> 8 ) & 255 ) / 255,
		( color & 255 ) / 255, alpha ];
	if ( typeof color === 'string' && color.startsWith( '#' ) ) return rgba( parseInt( color.slice( 1 )
		.replace( /^([0-9a-f]{3})$/i, '$1$1' ).replace( /^(.)(.)(.)$/i, '$1$1$2$2$3$3' ), 16 ), alpha );
	return [ Number( color?.r ) || 0, Number( color?.g ) || 0, Number( color?.b ) || 0,
		Number( color?.a ?? alpha ) || 0 ];

}

export function materialList( material ) {

	return Array.isArray( material ) ? material : [ material ];

}

export function firstVisibleMaterial( material ) {

	if ( Array.isArray( material ) ) return material.find( ( entry ) => entry?.isMaterial && entry.visible !== false ) ?? null;
	return material?.isMaterial && material.visible !== false ? material : null;

}

export function materialsAreVisible( material ) {

	if ( Array.isArray( material ) ) return material.every( ( entry ) => entry?.visible !== false );
	return material?.visible !== false;

}

export function materialsAreTransparent( material ) {

	return Array.isArray( material ) ? material.some( ( entry ) => entry?.transparent === true )
		: material?.transparent === true;

}

function attributeForSemantic( stream ) {

	const semantic = String( stream?.semanticName || '' ).toUpperCase();
	return semantic === 'POSITION' ? 'position' : semantic === 'NORMAL' ? 'normal' :
		semantic === 'TEXCOORD' ? 'uv' : semantic === 'COLOR' ? 'color' :
			semantic === 'BLENDINDICES' ? 'skinIndex' : semantic === 'BLENDWEIGHTS' ? 'skinWeight' : null;

}

export function isForwardObject( object ) {

	return object?.isMesh === true || object?.isMeshletMesh === true || object?.isLine === true ||
		object?.isPoints === true || object?.isSprite === true;

}

export function isBasicRasterMaterial( material ) {

	return isBuiltinMaterial( material ) || material?.isLineBasicMaterial || material?.isLineDashedMaterial ||
		material?.isPointsMaterial;

}

export function forwardPass( renderer, encoder, bucket ) {

	const frame = renderer._currentFrame; if ( ! frame ) return;
	const target = bucket === 'transparent'
		? ( renderer._renderState?.colorTarget || renderer._frameTarget )
		: renderer._frameTarget;
	const targetWidth = renderer.renderWidth || target?.width || renderer.viewport.width;
	const targetHeight = renderer.renderHeight || target?.height || renderer.viewport.height;
	const scaleX = targetWidth / Math.max( 1, renderer.viewport.width );
	const scaleY = targetHeight / Math.max( 1, renderer.viewport.height );
	const vp = { x: renderer.viewport.x * scaleX, y: renderer.viewport.y * scaleY,
		width: renderer.viewport.width * scaleX, height: renderer.viewport.height * scaleY,
		scissorLeft: renderer.scissor.x * scaleX, scissorTop: renderer.scissor.y * scaleY,
		scissorRight: ( renderer.scissor.x + renderer.scissor.width ) * scaleX,
		scissorBottom: ( renderer.scissor.y + renderer.scissor.height ) * scaleY };
	const shadingRate = renderer._shadingRate;
	const vrs = shadingRate ? { texture: shadingRate.image || shadingRate.texture,
		baseRate: shadingRate.baseRate, combiner: shadingRate.combiner } : null;
	const bucketObjects = bucket === 'transparent' ? frame.transparentObjects : frame.opaqueObjects;
	const prepopulated = bucket === 'opaque' && renderer._renderState?.targetsPrepopulated === true;
	const opaqueLoadOp = ( prepopulated || renderer.autoClear === false ) ? 'load' : 'clear';

	if ( bucket === 'opaque' && frame.mrtActive && renderer.gBuffer?.mode === 'mrt' ) {

		const g = renderer.gBuffer;
		const mrtObjects = [];
		const customObjects = [];
		for ( const object of bucketObjects ) {

			const mat = firstVisibleMaterial( object.material );
			const canMrtNode = mat?.isNodeMaterial === true && frame.splitLightingActive === true &&
				canNodeMaterialMrtSplit( mat ) && renderer.nodeMaterials?.hasMrtVariant?.( mat ) === true;
			const canMrt = ! object.isMeshletMesh && mat && (
				( isBasicRasterMaterial( mat ) && ! mat.isNodeMaterial && ! mat.isHLSLMaterial &&
					! mat.isSpriteMaterial && ! mat.isMeshNormalMaterial && ! mat.isMeshDepthMaterial ) ||
				canMrtNode
			);
			if ( canMrt ) mrtObjects.push( object );
			else customObjects.push( object );

		}

		const nrClear = frame.splitLightingActive ? [ 0.5, 0.5, 1.0, - 1.0 ] : [ 0, 0, 0, 0 ];
		const customFirst = frame.splitLightingActive === true && ! prepopulated &&
			customObjects.length > 0 &&
			mrtObjects.every( ( obj ) => firstVisibleMaterial( obj.material )?.depthTest !== false );

		const dClear = depthClearOf( renderer );
		if ( customFirst ) {

			const customPass = {
				colors: [ { texture: target, loadOp: 'clear', clear: rgba( renderer.clearColor, renderer.clearAlpha ) } ],
				depth: { texture: renderer._depthTarget, loadOp: 'clear', clear: dClear },
				...( vrs ? { vrs } : {} ),
			};
			encoder.beginRenderPass( customPass );
			encoder.setViewportScissor( vp );
			for ( const object of customObjects ) drawObject( renderer, encoder, object, frame, false );
			encoder.endRenderPass();

			const mrtPass = {
				colors: [
					{ texture: target, loadOp: 'load', clear: rgba( renderer.clearColor, renderer.clearAlpha ) },
					{ texture: g.normalRoughness, loadOp: 'clear', clear: nrClear },
					{ texture: g.albedoMetallic, loadOp: 'clear', clear: [ 0, 0, 0, 0 ] },
					{ texture: g.motionVectors, loadOp: 'clear', clear: [ 0, 0, 0, 0 ] },
				],
				depth: { texture: renderer._depthTarget, loadOp: 'load', clear: dClear },
				...( vrs ? { vrs } : {} ),
			};
			encoder.beginRenderPass( mrtPass );
			encoder.setViewportScissor( vp );
			for ( const object of mrtObjects ) drawObject( renderer, encoder, object, frame, true );
			encoder.endRenderPass();
			return;

		}

		const mrtPass = {
			colors: [
				{ texture: target, loadOp: opaqueLoadOp, clear: rgba( renderer.clearColor, renderer.clearAlpha ) },
				{ texture: g.normalRoughness, loadOp: opaqueLoadOp, clear: nrClear },
				{ texture: g.albedoMetallic, loadOp: opaqueLoadOp, clear: [ 0, 0, 0, 0 ] },
				{ texture: g.motionVectors, loadOp: opaqueLoadOp, clear: [ 0, 0, 0, 0 ] },
			],
			depth: { texture: renderer._depthTarget, loadOp: opaqueLoadOp, clear: dClear },
			...( vrs ? { vrs } : {} ),
		};
		encoder.beginRenderPass( mrtPass );
		encoder.setViewportScissor( vp );
		for ( const object of mrtObjects ) drawObject( renderer, encoder, object, frame, true );
		encoder.endRenderPass();

		if ( customObjects.length > 0 ) {

			const customPass = {
				colors: [ { texture: target, loadOp: 'load', clear: rgba( renderer.clearColor, renderer.clearAlpha ) } ],
				depth: { texture: renderer._depthTarget, loadOp: 'load', clear: dClear },
				...( vrs ? { vrs } : {} ),
			};
			encoder.beginRenderPass( customPass );
			encoder.setViewportScissor( vp );
			for ( const object of customObjects ) drawObject( renderer, encoder, object, frame, false );
			encoder.endRenderPass();

		}

		return;

	}

	const dClear = depthClearOf( renderer );
	const renderPass = { colors: [ { texture: target, loadOp: bucket === 'opaque' ? opaqueLoadOp : 'load',
		clear: rgba( renderer.clearColor, renderer.clearAlpha ) } ], depth: { texture: renderer._depthTarget,
		loadOp: bucket === 'opaque' ? opaqueLoadOp : 'load', clear: dClear }, ...( vrs ? { vrs } : {} ) };
	encoder.beginRenderPass( renderPass );
	encoder.setViewportScissor( vp );
	for ( const object of bucketObjects ) drawObject( renderer, encoder, object, frame, false );
	encoder.endRenderPass();

}

export function textureIndex( renderer, texture ) {

	if ( ! texture?.isTexture ) return 0;
	const resource = renderer.cache.ensureTexture( texture );
	return renderer.cache.getDescriptorIndex( resource, 'srv' );

}

export function environmentInfo( renderer, texture ) {

	if ( ! texture?.isTexture ) return { index: 0xffffffff, isCube: false };
	const pyramid = renderer.cache.ensureEnvironmentMap( texture );
	const resource = pyramid || renderer.cache.ensureTexture( texture );
	return { index: renderer.cache.getDescriptorIndex( resource, 'srv' ), isCube: resource?.isCube === true };

}

export function environmentIndex( renderer, texture ) {

	return environmentInfo( renderer, texture ).index;

}

export function builtinVariantFor( renderer, object, geometry ) {

	let variant = renderer._builtinVariants.get( object );
	if ( ! variant ) {

		variant = builtinVariant( geometry );
		renderer._builtinVariants.set( object, variant );

	}

	return variant;

}

export function packBuiltinUniforms( renderer, frame ) {

	renderer._uniformStride = renderer.builtins.uniformStride;
	if ( ! renderer._uniformRingBuffer ) {

		let capacity = Math.max( 512, renderer._uniformRingCapacity || 0 );
		const buffer = renderer.device.createBuffer( { sizeBytes: capacity * renderer._uniformStride,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'Per-frame built-in uniform ring' } );
		if ( ! buffer?.handle ) throw new Error( 'NativeRenderer could not allocate its uniform ring' );
		renderer._uniformRingBuffer = buffer;
		renderer._uniformRingCapacity = capacity;
		renderer._uniformFloatView = new Float32Array( buffer.sizeBytes ?? capacity * renderer._uniformStride );
		renderer._uniformUintView = new Uint32Array( renderer._uniformFloatView.buffer );

	}

	if ( frame.environmentMapIndex === undefined ) {

		const env = frame.scene.environment ? environmentInfo( renderer, frame.scene.environment )
			: { index: 0xffffffff, isCube: false };
		frame.environmentMapIndex = env.index;
		frame.environmentMapIsCube = env.isCube;

	}

	const mrtActive = frame.mrtActive === true;
	if ( mrtActive ) {

		if ( ! renderer._cameraMotionBuffer ) {

			renderer._cameraMotionBuffer = renderer.device.createBuffer( {
				sizeBytes: 256, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'MRT camera motion CB',
			} );

		}

		renderer._cameraMotionData.set( frame.unjitteredViewProj, 0 );
		renderer._cameraMotionData.set( frame.previousUnjitteredViewProj, 16 );
		renderer.device.writeBuffer( renderer._cameraMotionBuffer, 0,
			new Uint8Array( renderer._cameraMotionData.buffer, 0, 128 ) );

		if ( ! renderer._prevModelRingBuffer ) {

			const cap = Math.max( 512, renderer._uniformRingCapacity || 512 );
			renderer._prevModelRingBuffer = renderer.device.createBuffer( {
				sizeBytes: cap * 256, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'MRT prevModel ring',
			} );
			renderer._prevModelRingCapacity = cap;
			renderer._prevModelFloatView = new Float32Array( cap * 64 );
			renderer._prevModelUintView = new Uint32Array( renderer._prevModelFloatView.buffer );

		}

	}

	const strideWords = renderer._uniformStride / 4;
	let drawIndex = 0;
	for ( const object of frame.objects ) {

		if ( object.isMeshletMesh ) continue;
		const material = firstVisibleMaterial( object.material );
		if ( ! material || ! isBasicRasterMaterial( material ) || material.isNodeMaterial ||
			material.isHLSLMaterial || material.isSpriteMaterial ) continue;
		if ( drawIndex >= renderer._uniformRingCapacity ) {

			const previous = renderer._uniformFloatView; let capacity = renderer._uniformRingCapacity * 2;
			while ( drawIndex >= capacity ) capacity *= 2;
			const buffer = renderer.device.createBuffer( { sizeBytes: capacity * renderer._uniformStride,
				usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
				label: 'Per-frame built-in uniform ring' } );
			if ( ! buffer?.handle ) throw new Error( 'NativeRenderer could not grow its uniform ring' );
			renderer.device.destroy( renderer._uniformRingBuffer );
			renderer._uniformRingBuffer = buffer; renderer._uniformRingCapacity = capacity;
			renderer._uniformFloatView = new Float32Array( buffer.sizeBytes ?? capacity * renderer._uniformStride );
			renderer._uniformFloatView.set( previous );
			renderer._uniformUintView = new Uint32Array( renderer._uniformFloatView.buffer );

		}

		const geometry = renderer.cache.getGeometry( object );
		renderer._frameGeometryRecords.set( object, geometry );
		const variant = builtinVariantFor( renderer, object, geometry );
		const baseWordOffset = drawIndex * strideWords;
		renderer._uniformPackResources.variantFlags = variant.flags;
		renderer._uniformPackResources.geometryRecord = geometry;
		renderer._uniformPackResources.skeletonIndex = object.isSkinnedMesh && object.skeleton?.boneMatrices
			? renderer.cache.ensureSkeletonMatrices( object.skeleton ) : 0;
		renderer.builtins.packInto( renderer._uniformFloatView, renderer._uniformUintView,
			baseWordOffset, object, material, frame, renderer._uniformPackResources );
		renderer._uniformOffsets.set( object, baseWordOffset * 4 );
		if ( mrtActive ) {

			if ( drawIndex >= renderer._prevModelRingCapacity ) {

				const prevBuf = renderer._prevModelFloatView;
				let cap = renderer._prevModelRingCapacity * 2;
				while ( drawIndex >= cap ) cap *= 2;
				const buf = renderer.device.createBuffer( {
					sizeBytes: cap * 256, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'MRT prevModel ring',
				} );
				renderer.device.destroy( renderer._prevModelRingBuffer );
				renderer._prevModelRingBuffer = buf; renderer._prevModelRingCapacity = cap;
				renderer._prevModelFloatView = new Float32Array( cap * 64 );
				renderer._prevModelFloatView.set( prevBuf );
				renderer._prevModelUintView = new Uint32Array( renderer._prevModelFloatView.buffer );

			}

			const pOff = drawIndex * 64;
			const prevM = renderer._previousModels.get( object ) || object.matrixWorld.elements;
			for ( let k = 0; k < 16; k ++ ) renderer._prevModelFloatView[ pOff + k ] = prevM[ k ];
			renderer._prevModelUintView[ pOff + 16 ] = 0;
			renderer._prevModelUintView[ pOff + 17 ] = 0;
			renderer._prevModelUintView[ pOff + 18 ] = 0;
			renderer._prevModelUintView[ pOff + 19 ] = 0;
			renderer._prevModelOffsets.set( object, pOff * 4 );
			let stored = renderer._previousModels.get( object );
			if ( ! stored ) {

				stored = new Float32Array( 16 ); renderer._previousModels.set( object, stored );

			}

			stored.set( object.matrixWorld.elements );

		}

		drawIndex ++;

	}

	renderer._uniformRingDrawCount = drawIndex;
	if ( ! drawIndex ) return;
	const frameBytes = new Uint8Array( renderer._uniformFloatView.buffer, 0, drawIndex * renderer._uniformStride );
	if ( ! renderer.device.writeBuffer( renderer._uniformRingBuffer, 0, frameBytes ) ) {

		throw new Error( 'NativeRenderer uniform-ring upload failed' );

	}

	if ( mrtActive && renderer._prevModelRingBuffer ) {

		renderer.device.writeBuffer( renderer._prevModelRingBuffer, 0,
			new Uint8Array( renderer._prevModelFloatView.buffer, 0, drawIndex * 256 ) );

	}

}

export function drawObject( renderer, encoder, object, frame, useMrt = false ) {

	if ( object.isMeshletMesh ) {

		object.record( encoder, frame );
		renderer.info.render.calls ++;
		renderer.info.render.triangles += object.asset?.triangleCount ?? 0;
		return;

	}

	const material = firstVisibleMaterial( object.material );
	if ( ! material ) return;
	const geometry = isBasicRasterMaterial( material )
		? ( renderer._frameGeometryRecords.get( object ) || renderer.cache.getGeometry( object ) )
		: renderer.cache.getGeometry( object );
	let pipeline, cbvHandles = [], vertexInputs = null, nodeVertexBuffers = null;
	let uniformRingOffset = 0, uniformRingSize = 0, cbvOffsets = null, cbvSizes = null;
	let vertexBufferHandles = null, vertexBufferOffsets = null, vertexBufferStrides = null;
	let reuseDraw = null, cacheBuiltinDraw = false, builtinVariantKey = null;
	if ( material.isNodeMaterial ) {

		if ( typeof renderer.nodeMaterials.isCompiled === 'function' && ! renderer.nodeMaterials.isCompiled( material, object, geometry ) ) {

			const policy = renderer.missingMaterialPolicy ?? 'throw';
			if ( policy === 'queue' ) {

				renderer.nodeMaterials.compile( object, material, frame.scene, frame.camera ).catch( () => {} );
				return;

			}

			if ( policy === 'skip' ) return;

		}

		const prepared = renderer.nodeMaterials.prepareDraw( renderer, object, material, geometry, frame, useMrt );
		pipeline = prepared.pipeline; cbvHandles = prepared.cbvHandles; vertexInputs = prepared.vertexInputs;
		cbvOffsets = prepared.cbvOffsets || null; cbvSizes = prepared.cbvSizes || null;
		nodeVertexBuffers = prepared.vertexBuffers;

	} else if ( material.isHLSLMaterial ) {

		if ( ! material._compiled?.pipeline ) throw new Error( 'HLSLMaterial is not compiled; await renderer.ready(scene)' );
		if ( material._uniformsDirty ) material.syncUniforms( renderer.device, renderer.cache );
		pipeline = material._compiled.pipeline;
		cbvHandles = material._uniformBuffer ? [ material._uniformBuffer ] : [];
		vertexInputs = material._compiled.inputStreams;

	} else if ( material.isSpriteMaterial ) {

		const prepared = prepareSpriteDraw( renderer, object, material, frame );
		pipeline = prepared.pipeline; cbvHandles = prepared.cbvHandles; vertexInputs = prepared.vertexInputs;

	} else if ( isBasicRasterMaterial( material ) ) {

		const basic = material.isMeshBasicMaterial || material.isLineBasicMaterial ||
			material.isLineDashedMaterial || material.isPointsMaterial;
		const additive = material.blending === 2;
		const kind = useMrt ? ( basic ? 'basicMrt' : 'standardMrt' ) : (
			basic ? ( additive ? 'basicAdditive' : material.transparent ? 'basicTransparent' : 'basic' ) :
				material.isMeshNormalMaterial ? 'normal' : material.isMeshDepthMaterial ? 'depth' :
					additive ? 'standardAdditive' : material.transparent ? 'transparent' : 'standard' );
		const variant = builtinVariantFor( renderer, object, geometry );
		pipeline = renderer.builtins.pipeline( variant, kind, builtinCullMode( object, material ) );
		if ( ! pipeline ) throw new Error( `Builtin pipeline variant is not ready; await renderer.ready(scene)` );
		vertexInputs = variant.streams;
		uniformRingOffset = renderer._uniformOffsets.get( object ) ?? 0;
		uniformRingSize = renderer._uniformStride;
		const prevOffset = useMrt ? ( renderer._prevModelOffsets.get( object ) ?? 0 ) : 0;
		builtinVariantKey = variant;
		const cached = renderer._builtinVertexBuffers.get( object );
		if ( cached?.geometry === geometry && cached.pipeline === pipeline && cached.variant === variant && cached.useMrt === useMrt ) {

			reuseDraw = cached; cbvHandles = cached.cbvHandles;
			cbvHandles[ 0 ] = renderer._uniformRingBuffer;
			if ( useMrt ) {

				cbvHandles[ 1 ] = renderer._cameraMotionBuffer;
				cbvHandles[ 2 ] = renderer._prevModelRingBuffer;

			}

			cbvOffsets = cached.cbvOffsets; cbvOffsets[ 0 ] = uniformRingOffset;
			if ( useMrt ) {

				cbvOffsets[ 1 ] = 0; cbvOffsets[ 2 ] = prevOffset;

			}

			cbvSizes = cached.cbvSizes; cbvSizes[ 0 ] = uniformRingSize;
			vertexBufferHandles = cached.vertexBufferHandles;
			vertexBufferOffsets = cached.vertexBufferOffsets;
			vertexBufferStrides = cached.vertexBufferStrides;

		} else {

			cbvHandles = useMrt
				? [ renderer._uniformRingBuffer, renderer._cameraMotionBuffer, renderer._prevModelRingBuffer ]
				: [ renderer._uniformRingBuffer ];
			cacheBuiltinDraw = true;

		}

	} else {

		throw new Error( `NativeRenderer has no pipeline for material type: ${material.type}` );

	}

	if ( ! pipeline?.handle ) throw new Error( `NativeRenderer pipeline is missing for ${object.name || object.type} (${material.type})` );
	if ( ! vertexInputs ) throw new Error( `No vertex input layout is available for material type: ${material.type}` );
	let vertexBuffers;
	if ( material.isNodeMaterial ) {

		vertexBuffers = nodeVertexBuffers;

	} else if ( material.isHLSLMaterial ) {

		const count = vertexInputs.reduce( ( highest, stream ) => Math.max( highest,
			Number( stream.inputSlot ) || 0 ), - 1 ) + 1;
		vertexBuffers = Array.from( { length: count }, () => null );
		for ( const stream of vertexInputs ) {

			const name = attributeForSemantic( stream ), view = name ? geometry.attributes.get( name ) : null;
			if ( ! view ) throw new Error( `HLSLMaterial requires geometry attribute ${name || stream.semanticName}` );
			vertexBuffers[ Number( stream.inputSlot ) || 0 ] = { buffer: view.resource, offset: view.offset, stride: view.stride };

		}

	} else if ( material.isSpriteMaterial || material.isLineBasicMaterial ||
		material.isLineDashedMaterial || material.isPointsMaterial ) {

		vertexBuffers = vertexInputs.map( ( stream ) => {

			const view = geometry.attributes.get( stream.attributeName );
			if ( ! view ) throw new Error( `Primitive vertex stream ${stream.semanticName} has no geometry attribute` );
			return { buffer: view.resource, offset: view.offset, stride: view.stride };

		} );

	} else if ( reuseDraw ) {

		vertexBuffers = reuseDraw.vertexBuffers;

	} else {

		vertexBuffers = vertexInputs.map( ( stream ) => {

			const view = geometry.attributes.get( stream.attributeName );
			if ( ! view ) throw new Error( `Builtin vertex stream ${stream.semanticName} has no geometry attribute` );
			return { buffer: view.resource, offset: view.offset, stride: view.stride };

		} );
		if ( cacheBuiltinDraw ) {

			const prevOff = useMrt ? ( renderer._prevModelOffsets.get( object ) ?? 0 ) : 0;
			cbvOffsets = useMrt
				? [ uniformRingOffset, 0, prevOff, 0, 0, 0, 0, 0 ]
				: [ uniformRingOffset, 0, 0, 0, 0, 0, 0, 0 ];
			cbvSizes = useMrt
				? [ uniformRingSize, 256, 256, 0, 0, 0, 0, 0 ]
				: [ uniformRingSize, 0, 0, 0, 0, 0, 0, 0 ];
			vertexBufferHandles = vertexBuffers.map( ( entry ) => entry.buffer );
			vertexBufferOffsets = vertexBuffers.map( ( entry ) => entry.offset );
			vertexBufferStrides = vertexBuffers.map( ( entry ) => entry.stride );
			renderer._builtinVertexBuffers.set( object, {
				geometry, pipeline, variant: builtinVariantKey, useMrt, vertexBuffers, cbvHandles,
				cbvOffsets, cbvSizes, vertexBufferHandles, vertexBufferOffsets, vertexBufferStrides,
			} );

		}

	}

	const index = geometry.index;
	const geoInstanceCount = object.geometry?.isInstancedBufferGeometry
		? Math.max( 0, object.geometry.instanceCount ?? 0 )
		: 1;
	const instanceCount = object.isInstancedMesh ? Math.max( 0,
		Math.min( object.count ?? 0, object.geometry?.instanceCount ?? Infinity ) ) : geoInstanceCount;
	if ( ! index || ! instanceCount ) return;
	object.onBeforeRender?.( renderer, frame.scene, frame.camera, object.geometry, material, null );
	const indirectAttr = object.geometry?.indirect;
	const indirectGpu = indirectAttr?.gpuBuffer?.resource || ( indirectAttr?.gpuBuffer?.handle ? indirectAttr.gpuBuffer : null );
	if ( indirectGpu && typeof encoder.executeIndirectDrawIndexed === 'function' && pipeline?.bindless === true ) {

		const offsets = Array.isArray( object.geometry.indirectOffset )
			? object.geometry.indirectOffset : [ Number( object.geometry.indirectOffset || 0 ) ];
		for ( const offset of offsets ) {

			encoder.executeIndirectDrawIndexed( {
				pipeline,
				indexBuffer: index.resource,
				indexFormat: index.format,
				indexOffsetBytes: index.offset || 0,
				argsBuffer: indirectGpu,
				argsOffsetBytes: Math.max( 0, Math.trunc( Number( offset ) || 0 ) ),
				argsStride: 20,
				maxCommandCount: 1,
			} );
			renderer.info.render.calls ++;

		}

	} else {

		encoder.drawIndexed( { pipeline, vertexBuffers, vertexBufferHandles, vertexBufferOffsets, vertexBufferStrides,
			indexBuffer: index.resource, indexFormat: index.format, indexCount: index.count,
			indexOffsetBytes: index.offset || 0, instanceCount, firstIndex: 0,
			cbvHandles, cbvOffsets: cbvOffsets || [ uniformRingOffset, 0, 0, 0, 0, 0, 0, 0 ],
			cbvSizes: cbvSizes || [ uniformRingSize, 0, 0, 0, 0, 0, 0, 0 ] } );
		renderer.info.render.calls ++;
		renderer.info.render.triangles += ( object.isLine || object.isPoints ? 0 :
			Math.floor( index.count / 3 ) ) * instanceCount;

	}

	object.onAfterRender?.( renderer, frame.scene, frame.camera, object.geometry, material, null );

}
