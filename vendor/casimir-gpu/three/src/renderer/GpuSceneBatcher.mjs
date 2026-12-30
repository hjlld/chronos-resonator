import {
	BlendMode, BufferUsage, CullMode, GpuTextureFormat,
} from '@casimir-gpu/gpu';
import { depthCompareOf } from '../internal/renderer/DepthConvention.mjs';
import { waitNextFrame, waitShaderDiagnostic } from './UniformPacker.mjs';
import { packNormalScaleWord } from './BuiltinUniformEncoder.mjs';
import { COLOR_PS, CULL_CS, DRAW_COMMON, MRT_PS } from '../internal/renderer/GpuSceneBatcherShaders.mjs';

const DRAW_ITEM_FLOATS = 60; // 240 bytes per BatchDrawItem
const DRAW_ITEM_BYTES = DRAW_ITEM_FLOATS * 4;

/**
 * Composable GPU-Driven indirect mesh batcher built on @casimir-gpu/gpu atomic primitives:
 * ClearUavUint -> Frustum-Cull Compute (explicitSync) -> Batched Barrier -> Single ExecuteIndirectDrawIndexed.
 */
export class GpuSceneBatcher {

	/**
	 * Creates a GPU-driven indirect mesh batcher bound to a native device.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {Record<string, unknown>} [options] - Optional rasterizer cull mode override.
	 */
	constructor( device, options = {} ) {

		this.device = device;
		this.cullMode = options.cullMode ?? CullMode.BACK;
		this.compiled = false;
		this.drawCount = 0;
		this._meshes = [];
		this._drawTableData = null;
		this._drawTableUint = null;
		this._vertexBuffer = null;
		this._indexBuffer = null;
		this._drawTableBuffer = null;
		this._argsBuffer = null;
		this._countBuffer = null;
		this._cullPipeline = null;
		this._colorPipeline = null;
		this._mrtPipeline = null;
		this._shaders = [];
		this._cullConstants = new Uint32Array( 64 );
		this._cullFloat = new Float32Array( this._cullConstants.buffer );
		this._drawConstants = new Uint32Array( 64 );
		this._drawFloat = new Float32Array( this._drawConstants.buffer );

	}

	/**
	 * Compiles the compute frustum-cull and indirect graphics pipelines.
	 * @param {Record<string, unknown>} [options] - Optional `includeMrt` flag and owning renderer.
	 * @returns {Promise<this>} This batcher.
	 */
	async compile( options = {} ) {

		if ( this.compiled ) return this;
		const device = this.device;
		const includeMrt = options.includeMrt !== false;
		const makeShader = async ( source, stage, entryPoint, target, label ) => {

			const shader = device.createShaderModule( { source, stage, entryPoint, target } );
			await waitShaderDiagnostic( device, shader, label );
			this._shaders.push( shader );
			return shader;

		};

		const cullShader = await makeShader( CULL_CS, 'compute', 'CSMain', 'cs_6_6', 'GpuSceneBatcher cull' );
		this._cullPipeline = device.createComputePipeline( { shader: cullShader, bindless: true } );
		const vs = await makeShader( DRAW_COMMON, 'vertex', 'VSMain', 'vs_6_6', 'GpuSceneBatcher vs' );
		const ps = await makeShader( DRAW_COMMON + COLOR_PS, 'fragment', 'PSMain', 'ps_6_6', 'GpuSceneBatcher ps' );
		this._colorPipeline = device.createGraphicsPipeline( {
			vertexShader: vs, fragmentShader: ps, bindless: true, inputStreams: [],
			colorFormat: GpuTextureFormat.RGBA16_FLOAT, depthFormat: GpuTextureFormat.D32_FLOAT,
			depthTest: 1, depthWrite: 1, depthFunc: depthCompareOf( options.renderer ),
			cullMode: this.cullMode, blendMode: BlendMode.OPAQUE,
		} );
		if ( includeMrt ) {

			const mrtVs = await makeShader( '#define BATCH_MRT 1\n' + DRAW_COMMON, 'vertex', 'VSMain', 'vs_6_6', 'GpuSceneBatcher mrt vs' );
			const mrtPs = await makeShader( '#define BATCH_MRT 1\n' + DRAW_COMMON + MRT_PS, 'fragment', 'PSMain', 'ps_6_6', 'GpuSceneBatcher mrt ps' );
			this._mrtPipeline = device.createGraphicsPipeline( {
				vertexShader: mrtVs, fragmentShader: mrtPs, bindless: true, inputStreams: [],
				colorFormats: [
					GpuTextureFormat.RGBA16_FLOAT,
					GpuTextureFormat.RGBA16_FLOAT,
					GpuTextureFormat.RGBA8_UNORM,
					GpuTextureFormat.RG16_FLOAT,
				],
				depthFormat: GpuTextureFormat.D32_FLOAT,
				depthTest: 1, depthWrite: 1, depthFunc: depthCompareOf( options.renderer ),
				cullMode: this.cullMode, blendMode: BlendMode.OPAQUE,
			} );

		}

		await waitNextFrame( device );
		this.compiled = true;
		return this;

	}

