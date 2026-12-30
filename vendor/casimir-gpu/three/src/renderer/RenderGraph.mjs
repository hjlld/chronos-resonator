function normalizePass( input, fallbackName ) {

	if ( typeof input === 'function' ) return { name: fallbackName, pass: input, callback: input };
	if ( ! input || typeof input !== 'object' ) throw new TypeError( 'RenderGraph pass must be an object or function' );
	const directPass = ! input.pass && ( typeof input.execute === 'function' || typeof input.record === 'function' );
	const pass = input.pass ?? ( directPass ? input : null );
	const callback = input.callback ?? ( typeof input === 'function' ? input : null );
	if ( ! pass && ! callback ) throw new TypeError( 'RenderGraph pass needs a pass object or callback' );
	return { ...input, ...( directPass ? { enabled: true } : {} ), pass, callback };

}

function referenceName( value ) {

	if ( typeof value === 'string' ) return value;
	if ( typeof value === 'number' ) return String( value );
	return String( value?.id ?? value?.name ?? value?.pass?.id ?? value?.pass?.name ?? '' );

}

function outputKey( passId, output, index ) {

	return typeof output === 'string' ? output : `${passId}:output:${output?.name ?? index}`;

}

/** Ordered graph of render and compute passes with dependency and transient-resource management. */
export class RenderGraph {

