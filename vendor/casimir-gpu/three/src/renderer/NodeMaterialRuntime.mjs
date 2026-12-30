import {
	BlendMode, BufferUsage, CBufferPacker, CullMode, GpuTextureFormat,
} from '@casimir-gpu/gpu';
import { PerspectiveCamera } from '../upstream/cameras/PerspectiveCamera.mjs';
import { AmbientLight } from '../upstream/lights/AmbientLight.mjs';
import { DirectionalLight } from '../upstream/lights/DirectionalLight.mjs';
import { HemisphereLight } from '../upstream/lights/HemisphereLight.mjs';
import { PointLight } from '../upstream/lights/PointLight.mjs';
import { SpotLight } from '../upstream/lights/SpotLight.mjs';
import LightsNode from '../upstream/nodes/lighting/LightsNode.mjs';
import AmbientLightNode from '../upstream/nodes/lighting/AmbientLightNode.mjs';
import DirectionalLightNode from '../upstream/nodes/lighting/DirectionalLightNode.mjs';
import HemisphereLightNode from '../upstream/nodes/lighting/HemisphereLightNode.mjs';
import PointLightNode from '../upstream/nodes/lighting/PointLightNode.mjs';
import SpotLightNode from '../upstream/nodes/lighting/SpotLightNode.mjs';
import NodeMaterial from '../upstream/materials/nodes/NodeMaterial.mjs';
import { StorageBuffer } from './StorageBuffer.mjs';
import { HLSLNodeBuilder } from '../tsl/HLSLNodeBuilder.mjs';
import { canNodeMaterialMrtSplit } from '../tsl/HLSLNodeMrtHelper.mjs';
import {
	geometryLayoutSignature, hashSource, mergeNodeMaterialReflections, nodeVertexFormat,
	packComputeRootConstants, streamsFor, vectorValue,
} from '../internal/renderer/NodeMaterialHelpers.mjs';
import { NodeUniformRing } from '../internal/renderer/NodeUniformRing.mjs';

export { mergeNodeMaterialReflections, nodeVertexFormat, packComputeRootConstants };
import { waitNextFrame, waitShaderDiagnostic } from './UniformPacker.mjs';
import { depthCompareOf } from '../internal/renderer/DepthConvention.mjs';

AmbientLight.registerNode( AmbientLightNode );
DirectionalLight.registerNode( DirectionalLightNode );
HemisphereLight.registerNode( HemisphereLightNode );
PointLight.registerNode( PointLightNode );
SpotLight.registerNode( SpotLightNode );
if ( NodeMaterial.prototype.splitLighting === undefined ) {

	NodeMaterial.prototype.splitLighting = false;

}

const MRT_SPLIT_COLOR_FORMATS = Object.freeze( [
	GpuTextureFormat.RGBA16_FLOAT,
	GpuTextureFormat.RGBA16_FLOAT,
	GpuTextureFormat.RGBA8_UNORM,
	GpuTextureFormat.RG16_FLOAT,
] );

/** Runtime compiler, structural PSO cache, and reflected uniform packer for NodeMaterial. */
export class NodeMaterialRuntime {

	constructor( device, cache, renderer ) {

		this.device = device; this.cache = cache; this.renderer = renderer;
		this.pipelines = new Map(); this.materials = new WeakMap();
		this._inflightCompiles = new WeakMap();
		this.computePipelines = new WeakMap();
		this._pendingComputes = [];
		this._uniformRing = new NodeUniformRing( device );
		this.compiledShaders = 0; this.recompilations = 0; this.computeDispatches = 0;

	}

	_geometryLayoutSignature( object, geometry ) {

		const geo = geometry || ( object ? this.cache.getGeometry( object ) : null );
		return geo ? geometryLayoutSignature( geo.attributes, Boolean( geo.instanceMatrix ), Boolean( geo.instanceColor ) ) : 'none';

	}

