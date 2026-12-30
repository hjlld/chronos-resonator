import {
	BarrierKind,
	BarrierResourceKind,
	BufferUsage,
	ResourceState,
} from '@casimir-gpu/gpu';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import { WORLD_LIGHT_GRID_BUILD_HLSL } from './WorldLightGridShader.mjs';

function clampDim( value, fallback ) {

	return Math.max( 1, Math.min( 128, Math.trunc( Number( value ?? fallback ) || fallback ) ) );

}

function normalizeVec3( value, fallback ) {

	if ( Array.isArray( value ) && value.length >= 3 ) {

		return [ Number( value[ 0 ] ) || 0, Number( value[ 1 ] ) || 0, Number( value[ 2 ] ) || 0 ];

	}

	if ( value && typeof value === 'object' && 'x' in value && 'y' in value && 'z' in value ) {

		return [ Number( value.x ) || 0, Number( value.y ) || 0, Number( value.z ) || 0 ];

	}

	return fallback.slice();

}

/**
 * Optional atomic RenderGraph compute pass that bins scene lights into a self-describing
 * world-space 3D bitmask grid for multi-bounce path tracing, ReSTIR DI/GI, and custom HLSL shaders.
 */
export class WorldLightGridPass {

	/**
	 * Creates a WorldLightGridPass RenderGraph pass.
	 * @param {import('@casimir-gpu/three/addons/passes/WorldLightGridPass').WorldLightGridPassOptions} [options] - Grid resolution, world bounds, and dependency options.
	 */
	constructor( options = {} ) {

		this.type = 'WorldLightGridPass';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.isRenderPass = true;
		this.isComputePass = true;
		this.needsGBuffer = false;
		this.dimX = clampDim( options.dimX ?? options.dimensions?.[ 0 ], 32 );
		this.dimY = clampDim( options.dimY ?? options.dimensions?.[ 1 ], 16 );
		this.dimZ = clampDim( options.dimZ ?? options.dimensions?.[ 2 ], 32 );
		this.extent = Math.max( 2, Number( options.extent ?? 64 ) || 64 );
		this.boundsMin = options.boundsMin ? normalizeVec3( options.boundsMin, [ - 32, - 16, - 32 ] ) : null;
		this.boundsMax = options.boundsMax ? normalizeVec3( options.boundsMax, [ 32, 16, 32 ] ) : null;
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'OpaqueForwardPass' ];

		this.gridBuffer = null;
		this.gridSrvIndex = 0;
		this.gridUavIndex = 0;
		this.totalCells = this.dimX * this.dimY * this.dimZ;

