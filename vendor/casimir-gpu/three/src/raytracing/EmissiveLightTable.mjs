import { BufferUsage } from '@casimir-gpu/gpu';

const RECORD_FLOATS = 16; // 4 x float4 (64 bytes) per header/triangle slot
const PI = Math.PI;
const HASH_FLOAT = new Float32Array( 1 );
const HASH_WORD = new Uint32Array( HASH_FLOAT.buffer );

function mixHash( hash, value ) {

	HASH_FLOAT[ 0 ] = Number( value ) || 0;
	hash ^= HASH_WORD[ 0 ];
	return Math.imul( hash, 16777619 ) >>> 0;

}

function primaryMaterial( object ) {

	if ( Array.isArray( object?.material ) ) return object.material[ 0 ] || null;
	return object?.material || null;

}

function emissiveRadianceOf( material, out ) {

	if ( ! material || material.visible === false || material.emissiveMap ) return false;
	const emissive = material.emissive;
	if ( ! emissive ) return false;
	const intensity = Number( material.emissiveIntensity ?? 1 );
	if ( ! Number.isFinite( intensity ) || intensity <= 0 ) return false;
	const r = Math.max( 0, Number( emissive.r ) || 0 ) * intensity;
	const g = Math.max( 0, Number( emissive.g ) || 0 ) * intensity;
	const b = Math.max( 0, Number( emissive.b ) || 0 ) * intensity;
	const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
	if ( lum <= 1e-6 ) return false;
	out[ 0 ] = r;
	out[ 1 ] = g;
	out[ 2 ] = b;
	out[ 3 ] = lum;
	return true;

}

function transformPoint( elements, x, y, z, out, offset ) {

	out[ offset ] = elements[ 0 ] * x + elements[ 4 ] * y + elements[ 8 ] * z + elements[ 12 ];
	out[ offset + 1 ] = elements[ 1 ] * x + elements[ 5 ] * y + elements[ 9 ] * z + elements[ 13 ];
	out[ offset + 2 ] = elements[ 2 ] * x + elements[ 6 ] * y + elements[ 10 ] * z + elements[ 14 ];

}

function multiplyMatrices( parent, local, start, out ) {

	for ( let c = 0; c < 4; c ++ ) {

		for ( let r = 0; r < 4; r ++ ) {

			let value = 0;
			for ( let k = 0; k < 4; k ++ ) {

				value += parent[ k * 4 + r ] * local[ start + c * 4 + k ];

			}

			out[ c * 4 + r ] = value;

		}

	}

	return out;

}

/**
 * Builds a Vose/Walker alias table over positive weights in O(N) time.
 * @param {ArrayLike<number>} weights - Positive per-entry flux weights.
 * @returns {{ prob: Float32Array, alias: Uint32Array, totalWeight: number }} Alias table arrays and sum of weights.
 */
export function buildWalkerAliasTable( weights ) {

	const count = weights?.length || 0;
	const prob = new Float32Array( count );
	const alias = new Uint32Array( count );
	if ( count === 0 ) return { prob, alias, totalWeight: 0 };

	let totalWeight = 0;
	for ( let i = 0; i < count; i ++ ) {

		const w = Number( weights[ i ] );
		totalWeight += Number.isFinite( w ) && w > 0 ? w : 0;

	}

	if ( totalWeight <= 0 ) {

		prob.fill( 1 );
		for ( let i = 0; i < count; i ++ ) alias[ i ] = i;
		return { prob, alias, totalWeight: 0 };

	}

	const scaled = new Float64Array( count );
	const small = [];
	const large = [];
	const scale = count / totalWeight;
	for ( let i = 0; i < count; i ++ ) {

		const w = Number( weights[ i ] );
		const q = ( Number.isFinite( w ) && w > 0 ? w : 0 ) * scale;
		scaled[ i ] = q;
		if ( q < 1 ) small.push( i );
		else large.push( i );

	}

	while ( small.length > 0 && large.length > 0 ) {

		const s = small.pop();
		const l = large.pop();
		prob[ s ] = scaled[ s ];
		alias[ s ] = l;
		scaled[ l ] = ( scaled[ l ] + scaled[ s ] ) - 1;
		if ( scaled[ l ] < 1 ) small.push( l );
		else large.push( l );

	}

	while ( large.length > 0 ) {

		const l = large.pop();
		prob[ l ] = 1;
		alias[ l ] = l;

	}

	while ( small.length > 0 ) {

		const s = small.pop();
		prob[ s ] = 1;
		alias[ s ] = s;

	}

	return { prob, alias, totalWeight };

}