	/**
	 * Packs meshes into GPU vertex, index, draw-table, and indirect-argument buffers.
	 * @param {readonly import('@casimir-gpu/three').Object3D[]} meshes - Meshes to pack into the indirect batch.
	 * @param {import('@casimir-gpu/three').NativeRenderer} renderer - Renderer used to resolve bindless texture indices.
	 * @returns {number} Number of valid packed draws.
	 */
	build( meshes, renderer ) {

		this._disposeGeometry();
		this._meshes = [];
		let totalVertices = 0, totalIndices = 0;
		const validMeshes = [];
		for ( const mesh of meshes ) {

			const geo = mesh?.geometry;
			const pos = geo?.attributes?.position;
			if ( ! pos || pos.count <= 0 ) continue;
			const idx = geo.index;
			const indexCount = idx ? idx.count : pos.count;
			if ( indexCount <= 0 ) continue;
			if ( geo.boundingSphere === null ) geo.computeBoundingSphere?.();
			validMeshes.push( { mesh, pos, norm: geo.attributes.normal, uv: geo.attributes.uv, idx,
				vertexOffset: totalVertices, indexOffset: totalIndices, indexCount } );
			totalVertices += pos.count;
			totalIndices += indexCount;

		}

		if ( validMeshes.length === 0 ) {

			this.drawCount = 0; return 0;

		}

		const vertexFloats = new Float32Array( totalVertices * 12 ); // 48 bytes / BatchVertex
		const indices = new Uint32Array( totalIndices );
		const drawTableData = new Float32Array( validMeshes.length * DRAW_ITEM_FLOATS );
		const drawTableUint = new Uint32Array( drawTableData.buffer );

		for ( let i = 0; i < validMeshes.length; i ++ ) {

			const entry = validMeshes[ i ];
			const { mesh, pos, norm, uv, idx, vertexOffset, indexOffset, indexCount } = entry;
			const vCount = pos.count;
			for ( let v = 0; v < vCount; v ++ ) {

				const dst = ( vertexOffset + v ) * 12;
				vertexFloats[ dst ] = pos.getX( v );
				vertexFloats[ dst + 1 ] = pos.getY( v );
				vertexFloats[ dst + 2 ] = pos.getZ( v );
				vertexFloats[ dst + 4 ] = norm ? norm.getX( v ) : 0;
				vertexFloats[ dst + 5 ] = norm ? norm.getY( v ) : 1;
				vertexFloats[ dst + 6 ] = norm ? norm.getZ( v ) : 0;
				vertexFloats[ dst + 8 ] = uv ? uv.getX( v ) : 0;
				vertexFloats[ dst + 9 ] = uv ? uv.getY( v ) : 0;

			}

			if ( idx ) {

				for ( let k = 0; k < indexCount; k ++ ) indices[ indexOffset + k ] = idx.getX( k );

			} else {

				for ( let k = 0; k < indexCount; k ++ ) indices[ indexOffset + k ] = k;

			}

			this._meshes.push( { mesh, indexCount, indexOffset, vertexOffset, prevMatrix: new Float32Array( mesh.matrixWorld.elements ) } );
			this._packItem( drawTableData, drawTableUint, i, this._meshes[ i ], renderer );

		}

		const device = this.device;
		this._vertexBuffer = device.createBuffer( {
			sizeBytes: vertexFloats.byteLength, structureStride: 48, bindless: true,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'GpuSceneBatcher vertices',
		} );
		device.writeBuffer( this._vertexBuffer, 0, new Uint8Array( vertexFloats.buffer ) );

		this._indexBuffer = device.createBuffer( {
			sizeBytes: indices.byteLength, usage: BufferUsage.INDEX | BufferUsage.COPY_DST,
			label: 'GpuSceneBatcher indices',
		} );
		device.writeBuffer( this._indexBuffer, 0, new Uint8Array( indices.buffer ) );

		this._drawTableBuffer = device.createBuffer( {
			sizeBytes: drawTableData.byteLength, structureStride: DRAW_ITEM_BYTES, bindless: true,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, label: 'GpuSceneBatcher drawTable',
		} );
		device.writeBuffer( this._drawTableBuffer, 0, new Uint8Array( drawTableData.buffer ) );

		this._argsBuffer = device.createBuffer( {
			sizeBytes: validMeshes.length * 24, structureStride: 24, bindless: true,
			usage: BufferUsage.STORAGE | BufferUsage.INDIRECT_ARGUMENT, label: 'GpuSceneBatcher indirectArgs',
		} );
		this._countBuffer = device.createBuffer( {
			sizeBytes: 16, structureStride: 0, bindless: true,
			usage: BufferUsage.STORAGE | BufferUsage.INDIRECT_ARGUMENT, label: 'GpuSceneBatcher indirectCount',
		} );

		this._drawTableData = drawTableData;
		this._drawTableUint = drawTableUint;
		this.drawCount = validMeshes.length;
		return this.drawCount;

	}

