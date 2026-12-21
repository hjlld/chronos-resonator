/**
 * Decodes all 30 Nano Banana 3 JPG/PNG PBR, emissive, instrument-atlas, and equirectangular
 * assets into raw RGBA8 Uint8Array buffers wrapped in engine-native DataTextures.
 */

export const TEXTURE_MANIFEST = Object.freeze( [
	{ key: 'basaltAlbedo', url: './assets/textures/basalt_albedo.jpg?v=3.0.7', srgb: true },
	{ key: 'basaltNormal', url: './assets/textures/basalt_normal.png?v=3.0.7', srgb: false },
	{ key: 'basaltRoughness', url: './assets/textures/basalt_roughness.png?v=3.0.7', srgb: false },
	{ key: 'basaltMetalness', url: './assets/textures/basalt_metalness.png?v=3.0.7', srgb: false },

	{ key: 'concreteAlbedo', url: './assets/textures/concrete_albedo.jpg?v=3.0.7', srgb: true },
	{ key: 'concreteNormal', url: './assets/textures/concrete_normal.png?v=3.0.7', srgb: false },
	{ key: 'concreteRoughness', url: './assets/textures/concrete_roughness.png?v=3.0.7', srgb: false },

	{ key: 'titaniumAlbedo', url: './assets/textures/titanium_albedo.jpg?v=3.0.7', srgb: true },
	{ key: 'titaniumNormal', url: './assets/textures/titanium_normal.png?v=3.0.7', srgb: false },
	{ key: 'titaniumRoughness', url: './assets/textures/titanium_roughness.png?v=3.0.7', srgb: false },
	{ key: 'titaniumMetalness', url: './assets/textures/titanium_metalness.png?v=3.0.7', srgb: false },

	{ key: 'brassAlbedo', url: './assets/textures/brass_albedo.jpg?v=3.0.7', srgb: true },
	{ key: 'brassNormal', url: './assets/textures/brass_normal.png?v=3.0.7', srgb: false },
	{ key: 'brassRoughness', url: './assets/textures/brass_roughness.png?v=3.0.7', srgb: false },
	{ key: 'brassMetalness', url: './assets/textures/brass_metalness.png?v=3.0.7', srgb: false },

	{ key: 'copperCoilAlbedo', url: './assets/textures/copper_coil_albedo.jpg?v=3.0.7', srgb: true },
	{ key: 'copperCoilNormal', url: './assets/textures/copper_coil_normal.png?v=3.0.7', srgb: false },
	{ key: 'copperCoilRoughness', url: './assets/textures/copper_coil_roughness.png?v=3.0.7', srgb: false },
	{ key: 'copperCoilMetalness', url: './assets/textures/copper_coil_metalness.png?v=3.0.7', srgb: false },

	{ key: 'cryoSteelAlbedo', url: './assets/textures/cryo_steel_albedo.jpg?v=3.0.7', srgb: true },
	{ key: 'cryoSteelNormal', url: './assets/textures/cryo_steel_normal.png?v=3.0.7', srgb: false },
	{ key: 'cryoSteelRoughness', url: './assets/textures/cryo_steel_roughness.png?v=3.0.7', srgb: false },
	{ key: 'cryoSteelMetalness', url: './assets/textures/cryo_steel_metalness.png?v=3.0.7', srgb: false },

	{ key: 'yellowCraneAlbedo', url: './assets/textures/yellow_crane_albedo.jpg?v=3.0.7', srgb: true },
	{ key: 'yellowCraneNormal', url: './assets/textures/yellow_crane_normal.png?v=3.0.7', srgb: false },
	{ key: 'yellowCraneRoughness', url: './assets/textures/yellow_crane_roughness.png?v=3.0.7', srgb: false },
	{ key: 'yellowCraneMetalness', url: './assets/textures/yellow_crane_metalness.png?v=3.0.7', srgb: false },

	{ key: 'telemetryScreens', url: './assets/textures/telemetry_screens.jpg?v=3.0.7', srgb: true, gltfAtlas: true },
	{ key: 'waveguideEmissive', url: './assets/textures/waveguide_emissive.jpg?v=3.0.7', srgb: true },
	{ key: 'foundryEnv', url: './assets/textures/foundry_env_equirect.jpg?v=3.0.7', srgb: true, equirect: true },
] );

/**
 * Pure-math 512² black-body slag field. Roughly three quarters of the area is
 * 1800–3200 K steel (255,98,18) with a near-white pour stream (255,240,175);
 * cooled (30,13,8) Voronoi islands occupy the remaining quarter.
 */