	/**
     * Creates an empty graph.
     * @param {ConstructorParameters<typeof import('@casimir-gpu/three').RenderGraph>[0]} device - Native graphics device.
     * @param {ConstructorParameters<typeof import('@casimir-gpu/three').RenderGraph>[1]} [options] - Graph naming options.
     */
	constructor( device, options = {} ) {

		this.device = device; this.name = options.name || 'RenderGraph'; this._passes = []; this._nextPassId = 0;
		this._timings = null; this._lastFramePasses = []; this._lastOrderedPasses = [];
		this._transients = new Map(); this._transientCache = new Map(); this.frame = 0;

	}
	/**
     * Registered pass declarations.
     * @type {import('@casimir-gpu/three').RenderGraphPass[]}
     */
	get passes() {

		return this._passes.slice();

	}
	/**
     * Appends a pass declaration.
     * @param {import('@casimir-gpu/three').RenderGraphPass | import('@casimir-gpu/three').RenderPassCallback} input - Pass object or recording callback.
     * @param {import('@casimir-gpu/three').RenderGraphPassReference | undefined} [options] - Identifier, name, dependencies, inputs, and outputs.
     * @returns {string} Pass identifier.
     * @throws {Error} When the identifier is missing or duplicated.
     */
	addPass( input, options = {} ) {

		const declaration = normalizePass( input, options.name || `Pass${this._nextPassId + 1}` );
		if ( declaration.id === undefined ) declaration.id = declaration.pass?.id ?? declaration.pass?.name ?? declaration.name ?? `pass-${++ this._nextPassId}`;
		const id = referenceName( declaration.id );
		if ( ! id || this._passes.some( ( entry ) => entry.id === id ) ) throw new Error( `RenderGraph pass id is missing or duplicated: ${id}` );
		declaration.id = id; declaration.name ||= id;
		declaration.inputs ||= declaration.pass?.inputs || [];
		declaration.outputs ||= declaration.pass?.outputs || [];
		declaration.dependencies ||= declaration.pass?.dependencies || [];
		declaration.enabled = declaration.enabled !== false;
		this._passes.push( declaration ); return declaration.id;

	}
	/**
     * Inserts a pass before an existing pass.
     * @param {string | import('@casimir-gpu/three').RenderGraphPass} reference - Existing pass reference.
     * @param {import('@casimir-gpu/three').RenderGraphPass | import('@casimir-gpu/three').RenderPassCallback} input - Pass declaration or callback.
     * @param {import('@casimir-gpu/three').RenderGraphPassReference | undefined} [options] - Identifier, name, and dependency settings.
     * @returns {string} Inserted pass identifier.
     * @throws {Error} When the identifier is duplicated.
     */
	insertPassBefore( reference, input, options = {} ) {

		const index = this._indexOf( reference );
		const target = this._passes[ index ];
		const declaration = normalizePass( input, options.name || `Pass${this._nextPassId + 1}` );
		declaration.id = referenceName( declaration.id ?? declaration.pass?.id ?? declaration.pass?.name ?? declaration.name ?? `pass-${++ this._nextPassId}` );
		if ( this._passes.some( ( entry ) => entry.id === declaration.id ) ) throw new Error( `Duplicate RenderGraph pass id: ${declaration.id}` );
		declaration.name ||= declaration.pass?.name ?? declaration.id;
		declaration.inputs ||= declaration.pass?.inputs || []; declaration.outputs ||= declaration.pass?.outputs || [];
		declaration.dependencies ||= declaration.pass?.dependencies || []; declaration.enabled = declaration.enabled !== false;
		this._passes.splice( index, 0, declaration );
		if ( ! ( target.dependencies ||= [] ).some( ( dependency ) =>
			referenceName( dependency ) === declaration.id ) ) {

			target.dependencies.push( declaration.id );

		}

		return declaration.id;

	}
	_indexOf( reference ) {

		const id = referenceName( reference ); const index = this._passes.findIndex( ( entry ) => entry.id === id );
		if ( index === - 1 ) throw new RangeError( `Unknown RenderGraph pass: ${id}` ); return index;

	}
	/**
     * Removes a pass and its dependency references.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["removePass"]>[0]} reference - Pass reference.
     * @returns {ReturnType<import('@casimir-gpu/three').RenderGraph["removePass"]>} Removed declaration.
     */
	removePass( reference ) {

		const index = this._indexOf( reference ); const [ removed ] = this._passes.splice( index, 1 ); for ( const pass of this._passes ) pass.dependencies = pass.dependencies.filter( ( d ) => referenceName( d ) !== removed.id ); return removed;

	}
	/**
     * Enables or disables one pass.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["setPassEnabled"]>[0]} reference - Pass reference.
     * @param {boolean} enabled - Whether the pass runs.
     * @returns {this} This graph.
     */
	setPassEnabled( reference, enabled ) {

		this._passes[ this._indexOf( reference ) ].enabled = enabled !== false; return this;

	}
	/**
     * Sets variable-rate shading for a pass.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["setShadingRate"]>[0]} reference - Pass reference.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["setShadingRate"]>[1]} [options] - Shading-rate image, base rate, and combiner.
     * @returns {this} This graph.
     * @throws {TypeError} When no image is supplied.
     */
	setShadingRate( reference, options = {} ) {

		if ( ! options || options.image == null && options.texture == null ) {

			throw new TypeError( 'setShadingRate requires an image' );

		}

		const declaration = this._passes[ this._indexOf( reference ) ];
		declaration.vrs = { image: options.image ?? options.texture,
			baseRate: options.baseRate ?? '1x1', combiner: options.combiner ?? 'passthrough' };
		return this;

	}
	/**
     * Clears variable-rate shading from a pass.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["clearShadingRate"]>[0]} reference - Pass reference.
     * @returns {this} This graph.
     */
	clearShadingRate( reference ) {

		delete this._passes[ this._indexOf( reference ) ].vrs;
		return this;

	}
	/**
     * Removes all passes and their transient resources.
     * @returns {this} This graph.
     */
	clearPasses() {

		for ( const pass of this._passes ) this.disposeTransients( pass ); this._passes.length = 0; return this;

	}
	/**
     * Replaces pass dependencies.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["setPassDependencies"]>[0]} reference - Pass reference.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["setPassDependencies"]>[1]} dependencies - Pass identifiers or names.
     * @returns {this} This graph.
     */
	setPassDependencies( reference, dependencies ) {

		this._passes[ this._indexOf( reference ) ].dependencies = Array.from( dependencies || [] ); return this;

	}
	/**
     * Releases transient textures owned by a pass.
     * @param {import('@casimir-gpu/three').RenderGraphPass} pass - Pass declaration.
     */
	disposeTransients( pass ) {

		for ( const resource of pass._transients || [] ) {

			if ( typeof this.device?.destroy === 'function' ) this.device.destroy( resource );

		}

		pass._transients = [];

	}
	_orderedPasses() {

		const byId = new Map( this._passes.filter( ( p ) => p.enabled && p.pass?.enabled !== false ).map( ( p ) => [ p.id, p ] ) );
		const allById = new Map( this._passes.map( ( p ) => [ p.id, p ] ) );
		const allAliases = new Map( allById );
		for ( const p of this._passes ) {

			allAliases.set( p.name, p ); if ( p.pass?.name ) allAliases.set( p.pass.name, p );

		}

		const indegree = new Map(); const edges = new Map( [ ...byId.keys() ].map( ( id ) => [ id, new Set() ] ) );
		for ( const pass of byId.values() ) {

			const deps = new Set();
			const collect = ( dependency, visited ) => {

				const target = allAliases.get( referenceName( dependency ) );
				if ( ! target || target.id === pass.id || visited.has( target.id ) ) return;
				visited.add( target.id );
				if ( byId.has( target.id ) ) deps.add( target.id );
				else for ( const ancestor of target.dependencies ) collect( ancestor, visited );

			};

			const visited = new Set();
			for ( const dependency of pass.dependencies ) collect( dependency, visited );

			indegree.set( pass.id, deps.size );
			for ( const id of deps ) edges.get( id ).add( pass.id );

		}

		const declOrder = new Map( [ ...byId.keys() ].map( ( id, index ) => [ id, index ] ) );
		const ready = [ ...byId.keys() ].filter( ( id ) => indegree.get( id ) === 0 );
		const ordered = [];
		while ( ready.length ) {

			let bestIdx = 0;
			let bestOrder = declOrder.get( ready[ 0 ] );
			for ( let i = 1; i < ready.length; i ++ ) {

				const order = declOrder.get( ready[ i ] );
				if ( order < bestOrder ) {

					bestOrder = order;
					bestIdx = i;

				}

			}

			const id = ready.splice( bestIdx, 1 )[ 0 ];
			ordered.push( byId.get( id ) );
			for ( const consumer of edges.get( id ) ) {

				indegree.set( consumer, indegree.get( consumer ) - 1 );
				if ( indegree.get( consumer ) === 0 ) ready.push( consumer );

			}

		}

		if ( ordered.length !== byId.size ) throw new Error( 'RenderGraph dependency cycle detected' );
		return ordered;

	}
	_prepareTransients( ordered ) {

		const resources = new Map(); const lifetimes = new Map(); const newlyCreated = [];
		const activeKeys = new Set();
		for ( let producerIndex = 0; producerIndex < ordered.length; producerIndex ++ ) {

			const pass = ordered[ producerIndex ];
			for ( let i = 0; i < pass.outputs.length; i ++ ) {

				const output = pass.outputs[ i ];
				if ( ! output || typeof output !== 'object' || output.transient !== true || output.texture ) continue;
				const key = outputKey( pass.id, output, i );
				const sig = `${output.width ?? 0}x${output.height ?? 0}:${output.format ?? ''}:${output.usage ?? 0}:${output.aliasGroup ?? 0}`;
				let cached = this._transientCache.get( key );
				if ( cached && cached.sig !== sig ) {

					if ( typeof this.device?.destroy === 'function' ) this.device.destroy( cached.resource );
					this._transientCache.delete( key );
					cached = null;

				}

				const resource = cached ? cached.resource : this.device.createTransientTexture( output );
				if ( ! resource?.handle ) throw new Error( `RenderGraph could not allocate transient texture: ${key}` );
				if ( ! cached ) this._transientCache.set( key, { sig, resource } );
				activeKeys.add( key );
				const token = { key, resource, passId: pass.id, first: producerIndex, last: producerIndex };
				resources.set( key, token ); lifetimes.set( `${pass.id}:${i}`, token ); newlyCreated.push( token );
				for ( let consumerIndex = producerIndex + 1; consumerIndex < ordered.length; consumerIndex ++ ) {

					if ( ordered[ consumerIndex ].dependencies.some( ( d ) => referenceName( d ) === pass.id || referenceName( d ) === pass.name || referenceName( d ) === key ) ) token.last = consumerIndex;

				}

			}

		}

		for ( const [ key, entry ] of this._transientCache ) {

			if ( ! activeKeys.has( key ) ) {

				if ( typeof this.device?.destroy === 'function' ) this.device.destroy( entry.resource );
				this._transientCache.delete( key );

			}

		}

		return { resources, lifetimes, newlyCreated };

	}
	/**
     * Orders passes, allocates/reuses transient resources, emits batched atomic barriers, and records commands.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["record"]>[0]} encoder - Command encoder.
     * @param {Parameters<import('@casimir-gpu/three').RenderGraph["record"]>[1]} [context] - Frame resources supplied to passes.
     * @returns {ReturnType<import('@casimir-gpu/three').RenderGraph["record"]>} The supplied encoder.
     * @throws {Error} When dependencies cycle.
     * @throws {TypeError} When a pass cannot record.
     */
	record( encoder, context = {} ) {

