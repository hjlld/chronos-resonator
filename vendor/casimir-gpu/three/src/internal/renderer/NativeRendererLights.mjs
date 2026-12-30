import { BufferUsage } from '@casimir-gpu/gpu';
import { Vector3 } from '../../math.mjs';

export function createLights( renderer, scene ) {

	const lights = [];
	let hasAmbient = false;
	const ambient = [ 0, 0, 0 ];
	let hasHemisphere = false;
	const hemiSky = [ 0, 0, 0 ];
	const hemiGround = [ 0, 0, 0 ];
	const hemiUp = [ 0, 0, 0 ];
	scene.traverseVisible( ( object ) => {

		if ( object.isLight !== true ) return;
		if ( object.isAmbientLight ) {

			const i = Number( object.intensity ?? 1 );
			hasAmbient = true;
			ambient[ 0 ] += ( object.color?.r ?? 1 ) * i;
			ambient[ 1 ] += ( object.color?.g ?? 1 ) * i;
			ambient[ 2 ] += ( object.color?.b ?? 1 ) * i;
			return;

		}

		if ( object.isHemisphereLight ) {

			const i = Math.max( 0, Number( object.intensity ?? 1 ) );
			if ( i > 0 ) {

				hasHemisphere = true;
				hemiSky[ 0 ] += ( object.color?.r ?? 1 ) * i;
				hemiSky[ 1 ] += ( object.color?.g ?? 1 ) * i;
				hemiSky[ 2 ] += ( object.color?.b ?? 1 ) * i;
				hemiGround[ 0 ] += ( object.groundColor?.r ?? 0 ) * i;
				hemiGround[ 1 ] += ( object.groundColor?.g ?? 0 ) * i;
				hemiGround[ 2 ] += ( object.groundColor?.b ?? 0 ) * i;
				object.updateWorldMatrix?.( true, false );
				const pos = object.getWorldPosition?.( new Vector3() ) ?? object.position ?? new Vector3( 0, 1, 0 );
				const len = Math.hypot( pos.x, pos.y, pos.z );
				const ux = len > 1e-6 ? pos.x / len : 0;
				const uy = len > 1e-6 ? pos.y / len : 1;
				const uz = len > 1e-6 ? pos.z / len : 0;
				hemiUp[ 0 ] += ux * i;
				hemiUp[ 1 ] += uy * i;
				hemiUp[ 2 ] += uz * i;

			}

			return;

		}

		if ( lights.length >= 128 ) return;
		const color = object.color ?? { r: 1, g: 1, b: 1 }, intensity = Number( object.intensity ?? 1 );
		if ( object.isDirectionalLight ) {

			object.target?.updateWorldMatrix?.( true, false ); object.updateWorldMatrix?.( true, false );
			const target = object.target?.getWorldPosition?.( new Vector3() ) ?? new Vector3();
			const origin = object.getWorldPosition?.( new Vector3() ) ?? new Vector3();
			const dx = origin.x - target.x, dy = origin.y - target.y, dz = origin.z - target.z;
			const len = Math.hypot( dx, dy, dz ) || 1;
			lights.push( { type: 0, dir: [ dx / len, dy / len, dz / len ], intensity,
				color: [ color.r, color.g, color.b ] } );

		} else if ( object.isPointLight || object.isSpotLight ) {

			const p = object.getWorldPosition ? object.getWorldPosition( new Vector3() ) : object.position;
			let direction = [ 0, - 1, 0 ];
			if ( object.isSpotLight ) {

				object.target?.updateWorldMatrix?.( true, false );
				const target = object.target?.getWorldPosition?.( new Vector3() ) ?? new Vector3();
				const dx = target.x - p.x, dy = target.y - p.y, dz = target.z - p.z;
				const len = Math.hypot( dx, dy, dz ) || 1;
				direction = [ dx / len, dy / len, dz / len ];

			}

			lights.push( { type: object.isSpotLight ? 2 : 1, position: [ p.x, p.y, p.z ],
				range: Number( object.distance ) || 0, intensity, color: [ color.r, color.g, color.b ],
				direction, cone: [ Math.cos( object.angle ?? 1 ),
					Math.cos( ( object.angle ?? 1 ) * ( 1 - ( object.penumbra ?? 0 ) ) ) ] } );

		}

	} );
	if ( ! hasAmbient ) {

		ambient[ 0 ] = 0.06; ambient[ 1 ] = 0.06; ambient[ 2 ] = 0.06;

	}

	if ( ! renderer._lightsData || renderer._lightsData.length < 16 * 129 ) {

		renderer._lightsData = new Float32Array( 16 * 129 );

	}

	const data = renderer._lightsData;
	lights.forEach( ( light, i ) => {

		const o = i * 16;
		if ( light.type === 0 ) {

			data.set( [ 0, 0, 0, 0, ...light.dir, light.intensity, ...light.color, 0, 1, 1, 1 ], o );

		} else {

			data.set( [ ...light.position, light.range ], o );
			data.set( [ ...light.direction, light.intensity ], o + 4 );
			data.set( [ ...light.color, light.type ], o + 8 );
			data.set( [ ...light.cone, 0, 0 ], o + 12 );

		}

	} );
	const hemiOffset = 128 * 16;
	if ( hasHemisphere ) {

		const upLen = Math.hypot( hemiUp[ 0 ], hemiUp[ 1 ], hemiUp[ 2 ] );
		const ux = upLen > 1e-6 ? hemiUp[ 0 ] / upLen : 0;
		const uy = upLen > 1e-6 ? hemiUp[ 1 ] / upLen : 1;
		const uz = upLen > 1e-6 ? hemiUp[ 2 ] / upLen : 0;
		data.set( [
			hemiGround[ 0 ], hemiGround[ 1 ], hemiGround[ 2 ], 1,
			ux, uy, uz, 1,
			hemiSky[ 0 ], hemiSky[ 1 ], hemiSky[ 2 ], 3,
			0, 0, 0, 0,
		], hemiOffset );

	} else {

		data.fill( 0, hemiOffset, hemiOffset + 16 );

	}

	if ( renderer._lightsBuffer && renderer._lightsBuffer.sizeBytes < data.byteLength ) {

		renderer.device.destroy( renderer._lightsBuffer );
		renderer._lightsBuffer = null;

	}

	if ( ! renderer._lightsBuffer ) {

		renderer._lightsBuffer = renderer.device.createBuffer( { sizeBytes: data.byteLength,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, structureStride: 64,
			bindless: true, label: 'Scene lights' } );

	}

	if ( ! renderer.device.writeBuffer( renderer._lightsBuffer, 0, data ) ) {

		throw new Error( 'Scene light upload failed' );

	}

	return { count: lights.length, srvIndex: renderer.device.getDescriptorIndex(
		renderer._lightsBuffer, 'srv' ), ambient, hasHemisphere,
	hemisphere: hasHemisphere ? { sky: hemiSky, ground: hemiGround, up: hemiUp } : null };

}