		this._device = null;
		this._renderer = null;
		this._shader = null;
		this._pipeline = null;
		this._constants = new Uint32Array( 20 );
		this._floats = new Float32Array( this._constants.buffer );

	}

	/**
	 * Allocates the self-describing 3D bitmask buffer and compiles BuildWorldLightGridCS.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('@casimir-gpu/three').NativeRenderer | null} [renderer] - Active renderer.
	 * @returns {Promise<this>} Compiled light-grid pass.
	 */
	async compile( device, renderer = null ) {

		if ( this._pipeline && this._device === device ) return this;
		this._device = device;
		this._renderer = renderer;
		this._shader = device.createShaderModule( {
			source: WORLD_LIGHT_GRID_BUILD_HLSL,
			stage: 'compute',
			entryPoint: 'BuildWorldLightGridCS',
			target: 'cs_6_6',
		} );
		await waitShaderDiagnostic( device, this._shader, this.name );
		this._pipeline = device.createComputePipeline( { shader: this._shader, bindless: true } );
		if ( ! this._pipeline?.handle ) throw new Error( `${this.name} pipeline creation failed` );

		this.totalCells = this.dimX * this.dimY * this.dimZ;
		const totalElements = 3 + this.totalCells; // 3 uint4 header slots + per-cell uint4 masks
		this.gridBuffer = device.createBuffer( {
			sizeBytes: totalElements * 16,
			structureStride: 16,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			bindless: true,
			label: `${this.name} Grid`,
		} );
		if ( ! this.gridBuffer?.handle ) throw new Error( `${this.name} buffer allocation failed` );

		this.gridSrvIndex = device.getDescriptorIndex( this.gridBuffer, 'srv' );
		this.gridUavIndex = device.getDescriptorIndex( this.gridBuffer, 'uav' );
		if ( renderer ) renderer._worldLightGrid = this;
		await waitNextFrame( device );
		return this;

	}

	/**
	 * Publishes the light-grid handle on the renderer before downstream ray-tracing passes record.
	 * @param {import('@casimir-gpu/three').RenderGraphContext} context - Pre-render context.
	 * @returns {void}
	 */
	beforeRender( context ) {

		if ( context?.renderer ) {

			context.renderer._worldLightGrid = this.enabled ? this : null;

		}

	}

	/**
	 * Computes world bounds and records the BuildWorldLightGridCS compute dispatch.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - Frame render context.
	 * @returns {this} This pass instance.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled ) return this;
		if ( ! this._pipeline ) throw new Error( `${this.name} must be compiled before recording` );
		if ( context.renderState ) context.renderState.worldLightGrid = this;

		let minX, minY, minZ, maxX, maxY, maxZ;
		if ( this.boundsMin && this.boundsMax ) {

			[ minX, minY, minZ ] = this.boundsMin;
			[ maxX, maxY, maxZ ] = this.boundsMax;

		} else {

			const half = this.extent * 0.5;
			const cellX = this.extent / this.dimX;
			const cellY = this.extent / this.dimY;
			const cellZ = this.extent / this.dimZ;
			const camElements = context.camera?.matrixWorld?.elements;
			const cx = camElements ? Number( camElements[ 12 ] ) || 0 : 0;
			const cy = camElements ? Number( camElements[ 13 ] ) || 0 : 0;
			const cz = camElements ? Number( camElements[ 14 ] ) || 0 : 0;
			// Snap grid origin to cell increments to keep cell boundaries stable while orbiting.
			const snapX = Math.floor( cx / cellX ) * cellX;
			const snapY = Math.floor( cy / cellY ) * cellY;
			const snapZ = Math.floor( cz / cellZ ) * cellZ;
			minX = snapX - half; maxX = snapX + half;
			minY = snapY - half; maxY = snapY + half;
			minZ = snapZ - half; maxZ = snapZ + half;

		}

		const cellSizeX = Math.max( ( maxX - minX ) / this.dimX, 1e-3 );
		const cellSizeY = Math.max( ( maxY - minY ) / this.dimY, 1e-3 );
		const cellSizeZ = Math.max( ( maxZ - minZ ) / this.dimZ, 1e-3 );

		encoder.barrier?.( [
			{
				kind: BarrierKind.TRANSITION,
				resourceKind: BarrierResourceKind.BUFFER,
				buffer: this.gridBuffer,
				stateAfter: ResourceState.UNORDERED_ACCESS,
			},
		] );

		this._constants[ 0 ] = ( context.lights?.srvIndex || 0 ) >>> 0;
		this._constants[ 1 ] = this.gridUavIndex >>> 0;
		this._constants[ 2 ] = Math.min( context.lights?.count || 0, 128 ) >>> 0;
		this._constants[ 3 ] = this.totalCells >>> 0;

		this._constants[ 4 ] = this.dimX >>> 0;
		this._constants[ 5 ] = this.dimY >>> 0;
		this._constants[ 6 ] = this.dimZ >>> 0;
		this._constants[ 7 ] = 0;

		this._floats[ 8 ] = minX;
		this._floats[ 9 ] = minY;
		this._floats[ 10 ] = minZ;
		this._floats[ 11 ] = cellSizeX;

		this._floats[ 12 ] = cellSizeY;
		this._floats[ 13 ] = cellSizeZ;
		this._floats[ 14 ] = 1 / cellSizeX;
		this._floats[ 15 ] = 1 / cellSizeY;

		this._floats[ 16 ] = 1 / cellSizeZ;
		this._floats[ 17 ] = 0;
		this._floats[ 18 ] = 0;
		this._floats[ 19 ] = 0;

		encoder.dispatchCompute( {
			pipeline: this._pipeline,
			workgroups: [ Math.ceil( this.totalCells / 64 ), 1, 1 ],
			constants: this._constants,
			explicitSync: true,
		} );

		encoder.barrier?.( [
			{
				kind: BarrierKind.TRANSITION,
				resourceKind: BarrierResourceKind.BUFFER,
				buffer: this.gridBuffer,
				stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
		] );

		return this;

	}

	/**
	 * Destroys the light-grid GPU buffer and compute pipeline.
	 * @returns {void}
	 */
	dispose() {

		if ( this._renderer?._worldLightGrid === this ) {

			this._renderer._worldLightGrid = null;

		}

		if ( this.gridBuffer?.handle ) this._device?.destroy( this.gridBuffer );
		if ( this._pipeline?.handle ) this._device?.destroy( this._pipeline );
		if ( this._shader?.handle ) this._device?.destroy( this._shader );
		this.gridBuffer = null;
		this.gridSrvIndex = 0;
		this.gridUavIndex = 0;
		this._pipeline = null;
		this._shader = null;

	}

}