		const ordered = this._orderedPasses(); const { resources, lifetimes, newlyCreated } = this._prepareTransients( ordered );
		const asyncFences = new Map(); const directFences = new Map(); const recorded = [];
		const resourceStates = new Map();
		const emitDeclaredBarriers = ( declaration, pass, queue ) => {

			const reads = declaration.reads ?? pass?.reads ?? null;
			const writes = declaration.writes ?? pass?.writes ?? null;
			if ( ! reads?.length && ! writes?.length ) return;
			const batch = [];
			const resolveEntries = ( list, defaultState, isWrite ) => {

				if ( ! Array.isArray( list ) ) return;
				for ( const item of list ) {

					const res = item?.resource ?? item?.texture ?? item?.buffer ?? item;
					const h = res?.handle ?? 0;
					if ( ! h ) continue;
					const wantState = item?.state ?? item?.stateAfter ?? defaultState;
					const prev = resourceStates.get( h );
					if ( prev === 'uav' && wantState === 'uav' ) {

						batch.push( { kind: 'uav', resource: res, resourceKind: item?.resourceKind } );

					} else if ( prev !== wantState ) {

						batch.push( { kind: 'transition', resource: res, resourceKind: item?.resourceKind,
							stateAfter: wantState, subresource: item?.subresource } );
						resourceStates.set( h, wantState );

					} else if ( isWrite && wantState === 'uav' ) {

						batch.push( { kind: 'uav', resource: res, resourceKind: item?.resourceKind } );

					}

				}

			};

			resolveEntries( reads, queue === 'compute' ? 'srv_compute' : 'srv', false );
			resolveEntries( writes, 'uav', true );
			if ( batch.length > 0 && typeof encoder.barrier === 'function' ) {

				encoder.barrier( batch, { queue } );

			}

		};

