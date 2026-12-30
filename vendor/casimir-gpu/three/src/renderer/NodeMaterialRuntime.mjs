import {
	BlendMode, BufferUsage, CBufferPacker, CullMode, GpuTextureFormat, VertexFormat,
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
import { waitNextFrame, waitShaderDiagnostic } from './UniformPacker.mjs';
import { depthCompareOf } from '../internal/renderer/DepthConvention.mjs';

const vertexFormats = {
	float: VertexFormat.FLOAT, float2: VertexFormat.FLOAT2, float3: VertexFormat.FLOAT3, float4: VertexFormat.FLOAT4,
	int: VertexFormat.SINT, int2: VertexFormat.SINT2, int3: VertexFormat.SINT3, int4: VertexFormat.SINT4,
	uint: VertexFormat.UINT, uint2: VertexFormat.UINT2, uint3: VertexFormat.UINT3, uint4: VertexFormat.UINT4,
	vec2: VertexFormat.FLOAT2, vec3: VertexFormat.FLOAT3, vec4: VertexFormat.FLOAT4,
	ivec2: VertexFormat.SINT2, ivec3: VertexFormat.SINT3, ivec4: VertexFormat.SINT4,
	uvec2: VertexFormat.UINT2, uvec3: VertexFormat.UINT3, uvec4: VertexFormat.UINT4,
	color: VertexFormat.FLOAT3, mat4: VertexFormat.FLOAT4,
};

/**
 * Resolves a reflected NodeAttribute vector spelling and backing BufferAttribute
 * TypedArray/normalized flag to its native hardware VertexFormat.
 * @param {string} type - TSL node attribute type.
 * @param {import('../upstream/core/BufferAttribute.mjs').BufferAttribute|null} [attribute=null] - Backing geometry attribute.
 * @returns {number} Native vertex format.
 */
export function nodeVertexFormat( type, attribute = null ) {

	const array = attribute?.isInterleavedBufferAttribute ? attribute.data?.array : attribute?.array;
	if ( array ) {

		const itemSize = Number( attribute.itemSize ) || 1;
		const normalized = attribute.normalized === true;
		if ( array instanceof Int16Array ) {

			if ( normalized ) return itemSize <= 2 ? VertexFormat.SHORT2_SNORM : VertexFormat.SHORT4_SNORM;
			return itemSize <= 2 ? VertexFormat.SHORT2 : VertexFormat.SHORT4;

		}

		if ( array instanceof Uint16Array ) {

			if ( normalized ) return itemSize <= 2 ? VertexFormat.USHORT2_UNORM : VertexFormat.USHORT4_UNORM;
			return itemSize <= 2 ? VertexFormat.USHORT2 : VertexFormat.USHORT4;

		}

		if ( array instanceof Int8Array ) {

			return normalized ? VertexFormat.BYTE4_SNORM : VertexFormat.BYTE4;

		}

		if ( array instanceof Uint8Array || array instanceof Uint8ClampedArray ) {

			return normalized ? VertexFormat.UCHAR4_NORMALIZED : VertexFormat.UCHAR4;

		}

		if ( array instanceof Int32Array ) {

			return [ VertexFormat.SINT, VertexFormat.SINT2, VertexFormat.SINT3, VertexFormat.SINT4 ][ Math.min( 4, Math.max( 1, itemSize ) ) - 1 ];

		}

		if ( array instanceof Uint32Array ) {

			return [ VertexFormat.UINT, VertexFormat.UINT2, VertexFormat.UINT3, VertexFormat.UINT4 ][ Math.min( 4, Math.max( 1, itemSize ) ) - 1 ];

		}

		if ( typeof Float16Array !== 'undefined' && array instanceof Float16Array ) {

			return itemSize <= 2 ? VertexFormat.HALF2 : VertexFormat.HALF4;

		}

		if ( array instanceof Float32Array ) {

			return [ VertexFormat.FLOAT, VertexFormat.FLOAT2, VertexFormat.FLOAT3, VertexFormat.FLOAT4 ][ Math.min( 4, Math.max( 1, itemSize ) ) - 1 ];

		}

	}

	return vertexFormats[ type ] ?? VertexFormat.FLOAT;

}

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

function hashSource( source ) {

	let hash = 2166136261;
	for ( let index = 0; index < source.length; index ++ ) {

		hash ^= source.charCodeAt( index ); hash = Math.imul( hash, 16777619 );

	}

	return ( hash >>> 0 ).toString( 16 );

}

function resolveInstanceBufferStream( attribute, geometry, object, inputSlot ) {

	const node = attribute.node;
	const refProp = node?.isReferenceBufferAttributeNode ? node.referenceNode?.property : null;
	if ( refProp === 'instanceMatrix' || ( ! refProp && object?.isInstancedMesh && geometry.instanceMatrix && attribute.type === 'vec4' && /^nodeAttribute\d+$/.test( attribute.name ) ) ) {

		if ( ! geometry.instanceMatrix ) return null;
		const floatOffset = Number( node?.bufferOffset ?? 0 );
		const floatStride = Number( node?.bufferStride ?? 16 ) || 16;
		return {
			semanticName: attribute.semanticName, semanticIndex: attribute.semanticIndex ?? 0,
			format: VertexFormat.FLOAT4, inputSlot, alignedByteOffset: 0,
			stride: floatStride * 4, stepRate: 1, attributeName: attribute.name,
			sourceKind: 'instanceMatrix', bufferOffset: floatOffset * 4,
		};

	}

	if ( refProp === 'instanceColor' && geometry.instanceColor ) {

		const floatOffset = Number( node?.bufferOffset ?? 0 );
		const floatStride = Number( node?.bufferStride ?? 3 ) || 3;
		return {
			semanticName: attribute.semanticName, semanticIndex: attribute.semanticIndex ?? 0,
			format: VertexFormat.FLOAT3, inputSlot, alignedByteOffset: 0,
			stride: floatStride * 4, stepRate: 1, attributeName: attribute.name,
			sourceKind: 'instanceColor', bufferOffset: floatOffset * 4,
		};

	}

	return null;

}

function streamsFor( builder, geometry, object = null ) {

	builder._ensureBufferAttributeSemantics?.();
	return builder.getAttributesArray().map( ( attribute, inputSlot ) => {

		const attrName = attribute.sourceName ?? attribute.name;
		const view = geometry.attributes.get( attrName );
		if ( view ) {

			return {
				semanticName: attribute.semanticName, semanticIndex: attribute.semanticIndex ?? 0,
				format: nodeVertexFormat( attribute.type, view.attribute ), inputSlot, alignedByteOffset: 0,
				stride: view.stride, stepRate: view.instance ? 1 : 0, attributeName: attrName,
			};

		}

		const instStream = resolveInstanceBufferStream( attribute, geometry, object, inputSlot );
		if ( instStream ) return instStream;
		throw new Error( `NodeMaterial geometry is missing ${attrName}` );

	} );

}

function vectorValue( value ) {

	if ( value?.elements ) return value.elements;
	if ( value?.isColor ) return [ value.r, value.g, value.b ];
	if ( value?.isVector4 ) return [ value.x, value.y, value.z, value.w ];
	if ( value?.isVector3 ) return [ value.x, value.y, value.z ];
	if ( value?.isVector2 ) return [ value.x, value.y ];
	return value;

}

/**
	* Packs root constants with a strict 64-word D3D12 dispatch limit.
	* @param {import('@casimir-gpu/gpu').ShaderReflection} reflection - Compute shader reflection.
	* @param {Record<string, unknown>} values - Reflected cbuffer values keyed by field name.
	* @returns {Uint8Array} Unpadded to 16-byte logical packed bytes, at most 256 bytes.
	*/
export function packComputeRootConstants( reflection, values ) {

	const packer = new CBufferPacker( reflection, { cbuffer: 'CasimirNodeUniforms', alignment: 16 } );
	for ( const [ name, value ] of Object.entries( values ) ) {

		if ( value !== undefined && value !== null ) packer.set( name, value );

	}

	const bytes = packer.toUint8Array();
	if ( bytes.byteLength > 256 ) {

		throw new RangeError( `TSL compute root constants require ${bytes.byteLength} bytes; D3D12 dispatchCompute accepts at most 256 bytes (64 uint32 words).` );

	}

	return bytes;

}

/**
 * Combines the stage-specialized reflections of a NodeMaterial. DXC removes
 * stage-unused cbuffer members, so neither stage alone is a complete packing
 * description for a buffer shared by VS and PS.
 * @param {Record<string, unknown>} vertexReflection - Vertex shader reflection.
 * @param {Record<string, unknown>} fragmentReflection - Fragment shader reflection.
 * @returns {Record<string, unknown>} Reflection whose CasimirNodeUniforms descriptor contains the union.
 */
export function mergeNodeMaterialReflections( vertexReflection, fragmentReflection ) {

	const vertex = vertexReflection?.cbuffers?.find( ( entry ) => entry.name === 'CasimirNodeUniforms' );
	const fragment = fragmentReflection?.cbuffers?.find( ( entry ) => entry.name === 'CasimirNodeUniforms' );
	const source = [ vertex, fragment ].filter( Boolean );
	if ( source.length === 0 ) return fragmentReflection || vertexReflection || {};
	const vars = new Map();
	for ( const cbuffer of source ) {

		for ( const variable of cbuffer.vars || [] ) {

			const key = `${variable.startOffset || 0}:${variable.name}`;
			if ( ! vars.has( key ) ) vars.set( key, variable );

		}

	}

	const cbuffer = {
		...( fragment || vertex ), name: 'CasimirNodeUniforms',
		sizeBytes: Math.max( ...source.map( ( entry ) => Number( entry.sizeBytes ) || 0 ) ),
		vars: [ ...vars.values() ].sort( ( a, b ) => Number( a.startOffset || 0 ) - Number( b.startOffset || 0 ) ),
	};
	return { ...( fragmentReflection || vertexReflection || {} ),
		ok: fragmentReflection?.ok !== false && vertexReflection?.ok !== false,
		cbuffers: [ ...( ( fragmentReflection || vertexReflection )?.cbuffers || [] )
			.filter( ( entry ) => entry.name !== 'CasimirNodeUniforms' ), cbuffer ] };

}

/** Runtime compiler, structural PSO cache, and reflected uniform packer for NodeMaterial. */
export class NodeMaterialRuntime {

	constructor( device, cache, renderer ) {

		this.device = device; this.cache = cache; this.renderer = renderer;
		this.pipelines = new Map(); this.materials = new WeakMap();
		this._inflightCompiles = new WeakMap();
		this.computePipelines = new WeakMap();
		this._pendingComputes = [];
		this.compiledShaders = 0; this.recompilations = 0; this.computeDispatches = 0;

	}

	async _compile( object, material, scene, camera, mrtSplit = false ) {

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
		const state = `${ material.transparent ? 't' : 'o'}:${ material.side ?? 0 }:${
			material.depthTest === false ? 0 : 1 }:${ material.depthWrite === false ? 0 : 1 }:${ material.blending ?? BlendMode.OPAQUE }${ mrtSplit ? ':mrt4' : '' }`;
		const key = `${ structural }:${ state }`;
		let pipeline = this.pipelines.get( key );
		if ( ! pipeline ) {

			const inputStreams = streamsFor( builder, this.cache.getGeometry( object ), object );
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
				: { colorFormat: GpuTextureFormat.RGBA16_FLOAT };
			const resolvedBlend = mrtSplit
				? BlendMode.OPAQUE
				: ( material.transparent ? ( material.blending === 2 ? BlendMode.ADDITIVE : BlendMode.ALPHA )
					: ( material.blending === 2 ? BlendMode.ADDITIVE : BlendMode.OPAQUE ) );
			const gpuPipeline = this.device.createGraphicsPipeline( {
				vertexShader, fragmentShader, inputStreams: streams,
				cullMode: material.side === 0 ? CullMode.BACK : material.side === 1 ? CullMode.FRONT : CullMode.NONE,
				depthTest: material.depthTest === false ? 0 : 1, depthWrite: material.depthWrite === false ? 0 : 1,
				depthFunc: material.depthFunc ?? depthCompareOf( this.renderer ), blendMode: resolvedBlend,
				...formatSpec, depthFormat: GpuTextureFormat.D32_FLOAT,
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

	async compile( object, material, scene, camera ) {

		const wantMrtSplit = canNodeMaterialMrtSplit( material );
		const current = this.materials.get( material );
		if ( current && current.version === material.version && current.splitFlag === wantMrtSplit ) return current;
		const inflightKey = `${material.version ?? 0}:${wantMrtSplit ? 1 : 0}`;
		let inflightByVariant = this._inflightCompiles.get( material );
		if ( inflightByVariant?.has( inflightKey ) ) return inflightByVariant.get( inflightKey );
		if ( ! inflightByVariant ) {

			inflightByVariant = new Map();
			this._inflightCompiles.set( material, inflightByVariant );

		}

		const job = ( async () => {

			if ( current ) this.recompilations ++;
			const forward = await this._compile( object, material, scene, camera, false );
			const mrtSplit = wantMrtSplit ? await this._compile( object, material, scene, camera, true ) : null;
			const record = { ...forward, mrtSplit, splitFlag: wantMrtSplit };
			this.materials.set( material, record );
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
		const uniqueTargets = new Map();
		const visit = ( object ) => {

			if ( ! object?.material ) return;
			for ( const material of Array.isArray( object.material ) ? object.material : [ object.material ] ) {

				if ( material?.isNodeMaterial && ! uniqueTargets.has( material ) ) {

					uniqueTargets.set( material, object );

				}

			}

		};

		if ( options.visibleOnly === true && typeof scene.traverseVisible === 'function' ) {

			scene.traverseVisible( visit );

		} else if ( typeof scene.traverse === 'function' ) {

			scene.traverse( visit );

		}

		const entries = [ ...uniqueTargets.entries() ];
		const concurrency = Math.max( 1, Math.floor( Number( options.concurrency ) || 4 ) );
		let cursor = 0;
		const workers = Array.from( { length: Math.min( concurrency, entries.length ) }, async () => {

			while ( cursor < entries.length ) {

				const [ material, object ] = entries[ cursor ++ ];
				await this.compile( object, material, scene, camera );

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

			if ( uniform.type === 'texture' || uniform.type === 'depthTexture' || uniform.type === 'cubeTexture' ||
				uniform.type === 'texture3D' || uniform.type === 'storageTexture' ) {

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

			if ( uniform.type === 'buffer' || uniform.type === 'storageBuffer' || uniform.type === 'indirectStorageBuffer' ) {

				values[ `${ uniform.name }_srvIndex` ] = this._bufferIndex( uniform );

			} else {

				const value = vectorValue( uniform.node.value );
				if ( value !== undefined && value !== null ) values[ uniform.name ] = value;

			}

		}

		const bytes = packComputeRootConstants( compiled.reflection, values );
		const constants = new Uint32Array( Math.ceil( bytes.byteLength / 4 ) );
		new Uint8Array( constants.buffer ).set( bytes );
		const count = Number( computeNode.count ?? computeNode.countNode?.value ?? 0 );
		const groupSize = computeNode.workgroupSize || [ 64, 1, 1 ];
		const workgroups = [ Math.ceil( count / groupSize[ 0 ] ), Math.ceil( 1 / ( groupSize[ 1 ] || 1 ) ),
			Math.ceil( 1 / ( groupSize[ 2 ] || 1 ) ) ];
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

	prepareDraw( encoderState, object, material, geometry, frame, useMrt = false ) {

		const compiled = this.materials.get( material );
		if ( ! compiled ) throw new Error( `NodeMaterial is not compiled: ${material.type}` );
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
		return { pipeline: active.pipeline, cbvHandles: [ entry.buffer ], vertexInputs: active.streams, vertexBuffers: buffers };

	}

	dispose() {

		for ( const compiled of this.pipelines.values() ) for ( const resource of [ compiled.pipeline, compiled.vertexShader, compiled.fragmentShader ] ) this.device.destroy( resource );
		this.pipelines.clear(); this.materials = new WeakMap();

	}

}
