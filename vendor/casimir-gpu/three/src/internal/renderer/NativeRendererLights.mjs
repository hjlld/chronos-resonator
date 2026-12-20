import { BufferUsage } from '@casimir-gpu/gpu';
import { Vector3 } from '../../math.mjs';

export function createLights( renderer, scene ) {

	const lights = []; let ambient = [ 0.06, 0.06, 0.06 ];
	scene.traverseVisible( ( object ) => {

		if ( object.isLight !== true || lights.length >= 128 ) return;
		if ( object.isAmbientLight ) {

			ambient = [ object.color.r * object.intensity, object.color.g * object.intensity,
				object.color.b * object.intensity ];
			return;

		}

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
	if ( ! renderer._lightsBuffer ) {

		renderer._lightsBuffer = renderer.device.createBuffer( { sizeBytes: data.byteLength,
			usage: BufferUsage.STORAGE | BufferUsage.COPY_DST, structureStride: 64,
			bindless: true, label: 'Scene lights' } );

	}

	if ( ! renderer.device.writeBuffer( renderer._lightsBuffer, 0, data ) ) {

		throw new Error( 'Scene light upload failed' );

	}

	return { count: lights.length, srvIndex: renderer.device.getDescriptorIndex(
		renderer._lightsBuffer, 'srv' ), ambient };

}
