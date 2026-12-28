import {
	BarrierKind,
	BarrierResourceKind,
	BufferUsage,
	ResourceState,
} from '@casimir-gpu/gpu';
import { waitNextFrame, waitShaderDiagnostic } from '../../src/renderer/UniformPacker.mjs';
import { WORLD_RADIANCE_CACHE_RESOLVE_HLSL } from './WorldRadianceCacheShader.mjs';

const TOTAL_SLOTS = 262144;

/**
 * GPU-resident 4-cascade Spatially Hashed Radiance Cache (SHaRC-inspired) providing
 * multi-bounce (5 to 10+ bounces) global illumination for ReSTIR GI and DXR Reflections
 * without Mesh Cards or SDF voxelization.
 */
export class WorldRadianceCache {

	/**
	 * Creates a WorldRadianceCache RenderGraph pass.
	 * @param {import('@casimir-gpu/three/addons/passes/WorldRadianceCache').WorldRadianceCacheOptions} [options] - Voxel cascade scale, temporal history, and staleness options.
	 */
	constructor( options = {} ) {

		this.type = 'WorldRadianceCache';
		this.id = options.id || this.type;
		this.name = options.name || this.id;
		this.enabled = options.enabled !== false;
		this.isRenderPass = true;
		this.needsGBuffer = false;
		this.baseCellSize = Math.max( 0.05, Number( options.baseCellSize ?? 0.25 ) );
		this.maxHistorySamples = Math.max( 4, Math.min( 128, Math.trunc( Number( options.maxHistorySamples ?? 28 ) ) ) );
		this.maxStaleFrames = Math.max( 16, Math.min( 512, Math.trunc( Number( options.maxStaleFrames ?? 64 ) ) ) );
		this.fireflyClamp = Math.max( 2.0, Number( options.fireflyClamp ?? 16.0 ) );
		this.dependencies = Array.isArray( options.dependencies )
			? options.dependencies.slice() : [ 'OpaqueForwardPass' ];

		this.keysBuffer = null;
		this.accumBuffer = null;
		this.resolvedBuffer = null;
		this.metaBuffer = null;
		this.keysUavIndex = 0;
		this.accumUavIndex = 0;
		this.resolvedSrvIndex = 0;
		this.resolvedUavIndex = 0;
		this.metaUavIndex = 0;

		this._device = null;
		this._renderer = null;
		this._shader = null;
		this._pipeline = null;
		this._needsReset = true;
		this._constants = new Uint32Array( 8 );
		this._floats = new Float32Array( this._constants.buffer );

	}

	/**
	 * Requests a full hash table flush on the next recorded frame.
	 * @returns {this} This cache instance.
	 */
	reset() {

		this._needsReset = true;
		return this;

	}

	/**
	 * Allocates the 262,144-slot spatial hash buffers and compiles ResolveWorldCacheCS.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('@casimir-gpu/three').NativeRenderer} [renderer] - Active renderer.
	 * @returns {Promise<this>} Compiled cache pass.
	 */
	async compile( device, renderer = null ) {

		if ( this._pipeline && this._device === device ) return this;
		this._device = device;
		this._renderer = renderer;
		this._shader = device.createShaderModule( {
			source: WORLD_RADIANCE_CACHE_RESOLVE_HLSL,
			stage: 'compute',
			entryPoint: 'ResolveWorldCacheCS',
			target: 'cs_6_6',
		} );
		await waitShaderDiagnostic( device, this._shader, this.name );
		this._pipeline = device.createComputePipeline( { shader: this._shader, bindless: true } );
		if ( ! this._pipeline?.handle ) throw new Error( `${this.name} pipeline creation failed` );

		const alloc = ( sizeBytes, stride, label ) => device.createBuffer( {
			sizeBytes,
			structureStride: stride,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			bindless: true,
			label: `${this.name} ${label}`,
		} );

		this.keysBuffer = alloc( TOTAL_SLOTS * 4, 4, 'Keys' );
		this.accumBuffer = alloc( TOTAL_SLOTS * 16, 4, 'Accum' );
		this.resolvedBuffer = alloc( TOTAL_SLOTS * 16, 16, 'Resolved' );
		this.metaBuffer = alloc( TOTAL_SLOTS * 4, 4, 'Meta' );
		if ( ! this.keysBuffer?.handle || ! this.accumBuffer?.handle ||
			! this.resolvedBuffer?.handle || ! this.metaBuffer?.handle ) {

			throw new Error( `${this.name} buffer allocation failed` );

		}

		this.keysUavIndex = device.getDescriptorIndex( this.keysBuffer, 'uav' );
		this.accumUavIndex = device.getDescriptorIndex( this.accumBuffer, 'uav' );
		this.resolvedSrvIndex = device.getDescriptorIndex( this.resolvedBuffer, 'srv' );
		this.resolvedUavIndex = device.getDescriptorIndex( this.resolvedBuffer, 'uav' );
		this.metaUavIndex = device.getDescriptorIndex( this.metaBuffer, 'uav' );
		this._needsReset = true;
		if ( renderer ) renderer._worldRadianceCache = this;
		await waitNextFrame( device );
		return this;

	}

