import { BufferUsage } from '@casimir-gpu/gpu';
import { Object3D } from '../scene.mjs';
import { isReversedZ, remapProjectionToD3D12 } from '../internal/renderer/DepthConvention.mjs';
import { MeshBasicMaterial, MeshStandardMaterial } from '../materials.mjs';
import { Vector3 } from '../math.mjs';
import { MeshletPipeline } from './MeshletPipeline.mjs';

function colorRgb( color ) {

	return color?.isColor ? [ color.r, color.g, color.b ] : [ Number( color?.r ) || 0, Number( color?.g ) || 0, Number( color?.b ) || 0 ];

}

function ambientColor( scene ) {

	let result = [ 0.06, 0.06, 0.06 ];
	scene?.traverseVisible?.( ( light ) => {

		if ( light.isAmbientLight ) {

			result = [ light.color.r * light.intensity, light.color.g * light.intensity, light.color.b * light.intensity ];

		}

	} );
	return result;

}

function cameraMatrices( camera, reversedZ = true ) {

	camera.updateMatrixWorld?.();
	const projection = remapProjectionToD3D12( camera.projectionMatrix.clone(), reversedZ );
	return projection.multiply( camera.matrixWorldInverse ).elements;

}

/** Renderable meshlet cluster object using mesh-shader execution on compatible hardware. */
export class MeshletMesh extends Object3D {

	/**
		* Creates a meshlet object.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').MeshletMesh>[0]} asset - Prepared MeshletAsset.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').MeshletMesh>[1]} [material] - Standard or basic material.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three').MeshletMesh>[2]} [options] - Culling, indirect-dispatch, and statistics settings.
		* @throws {TypeError} When asset is not a MeshletAsset.
		*/
	constructor( asset, material = new MeshStandardMaterial(), options = {} ) {

		super();
		if ( asset?.isMeshletAsset !== true ) throw new TypeError( 'MeshletMesh requires a MeshletAsset' );
		this.isMeshletMesh = true;
		this.type = 'MeshletMesh';
		this.asset = asset;
		this.material = material;
		this.frustumCulled = options.frustumCulled !== false;
		this.coneCulling = options.coneCulling !== false;
		this.indirectArgsBuffer = options.indirectArgsBuffer || null;
		this.indirectMaxCommandCount = options.indirectMaxCommandCount || 1;
		this.indirectCountBuffer = options.indirectCountBuffer || null;
		this.statistics = options.statistics !== false;
		this._pipeline = null;
		this._device = null;
		this._statisticsBuffer = null;
		this._statisticsIndex = 0;

	}

	/**
		* Uploads meshlet data and compiles its mesh pipeline.
		* @param {Parameters<import('@casimir-gpu/three').MeshletMesh["compile"]>[0]} device - Native graphics device.
		* @param {Parameters<import('@casimir-gpu/three').MeshletMesh["compile"]>[1]} [renderer=null] - Active renderer.
		* @returns {Promise<this>} Compiled meshlet object.
		*/
	async compile( device, renderer = null ) {

		if ( this._pipeline?.pipeline || this._pendingCompile ) return this._pendingCompile ?? this;
		this._device = device;
		this._pendingCompile = ( async () => {

			await this.asset.upload( device );
			if ( this.statistics ) {

				this._statisticsBuffer = device.createBuffer( {
					sizeBytes: 4, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
					structureStride: 4, bindless: true, label: 'Meshlet survivor statistics',
				} );
				device.writeBuffer( this._statisticsBuffer, 0, new Uint32Array( [ 0 ] ) );
				this._statisticsIndex = device.getDescriptorIndex( this._statisticsBuffer, 'uav' );

			}

			this._pipeline = new MeshletPipeline( device, this.asset, this.material, renderer );
			await this._pipeline.compile();
			return this;

		} )();
		try {

			return await this._pendingCompile;

		} finally {

			this._pendingCompile = null;

		}

	}

	/**
		* Records direct or indirect mesh-shader dispatch with cluster culling.
		* @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
		* @param {import('@casimir-gpu/three').PassRecordContext} frame - Camera, lights, scene, and texture resources.
		* @returns {this} This meshlet object.
		* @throws {Error} When compilation has not completed.
		*/
	record( encoder, frame ) {

		if ( ! this._pipeline?.pipeline ) throw new Error( 'MeshletMesh is not compiled' );
		const asset = this.asset;
		const srv = asset.srvIndices || asset.descriptors || {};
		const camera = frame.camera;
		camera.updateMatrixWorld?.();
		const position = camera.getWorldPosition( new Vector3() );
		const base = colorRgb( this.material.color );
		const emissive = colorRgb( this.material.emissive );
		const constants = this._pipeline.pack( {
			model: this.matrixWorld.elements,
			viewProj: cameraMatrices( camera, isReversedZ( frame.renderer ) ),
			cameraPos: [ position.x, position.y, position.z, 1 ],
			baseColor: [ ...base, this.material.opacity ?? 1 ],
			materialParams: [ this.material.roughness ?? 1, this.material.metalness ?? 0,
				this.material.isMeshBasicMaterial ? 1 : 0, 0 ],
			emissive: [ ...emissive, this.material.alphaTest ?? 0 ],
			ambient: [ ...ambientColor( frame.scene ), 1 ],
			vertexDataIndex: srv.vertexData ?? srv.vertices ?? 0,
			meshletDataIndex: srv.meshlets ?? srv.meshletData ?? 0,
			vertexIndicesIndex: srv.vertexIndices ?? 0,
			triangleDataIndex: srv.triangles ?? 0,
			meshletCount: asset.meshletCount,
			statisticsIndex: this._statisticsIndex,
			lightsIndex: frame.lights?.srvIndex ?? 0,
			lightCount: frame.lights?.count ?? 0,
			baseMapIndex: frame.textureIndexer?.( this.material.map ) ?? 0,
			roughnessMapIndex: frame.textureIndexer?.( this.material.roughnessMap ) ?? 0,
			metalnessMapIndex: frame.textureIndexer?.( this.material.metalnessMap ) ?? 0,
			cullingFlags: ( this.frustumCulled ? 1 : 0 ) | ( this.coneCulling ? 2 : 0 ),
		} );
		if ( this.indirectArgsBuffer ) {

			encoder.executeIndirect( {
				kind: 'mesh', pipeline: this._pipeline.pipeline, argsBuffer: this.indirectArgsBuffer,
				maxCommandCount: this.indirectMaxCommandCount,
				countBuffer: this.indirectCountBuffer || undefined, constants,
			} );

		} else {

			encoder.dispatchMesh( {
				pipeline: this._pipeline.pipeline,
				workgroups: [ Math.max( 1, Math.ceil( asset.meshletCount / 32 ) ), 1, 1 ], constants,
			} );

		}