/**
 * Atomic GPU-resident Walker alias table of world-space emissive triangles for O(1) NEE light sampling.
 * Consumed by PathTracingPass or any custom HLSL shader via its single self-describing bindless SRV index.
 */
export class EmissiveLightTable {

	/**
	 * Creates an emissive triangle alias table.
	 * @param {import('@casimir-gpu/gpu').NativeGpuDevice} device - Native GPU device.
	 * @param {import('@casimir-gpu/three').EmissiveLightTableOptions} [options] - Triangle cap and flux threshold options.
	 */
	constructor( device, options = {} ) {

		if ( ! device ) throw new TypeError( 'EmissiveLightTable requires a NativeGpuDevice' );
		this.device = device;
		this.maxTriangles = Math.max( 1, Math.trunc( Number( options.maxTriangles ?? 65536 ) ) );
		this.minTriangleArea = Math.max( 1e-10, Number( options.minTriangleArea ?? 1e-7 ) );
		this.buffer = null;
		this.srvIndex = 0;
		this.triangleCount = 0;
		this.totalFlux = 0;
		this.signature = 0;
		this._capacityRecords = 0;
		this._instanceMatrix = new Float32Array( 16 );
		this._disposed = false;

	}

	/**
	 * Scans visible emissive meshes in a scene, builds a flux-weighted Walker alias table,
	 * and uploads it when geometry, transforms, or emissive parameters change.
	 * @param {import('@casimir-gpu/three').Scene | import('@casimir-gpu/three').Object3D} scene - Scene hierarchy to scan.
	 * @returns {import('@casimir-gpu/three').EmissiveLightTableSnapshot} Active GPU buffer, SRV index, count, and total flux.
	 */
	sync( scene ) {

		if ( this._disposed ) throw new Error( 'EmissiveLightTable is disposed' );
		if ( ! scene?.traverseVisible ) {

			return this._emptySnapshot();

		}

		const emitters = [];
		const rad = new Float32Array( 4 );
		let sig = 2166136261;

		scene.traverseVisible( ( object ) => {

			if ( object.isMesh !== true || object.isMeshletMesh === true ) return;
			const material = primaryMaterial( object );
			if ( ! emissiveRadianceOf( material, rad ) ) return;
			const geometry = object.geometry;
			const position = geometry?.getAttribute?.( 'position' );
			if ( ! position?.array || ! position.count ) return;
			const index = geometry.getIndex?.() || null;
			const triCount = index ? Math.floor( index.count / 3 ) : Math.floor( position.count / 3 );
			if ( triCount <= 0 ) return;

			const instanceCount = object.isInstancedMesh
				? Math.max( 0, Math.trunc( Number( object.count ) || 0 ) )
				: 1;
			if ( instanceCount <= 0 ) return;

			const worldElements = object.matrixWorld?.elements;
			if ( ! worldElements || worldElements.length < 16 ) return;

			sig = mixHash( sig, triCount );
			sig = mixHash( sig, instanceCount );
			sig = mixHash( sig, position.version || 0 );
			sig = mixHash( sig, index?.version || 0 );
			sig = mixHash( sig, rad[ 0 ] );
			sig = mixHash( sig, rad[ 1 ] );
			sig = mixHash( sig, rad[ 2 ] );
			for ( let i = 0; i < 16; i ++ ) sig = mixHash( sig, worldElements[ i ] );
			if ( object.isInstancedMesh && object.instanceMatrix?.array ) {

				sig = mixHash( sig, object.instanceMatrix.version || 0 );
				const arr = object.instanceMatrix.array;
				const limit = Math.min( arr.length, instanceCount * 16 );
				for ( let i = 0; i < limit; i ++ ) sig = mixHash( sig, arr[ i ] );

			}

			emitters.push( {
				object,
				position,
				index,
				triCount,
				instanceCount,
				r: rad[ 0 ],
				g: rad[ 1 ],
				b: rad[ 2 ],
				lum: rad[ 3 ],
			} );

		} );

		if ( emitters.length === 0 ) {

			this.triangleCount = 0;
			this.totalFlux = 0;
			this.signature = 0;
			this.srvIndex = 0;
			return this._emptySnapshot();

		}

		if ( sig === this.signature && this.buffer?.handle && this.srvIndex > 0 ) {

			return {
				buffer: this.buffer,
				srvIndex: this.srvIndex,
				triangleCount: this.triangleCount,
				totalFlux: this.totalFlux,
				signature: this.signature,
			};

		}

		const v0s = [];
		const e1s = [];
		const e2s = [];
		const areas = [];
		const fluxes = [];
		const colors = [];
		const p0 = new Float32Array( 3 );
		const p1 = new Float32Array( 3 );
		const p2 = new Float32Array( 3 );

		let collected = 0;
		for ( const emitter of emitters ) {

			if ( collected >= this.maxTriangles ) break;
			const posArray = emitter.position.array;
			const posStride = emitter.position.itemSize || 3;
			const idxArray = emitter.index?.array || null;
			const parentElements = emitter.object.matrixWorld.elements;
			const instanceArray = emitter.object.isInstancedMesh ? emitter.object.instanceMatrix?.array : null;

			for ( let inst = 0; inst < emitter.instanceCount && collected < this.maxTriangles; inst ++ ) {

				const world = instanceArray
					? multiplyMatrices( parentElements, instanceArray, inst * 16, this._instanceMatrix )
					: parentElements;

				for ( let t = 0; t < emitter.triCount && collected < this.maxTriangles; t ++ ) {

					const i0 = idxArray ? idxArray[ t * 3 ] : t * 3;
					const i1 = idxArray ? idxArray[ t * 3 + 1 ] : t * 3 + 1;
					const i2 = idxArray ? idxArray[ t * 3 + 2 ] : t * 3 + 2;

					transformPoint( world, posArray[ i0 * posStride ], posArray[ i0 * posStride + 1 ], posArray[ i0 * posStride + 2 ], p0, 0 );
					transformPoint( world, posArray[ i1 * posStride ], posArray[ i1 * posStride + 1 ], posArray[ i1 * posStride + 2 ], p1, 0 );
					transformPoint( world, posArray[ i2 * posStride ], posArray[ i2 * posStride + 1 ], posArray[ i2 * posStride + 2 ], p2, 0 );

					const e1x = p1[ 0 ] - p0[ 0 ];
					const e1y = p1[ 1 ] - p0[ 1 ];
					const e1z = p1[ 2 ] - p0[ 2 ];
					const e2x = p2[ 0 ] - p0[ 0 ];
					const e2y = p2[ 1 ] - p0[ 1 ];
					const e2z = p2[ 2 ] - p0[ 2 ];

					const cx = e1y * e2z - e1z * e2y;
					const cy = e1z * e2x - e1x * e2z;
					const cz = e1x * e2y - e1y * e2x;
					const area = 0.5 * Math.hypot( cx, cy, cz );
					if ( ! Number.isFinite( area ) || area < this.minTriangleArea ) continue;

					const flux = area * emitter.lum * PI;
					v0s.push( p0[ 0 ], p0[ 1 ], p0[ 2 ] );
					e1s.push( e1x, e1y, e1z );
					e2s.push( e2x, e2y, e2z );
					areas.push( area );
					fluxes.push( flux );
					colors.push( emitter.r, emitter.g, emitter.b );
					collected ++;

				}

			}

		}

		if ( collected === 0 ) {

			this.triangleCount = 0;
			this.totalFlux = 0;
			this.signature = sig;
			this.srvIndex = 0;
			return this._emptySnapshot();

		}

		const { prob, alias, totalWeight } = buildWalkerAliasTable( fluxes );
		const totalRecords = collected + 1; // Slot 0 = self-describing header
		const packedFloats = new Float32Array( totalRecords * RECORD_FLOATS );
		const packedUints = new Uint32Array( packedFloats.buffer );

		// Header record (slot 0): x = triangleCount (uint), y = totalFlux (float)
		packedUints[ 0 ] = collected >>> 0;
		packedFloats[ 1 ] = totalWeight;

		for ( let i = 0; i < collected; i ++ ) {

			const base = ( i + 1 ) * RECORD_FLOATS;
			packedFloats[ base + 0 ] = v0s[ i * 3 + 0 ];
			packedFloats[ base + 1 ] = v0s[ i * 3 + 1 ];
			packedFloats[ base + 2 ] = v0s[ i * 3 + 2 ];
			packedFloats[ base + 3 ] = fluxes[ i ];

			packedFloats[ base + 4 ] = e1s[ i * 3 + 0 ];
			packedFloats[ base + 5 ] = e1s[ i * 3 + 1 ];
			packedFloats[ base + 6 ] = e1s[ i * 3 + 2 ];
			packedFloats[ base + 7 ] = prob[ i ];

			packedFloats[ base + 8 ] = e2s[ i * 3 + 0 ];
			packedFloats[ base + 9 ] = e2s[ i * 3 + 1 ];
			packedFloats[ base + 10 ] = e2s[ i * 3 + 2 ];
			packedUints[ base + 11 ] = alias[ i ] >>> 0;

			packedFloats[ base + 12 ] = colors[ i * 3 + 0 ];
			packedFloats[ base + 13 ] = colors[ i * 3 + 1 ];
			packedFloats[ base + 14 ] = colors[ i * 3 + 2 ];
			packedFloats[ base + 15 ] = areas[ i ];

		}

		this._ensureBuffer( totalRecords );
		if ( ! this.device.writeBuffer( this.buffer, 0, packedFloats ) ) {

			throw new Error( 'EmissiveLightTable upload failed' );

		}

		this.triangleCount = collected;
		this.totalFlux = totalWeight;
		this.signature = sig;
		this.srvIndex = this.device.getDescriptorIndex( this.buffer, 'srv' );
		return {
			buffer: this.buffer,
			srvIndex: this.srvIndex,
			triangleCount: this.triangleCount,
			totalFlux: this.totalFlux,
			signature: this.signature,
		};

	}

