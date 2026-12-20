/**
 * Decodes all 30 Nano Banana 3 JPG/PNG PBR, emissive, instrument-atlas, and equirectangular
 * assets into raw RGBA8 Uint8Array buffers wrapped in engine-native DataTextures.
 */

export const TEXTURE_MANIFEST = Object.freeze( [
	{ key: 'basaltAlbedo', url: './assets/textures/basalt_albedo.jpg?v=2.6.0', srgb: true },
	{ key: 'basaltNormal', url: './assets/textures/basalt_normal.png?v=2.6.0', srgb: false },
	{ key: 'basaltRoughness', url: './assets/textures/basalt_roughness.png?v=2.6.0', srgb: false },
	{ key: 'basaltMetalness', url: './assets/textures/basalt_metalness.png?v=2.6.0', srgb: false },

	{ key: 'concreteAlbedo', url: './assets/textures/concrete_albedo.jpg?v=2.6.0', srgb: true },
	{ key: 'concreteNormal', url: './assets/textures/concrete_normal.png?v=2.6.0', srgb: false },
	{ key: 'concreteRoughness', url: './assets/textures/concrete_roughness.png?v=2.6.0', srgb: false },

	{ key: 'titaniumAlbedo', url: './assets/textures/titanium_albedo.jpg?v=2.6.0', srgb: true },
	{ key: 'titaniumNormal', url: './assets/textures/titanium_normal.png?v=2.6.0', srgb: false },
	{ key: 'titaniumRoughness', url: './assets/textures/titanium_roughness.png?v=2.6.0', srgb: false },
	{ key: 'titaniumMetalness', url: './assets/textures/titanium_metalness.png?v=2.6.0', srgb: false },

	{ key: 'brassAlbedo', url: './assets/textures/brass_albedo.jpg?v=2.6.0', srgb: true },
	{ key: 'brassNormal', url: './assets/textures/brass_normal.png?v=2.6.0', srgb: false },
	{ key: 'brassRoughness', url: './assets/textures/brass_roughness.png?v=2.6.0', srgb: false },
	{ key: 'brassMetalness', url: './assets/textures/brass_metalness.png?v=2.6.0', srgb: false },

	{ key: 'copperCoilAlbedo', url: './assets/textures/copper_coil_albedo.jpg?v=2.6.0', srgb: true },
	{ key: 'copperCoilNormal', url: './assets/textures/copper_coil_normal.png?v=2.6.0', srgb: false },
	{ key: 'copperCoilRoughness', url: './assets/textures/copper_coil_roughness.png?v=2.6.0', srgb: false },
	{ key: 'copperCoilMetalness', url: './assets/textures/copper_coil_metalness.png?v=2.6.0', srgb: false },

	{ key: 'cryoSteelAlbedo', url: './assets/textures/cryo_steel_albedo.jpg?v=2.6.0', srgb: true },
	{ key: 'cryoSteelNormal', url: './assets/textures/cryo_steel_normal.png?v=2.6.0', srgb: false },
	{ key: 'cryoSteelRoughness', url: './assets/textures/cryo_steel_roughness.png?v=2.6.0', srgb: false },
	{ key: 'cryoSteelMetalness', url: './assets/textures/cryo_steel_metalness.png?v=2.6.0', srgb: false },

	{ key: 'yellowCraneAlbedo', url: './assets/textures/yellow_crane_albedo.jpg?v=2.6.0', srgb: true },
	{ key: 'yellowCraneNormal', url: './assets/textures/yellow_crane_normal.png?v=2.6.0', srgb: false },
	{ key: 'yellowCraneRoughness', url: './assets/textures/yellow_crane_roughness.png?v=2.6.0', srgb: false },
	{ key: 'yellowCraneMetalness', url: './assets/textures/yellow_crane_metalness.png?v=2.6.0', srgb: false },

	{ key: 'telemetryScreens', url: './assets/textures/telemetry_screens.jpg?v=2.6.0', srgb: true, gltfAtlas: true },
	{ key: 'waveguideEmissive', url: './assets/textures/waveguide_emissive.jpg?v=2.6.0', srgb: true },
	{ key: 'foundryEnv', url: './assets/textures/foundry_env_equirect.jpg?v=2.6.0', srgb: true, equirect: true },
] );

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

	return textures;

}