	_packItem( f, u, index, rec, renderer ) {

		const o = index * DRAW_ITEM_FLOATS;
		const mesh = rec.mesh;
		const m = mesh.matrixWorld.elements;
		const pm = rec.prevMatrix;
		for ( let k = 0; k < 16; k ++ ) {

			f[ o + k ] = m[ k ]; f[ o + 16 + k ] = pm[ k ];

		}

		const sphere = mesh.geometry?.boundingSphere;
		f[ o + 32 ] = sphere ? sphere.center.x : 0;
		f[ o + 33 ] = sphere ? sphere.center.y : 0;
		f[ o + 34 ] = sphere ? sphere.center.z : 0;
		f[ o + 35 ] = sphere ? sphere.radius : 1e6;
		const mat = Array.isArray( mesh.material ) ? mesh.material[ 0 ] : mesh.material;
		const col = mat?.color ?? { r: 1, g: 1, b: 1 };
		f[ o + 36 ] = col.r; f[ o + 37 ] = col.g; f[ o + 38 ] = col.b; f[ o + 39 ] = mat?.opacity ?? 1;
		f[ o + 40 ] = mat?.roughness ?? 1;
		f[ o + 41 ] = mat?.metalness ?? 0;
		const ns = mat?.normalScale;
		u[ o + 42 ] = packNormalScaleWord( ns?.x ?? ns ?? 1 ) | ( packNormalScaleWord( ns?.y ?? ns ?? 1 ) << 16 );
		f[ o + 43 ] = mat?.alphaTest ?? 0;
		const em = mat?.emissive ?? { r: 0, g: 0, b: 0 };
		const emInt = Number( mat?.emissiveIntensity ?? 1 );
		f[ o + 44 ] = em.r * emInt; f[ o + 45 ] = em.g * emInt; f[ o + 46 ] = em.b * emInt; f[ o + 47 ] = 0;
		f[ o + 48 ] = mat?.clearcoat ?? 0;
		f[ o + 49 ] = mat?.clearcoatRoughness ?? 0;
		f[ o + 50 ] = mat?.ior ?? 1.5;
		f[ o + 51 ] = Number( mat?.envMapIntensity ?? 1 );
		u[ o + 52 ] = renderer?._textureIndex?.( mat?.map ) ?? 0;
		u[ o + 53 ] = renderer?._textureIndex?.( mat?.normalMap ) ?? 0;
		u[ o + 54 ] = renderer?._textureIndex?.( mat?.roughnessMap ) ?? 0;
		u[ o + 55 ] = renderer?._textureIndex?.( mat?.metalnessMap ) ?? 0;
		u[ o + 56 ] = renderer?._textureIndex?.( mat?.emissiveMap ) ?? 0;
		u[ o + 57 ] = mesh.visible ? rec.indexCount : 0;
		u[ o + 58 ] = rec.indexOffset;
		u[ o + 59 ] = rec.vertexOffset;

	}

