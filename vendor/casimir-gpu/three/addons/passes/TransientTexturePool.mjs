function keyOf( handle ) {

	if ( handle && typeof handle === 'object' ) return handle.name || String( handle.handle ?? handle.id ?? '' );
	return String( handle ?? '' );

}

/** Named pool for temporary textures with explicit acquire and release tracking. */
export class TransientTexturePool {

	/**
		* Creates a pool.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool>[0]} device - GPU device that allocates transient textures.
		* @param {ConstructorParameters<typeof import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool>[1]} [options] - Default texture descriptor fields.
		* @throws {TypeError} When the device cannot create transient textures.
		*/
	constructor( device, options = {} ) {

		if ( ! device?.createTransientTexture ) throw new TypeError( 'TransientTexturePool requires a GPU device' );
		this.device = device; this.options = { ...options }; this.textures = new Map();
		this.active = new Map(); this.allocations = 0; this.acquisitions = 0; this.releases = 0;
		this._disposed = false;

	}
	/**
		* Allocates a named transient texture.
		* @param {string} name - Unique texture name.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["create"]>[1]} [descriptor] - Size, format, usage, and lifetime overrides.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["create"]>} Transient texture resource.
		* @throws {Error} When disposed, duplicated, or allocation fails.
		* @throws {RangeError} When descriptor dimensions are invalid.
		*/
	create( name, descriptor = {} ) {

		if ( this._disposed ) throw new Error( 'TransientTexturePool is disposed' );
		const key = String( name || `transient-${this.textures.size + 1}` );
		if ( this.textures.has( key ) ) throw new Error( `Transient texture already exists: ${key}` );
		const entryDescriptor = { ...this.options, ...descriptor, bindless: true,
			lifetimeStartPass: descriptor.lifetimeStartPass ?? 0,
			lifetimeEndPass: descriptor.lifetimeEndPass ?? descriptor.lifetimeStartPass ?? 0 };
		for ( const field of [ 'width', 'height', 'usage' ] ) {

			if ( ! Number.isFinite( Number( entryDescriptor[ field ] ) ) ||
			Number( entryDescriptor[ field ] ) <= 0 && field !== 'usage' ) {

				throw new RangeError( `Transient texture ${field} must be positive` );

			}

		}

		const resource = this.device.createTransientTexture( entryDescriptor );
		if ( ! resource?.handle ) throw new Error( `Failed to create transient texture: ${key}` );
		const entry = { name: key, resource, descriptor: entryDescriptor, acquireCount: 0, reuseCount: 0 };
		this.textures.set( key, entry ); this.allocations ++;
		return resource;

	}
	/**
		* Registers and allocates a transient texture.
		* @param {string} name - Unique texture name.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["register"]>[1]} descriptor - Texture descriptor.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["register"]>} Transient texture resource.
		*/
	register( name, descriptor ) {

		return this.create( name, descriptor );

	}
	/**
		* Resolves a name or handle to a texture resource.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["resolve"]>[0]} handle - Texture name or resource.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["resolve"]>} Texture resource.
		* @throws {RangeError} When the texture is unknown.
		*/
	resolve( handle ) {

		if ( handle?.handle && this.textures.has( String( handle.name || '' ) ) ) return handle;
		const entry = this.textures.get( keyOf( handle ) );
		if ( entry ) return entry.resource;
		if ( handle && typeof handle === 'object' && handle.handle ) return handle;
		throw new RangeError( `Unknown transient texture: ${keyOf( handle )}` );

	}
	/**
		* Returns a pool entry.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["get"]>[0]} name - Texture reference.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["get"]>} Pool entry or null.
		*/
	get( name ) {

		return this.textures.get( keyOf( name ) ) || null;

	}
	/**
		* Acquires a texture for a command stream.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["acquire"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["acquire"]>[1]} handle - Texture reference.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["acquire"]>} Acquired texture resource.
		* @throws {RangeError} When the texture is unknown.
		* @throws {Error} When it is already acquired.
		*/
	acquire( encoder, handle ) {

		const entry = this.textures.get( keyOf( handle ) );
		if ( ! entry ) throw new RangeError( `Unknown transient texture: ${keyOf( handle )}` );
		if ( this.active.has( entry.name ) ) throw new Error( `Transient texture is already acquired: ${entry.name}` );
		encoder?.acquireTransientTexture?.( entry.resource );
		entry.acquireCount ++; if ( entry.acquireCount > 1 ) entry.reuseCount ++;
		this.acquisitions ++; this.active.set( entry.name, entry.resource );
		return entry.resource;

	}
	/**
		* Releases an acquired texture.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["release"]>[0]} encoder - Command encoder.
		* @param {Parameters<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["release"]>[1]} handle - Texture reference.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["release"]>} Released texture resource.
		* @throws {Error} When the texture is not acquired.
		*/
	release( encoder, handle ) {

		const key = keyOf( handle ); const entry = this.textures.get( key );
		if ( ! entry || ! this.active.has( entry.name ) ) {

			throw new Error( `Transient texture is not acquired: ${key}` );

		}

		encoder?.releaseTransientTexture?.( entry.resource );
		this.active.delete( entry.name ); this.releases ++;
		return entry.resource;

	}
	/**
		* Returns allocation, reuse, memory, and active-resource statistics.
		* @returns {ReturnType<import('@casimir-gpu/three/addons/passes/TransientTexturePool').TransientTexturePool["getStats"]>} Pool statistics.
		*/
	getStats() {

		const memory = this.device.getMemoryStats?.() || {};
		let reuses = 0; for ( const entry of this.textures.values() ) reuses += entry.reuseCount;
		return { transientHeapBytes: Number( memory.transientHeapBytes ) || 0,
			transientSavedBytes: Number( memory.transientSavedBytes ) || 0,
			textureCount: this.textures.size, reuseCount: reuses, allocations: this.allocations,
			acquisitions: this.acquisitions, releases: this.releases, activeCount: this.active.size };

	}
	/**
	 * Destroys (or defers retirement of) pooled textures and clears all tracking state.
	 * @param {(resource: any) => void} [retireFn] - Optional deferred-retirement callback for resize transitions.
	 */
	dispose( retireFn = null ) {

		if ( this._disposed ) return;
		for ( const entry of this.textures.values() ) {

			if ( typeof retireFn === 'function' ) retireFn( entry.resource );
			else this.device.destroy?.( entry.resource );

		}

		this.textures.clear(); this.active.clear(); this._disposed = true;

	}

}