export function generateMoltenSlagTexture( THREE, options = {} ) {

	const size = Number( options.size ?? 512 );
	const bytes = new Uint8Array( size * size * 4 );
	const sites = [];
	let seed = 0x51a751a7;
	const random = () => {

		seed ^= seed << 13;
		seed ^= seed >>> 17;
		seed ^= seed << 5;
		return ( seed >>> 0 ) / 4294967296;

	};
	for ( let i = 0; i < 22; i ++ ) sites.push( [ random(), random(), 0.65 + random() * 0.7 ] );
	const smooth = ( a, b, value ) => {

		const t = Math.max( 0, Math.min( 1, ( value - a ) / ( b - a ) ) );
		return t * t * ( 3 - 2 * t );

	};
	const fbm = ( u, v ) =>
		Math.sin( u * 19.0 + Math.sin( v * 13.0 ) * 2.2 ) * 0.34 +
		Math.sin( v * 31.0 - u * 7.0 ) * 0.22 +
		Math.cos( ( u + v ) * 43.0 ) * 0.12 +
		Math.sin( u * 97.0 + v * 57.0 ) * 0.07;

	for ( let y = 0; y < size; y ++ ) {

		const v = ( y + 0.5 ) / size;
		for ( let x = 0; x < size; x ++ ) {

			const u = ( x + 0.5 ) / size;
			let first = 10, second = 10, cell = 0;
			for ( let i = 0; i < sites.length; i ++ ) {

				let dx = Math.abs( u - sites[ i ][ 0 ] );
				let dy = Math.abs( v - sites[ i ][ 1 ] );
				if ( dx > 0.5 ) dx = 1 - dx;
				if ( dy > 0.5 ) dy = 1 - dy;
				const distance = Math.hypot( dx, dy ) * sites[ i ][ 2 ];
				if ( distance < first ) {

					second = first;
					first = distance;
					cell = i;

				} else if ( distance < second ) second = distance;

			}
			const gap = Math.max( 0, second - first );
			const noise = fbm( u, v );
			const slagBlock = smooth( 0.064 - noise * 0.006, 0.074 - noise * 0.006, gap );
			const channelCenter = 0.5 + 0.115 * Math.sin( v * 12.0 + 0.45 ) +
				0.034 * Math.sin( v * 31.0 );
			const flowChannel = Math.exp( - ( ( u - channelCenter ) ** 2 ) / 0.0021 ) *
				( 0.76 + 0.24 * smooth( -0.3, 0.45, noise ) );
			const pulse = 0.82 + 0.18 * Math.sin( cell * 7.31 + u * 16.0 + v * 13.0 ) +
				0.10 * noise;
			const steelHeat = 0.92 + 0.08 * pulse;
			const white = Math.pow( flowChannel, 0.72 ) * ( 0.84 + 0.16 * smooth( 0.1, 0.65,
				flowChannel ) );
			const hotR = Math.min( 255, 251 * steelHeat + 4 * white );
			const hotG = 98 * steelHeat + 142 * white;
			const hotB = 18 * steelHeat + 157 * white;
			const cool = 0.86 + 0.14 * noise;
			const r = hotR * ( 1 - slagBlock ) + 30 * cool * slagBlock;
			const g = hotG * ( 1 - slagBlock ) + 13 * cool * slagBlock;
			const b = hotB * ( 1 - slagBlock ) + 8 * cool * slagBlock;
			const offset = ( y * size + x ) * 4;
			bytes[ offset ] = Math.round( r );
			bytes[ offset + 1 ] = Math.round( g );
			bytes[ offset + 2 ] = Math.round( b );
			bytes[ offset + 3 ] = 255;

		}

	}

	const texture = new THREE.DataTexture( bytes, size, size, THREE.RGBAFormat );
	texture.name = 'MoltenSlagBlackbody512';
	texture.colorSpace = THREE.SRGBColorSpace ?? 'srgb';
	texture.flipY = options.isWebGL === true;
	texture.wrapS = THREE.RepeatWrapping;
	texture.wrapT = THREE.RepeatWrapping;
	texture.generateMipmaps = true;
	texture.minFilter = THREE.LinearMipmapLinearFilter;
	texture.magFilter = THREE.LinearFilter;
	texture.anisotropy = options.maxAnisotropy ?? 16;
	texture.needsUpdate = true;
	return texture;

}