	/**
	 * Publishes cache bindless indices onto the active renderer before RT passes record.
	 * @param {import('@casimir-gpu/three').RenderGraphContext} context - Pre-render context.
	 * @returns {void}
	 */
	beforeRender( context ) {

		if ( context?.renderer ) {

			context.renderer._worldRadianceCache = this.enabled ? this : null;

		}

	}

	/**
	 * Resolves newly deposited frame bounce samples into the persistent world cache
	 * and ages out unused cells.
	 * @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Command encoder.
	 * @param {import('@casimir-gpu/three').PassRecordContext} [context] - Frame render context.
	 * @returns {this} This cache instance.
	 */
	record( encoder, context = {} ) {

		if ( ! this.enabled ) return this;
		if ( ! this._pipeline ) throw new Error( `${this.name} must be compiled before recording` );
		if ( context.renderState ) context.renderState.worldRadianceCache = this;

		encoder.barrier?.( [
			{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this.keysBuffer },
			{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this.accumBuffer },
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.BUFFER,
				buffer: this.resolvedBuffer, stateAfter: ResourceState.UNORDERED_ACCESS,
			},
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.BUFFER,
				buffer: this.metaBuffer, stateAfter: ResourceState.UNORDERED_ACCESS,
			},
		] );

		this._constants[ 0 ] = this.keysUavIndex;
		this._constants[ 1 ] = this.accumUavIndex;
		this._constants[ 2 ] = this.resolvedUavIndex;
		this._constants[ 3 ] = this.metaUavIndex;
		this._floats[ 4 ] = this.maxHistorySamples;
		this._floats[ 5 ] = this.maxStaleFrames;
		this._floats[ 6 ] = this._needsReset ? 1.0 : 0.0;
		this._floats[ 7 ] = this.fireflyClamp;

		encoder.dispatchCompute( {
			pipeline: this._pipeline,
			workgroups: [ TOTAL_SLOTS / 64, 1, 1 ],
			constants: this._constants,
			explicitSync: true,
		} );

		encoder.barrier?.( [
			{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this.keysBuffer },
			{ kind: BarrierKind.UAV, resourceKind: BarrierResourceKind.BUFFER, buffer: this.accumBuffer },
			{
				kind: BarrierKind.TRANSITION, resourceKind: BarrierResourceKind.BUFFER,
				buffer: this.resolvedBuffer, stateAfter: ResourceState.SHADER_READ_NON_PIXEL,
			},
		] );

		this._needsReset = false;
		return this;

	}

	/**
	 * Destroys all spatial hash GPU buffers and compiled pipelines.
	 * @returns {void}
	 */
	dispose() {

		if ( this._renderer?._worldRadianceCache === this ) {

			this._renderer._worldRadianceCache = null;

		}

		for ( const buf of [ this.keysBuffer, this.accumBuffer, this.resolvedBuffer, this.metaBuffer ] ) {

			if ( buf?.handle ) this._device?.destroy( buf );

		}

		this.keysBuffer = this.accumBuffer = this.resolvedBuffer = this.metaBuffer = null;
		if ( this._pipeline?.handle ) this._device?.destroy( this._pipeline );
		if ( this._shader?.handle ) this._device?.destroy( this._shader );
		this._pipeline = this._shader = null;

	}

}