	isCompiled( material, object = null, geometry = null ) {

		const compiled = this.materials.get( material );
		if ( ! compiled || compiled.version !== material?.version ) return false;
		if ( ! object && ! geometry ) return true;
		const sig = this._geometryLayoutSignature( object, geometry );
		return compiled.layoutSig === sig || Boolean( compiled.layoutVariants?.has( sig ) );

	}

	async _compile( object, material, scene, camera, mrtSplit = false, options = {} ) {

		const builder = new HLSLNodeBuilder( object, this.renderer );
		builder.mrtSplitLighting = mrtSplit === true;
		const lights = []; scene?.traverseVisible?.( ( entry ) => {

			if ( entry.isLight === true ) lights.push( entry );

		} );
		builder.scene = scene; builder.camera = camera;
		if ( material.lights === true && ! mrtSplit ) builder.lightsNode = new LightsNode().setLights( lights );
		builder.build();
		const source = `${ builder.vertexShader }\n${ builder.fragmentShader }`;
		const structural = hashSource( source );
		const geometry = this.cache.getGeometry( object );
		const inputStreams = streamsFor( builder, geometry, object );
		const streamSig = inputStreams.map( ( s ) => `${s.semanticName}${s.semanticIndex}:${s.format}:${s.stride}:${s.stepMode ?? 0}` ).join( '|' );
		const customFormats = Array.isArray( options.colorFormats ) && options.colorFormats.length > 0 ? options.colorFormats : null;
		const depthFormat = options.depthFormat ?? GpuTextureFormat.D32_FLOAT;
		const blendStates = Array.isArray( options.blendStates ) && options.blendStates.length > 0 ? options.blendStates : null;
		const layoutKey = `${ customFormats ? customFormats.join( ',' ) : 'default' }:${ depthFormat }:${ blendStates ? JSON.stringify( blendStates ) : '' }`;
		const state = `${ material.transparent ? 't' : 'o'}:${ material.side ?? 0 }:${
			material.depthTest === false ? 0 : 1 }:${ material.depthWrite === false ? 0 : 1 }:${ material.blending ?? BlendMode.OPAQUE }${ mrtSplit ? ':mrt4' : '' }:${ layoutKey }`;
		const key = `${ structural }:${ state }:${ streamSig }`;
		let pipeline = this.pipelines.get( key );
		if ( ! pipeline ) {

			const vertexShader = this.device.createShaderModule( { source: builder.vertexShader, stage: 'vertex', entryPoint: 'VSMain', target: 'vs_6_6' } );
			const fragmentShader = this.device.createShaderModule( { source: builder.fragmentShader, stage: 'fragment', entryPoint: 'PSMain', target: 'ps_6_6' } );
			await waitShaderDiagnostic( this.device, vertexShader, `${material.type} vertex` );
			await waitShaderDiagnostic( this.device, fragmentShader, `${material.type} fragment` );
			const reflectedInputs = this.device.getShaderReflection( vertexShader )?.inputs || [];
			const vertexReflection = this.device.getShaderReflection( vertexShader );
			const fragmentReflection = this.device.getShaderReflection( fragmentShader );
			const streams = inputStreams.filter( ( stream ) => reflectedInputs.length === 0 || reflectedInputs.some( ( input ) =>
				String( input.semanticName || '' ).toUpperCase() === String( stream.semanticName ).toUpperCase() &&
				Number( input.semanticIndex || 0 ) === stream.semanticIndex ) ).map( ( stream, inputSlot ) => ( { ...stream, inputSlot } ) );
			const errorBefore = Number( this.device.getLastError?.()?.seq ?? 0 );
			const formatSpec = mrtSplit
				? { colorFormats: MRT_SPLIT_COLOR_FORMATS }
				: ( customFormats ? { colorFormats: customFormats } : { colorFormat: GpuTextureFormat.RGBA16_FLOAT } );
			const resolvedBlend = mrtSplit
				? BlendMode.OPAQUE
				: ( material.transparent ? ( material.blending === 2 ? BlendMode.ADDITIVE : BlendMode.ALPHA )
					: ( material.blending === 2 ? BlendMode.ADDITIVE : BlendMode.OPAQUE ) );
			const gpuPipeline = this.device.createGraphicsPipeline( {
				vertexShader, fragmentShader, inputStreams: streams,
				cullMode: material.side === 0 ? CullMode.BACK : material.side === 1 ? CullMode.FRONT : CullMode.NONE,
				depthTest: material.depthTest === false ? 0 : 1, depthWrite: material.depthWrite === false ? 0 : 1,
				depthFunc: material.depthFunc ?? depthCompareOf( this.renderer ), blendMode: resolvedBlend,
				...( blendStates ? { blendStates } : {} ),
				...formatSpec, depthFormat,
			} );
			await waitNextFrame( this.device );
			const error = this.device.getLastError?.();
			if ( ! gpuPipeline?.handle || Number( error?.seq ?? 0 ) > errorBefore ) {

				throw new Error( `NodeMaterial pipeline creation failed: ${ error?.message || material.type }; streams=${JSON.stringify( streams )}` );

			}

			const reflection = mergeNodeMaterialReflections( vertexReflection, fragmentReflection );
			pipeline = { key, pipeline: gpuPipeline, vertexShader, fragmentShader, reflection, streams,
				vertexReflection, fragmentReflection,
				vertexSource: builder.vertexShader, fragmentSource: builder.fragmentShader, structural };
			this.pipelines.set( key, pipeline ); this.compiledShaders ++;

		}

		return { ...pipeline, builder, material, version: material.version };

	}