	/**
	 * Uploads modified world transforms, previous transforms, and visibility flags to the draw table buffer.
	 * @param {import('@casimir-gpu/three').NativeRenderer} renderer - Active native renderer.
	 * @param {boolean} [dynamicOnly=false] - Whether to update only changed entries.
	 * @returns {void}
	 */
	syncTransforms( renderer, dynamicOnly = false ) {

		if ( ! this.drawCount || ! this._drawTableData ) return;
		let dirty = false;
		const f = this._drawTableData, u = this._drawTableUint;
		for ( let i = 0; i < this._meshes.length; i ++ ) {

			const rec = this._meshes[ i ];
			const m = rec.mesh.matrixWorld.elements;
			const pm = rec.prevMatrix;
			const o = i * DRAW_ITEM_FLOATS;
			let changed = false;
			for ( let k = 0; k < 16; k ++ ) {

				if ( f[ o + k ] !== m[ k ] || f[ o + 16 + k ] !== pm[ k ] ) {

					changed = true; break;

				}

			}

			const wantCount = rec.mesh.visible ? rec.indexCount : 0;
			if ( u[ o + 57 ] !== wantCount ) changed = true;
			if ( changed || ! dynamicOnly ) {

				for ( let k = 0; k < 16; k ++ ) {

					f[ o + k ] = m[ k ]; f[ o + 16 + k ] = pm[ k ];

				}

				u[ o + 57 ] = wantCount;
				pm.set( m );
				dirty = true;

			}

		}

		if ( dirty ) {

			this.device.writeBuffer( this._drawTableBuffer, 0, new Uint8Array( f.buffer ) );

		}

		void renderer;

	}

	/**
	 * Records compute frustum culling and barriers into the indirect argument and count buffers.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
	 * @param {readonly import('@casimir-gpu/three').Plane[]} frustumPlanes - Six world-space camera frustum planes.
	 * @returns {void}
	 */
	recordCull( encoder, frustumPlanes ) {

		if ( ! this.compiled || ! this.drawCount ) return;
		encoder.clearUavUint( this._countBuffer, [ 0, 0, 0, 0 ] );
		encoder.barrier( [
			{ resource: this._drawTableBuffer, resourceKind: 'buffer', stateAfter: 'srv_compute' },
			{ resource: this._argsBuffer, resourceKind: 'buffer', stateAfter: 'uav' },
			{ kind: 'uav', resource: this._countBuffer, resourceKind: 'buffer' },
		] );
		const c = this._cullConstants, cf = this._cullFloat;
		c[ 0 ] = this.device.getDescriptorIndex( this._drawTableBuffer, 'srv' );
		c[ 1 ] = this.device.getDescriptorIndex( this._argsBuffer, 'uav' );
		c[ 2 ] = this.device.getDescriptorIndex( this._countBuffer, 'uav' );
		c[ 3 ] = this.drawCount;
		for ( let p = 0; p < 6; p ++ ) {

			const pl = frustumPlanes[ p ];
			cf[ 4 + p * 4 ] = pl.normal.x;
			cf[ 5 + p * 4 ] = pl.normal.y;
			cf[ 6 + p * 4 ] = pl.normal.z;
			cf[ 7 + p * 4 ] = pl.constant;

		}

		encoder.dispatchCompute( {
			pipeline: this._cullPipeline,
			workgroups: [ Math.ceil( this.drawCount / 64 ), 1, 1 ],
			constants: c,
			explicitSync: true,
		} );
		encoder.barrier( [
			{ resource: this._argsBuffer, resourceKind: 'buffer', stateAfter: 'indirect' },
			{ resource: this._countBuffer, resourceKind: 'buffer', stateAfter: 'indirect' },
			{ resource: this._indexBuffer, resourceKind: 'buffer', stateAfter: 'index_buffer' },
			{ resource: this._vertexBuffer, resourceKind: 'buffer', stateAfter: 'srv' },
			{ resource: this._drawTableBuffer, resourceKind: 'buffer', stateAfter: 'srv' },
		] );

	}

