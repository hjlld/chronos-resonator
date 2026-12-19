import {
	BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial,
	SphereGeometry,
} from '@casimir-gpu/three';

const DEFAULTS = Object.freeze( {
	cube: { kind: 'prop', geometry: 'box', bounds: [ 1, 1, 1 ] },
	sphere: { kind: 'prop', geometry: 'sphere', bounds: [ 1, 1, 1 ] },
	cylinder: { kind: 'prop', geometry: 'cylinder', bounds: [ 1, 1, 1 ] },
	character: { kind: 'character', geometry: 'character', bounds: [ 0.8, 1.8, 0.6 ] },
} );

function materialFor( asset, color ) {

	return new MeshStandardMaterial( {
		color: color ?? asset.color ?? 0x5f8fa8,
		roughness: asset.roughness ?? 0.55,
		metalness: asset.metalness ?? 0.08,
	} );

}

function addPart( root, geometry, material, name, position = [ 0, 0, 0 ] ) {

	const mesh = new Mesh( geometry, material );
	mesh.name = name;
	mesh.position.set( ...position );
	root.add( mesh );
	return mesh;

}

/**
		* Builds a procedural scene object from an asset descriptor.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').createProceduralAsset>[0]} asset - Geometry, bounds, color, and material settings.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').createProceduralAsset>[1]} [options] - Name, color, and user-data overrides.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').createProceduralAsset>} Group containing the generated asset.
		*/
export function createProceduralAsset( asset, options = {} ) {

	const root = new Group();
	root.name = String( options.name ?? asset.id ?? 'asset' );
	const material = materialFor( asset, options.color );
	const geometry = String( asset.geometry ?? asset.kind ?? 'cube' ).toLowerCase();
	if ( geometry === 'character' ) {

		root.userData.character = true;
		addPart( root, new SphereGeometry( 0.28, 16, 12 ), material, 'head', [ 0, 1.45, 0 ] );
		addPart( root, new CylinderGeometry( 0.26, 0.34, 0.82, 16 ), material, 'torso', [ 0, 0.86, 0 ] );
		addPart( root, new CylinderGeometry( 0.11, 0.12, 0.72, 12 ), material, 'leftLeg', [ - 0.16, 0.1, 0 ] );
		addPart( root, new CylinderGeometry( 0.11, 0.12, 0.72, 12 ), material, 'rightLeg', [ 0.16, 0.1, 0 ] );
		addPart( root, new SphereGeometry( 0.16, 12, 10 ), material, 'leftHand', [ - 0.48, 0.86, 0 ] );
		addPart( root, new SphereGeometry( 0.16, 12, 10 ), material, 'rightHand', [ 0.48, 0.86, 0 ] );

	} else if ( geometry === 'sphere' ) {

		addPart( root, new SphereGeometry( 0.5, 20, 16 ), material, 'body' );

	} else if ( geometry === 'cylinder' ) {

		addPart( root, new CylinderGeometry( 0.5, 0.5, 1, 20 ), material, 'body' );

	} else {

		addPart( root, new BoxGeometry( 1, 1, 1 ), material, 'body' );

	}

	const bounds = asset.bounds ?? DEFAULTS[ geometry ]?.bounds ?? [ 1, 1, 1 ];
	root.userData.assetId = asset.id ?? options.name ?? 'procedural';
	root.userData.bounds = bounds.map( Number );
	for ( const [ key, value ] of Object.entries( options.userData ?? {} ) ) {

		root.userData[ key ] = value;

	}

	return root;

}

/** Registry of built-in and custom procedural scene assets. */
export class DirectorAssets {

	/** Creates a registry containing cube, sphere, cylinder, and character presets. */
	constructor() {

		this._assets = new Map();
		for ( const [ id, descriptor ] of Object.entries( DEFAULTS ) ) {

			this._assets.set( id, Object.freeze( { id, capabilities: [ 'procedural' ], ...descriptor } ) );

		}

	}