	async compile( object, material, scene, camera, options = {} ) {

		const wantMrtSplit = canNodeMaterialMrtSplit( material );
		const layoutSig = this._geometryLayoutSignature( object );
		const hasCustomLayout = Boolean( options?.colorFormats?.length || options?.blendStates?.length || options?.depthFormat !== undefined );
		const current = this.materials.get( material );
		if ( ! hasCustomLayout && current && current.version === material.version && current.splitFlag === wantMrtSplit ) {

			if ( current.layoutSig === layoutSig ) return current;
			const variant = current.layoutVariants?.get( layoutSig );
			if ( variant ) return variant;

		}

		const inflightKey = `${material.version ?? 0}:${wantMrtSplit ? 1 : 0}:${layoutSig}:${hasCustomLayout ? JSON.stringify( options ) : ''}`;
		let inflightByVariant = this._inflightCompiles.get( material );
		if ( inflightByVariant?.has( inflightKey ) ) return inflightByVariant.get( inflightKey );
		if ( ! inflightByVariant ) {

			inflightByVariant = new Map();
			this._inflightCompiles.set( material, inflightByVariant );

		}

		const job = ( async () => {

			if ( current ) this.recompilations ++;
			const forward = await this._compile( object, material, scene, camera, false, options );
			const mrtSplit = wantMrtSplit && ! hasCustomLayout ? await this._compile( object, material, scene, camera, true ) : null;
			const record = { ...forward, mrtSplit, splitFlag: wantMrtSplit, layoutSig };
			const existing = this.materials.get( material );
			if ( existing && existing.version === material.version && existing.splitFlag === wantMrtSplit ) {

				if ( ! existing.layoutVariants ) existing.layoutVariants = new Map( [ [ existing.layoutSig, existing ] ] );
				existing.layoutVariants.set( layoutSig, record );

			} else {

				record.layoutVariants = new Map( [ [ layoutSig, record ] ] );
				this.materials.set( material, record );

			}

			return record;

		} )().finally( () => {

			inflightByVariant.delete( inflightKey );

		} );
		inflightByVariant.set( inflightKey, job );
		return job;

	}

	hasMrtVariant( material ) {

		return Boolean( this.materials.get( material )?.mrtSplit?.pipeline?.handle );

	}

