import { GpuTextureFormat, TextureUsage } from '@casimir-gpu/gpu';
import { isReversedZ, remapProjectionToD3D12 } from '../internal/renderer/DepthConvention.mjs';
import {
	RAY_TRACING_COMMON_HLSL, RT_SURFACE_STRUCT,
} from '../raytracing/RayTracingCommonHlsl.mjs';
import { RayTracingSceneTable } from '../raytracing/RayTracingSceneTable.mjs';
import { waitNextFrame, waitShaderDiagnostic } from './UniformPacker.mjs';

const SOURCE = ( opaqueOnly, reversedZ = true ) => `
cbuffer Params : register(b0) { uint4 gParams[16]; };
${RT_SURFACE_STRUCT}
${RAY_TRACING_COMMON_HLSL}
[numthreads(8, 8, 1)]
void GBufferMain(uint3 id : SV_DispatchThreadID) {
		uint2 size = gParams[1].zw;
		if (id.x >= size.x || id.y >= size.y) return;
		RWTexture2D<float> depthOut = ResourceDescriptorHeap[gParams[0].y];
		RWTexture2D<float4> normalOut = ResourceDescriptorHeap[gParams[0].z];
		RWTexture2D<float4> albedoOut = ResourceDescriptorHeap[gParams[0].w];
		RWTexture2D<float2> motionOut = ResourceDescriptorHeap[gParams[1].x];
		RaytracingAccelerationStructure tlas = ResourceDescriptorHeap[gParams[0].x];
		StructuredBuffer<RTSceneRecord> table =
		ResourceDescriptorHeap[gParams[1].y];
		float3 cameraPosition = float3(asfloat(gParams[2].x),
		asfloat(gParams[2].y), asfloat(gParams[2].z));
		float tanX = asfloat(gParams[2].w);
		float3 cameraForward = float3(asfloat(gParams[3].x),
		asfloat(gParams[3].y), asfloat(gParams[3].z));
		float tanY = asfloat(gParams[3].w);
		float3 cameraRight = float3(asfloat(gParams[4].x),
		asfloat(gParams[4].y), asfloat(gParams[4].z));
		float3 cameraUp = float3(asfloat(gParams[5].x),
		asfloat(gParams[5].y), asfloat(gParams[5].z));
		float3 c0 = float3(asfloat(gParams[6].x), asfloat(gParams[6].y),
		asfloat(gParams[6].z));
		float3 c1 = float3(asfloat(gParams[7].x), asfloat(gParams[7].y),
		asfloat(gParams[7].z));
		float3 c2 = float3(asfloat(gParams[8].x), asfloat(gParams[8].y),
		asfloat(gParams[8].z));
		float3 c3 = float3(asfloat(gParams[9].x), asfloat(gParams[9].y),
		asfloat(gParams[9].z));
		float3 p0 = float3(asfloat(gParams[10].x), asfloat(gParams[10].y),
		asfloat(gParams[10].z));
		float3 p1 = float3(asfloat(gParams[11].x), asfloat(gParams[11].y),
		asfloat(gParams[11].z));
		float3 p2 = float3(asfloat(gParams[12].x), asfloat(gParams[12].y),
		asfloat(gParams[12].z));
		float3 p3 = float3(asfloat(gParams[13].x), asfloat(gParams[13].y),
		asfloat(gParams[13].z));
		float2 uv = (float2(id.xy) + 0.5f) / float2(size);
		float2 ndc = float2(uv.x * 2.0f - 1.0f, 1.0f - uv.y * 2.0f) -
		float2(asfloat(gParams[15].x), asfloat(gParams[15].y));
		float3 origin = cameraPosition;
		float3 direction = normalize(cameraForward +
		cameraRight * ndc.x * tanX + cameraUp * ndc.y * tanY);
		RayDesc ray;
		ray.Origin = origin;
		ray.Direction = direction;
		ray.TMin = 0.001f;
		ray.TMax = 10000.0f;
		${ opaqueOnly ? `
		RayQuery<RAY_FLAG_CULL_NON_OPAQUE> query;
		query.TraceRayInline(tlas, RAY_FLAG_NONE, 0x01u, ray);
		query.Proceed();
		` : `
		RayQuery<RAY_FLAG_NONE> query;
		query.TraceRayInline(tlas, RAY_FLAG_NONE, 0x01u, ray);
		while (query.Proceed()) {
			if (query.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE &&
				RTAcceptHit(table, query.CandidateInstanceID(),
					query.CandidatePrimitiveIndex(),
					query.CandidateTriangleBarycentrics())) {
				query.CommitNonOpaqueTriangleHit();
			}
		}
		` }
		float4 albedo = float4(0.0f, 0.0f, 0.0f, 0.0f);
		float4 normal = float4(0.0f, 0.0f, 0.0f, 0.0f);
		float depth = ${ reversedZ ? '0.0f' : '1.0f' };
		float2 motion = float2(0.0f, 0.0f);
		if (query.CommittedStatus() == COMMITTED_TRIANGLE_HIT) {
		RTSurface surface = RTEvaluateSurface(table,
			query.CommittedInstanceID(), query.CommittedPrimitiveIndex(),
			query.CommittedTriangleBarycentrics());
		float3 n = dot(surface.normal, -direction) < 0.0f ?
			-surface.normal : surface.normal;
		float4 clip = float4(
			c0 * surface.position.x + c1 * surface.position.y +
			c2 * surface.position.z + c3, asfloat(gParams[6].w));
		clip = float4(clip.x, clip.y, clip.z,
			c0.y * 0.0f + asfloat(gParams[7].w) * surface.position.y +
			c1.y * 0.0f + c2.y * 0.0f + c3.y * 0.0f);
		clip.w = asfloat(gParams[6].w) * surface.position.x +
			asfloat(gParams[7].w) * surface.position.y +
			asfloat(gParams[8].w) * surface.position.z +
			asfloat(gParams[9].w);
		clip.x = asfloat(gParams[6].x) * surface.position.x +
			asfloat(gParams[7].x) * surface.position.y +
			asfloat(gParams[8].x) * surface.position.z + asfloat(gParams[9].x);
		clip.y = asfloat(gParams[6].y) * surface.position.x +
			asfloat(gParams[7].y) * surface.position.y +
			asfloat(gParams[8].y) * surface.position.z + asfloat(gParams[9].y);
		clip.z = asfloat(gParams[6].z) * surface.position.x +
			asfloat(gParams[7].z) * surface.position.y +
			asfloat(gParams[8].z) * surface.position.z + asfloat(gParams[9].z);
		depth = saturate(clip.z / max(clip.w, 1.0e-6f));
		float2 currentUv = clip.xy / max(clip.w, 1.0e-6f) *
			float2(0.5f, -0.5f) + 0.5f;
		float4 previous = float4(
			asfloat(gParams[10].x) * surface.previousPosition.x +
			asfloat(gParams[11].x) * surface.previousPosition.y +
			asfloat(gParams[12].x) * surface.previousPosition.z + asfloat(gParams[13].x),
			asfloat(gParams[10].y) * surface.previousPosition.x +
			asfloat(gParams[11].y) * surface.previousPosition.y +
			asfloat(gParams[12].y) * surface.previousPosition.z + asfloat(gParams[13].y),
			asfloat(gParams[10].z) * surface.previousPosition.x +
			asfloat(gParams[11].z) * surface.previousPosition.y +
			asfloat(gParams[12].z) * surface.previousPosition.z + asfloat(gParams[13].z),
			asfloat(gParams[10].w) * surface.previousPosition.x +
			asfloat(gParams[11].w) * surface.previousPosition.y +
			asfloat(gParams[12].w) * surface.previousPosition.z + asfloat(gParams[13].w));
		float2 previousUv = previous.xy / max(previous.w, 1.0e-6f) *
			float2(0.5f, -0.5f) + 0.5f;
			motion = previousUv - currentUv;
		normal = float4(n * 0.5f + 0.5f, surface.roughness);
		albedo = float4(surface.baseColor, surface.metalness);
		}
		uint2 pixel = id.xy;
		depthOut[pixel] = depth;
		normalOut[pixel] = normal;
		albedoOut[pixel] = albedo;
		motionOut[pixel] = motion;
}`;