	/**
	 * Records the single ExecuteIndirectDrawIndexed command for all culled visible draws.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active render-pass command encoder.
	 * @param {Record<string, unknown>} frame - Current frame matrices, lighting, and environment metadata.
	 * @param {Record<string, unknown>} [options] - Optional `mrt` selection flag.
	 * @returns {void}
	 */
	recordDraw( encoder, frame, options = {} ) {

		if ( ! this.compiled || ! this.drawCount ) return;
		const useMrt = options.mrt === true && this._mrtPipeline?.handle;
		const pipeline = useMrt ? this._mrtPipeline : this._colorPipeline;
		const c = this._drawConstants, f = this._drawFloat;
		for ( let k = 0; k < 16; k ++ ) {

			f[ k ] = frame.viewProj[ k ];
			f[ 16 + k ] = frame.unjitteredViewProj[ k ];
			f[ 32 + k ] = frame.previousUnjitteredViewProj[ k ];

		}

		f[ 48 ] = frame.cameraPos[ 0 ]; f[ 49 ] = frame.cameraPos[ 1 ]; f[ 50 ] = frame.cameraPos[ 2 ]; f[ 51 ] = 1;
		f[ 52 ] = frame.ambient[ 0 ]; f[ 53 ] = frame.ambient[ 1 ]; f[ 54 ] = frame.ambient[ 2 ]; f[ 55 ] = 1;
		c[ 56 ] = this.device.getDescriptorIndex( this._vertexBuffer, 'srv' );
		c[ 57 ] = this.device.getDescriptorIndex( this._drawTableBuffer, 'srv' );
		c[ 58 ] = frame.lights?.srvIndex ?? 0;
		c[ 59 ] = frame.lights?.count ?? 0;
		c[ 60 ] = frame.environmentMapIndex ?? 0xffffffff;
		c[ 61 ] = frame.environmentMapIsCube === true ? 1 : 0;
		c[ 62 ] = 0; c[ 63 ] = 0;
		encoder.executeIndirectDrawIndexed( {
			pipeline,
			indexBuffer: this._indexBuffer,
			indexFormat: 'uint32',
			argsBuffer: this._argsBuffer,
			countBuffer: this._countBuffer,
			maxCommandCount: this.drawCount,
			constants: c,
			explicitSync: true,
		} );

	}

	_disposeGeometry() {

		for ( const b of [ this._vertexBuffer, this._indexBuffer, this._drawTableBuffer, this._argsBuffer, this._countBuffer ] ) {

			if ( b?.handle ) this.device.destroy( b );

		}

		this._vertexBuffer = this._indexBuffer = this._drawTableBuffer = this._argsBuffer = this._countBuffer = null;

	}

	/**
	 * Releases GPU buffers, shaders, and pipelines owned by this batcher.
	 * @returns {void}
	 */
	dispose() {

		this._disposeGeometry();
		for ( const p of [ this._cullPipeline, this._colorPipeline, this._mrtPipeline ] ) {

			if ( p?.handle ) this.device.destroy( p );

		}

		for ( const s of this._shaders ) if ( s?.handle ) this.device.destroy( s );
		this._cullPipeline = this._colorPipeline = this._mrtPipeline = null;
		this._shaders = [];
		this.compiled = false;
		this.drawCount = 0;

	}

}