	/**
		* Registers a custom asset descriptor.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorAssets').DirectorAssets["registerAsset"]>[0]} input - Unique identifier, kind, geometry, bounds, and material settings.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorAssets').DirectorAssets["registerAsset"]>} Frozen asset descriptor.
		* @throws {TypeError} When input is not an object.
		* @throws {Error} When the identifier is missing or duplicated.
		*/
	registerAsset( input ) {

		if ( ! input || typeof input !== 'object' ) throw new TypeError( 'asset must be an object' );
		const id = String( input.id ?? input.name ?? '' ).trim();
		if ( ! id || this._assets.has( id ) ) throw new Error( `asset id is missing or duplicate: ${id}` );
		const normalized = Object.freeze( {
			id, kind: String( input.kind ?? 'prop' ), geometry: String( input.geometry ?? input.kind ?? 'box' ),
			bounds: Array.from( input.bounds ?? [ 1, 1, 1 ], Number ), capabilities: Array.from( input.capabilities ?? [] ),
			uri: input.uri == null ? null : String( input.uri ), color: input.color,
			roughness: input.roughness, metalness: input.metalness,
		} );
		this._assets.set( id, normalized );
		return normalized;

	}

	/**
		* Lists registered assets.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorAssets').DirectorAssets["listAssets"]>} Asset descriptor copies.
		*/
	listAssets() {

		return Array.from( this._assets.values(), ( asset ) => ( { ...asset, bounds: [ ...asset.bounds ] } ) );

	}
	/**
		* Finds a registered asset.
		* @param {string} id - Asset identifier.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorAssets').DirectorAssets["getAsset"]>} Asset descriptor or null.
		*/
	getAsset( id ) {

		return this._assets.get( String( id ) ) ?? null;

	}
	/**
		* Instantiates a registered asset.
		* @param {string} id - Asset identifier.
		* @param {Parameters<import('@casimir-gpu/three/addons/director/DirectorAssets').DirectorAssets["create"]>[1]} [options] - Instance overrides.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/director/DirectorAssets').DirectorAssets["create"]>} Generated scene object.
		* @throws {RangeError} When the asset is unknown.
		*/
	create( id, options ) {

		const asset = this._assets.get( String( id ) ); if ( ! asset ) throw new RangeError( `Unknown asset: ${id}` ); return createProceduralAsset( asset, options );

	}

}

/**
		* Normalizes a named scene anchor.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').normalizeAnchor>[0]} input - Identifier, position, rotation, tags, and group.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').normalizeAnchor>} Frozen normalized anchor.
		* @throws {TypeError} When input or its identifier is invalid.
		*/
export function normalizeAnchor( input ) {

	if ( ! input || typeof input !== 'object' ) throw new TypeError( 'anchor must be an object' );
	const id = String( input.id ?? input.name ?? '' ).trim();
	if ( ! id ) throw new TypeError( 'anchor id is required' );
	return Object.freeze( {
		id, position: Array.from( input.position ?? [ 0, 0, 0 ], Number ),
		rotation: Array.from( input.rotation ?? [ 0, 0, 0 ], Number ),
		tags: Array.from( input.tags ?? [], String ), group: input.group == null ? null : String( input.group ),
	} );

}

/**
		* Tests anchor group and tag requirements.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').matchAnchor>[0]} anchor - Normalized anchor.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').matchAnchor>[1]} [filter] - Group and required tags.
		* @returns {boolean} Whether the anchor matches.
		*/
export function matchAnchor( anchor, filter = {} ) {

	if ( filter.group != null && anchor.group !== String( filter.group ) ) return false;
	const tags = Array.from( filter.tags ?? [], String );
	return tags.every( ( tag ) => anchor.tags.includes( tag ) );

}

/**
		* Finds anchors matching group, tag, and proximity filters.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').queryAnchors>[0]} anchors - Candidate anchors.
		* @param {Parameters<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').queryAnchors>[1]} [filter] - Group, tags, center, and radius.
		* @returns {ReturnType<typeof import('@casimir-gpu/three/addons/director/DirectorAssets').queryAnchors>} Matching anchor copies.
		*/
export function queryAnchors( anchors, filter = {} ) {

	const min = Array.isArray( filter.near ) ? filter.near.map( Number ) : null;
	const radius = Number( filter.radius ?? Infinity );
	return anchors.filter( ( anchor ) => matchAnchor( anchor, filter ) ).filter( ( anchor ) => {

		if ( ! min ) return true;
		const distance = Math.hypot( ...anchor.position.map( ( value, index ) => value - min[ index ] ) );
		return distance <= radius;

	} ).map( ( anchor ) => ( { ...anchor, position: [ ...anchor.position ], rotation: [ ...anchor.rotation ], tags: [ ...anchor.tags ] } ) );

}