		return this;

	}

	/**
		* Reads surviving-cluster statistics from the GPU.
		* @param {Parameters<import('@casimir-gpu/three').MeshletMesh["readStatisticsAsync"]>[0]} [device] - Native graphics device.
		* @returns {ReturnType<import('@casimir-gpu/three').MeshletMesh["readStatisticsAsync"]>} Surviving and total meshlet counts.
		*/
	async readStatisticsAsync( device = this._device ) {

		if ( ! this._statisticsBuffer ) return { surviving: 0, total: this.asset.meshletCount };
		const bytes = await device.readbackBufferAsync( this._statisticsBuffer, 0, 4 );
		const surviving = new DataView( bytes.buffer, bytes.byteOffset, 4 ).getUint32( 0, true );
		return { surviving, total: this.asset.meshletCount };

	}

	/**
		* Clears GPU cluster statistics.
		* @param {Parameters<import('@casimir-gpu/three').MeshletMesh["resetStatistics"]>[0]} [device] - Native graphics device.
		* @returns {this} This meshlet object.
		*/
	resetStatistics( device = this._device ) {

		if ( this._statisticsBuffer ) device.writeBuffer( this._statisticsBuffer, 0, new Uint32Array( [ 0 ] ) );
		return this;

	}

	/**
		* Intersects a world-space ray with triangle data available on the CPU.
		* @param {number[]} origin - Ray origin.
		* @param {number[]} direction - Ray direction.
		* @param {number} [near=0] - Minimum distance.
		* @param {number} [far=Infinity] - Maximum distance.
		* @returns {ReturnType<import('@casimir-gpu/three').MeshletMesh["castRay"]>} Closest hit or null.
		*/
	castRay( origin, direction, near = 0, far = Infinity ) {

		const vertices = this.asset.vertexData || this.asset.cpuBuffers?.vertexData;
		const indices = this.asset.triangleIndices || this.asset.cpuBuffers?.triangleIndices;
		if ( ! vertices || ! indices ) return null;
		const inverse = this.matrixWorld.clone().invert();
		const o = new Vector3().copy( origin ).applyMatrix4( inverse );
		const d = new Vector3().copy( direction );
		const e = inverse.elements;
		d.set( e[ 0 ] * direction.x + e[ 4 ] * direction.y + e[ 8 ] * direction.z,
			e[ 1 ] * direction.x + e[ 5 ] * direction.y + e[ 9 ] * direction.z,
			e[ 2 ] * direction.x + e[ 6 ] * direction.y + e[ 10 ] * direction.z ).normalize();
		let best = null;
		const read = ( index ) => ( { x: vertices[ index * 12 ], y: vertices[ index * 12 + 1 ], z: vertices[ index * 12 + 2 ] } );
		for ( let triangle = 0; triangle < indices.length; triangle += 3 ) {

			const a = read( indices[ triangle ] ), b = read( indices[ triangle + 1 ] ), c = read( indices[ triangle + 2 ] );
			const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
			const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
			const px = d.y * e2z - d.z * e2y, py = d.z * e2x - d.x * e2z, pz = d.x * e2y - d.y * e2x;
			const determinant = e1x * px + e1y * py + e1z * pz;
			if ( Math.abs( determinant ) < 1e-8 ) continue;
			const inverseDeterminant = 1 / determinant;
			const tx = o.x - a.x, ty = o.y - a.y, tz = o.z - a.z;
			const u = ( tx * px + ty * py + tz * pz ) * inverseDeterminant;
			if ( u < 0 || u > 1 ) continue;
			const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
			const v = ( d.x * qx + d.y * qy + d.z * qz ) * inverseDeterminant;
			if ( v < 0 || u + v > 1 ) continue;
			const distance = ( e2x * qx + e2y * qy + e2z * qz ) * inverseDeterminant;
			if ( distance < near || distance > far || ( best && distance >= best.distance ) ) continue;
			best = {
				distance, point: new Vector3().copy( origin ).addScaledVector( direction, distance ),
				faceIndex: Math.floor( triangle / 3 ), barycentrics: [ 1 - u - v, u, v ],
			};

		}

		return best;

	}

	/** Releases pipeline, statistics, and asset resources. */
	dispose() {

		this._pipeline?.dispose();
		if ( this._statisticsBuffer ) this._device?.destroy( this._statisticsBuffer );
		this.asset.dispose();
		this._statisticsBuffer = null;
		this._pipeline = null;

	}

}

/**
		* Material class names supported by the meshlet pipeline.
		* @type {ReadonlyArray<string>}
		*/
export const MESHLET_MATERIAL_TYPES = Object.freeze( [
	MeshBasicMaterial.name, MeshStandardMaterial.name,
] );