	async ready( scene, camera, options = {} ) {

		if ( ! scene ) return;
		camera ||= new PerspectiveCamera( 60, 1, 0.1, 1000 ); camera.updateMatrixWorld?.();
		const uniqueTargets = [];
		const seenKeys = new Set();
		const visit = ( object ) => {

			if ( ! object?.material ) return;
			const layoutSig = this._geometryLayoutSignature( object );
			for ( const material of Array.isArray( object.material ) ? object.material : [ object.material ] ) {

				if ( ! material?.isNodeMaterial ) continue;
				const targetKey = `${material.uuid || material.id || uniqueTargets.length}:${layoutSig}`;
				if ( ! seenKeys.has( targetKey ) ) {

					seenKeys.add( targetKey );
					uniqueTargets.push( [ material, object ] );

				}

			}

		};

		if ( options.visibleOnly === true && typeof scene.traverseVisible === 'function' ) {

			scene.traverseVisible( visit );

		} else if ( typeof scene.traverse === 'function' ) {

			scene.traverse( visit );

		}

		const entries = uniqueTargets;
		const concurrency = Math.max( 1, Math.floor( Number( options.concurrency ) || 4 ) );
		const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
		const signal = options.signal || null;
		const checkAbort = () => {

			if ( signal?.aborted ) throw Object.assign( new Error( 'Shader compilation aborted' ), { name: 'AbortError' } );

		};

		checkAbort();
		let cursor = 0, completed = 0;
		const workers = Array.from( { length: Math.min( concurrency, entries.length ) }, async () => {

			while ( cursor < entries.length ) {

				checkAbort();
				const [ material, object ] = entries[ cursor ++ ];
				await this.compile( object, material, scene, camera );
				completed ++;
				onProgress?.( { completed, total: entries.length, material, object } );

			}

		} );
		await Promise.all( workers );

	}

	getShader( material ) {

		const compiled = this.materials.get( material );
		return compiled ? { vertexShader: compiled.vertexSource, fragmentShader: compiled.fragmentSource,
			pipelineKey: compiled.key, vertexStride: compiled.streams.reduce( ( total, stream ) => total + stream.stride, 0 ) } : null;

	}

	_updateNodes( builder, object, material, scene, camera, frame ) {

		const frameId = this.renderer?.info?.render?.frame ?? 0;
		const state = { object, material, scene, camera, renderer: builder.renderer || this.renderer,
			time: Number( frame.time ?? 0 ), deltaTime: Number( frame.deltaSeconds ?? 0 ),
			frameId, renderId: frameId };
		for ( const node of builder.updateNodes ) {

			if ( typeof node.updateReference === 'function' ) {

				if ( object || ! node.isUserDataNode ) node.updateReference( state );

			}

			node.update?.( state );

		}

	}

	_bufferIndex( uniform ) {

		const value = uniform.node.value;
		if ( value?.isStorageBuffer ) return this.device.getDescriptorIndex( value.ensure( this.device ), 'uav' );
		const storage = value?.gpuBuffer;
		if ( storage?.ensure ) return this.device.getDescriptorIndex( storage.ensure( this.device ), 'uav' );
		if ( value?.isStorageBufferAttribute ) {

			const structured = /^(?:float|int|uint|[iu]?vec[24])$/.test( uniform.node.nodeType );
			value.gpuBuffer ??= new StorageBuffer( value.array, { device: this.device, stride: structured ? value.itemSize * 4 : 0,
				itemSize: value.itemSize, count: value.count, bindless: true, label: 'NodeMaterial storage' } );
			return this.device.getDescriptorIndex( value.gpuBuffer.ensure( this.device ), 'uav' );

		}

		return 0;

	}