	_ensureBuffer( requiredRecords ) {

		if ( this.buffer?.handle && this._capacityRecords >= requiredRecords ) return;
		let capacity = Math.max( 64, this._capacityRecords || 0 );
		while ( capacity < requiredRecords ) capacity *= 2;
		if ( this.buffer?.handle ) this.device.destroy( this.buffer );
		this.buffer = this.device.createBuffer( {
			sizeBytes: capacity * RECORD_FLOATS * 4,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST,
			structureStride: 16,
			bindless: true,
			label: 'EmissiveLightTable',
		} );
		if ( ! this.buffer?.handle ) throw new Error( 'EmissiveLightTable buffer allocation failed' );
		this._capacityRecords = capacity;

	}

	_emptySnapshot() {

		return {
			buffer: this.buffer,
			srvIndex: 0,
			triangleCount: 0,
			totalFlux: 0,
			signature: this.signature,
		};

	}

	/**
	 * Destroys the GPU buffer backing the emissive alias table.
	 * @returns {void}
	 */
	dispose() {

		if ( this._disposed ) return;
		this._disposed = true;
		if ( this.buffer?.handle ) this.device.destroy( this.buffer );
		this.buffer = null;
		this.srvIndex = 0;
		this.triangleCount = 0;
		this.totalFlux = 0;
		this.signature = 0;
		this._capacityRecords = 0;

	}

}