function loadImageElement( url ) {

	return new Promise( ( resolve, reject ) => {

		const img = new Image();
		img.decoding = 'async';
		img.crossOrigin = 'anonymous';
		img.onload = () => resolve( img );
		img.onerror = () => reject( new Error( `Failed to load texture image: ${url}` ) );
		img.src = url;

	} );

}

function flipRgbaRowsVertically( srcBytes, width, height ) {

	const rowBytes = width * 4;
	const out = new Uint8Array( srcBytes.byteLength );
	for ( let y = 0; y < height; y ++ ) {

		const srcOff = y * rowBytes;
		const dstOff = ( height - 1 - y ) * rowBytes;
		out.set( srcBytes.subarray( srcOff, srcOff + rowBytes ), dstOff );

	}

	return out;

}

const scratchCanvas = typeof document !== 'undefined' ? document.createElement( 'canvas' ) : null;
const scratchCtx = scratchCanvas ? scratchCanvas.getContext( '2d', { willReadFrequently: true } ) : null;

export async function decodeRawTextureSet( onProgress = null ) {

	const decoded = {};
	let completed = 0;

	await Promise.all( TEXTURE_MANIFEST.map( async ( entry ) => {

		const img = await loadImageElement( entry.url );
		const width = Math.max( 1, img.naturalWidth || img.width );
		const height = Math.max( 1, img.naturalHeight || img.height );

		scratchCanvas.width = width;
		scratchCanvas.height = height;
		scratchCtx.clearRect( 0, 0, width, height );
		scratchCtx.drawImage( img, 0, 0, width, height );
		const imageData = scratchCtx.getImageData( 0, 0, width, height );
		const bytes = new Uint8Array( imageData.data.buffer.slice( 0 ) );

		decoded[ entry.key ] = {
			...entry,
			width,
			height,
			bytes,
		};

		completed ++;
		if ( typeof onProgress === 'function' ) {

			onProgress( completed / TEXTURE_MANIFEST.length, entry.key );

		}

	} ) );

	return decoded;

}

export function buildEngineTextures( THREE, rawSet, options = {} ) {

	const isWebGL = options.isWebGL === true;
	const textures = {};

	for ( const [ key, raw ] of Object.entries( rawSet ) ) {

		// For glTF UV-mapped non-periodic UI atlases (telemetry_screens.jpg), glTF stores v=0 at top.
		// BuiltinPipelines.mjs samples (uv.x, 1.0 - uv.y), so pre-flipping rows for D3D12 while using
		// flipY=false in WebGL2 keeps CRT oscilloscope text right-side up in both engines.
		const pixelBytes = ( raw.gltfAtlas && ! isWebGL )
			? flipRgbaRowsVertically( raw.bytes, raw.width, raw.height )
			: raw.bytes;

		const tex = new THREE.DataTexture( pixelBytes, raw.width, raw.height, THREE.RGBAFormat );
		tex.name = key;
		tex.colorSpace = raw.srgb ? ( THREE.SRGBColorSpace ?? 'srgb' ) : ( THREE.LinearSRGBColorSpace ?? 'srgb-linear' );

		if ( raw.equirect ) {

			if ( THREE.EquirectangularReflectionMapping !== undefined ) {

				tex.mapping = THREE.EquirectangularReflectionMapping;

			}

			tex.flipY = isWebGL;
			tex.wrapS = THREE.RepeatWrapping;
			tex.wrapT = THREE.ClampToEdgeWrapping;

		} else if ( raw.gltfAtlas ) {

			tex.flipY = false;
			tex.wrapS = THREE.ClampToEdgeWrapping;
			tex.wrapT = THREE.ClampToEdgeWrapping;

		} else {

			tex.flipY = isWebGL;
			tex.wrapS = THREE.RepeatWrapping;
			tex.wrapT = THREE.RepeatWrapping;

		}

		if ( raw.equirect ) {

			tex.generateMipmaps = isWebGL;
			tex.minFilter = isWebGL ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;

		} else {

			tex.generateMipmaps = true;
			tex.minFilter = THREE.LinearMipmapLinearFilter;

		}

		tex.magFilter = THREE.LinearFilter;
		tex.anisotropy = options.maxAnisotropy ?? 16;

		tex.needsUpdate = true;
		textures[ key ] = tex;

	}

	textures.moltenSlag = generateMoltenSlagTexture( THREE, options );
	return textures;

}