	_pack( builder, object, material, scene, camera, frame ) {

		this._updateNodes( builder, object, material, scene, camera, frame );
		const uniforms = {};
		for ( const uniform of builder._getAllUniforms() ) {

			if ( uniform.type === 'storageTexture' ) {

				uniforms[ `${ uniform.name }_srvIndex` ] = this.cache.getDescriptorIndex( this.cache.ensureTexture( uniform.node.value ), 'uav' );

			} else if ( uniform.type === 'texture' || uniform.type === 'depthTexture' || uniform.type === 'cubeTexture' ||
				uniform.type === 'texture3D' ) {

				uniforms[ `${ uniform.name }_srvIndex` ] = this.cache.getDescriptorIndex( this.cache.ensureTexture( uniform.node.value ), 'srv' );

			} else if ( uniform.type === 'buffer' || uniform.type === 'storageBuffer' || uniform.type === 'indirectStorageBuffer' ) {

				uniforms[ `${ uniform.name }_srvIndex` ] = this._bufferIndex( uniform );

			} else {

				uniforms[ uniform.name ] = vectorValue( uniform.node.value );

			}

		}

		const cameraPosition = camera?.getWorldPosition?.( new ( camera.position.constructor )() );
		uniforms.cameraPosition = cameraPosition ? [ cameraPosition.x, cameraPosition.y, cameraPosition.z, 1 ] : [ 0, 0, 0, 1 ];
		uniforms.time = Number( frame.time ?? uniforms.time ?? 0 );
		uniforms.deltaTime = Number( frame.deltaSeconds ?? uniforms.deltaTime ?? 0 );
		uniforms.lightsIndex = frame.lights?.srvIndex ?? 0; uniforms.lightCount = frame.lights?.count ?? 0;
		const jx = material?.receiveJitter === false ? 0 : Number( frame.jitter?.[ 0 ] ) || 0;
		const jy = material?.receiveJitter === false ? 0 : Number( frame.jitter?.[ 1 ] ) || 0;
		const rw = Math.max( 1, Number( frame.renderWidth ?? this.renderer?.renderWidth ?? 1 ) );
		const rh = Math.max( 1, Number( frame.renderHeight ?? this.renderer?.renderHeight ?? 1 ) );
		uniforms.casimirJitter = ( jx || jy ) ? [ jx * 2 / rw, - jy * 2 / rh, jx, jy ] : [ 0, 0, 0, 0 ];
		if ( builder.mrtSplitLighting === true ) {

			uniforms.casimirCurrUnjitteredVP = frame.unjitteredViewProj || frame.viewProj;
			uniforms.casimirPrevUnjitteredVP = frame.previousUnjitteredViewProj || frame.unjitteredViewProj || frame.viewProj;
			uniforms.casimirPrevModelMatrix = this.renderer?._previousModels?.get( object ) || object.matrixWorld.elements;

		}

		const cbuffer = builder.getUniforms();
		if ( ! cbuffer.includes( 'CasimirNodeUniforms' ) ) return new Uint8Array( 0 );
		if ( ! builder._reflection?.cbuffers?.some( ( entry ) => entry.name === 'CasimirNodeUniforms' ) ) return new Uint8Array( 256 );
		const packer = new CBufferPacker( builder._reflection, { cbuffer: 'CasimirNodeUniforms', alignment: 256 } );
		for ( const [ name, value ] of Object.entries( uniforms ) ) {

			if ( value !== undefined && value !== null ) packer.set( name, value );

		}

		return packer.toUint8Array();

	}

	async compileCompute( computeNode ) {

		const current = this.computePipelines.get( computeNode );
		if ( current ) return current;
		const builder = new HLSLNodeBuilder( null, this.renderer ); builder.compute = computeNode; builder.build();
		const pending = ( async () => {

			const shader = this.device.createShaderModule( { source: builder.computeShader, stage: 'compute', entryPoint: 'CSMain', target: 'cs_6_6' } );
			await waitShaderDiagnostic( this.device, shader, 'NodeMaterial compute' );
			const pipeline = this.device.createComputePipeline( { shader, bindless: true } );
			if ( ! pipeline?.handle ) throw new Error( 'NodeMaterial compute pipeline creation failed' );
			const reflection = this.device.getShaderReflection( shader );
			const compiled = { shader, pipeline, reflection, builder }; this.computePipelines.set( computeNode, compiled );
			this.compiledShaders ++; return compiled;

		} )();
		this.computePipelines.set( computeNode, pending ); return pending;

	}

