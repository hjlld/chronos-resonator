import { MeshStandardMaterial } from '@casimir-gpu/three';
import { GltfParser, cloneTransform } from './gltf-parser.mjs';
import {
	bytesOf, decompressMeshoptBufferViews, parseGltf, resolveBuffer,
} from './gltf-utils.mjs';

function triangleCount( geometry ) {

	const position = geometry.attributes?.position;
	if ( ! position ) return 0;
	const indices = geometry.index;
	if ( indices ) return Math.floor( ( indices.count ?? indices.array?.length ?? 0 ) / 3 );
	const drawCount = geometry.drawRange?.count;
	return Math.floor( Number.isFinite( drawCount ) ? drawCount / 3 : position.count / 3 );

}

function convertToMeshlet( object, MeshletAsset, MeshletMesh ) {

	const asset = MeshletAsset.fromGeometry( object.geometry );
	const material = Array.isArray( object.material )
		? object.material[ 0 ] || new MeshStandardMaterial() : object.material;
	const replacement = new MeshletMesh( asset, material );
	cloneTransform( replacement, object );
	replacement.userData = { ...object.userData, convertedToMeshlet: true };
	replacement.layers.mask = object.layers?.mask ?? 1;
	replacement.renderOrder = object.renderOrder;
	replacement.frustumCulled = object.frustumCulled;
	const parent = object.parent;
	if ( parent ) {

		const index = parent.children.indexOf( object );
		if ( index >= 0 ) parent.children[ index ] = replacement;
		replacement.parent = parent;
		object.parent = null;

	}

	for ( const child of object.children.slice() ) replacement.add( child );
	return replacement;

}

/** Asynchronous loader for binary glTF, JSON glTF, external buffers, and optional meshlet conversion. */
export class GLTFLoader {

	/**
		* Creates a loader.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/loaders/GLTFLoader').GLTFLoader>[0]} [optionsOrManager] - Loader options or a Three.js LoadingManager.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/loaders/GLTFLoader').GLTFLoader>[0]} [maybeOptions] - Optional loader options when the first argument is a LoadingManager.
		*/
	constructor( optionsOrManager = {}, maybeOptions = {} ) {

		const isManager = optionsOrManager !== null && typeof optionsOrManager === 'object' &&
			( optionsOrManager.isLoadingManager === true || typeof optionsOrManager.itemStart === 'function' );
		this.manager = isManager ? optionsOrManager : ( optionsOrManager?.manager || null );
		const options = isManager ? ( maybeOptions || {} ) : ( optionsOrManager || {} );
		this.options = {
			useMeshlets: options.useMeshlets === true,
			meshletThreshold: Math.max( 0, Number( options.meshletThreshold ) || 0 ),
			...options,
		};
		this.device = options.device || null;
		this.ktx2Loader = options.ktx2Loader || null;
		this.meshoptDecoder = options.meshoptDecoder || null;
		this.plugins = [];
		this.isGLTFLoader = true;

	}

	/**
		* Registers a pluggable Meshopt decoder for EXT_meshopt_compression without bundling WASM.
		* @param {Record<string, any>} decoder - MeshoptDecoder compatible object (`decodeGltfBuffer`).
		* @returns {this} This loader.
		*/
	setMeshoptDecoder( decoder ) {

		this.meshoptDecoder = decoder || null;
		this.options.meshoptDecoder = this.meshoptDecoder;
		return this;

	}

	/**
		* Registers an extension plugin callback invoked with the parsed glTF result.
		* @param {(result: Record<string, any>, json: Record<string, any>) => void} plugin - Plugin callback.
		* @returns {this} This loader.
		*/
	register( plugin ) {

		if ( typeof plugin === 'function' ) this.plugins.push( plugin );
		return this;

	}

	/**
		* Sets the native device used for texture decoding.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/GLTFLoader').GLTFLoader["setDevice"]>[0]} device - Native graphics device.
		* @returns {this} This loader.
		*/
	setDevice( device ) {

		this.device = device;
		this.options.device = device;
		return this;

	}

	/**
		* Sets the KTX2 texture loader.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/GLTFLoader').GLTFLoader["setKTX2Loader"]>[0]} loader - Configured KTX2 loader.
		* @returns {this} This loader.
		*/
	setKTX2Loader( loader ) {

		this.ktx2Loader = loader;
		this.options.ktx2Loader = loader;
		return this;

	}