function multiply( a, b ) {

	const out = new Float32Array( 16 );
	for ( let c = 0; c < 4; c ++ ) for ( let r = 0; r < 4; r ++ ) {

		let value = 0;
		for ( let k = 0; k < 4; k ++ ) value += a[ k * 4 + r ] * b[ c * 4 + k ];
		out[ c * 4 + r ] = value;

	}

	return out;

}

function invert( matrix ) {

	const source = Array.from( matrix );
	const m = new Float64Array( 16 ), inv = new Float64Array( 16 );
	for ( let row = 0; row < 4; row ++ ) {

		inv[ row * 4 + row ] = 1;
		for ( let column = 0; column < 4; column ++ )
			m[ row * 4 + column ] = source[ column * 4 + row ];

	}

	for ( let i = 0; i < 4; i ++ ) {

		let pivot = i;
		for ( let row = i + 1; row < 4; row ++ ) if ( Math.abs( m[ row * 4 + i ] ) >
		Math.abs( m[ pivot * 4 + i ] ) ) pivot = row;
		if ( Math.abs( m[ pivot * 4 + i ] ) < 1e-12 ) return new Float32Array( [
			1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );
		if ( pivot !== i ) {

			for ( let k = 0; k < 4; k ++ ) {

				[ m[ i * 4 + k ], m[ pivot * 4 + k ] ] = [ m[ pivot * 4 + k ], m[ i * 4 + k ] ];
				[ inv[ i * 4 + k ], inv[ pivot * 4 + k ] ] =
			[ inv[ pivot * 4 + k ], inv[ i * 4 + k ] ];

			}

		}

		const scale = m[ i * 4 + i ];
		for ( let k = 0; k < 4; k ++ ) {

			m[ i * 4 + k ] /= scale; inv[ i * 4 + k ] /= scale;

		}

		for ( let row = 0; row < 4; row ++ ) if ( row !== i ) {

			const factor = m[ row * 4 + i ];
			for ( let k = 0; k < 4; k ++ ) {

				m[ row * 4 + k ] -= factor * m[ i * 4 + k ];
				inv[ row * 4 + k ] -= factor * inv[ i * 4 + k ];

			}

		}

	}

	const out = new Float32Array( 16 );
	for ( let row = 0; row < 4; row ++ ) for ( let column = 0; column < 4; column ++ )
		out[ column * 4 + row ] = inv[ row * 4 + column ];
	return out;

}

/** On-demand DXR G-buffer pipeline producing depth, normals, roughness, albedo, metalness, and motion. */
export class GBufferPipeline {

	constructor( device, renderer ) {

		this.device = device;
		this.renderer = renderer;
		this.table = new RayTracingSceneTable( device, renderer );
		this.compiled = null;
		this.gBuffer = null;
		this._previousViewProj = null;
		this._jitter = [ 0, 0 ];
		this.active = false;

	}

	/**
		* Compiles the ray-query compute shader and pipeline.
		* @returns {Promise<void>} Promise resolved when ready.
		* @throws {Error} When shader or pipeline creation fails.
		*/
	async compile() {

		if ( this.compiled ) return;
		const reversedZ = isReversedZ( this.renderer );
		const compileVariant = async ( key, opaqueOnly ) => {

			const shader = this.device.createShaderModule( {
				source: SOURCE( opaqueOnly, reversedZ ), stage: 'compute', entryPoint: 'GBufferMain',
				target: 'cs_6_6',
			} );
			await waitShaderDiagnostic( this.device, shader, `GBufferPipeline ${key}` );
			const pipeline = this.device.createComputePipeline( { shader, bindless: true } );
			if ( ! pipeline?.handle ) throw new Error( 'GBufferPipeline pipeline creation failed' );
			return { shader, pipeline };

		};

		const opaque = await compileVariant( 'opaque', true );
		const alphaTest = await compileVariant( 'alpha-test', false );
		await waitNextFrame( this.device );
		this.compiled = { opaque, alphaTest };

	}

	/**
		* Sets projection jitter for the traced sample.
		* @param {number} x - Horizontal offset.
		* @param {number} y - Vertical offset.
		*/
	setJitter( x, y ) {

		this._jitter = [ Number( x ) || 0, Number( y ) || 0 ];

	}


	ensureTargets() {

		const target = this.renderer._frameTarget;
		const width = this.renderer.renderWidth || target?.width || this.renderer.viewport.width;
		const height = this.renderer.renderHeight || target?.height || this.renderer.viewport.height;
		if ( this.gBuffer?.width === width && this.gBuffer?.height === height ) return this.gBuffer;
		if ( this.gBuffer ) {

			for ( const texture of Object.values( this.gBuffer ) ) {

				if ( texture?.handle ) this.renderer._retiredTargets.push( {
					resource: texture, afterFrame: this.renderer.info.render.frame + 2,
				} );

			}

			this.gBuffer = null;

		}

		const create = ( format, label ) => this.device.createTexture( {
			width, height, format, bindless: true,
			usage: TextureUsage.STORAGE | TextureUsage.SAMPLED | TextureUsage.RENDER_ATTACHMENT,
			label: `GBuffer ${label}`,
		} );
		this.gBuffer = {
			width, height,
			depth: create( GpuTextureFormat.R32_FLOAT, 'depth' ),
			normalRoughness: create( GpuTextureFormat.RGBA16_FLOAT, 'normalRoughness' ),
			albedoMetallic: create( GpuTextureFormat.RGBA16_FLOAT, 'albedoMetallic' ),
			motionVectors: create( GpuTextureFormat.RG16_FLOAT, 'motionVectors' ),
		};
		return this.gBuffer;

	}

	_viewProjection( camera ) {

		const projection = remapProjectionToD3D12( camera.projectionMatrix.clone(), isReversedZ( this.renderer ) );
		return multiply( projection.elements, camera.matrixWorldInverse.elements );

	}


	/**
		* Updates camera view-projection, inverse, previous, and world position matrices without running a ray-query G-buffer pass.
		* @param {import('../math.mjs').Camera} camera - Active camera.
		*/
	syncCameraMatrices( camera ) {

		if ( ! camera ) return;
		camera.updateMatrixWorld();
		const viewProj = this._viewProjection( camera );
		const previous = this._lastViewProj || viewProj;
		this._previousViewProj = Float32Array.from( previous );
		this._lastViewProj = Float32Array.from( viewProj );
		this._viewProjectionInverse = invert( viewProj );
		const world = camera.matrixWorld?.elements ||
			[ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ];
		this._cameraPosition = [ world[ 12 ], world[ 13 ], world[ 14 ], 1 ];

	}

	/**
		* Synchronizes the TLAS and ray-tracing scene table without dispatching a primary ray-query G-buffer pass.
		* @param {import('@casimir-gpu/gpu').BinaryCommandEncoder} encoder - Active command encoder.
		* @param {import('@casimir-gpu/three').Scene} scene - Three.js scene.
		* @returns {Record<string, unknown> | null} Acceleration-structure record when available.
		*/
	syncRayTracingScene( encoder, scene ) {

		const acceleration = this.renderer.accelerationStructures.ensure( scene, { encoder } );
		if ( ! acceleration?.tlas ) return null;
		this.table.update( acceleration, encoder );
		this.table.commitHistory();
		return acceleration;

	}

	record( encoder, context ) {

		if ( ! this.compiled ) throw new Error( 'GBufferPipeline is not compiled' );
		const acceleration = this.renderer.accelerationStructures.ensure( context.scene,
			{ encoder } );
		if ( ! acceleration?.tlas ) return null;
		this.table.update( acceleration, encoder );
		const target = this.ensureTargets();
		const camera = context.camera;
		camera.updateMatrixWorld();
		const viewProj = this._viewProjection( camera );
		this._lastViewProj = Float32Array.from( viewProj );
		const previous = this._previousViewProj || viewProj;
		this._viewProjectionInverse = invert( viewProj );
		this._previousViewProj = Float32Array.from( previous );
		const world = camera.matrixWorld?.elements || [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ];
		this._cameraPosition = [ world[ 12 ], world[ 13 ], world[ 14 ], 1 ];
		const constants = new Uint32Array( 64 );
		const f = new Float32Array( constants.buffer );
		constants[ 0 ] = acceleration.srvIndex;
		constants[ 1 ] = this.device.getDescriptorIndex( target.depth, 'uav' );
		constants[ 2 ] = this.device.getDescriptorIndex( target.normalRoughness, 'uav' );
		constants[ 3 ] = this.device.getDescriptorIndex( target.albedoMetallic, 'uav' );
		constants[ 4 ] = this.device.getDescriptorIndex( target.motionVectors, 'uav' );
		constants[ 5 ] = this.table.srvIndex;
		constants[ 6 ] = target.width;
		constants[ 7 ] = target.height;
		const worldElements = camera.matrixWorld?.elements ||
		[ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ];
		const projectionElements = camera.projectionMatrix?.elements ||
		[ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ];
		const unit = ( x, y, z ) => {

			const length = Math.hypot( x, y, z ) || 1;
			return [ x / length, y / length, z / length ];

		};

		const right = unit( worldElements[ 0 ], worldElements[ 1 ], worldElements[ 2 ] );
		const up = unit( worldElements[ 4 ], worldElements[ 5 ], worldElements[ 6 ] );
		const forward = unit( - worldElements[ 8 ], - worldElements[ 9 ], - worldElements[ 10 ] );
		f.set( [ worldElements[ 12 ], worldElements[ 13 ], worldElements[ 14 ],
			1 / Math.max( Math.abs( projectionElements[ 0 ] ), 1e-6 ),
			...forward, 1 / Math.max( Math.abs( projectionElements[ 5 ] ), 1e-6 ),
			...right, 0, ...up, 0 ], 8 );
		f.set( viewProj, 24 );
		f.set( previous, 40 );
		// GBufferMain subtracts this vector from the pixel-centre NDC.  Storing
		// the negative X and positive Y offsets makes the traced sample move by
		// (+jx, +jy) pixels in the same screen-space convention as _drawObject.
		f[ 60 ] = - this._jitter[ 0 ] * 2 / target.width;
		f[ 61 ] = this._jitter[ 1 ] * 2 / target.height;
		const requiresAlphaTest = acceleration.instances.some( ( instance ) =>
			( ( instance.mask ?? 0xff ) & 0x01 ) !== 0 &&
			( ( instance.flags & 1 ) !== 0 || instance.blasRecord?.descriptor?.opaque === false ) );
		const variant = requiresAlphaTest ? this.compiled.alphaTest : this.compiled.opaque;
		encoder.dispatchCompute( {
			pipeline: variant.pipeline,
			workgroups: [ Math.ceil( target.width / 8 ), Math.ceil( target.height / 8 ), 1 ],
			constants,
		} );
		this._lastConstants = constants;
		this._lastQueryVariant = requiresAlphaTest ? 'alpha-test' : 'opaque';
		this._previousViewProj = Float32Array.from( viewProj );
		this.table.commitHistory();
		this.active = true;
		return target;

	}

	/** Marks the G-buffer inactive without releasing its resources. */
	disable() {

		this.active = false;

	}

	/** Destroys pipeline, target textures, and scene-table resources. */
	dispose() {

		if ( this.compiled ) {

			for ( const variant of Object.values( this.compiled ) ) {

				this.device.destroy( variant.pipeline );
				this.device.destroy( variant.shader );

			}

		}

		for ( const texture of Object.values( this.gBuffer || {} ) ) {

			if ( texture?.handle ) this.device.destroy( texture );

		}

		this.compiled = null;
		this.gBuffer = null;
		this.table.dispose();

	}

}