	async compute( computeNode, options = {} ) {

		const compiled = await this.compileCompute( computeNode ), values = {};
		for ( const uniform of compiled.builder._getAllUniforms() ) {

			if ( uniform.type === 'storageTexture' ) {

				values[ `${ uniform.name }_srvIndex` ] = this.cache.getDescriptorIndex( this.cache.ensureTexture( uniform.node.value ), 'uav' );

			} else if ( uniform.type === 'texture' || uniform.type === 'depthTexture' || uniform.type === 'cubeTexture' || uniform.type === 'texture3D' ) {

				values[ `${ uniform.name }_srvIndex` ] = this.cache.getDescriptorIndex( this.cache.ensureTexture( uniform.node.value ), 'srv' );

			} else if ( uniform.type === 'buffer' || uniform.type === 'storageBuffer' || uniform.type === 'indirectStorageBuffer' ) {

				values[ `${ uniform.name }_srvIndex` ] = this._bufferIndex( uniform );

			} else {

				const value = vectorValue( uniform.node.value );
				if ( value !== undefined && value !== null ) values[ uniform.name ] = value;

			}

		}

		const bytes = packComputeRootConstants( compiled.reflection, values );
		const constants = new Uint32Array( Math.ceil( bytes.byteLength / 4 ) );
		new Uint8Array( constants.buffer ).set( bytes );
		const groupSize = computeNode.workgroupSize || [ 64, 1, 1 ];
		const gx = Math.max( 1, Math.trunc( Number( groupSize[ 0 ] ) || 64 ) );
		const gy = Math.max( 1, Math.trunc( Number( groupSize[ 1 ] ) || 1 ) );
		const gz = Math.max( 1, Math.trunc( Number( groupSize[ 2 ] ) || 1 ) );
		const dispatchSize = Array.isArray( computeNode.dispatchSize ) ? computeNode.dispatchSize : null;
		const workgroups = dispatchSize
			? [
				Math.max( 1, Math.ceil( ( Number( dispatchSize[ 0 ] ) || 1 ) / gx ) ),
				Math.max( 1, Math.ceil( ( Number( dispatchSize[ 1 ] ) || 1 ) / gy ) ),
				Math.max( 1, Math.ceil( ( Number( dispatchSize[ 2 ] ) || 1 ) / gz ) ),
			]
			: [ Math.max( 1, Math.ceil( Number( computeNode.count ?? computeNode.countNode?.value ?? 1 ) / gx ) ), 1, 1 ];
		const encoder = this.device.createCommandEncoder();
		this.lastCompute = { shader: compiled.builder.computeShader, constants: Array.from( constants ) };
		if ( options.submit === false ) {

			this._pendingComputes.push( { pipeline: compiled.pipeline, workgroups, constants } );
			this.computeDispatches ++; return true;

		}

		if ( ! encoder.dispatchCompute( { pipeline: compiled.pipeline, workgroups, constants } ) || ! encoder.submit( true ) ) {

			throw new Error( 'NodeMaterial compute dispatch failed' );

		}

		this.computeDispatches ++; return true;

	}

	/** Records compute work queued by compute(..., { submit: false }) ahead of scene draws. */
	recordPendingComputes( encoder ) {

		if ( this._pendingComputes.length === 0 ) return;
		for ( const command of this._pendingComputes ) encoder.dispatchCompute( command );
		this._pendingComputes.length = 0;

	}