	/**
		* Configures automatic meshlet conversion.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/GLTFLoader').GLTFLoader["setMeshletOptions"]>[0]} [options] - Use flag and triangle-count threshold.
		* @returns {this} This loader.
		*/
	setMeshletOptions( options = {} ) {

		if ( options.useMeshlets !== undefined ) this.options.useMeshlets = options.useMeshlets === true;
		if ( options.meshletThreshold !== undefined ) {

			this.options.meshletThreshold = Math.max( 0, Number( options.meshletThreshold ) || 0 );

		}

		return this;

	}

	/**
		* Fetches and parses a glTF resource.
		* @param {string} url - GLB, JSON, or glTF file URL.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/loaders/GLTFLoader').GLTFLoader["loadAsync"]>} Parsed scenes, nodes, materials, and metadata.
		* @throws {Error} When fetch is unavailable, the request fails, or parsing fails.
		*/
	async loadAsync( url ) {

		if ( typeof fetch !== 'function' ) throw new Error( 'GLTFLoader.loadAsync requires fetch' );
		const response = await fetch( url );
		if ( ! response.ok ) throw new Error( `glTF fetch failed (${response.status}): ${url}` );
		const bytes = new Uint8Array( await response.arrayBuffer() );
		const resolved = typeof globalThis.location?.href === 'string'
			? new URL( url, globalThis.location.href ).href : url;
		return this.parseAsync( bytes, new URL( '.', resolved ).href );

	}

	/**
		* Parses inline JSON, GLB bytes, or UTF-8 glTF data.
		* @param {Parameters<import('@casimir-gpu/three/addons/loaders/GLTFLoader').GLTFLoader["parseAsync"]>[0]} input - Document or encoded glTF.
		* @param {string} [path=''] - Base path for external resources.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/loaders/GLTFLoader').GLTFLoader["parseAsync"]>} Parsed scenes, nodes, materials, and metadata.
		*/
	async parseAsync( input, path = '' ) {

		let parsed;
		if ( input && typeof input === 'object' && ! ArrayBuffer.isView( input ) && ! ( input instanceof ArrayBuffer ) ) {

			parsed = { json: input, binary: null };

		} else {

			parsed = parseGltf( bytesOf( input ) );

		}

		const baseUrl = /^[a-z][a-z0-9+.-]*:/i.test( path )
			? path : this.options.baseUrl || path || null;
		const buffers = [];
		for ( let index = 0; index < ( parsed.json.buffers?.length || 0 ); index ++ ) {

			const bufDef = parsed.json.buffers[ index ];
			if ( bufDef?.extensions?.EXT_meshopt_compression?.fallback === true && bufDef.uri === undefined && ! parsed.binary ) {

				buffers.push( new Uint8Array( bufDef.byteLength || 0 ) );

			} else {

				buffers.push( await resolveBuffer( parsed.json, index, baseUrl, parsed.binary ) );

			}

		}

		await decompressMeshoptBufferViews( parsed.json, buffers, this.meshoptDecoder );

		const parser = new GltfParser( parsed.json, buffers, {
			...this.options, baseUrl, ktx2Loader: this.ktx2Loader, device: this.device,
		} );
		const result = await parser.parse();
		for ( const plugin of this.plugins ) plugin( result, parsed.json );
		if ( this.options.useMeshlets || this.options.meshletThreshold > 0 ) {

			const { MeshletAsset, MeshletMesh } = await import( '@casimir-gpu/three' );
			const targets = [];
			result.scene.traverse( ( object ) => {

				if ( object.isMesh !== true || object.isSkinnedMesh || object.isInstancedMesh ||
				object.isLine || object.isPoints || object.isMeshletMesh ) return;
				const count = triangleCount( object.geometry );
				if ( this.options.useMeshlets || count >= this.options.meshletThreshold ) targets.push( object );

			} );
			const replacements = new Map();
			for ( const target of targets ) replacements.set( target, convertToMeshlet( target, MeshletAsset, MeshletMesh ) );
			result.nodes = result.nodes.map( ( node ) => replacements.get( node ) || node );
			result.meshlets = Array.from( replacements.values() );

		}

		return result;

	}

}

export default GLTFLoader;