		for ( let index = 0; index < ordered.length; index ++ ) {

			const declaration = ordered[ index ], pass = declaration.pass;
			const isAsync = !! ( pass?.asyncCompute || declaration.asyncCompute || declaration.queue === 'compute' );
			for ( const dependency of declaration.dependencies ) {

				const depKey = referenceName( dependency );
				const asyncFence = asyncFences.get( depKey );
				if ( asyncFence && ! isAsync ) encoder.queueWait?.( 'direct', asyncFence.fence, asyncFence.value );
				const directFence = directFences.get( depKey );
				if ( directFence && isAsync ) encoder.queueWait?.( 'compute', directFence.fence, directFence.value );

			}

			for ( const token of lifetimes.values() ) if ( token.first === index ) {

				encoder.acquireTransientTexture?.( token.resource );

			}

			emitDeclaredBarriers( declaration, pass, isAsync ? 'compute' : 'direct' );

			encoder.timestampMarker?.( { passId: index + 1, phase: 'begin', name: declaration.name } );
			const recordContext = { ...context, device: this.device, graph: this, passId: declaration.id, resources,
				inputs: declaration.inputs, outputs: declaration.outputs, vrs: declaration.vrs || null };
			if ( declaration.callback ) declaration.callback( encoder, recordContext );
			else if ( typeof pass.record === 'function' ) pass.record( encoder, recordContext );
			else if ( typeof pass.execute === 'function' ) pass.execute( encoder, recordContext );
			else throw new TypeError( `RenderGraph pass cannot be recorded: ${declaration.id}` );

			if ( isAsync ) {

				const state = pass ?? declaration;
				const previous = Number.isSafeInteger( state.fenceValue ) && state.fenceValue >= 0 ? state.fenceValue : 0;
				const value = previous + 1;
				const fence = state.fence ?? this.device.createFence( 0 );
				state.fence = fence; state.fenceValue = value;
				encoder.queueSignal?.( 'compute', fence, value );
				asyncFences.set( declaration.id, { fence, value } ); asyncFences.set( declaration.name, { fence, value } );
				if ( declaration !== state ) declaration.fenceValue = value;

			} else {

				const hasAsyncConsumer = ordered.some( ( other, otherIndex ) =>
					otherIndex > index && ( other.pass?.asyncCompute || other.asyncCompute || other.queue === 'compute' ) &&
					other.dependencies.some( ( dep ) => referenceName( dep ) === declaration.id || referenceName( dep ) === declaration.name ) );
				if ( hasAsyncConsumer ) {

					const state = pass ?? declaration;
					const previous = Number.isSafeInteger( state._directFenceValue ) ? state._directFenceValue : 0;
					const value = previous + 1;
					const fence = state._directFence ?? this.device.createFence( 0 );
					state._directFence = fence; state._directFenceValue = value;
					encoder.queueSignal?.( 'direct', fence, value );
					directFences.set( declaration.id, { fence, value } );
					directFences.set( declaration.name, { fence, value } );

				}

			}

			for ( const token of lifetimes.values() ) if ( token.last === index ) {

				encoder.releaseTransientTexture?.( token.resource );

			}

			encoder.timestampMarker?.( { passId: index + 1, phase: 'end', name: declaration.name } );
			recorded.push( { id: declaration.id, name: declaration.name, markerPassId: index + 1,
				kind: pass?.isComputePass ? 'Compute' : declaration.kind || 'Raster', asyncCompute: isAsync,
				...( isAsync ? { fenceValue: ( pass ?? declaration ).fenceValue } : {} ) } );

		}

