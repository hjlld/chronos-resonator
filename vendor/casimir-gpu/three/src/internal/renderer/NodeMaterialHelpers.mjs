import { BufferUsage, CBufferPacker, VertexFormat } from '@casimir-gpu/gpu';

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
 * @param {import('../../upstream/core/BufferAttribute.mjs').BufferAttribute|null} [attribute=null] - Backing geometry attribute.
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

		if ( array instanceof Int8Array ) return normalized ? VertexFormat.BYTE4_SNORM : VertexFormat.BYTE4;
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

export function hashSource( source ) {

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

export function streamsFor( builder, geometry, object = null ) {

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

export function vectorValue( value ) {

	if ( value?.elements ) return value.elements;
	if ( value?.isColor ) return [ value.r, value.g, value.b ];
	if ( value?.isVector4 ) return [ value.x, value.y, value.z, value.w ];
	if ( value?.isVector3 ) return [ value.x, value.y, value.z ];
	if ( value?.isVector2 ) return [ value.x, value.y ];
	return value;

}

/**
 * Computes a deterministic vertex-attribute layout signature for a geometry record.
 * @param {Map<string, { attribute?: { array?: ArrayBufferView | null; normalized?: boolean }; itemSize: number; stride: number; instance?: boolean }>} attributes - Geometry attribute views.
 * @param {boolean} hasInstanceMatrix - Whether the geometry carries an instanced transform buffer.
 * @param {boolean} hasInstanceColor - Whether the geometry carries an instanced color buffer.
 * @returns {string} Canonical layout key.
 */
export function geometryLayoutSignature( attributes, hasInstanceMatrix = false, hasInstanceColor = false ) {

	if ( ! attributes ) return 'none';
	const parts = [];
	for ( const [ name, v ] of attributes ) {

		const kind = v.attribute?.array?.constructor?.name || 'gpu';
		parts.push( `${name}:${kind}:${v.itemSize}:${v.stride}:${v.attribute?.normalized ? 'n' : 'u'}:${v.instance ? 1 : 0}` );

	}

	if ( hasInstanceMatrix ) parts.push( 'instMat' );
	if ( hasInstanceColor ) parts.push( 'instCol' );
	return parts.sort().join( ',' );

}

/**
 * Resolves a geometry index attribute, supporting both CPU-backed arrays and GPU-generated StorageBufferAttributes (`array === null`).
 * @param {import('../../renderer/GpuResourceCache.mjs').GpuResourceCache} cache - Owning resource cache.
 * @param {import('@casimir-gpu/three').BufferGeometry} geometry - Source geometry with `.index`.
 * @param {{ resources: unknown[] }} record - Geometry cache record receiving newly allocated GPU resources.
 * @param {(attribute: import('@casimir-gpu/three').BufferAttribute) => Uint8Array} rawBytesFn - Byte extractor for CPU-backed attributes.
 * @returns {{ attribute: import('@casimir-gpu/three').BufferAttribute; resource: unknown; format: 'uint16' | 'uint32'; offset: number; count: number }} Index view descriptor.
 */
export function resolveGeometryIndex( cache, geometry, record, rawBytesFn ) {

	const attribute = geometry.index;
	const range = geometry.drawRange || { start: 0, count: Infinity };
	const start = Math.max( 0, Math.min( attribute.count, Math.floor( range.start || 0 ) ) );
	const available = Math.max( 0, attribute.count - start );
	const count = Math.min( available, Math.max( 0, Math.floor( range.count ?? Infinity ) ) );
	const existingGpu = attribute.gpuBuffer?.resource || ( attribute.gpuBuffer?.handle ? attribute.gpuBuffer : null );
	if ( existingGpu ) {

		const bytesPerIndex = attribute.array?.BYTES_PER_ELEMENT || ( attribute.itemSize === 1 && attribute.gpuBuffer?.stride === 2 ? 2 : 4 );
		return {
			attribute, resource: existingGpu, format: bytesPerIndex === 2 ? 'uint16' : 'uint32',
			offset: ( attribute.byteOffset ?? 0 ) + start * bytesPerIndex, count,
		};

	}

	if ( attribute.array == null ) {

		const byteLength = Math.max( 4, Math.max( attribute.count || 0, count ) * 4 );
		const gpuIndex = cache._buffer( {
			sizeBytes: byteLength, usage: BufferUsage.INDEX | BufferUsage.STORAGE | BufferUsage.COPY_DST,
			bindless: true, label: 'gpu-generated indices',
		} );
		attribute.gpuBuffer = gpuIndex;
		record.resources.push( gpuIndex );
		return { attribute, resource: gpuIndex, format: 'uint32', offset: ( attribute.byteOffset ?? 0 ) + start * 4, count };

	}

	const data = rawBytesFn( attribute );
	const bytesPerIndex = attribute.array.BYTES_PER_ELEMENT || 2;
	const resource = cache._buffer( { sizeBytes: data.byteLength, usage: BufferUsage.INDEX | BufferUsage.COPY_DST, bindless: true, label: 'indices' }, data );
	record.resources.push( resource );
	return {
		attribute, resource, format: attribute.array instanceof Uint32Array ? 'uint32' : 'uint16',
		offset: ( attribute.byteOffset ?? 0 ) + start * bytesPerIndex, count,
	};

}

/**
 * Packs root constants with a strict 64-word D3D12 dispatch limit.
 * @param {import('@casimir-gpu/gpu').ShaderReflection} reflection - Compute shader reflection.
 * @param {Record<string, unknown>} values - Reflected cbuffer values keyed by field name.
 * @returns {Uint8Array} Packed bytes, at most 256 bytes.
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
 * Combines the stage-specialized reflections of a NodeMaterial so VS and PS share one complete cbuffer layout.
 * @param {Record<string, unknown>} vertexReflection - Vertex shader reflection.
 * @param {Record<string, unknown>} fragmentReflection - Fragment shader reflection.
 * @returns {Record<string, unknown>} Merged reflection containing the union of CasimirNodeUniforms members.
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