	beginUniformFrame() {

		this._uniformRing.beginFrame();

	}

	flushUniformRing() {

		return this._uniformRing.flush();

	}

	prepareDraw( encoderState, object, material, geometry, frame, useMrt = false ) {

		const baseCompiled = this.materials.get( material );
		if ( ! baseCompiled ) throw new Error( `NodeMaterial is not compiled: ${material.type}` );
		const layoutSig = this._geometryLayoutSignature( object, geometry );
		const compiled = baseCompiled.layoutVariants?.get( layoutSig ) || baseCompiled;
		const active = ( useMrt && frame?.splitLightingActive === true && compiled.mrtSplit )
			? compiled.mrtSplit : compiled;
		active.builder._reflection = active.reflection;
		const bytes = this._pack( active.builder, object, material, frame.scene, frame.camera, frame );
		if ( active.builder.mrtSplitLighting === true && encoderState._previousModels ) {

			let stored = encoderState._previousModels.get( object );
			if ( ! stored ) {

				stored = new Float32Array( 16 );
				encoderState._previousModels.set( object, stored );

			}

			stored.set( object.matrixWorld.elements );

		}

		let cbvHandles, cbvOffsets = null, cbvSizes = null;
		if ( this._uniformRing.active ) {

			const slice = this._uniformRing.allocate( bytes );
			cbvHandles = [ slice.buffer ];
			cbvOffsets = [ slice.offset, 0, 0, 0, 0, 0, 0, 0 ];
			cbvSizes = [ slice.size, 0, 0, 0, 0, 0, 0, 0 ];

		} else {

			let entry = encoderState._uniforms.get( object )?.get( active.key );
			if ( ! entry || entry.bytes < bytes.byteLength ) {

				if ( entry?.buffer ) this.device.destroy( entry.buffer );
				entry = { buffer: this.device.createBuffer( { sizeBytes: Math.max( bytes.byteLength, 256 ),
					usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: `${material.type} node uniforms` } ), bytes: Math.max( bytes.byteLength, 256 ) };
				if ( ! encoderState._uniforms.has( object ) ) encoderState._uniforms.set( object, new Map() );
				encoderState._uniforms.get( object ).set( active.key, entry );
				encoderState._uniformEntries?.add( entry.buffer );

			}

			if ( ! this.device.writeBuffer( entry.buffer, 0, bytes ) ) throw new Error( 'NodeMaterial uniform upload failed' );
			cbvHandles = [ entry.buffer ];

		}

		const buffers = active.streams.map( ( stream ) => {

			if ( stream.sourceKind === 'instanceMatrix' ) {

				if ( ! geometry.instanceMatrix ) throw new Error( 'NodeMaterial requires InstancedMesh instanceMatrix buffer' );
				return { buffer: geometry.instanceMatrix, offset: stream.bufferOffset ?? 0, stride: stream.stride };

			}

			if ( stream.sourceKind === 'instanceColor' ) {

				if ( ! geometry.instanceColor ) throw new Error( 'NodeMaterial requires InstancedMesh instanceColor buffer' );
				return { buffer: geometry.instanceColor, offset: stream.bufferOffset ?? 0, stride: stream.stride };

			}

			const view = geometry.attributes.get( stream.attributeName );
			if ( ! view ) throw new Error( `NodeMaterial requires geometry attribute ${stream.attributeName}` );
			return { buffer: view.resource, offset: view.offset, stride: view.stride };

		} );
		return { pipeline: active.pipeline, cbvHandles, cbvOffsets, cbvSizes, vertexInputs: active.streams, vertexBuffers: buffers };

	}

	dispose() {

		this._uniformRing.dispose();
		for ( const compiled of this.pipelines.values() ) for ( const resource of [ compiled.pipeline, compiled.vertexShader, compiled.fragmentShader ] ) this.device.destroy( resource );
		this.pipelines.clear(); this.materials = new WeakMap();

	}

}