		this._lastFramePasses = recorded; this._lastTransients = newlyCreated;
		this._lastOrderedPasses = ordered.map( ( entry ) => entry.id );
		this._timings = this.device?.getPassTimings?.() ?? null; this.frame ++;
		return encoder;

	}
	/**
     * Returns pass ordering, resources, state, and GPU timing.
     * @returns {ReturnType<import('@casimir-gpu/three').RenderGraph["inspect"]>} Render-graph inspection.
     */
	inspect() {

		const timingRoot = this._timings;
		const timingEntries = Array.isArray( timingRoot?.passes ) ? timingRoot.passes
			: Array.isArray( timingRoot ) ? timingRoot : [];
		const findTiming = ( pass, recordedEntry ) => {

			if ( recordedEntry?.markerPassId != null ) {

				const markerTiming = timingEntries.find( ( entry ) =>
					entry && typeof entry === 'object' && entry.passId === recordedEntry.markerPassId );
				if ( markerTiming ) return markerTiming;

			}

			return timingEntries.find( ( entry ) => {

				if ( ! entry || typeof entry !== 'object' ) return false;
				return ( pass.name && ( entry.name === pass.name || entry.pass === pass.name ) ) ||
          ( pass.id && ( entry.id === pass.id || entry.name === pass.id ) ) || null;

			} ) ?? null;

		};

		const recorded = new Map( this._lastFramePasses.map( ( entry ) => [ entry.id, entry ] ) );
		const ordered = this._lastOrderedPasses || [];
		const passes = this._passes.map( ( p ) => {

			const recordedEntry = recorded.get( p.id );
			const executed = recorded.has( p.id );
			const timing = executed ? findTiming( p, recordedEntry ) : null;
			const inactive = ! p.enabled || p.pass?.enabled === false;
			const skippedReason = inactive
				? String( p.skippedReason ?? p.pass?.skippedReason ??
          ( p.enabled ? 'pass.enabled=false' : 'declaration.enabled=false' ) )
				: executed ? null : 'not-executed';
			const degradedReason = inactive
				? String( p.degradedReason ?? p.pass?.degradedReason ?? skippedReason )
				: String( p.degradedReason ?? p.pass?.degradedReason ?? skippedReason ?? '' ) || null;
			const state = p.pass ?? p;
			const fenceValue = Number.isSafeInteger( state.fenceValue ) && state.fenceValue >= 0
				? state.fenceValue : null;
			const gpuTimeMs = Number.isFinite( timing?.gpuMs ) ? timing.gpuMs
				: Number.isFinite( timing?.gpuTimeMs ) ? timing.gpuTimeMs
					: Number.isFinite( timing?.durationMs ) ? timing.durationMs : null;
			return Object.freeze( {
				id: p.id, name: p.name, enabled: p.enabled, executed, skippedReason,
				degradedReason,
				kind: p.kind || ( p.pass?.isComputePass ? 'Compute' : 'Raster' ),
				asyncCompute: !! ( p.pass?.asyncCompute || p.asyncCompute ),
				fenceValue, inputs: Object.freeze( p.inputs.slice() ),
				outputs: Object.freeze( p.outputs.slice() ),
				dependencies: Object.freeze( p.dependencies.map( referenceName ) ),
				gpuTimeMs, timing,
			} );

		} );
		const transients = ( this._lastTransients || [] ).map( ( { key, resource, first, last } ) => Object.freeze( {
			key, handle: resource.handle, width: resource.width ?? 0,
			height: resource.height ?? 0, format: resource.format ?? '',
			firstPass: ordered[ first ] ?? null, lastPass: ordered[ last ] ?? null,
			first, last,
		} ) );
		return Object.freeze( {
			name: this.name, frame: this.frame, timings: this._timings,
			passes: Object.freeze( passes ),
			lastRecorded: this._lastFramePasses.map( ( p ) => Object.freeze( { ...p } ) ),
			transients: Object.freeze( transients ),
		} );

	}
	/** Releases graph state and transient resources. */
	dispose() {

		for ( const entry of this._transientCache.values() ) {

			if ( typeof this.device?.destroy === 'function' ) this.device.destroy( entry.resource );

		}

		this._transientCache.clear();
		this.clearPasses(); this._lastTransients = []; this._lastOrderedPasses = []; this._timings = null;

	}

}
