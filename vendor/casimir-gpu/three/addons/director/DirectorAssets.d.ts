import type { JsonObject, Object3D } from '@casimir-gpu/three';

/** Procedural geometry description used to instantiate a scene object. */
export interface ProceduralAsset {
  /** Stable asset identifier. */
  id: string;
  /** Asset category used for selection and validation. */
  kind: 'prop' | 'character' | 'environment' | (string & {});
  /** Procedural geometry name, such as box, sphere, or character. */
  geometry: string;
  /** Half extents or characteristic dimensions in scene units. */
  bounds: number[];
  /** Material tint. */
  color?: number | string;
  /** Surface roughness in the range 0 through 1. */
  roughness?: number;
  /** Surface metalness in the range 0 through 1. */
  metalness?: number;
}

/** Options applied while creating a procedural instance. */
export interface ProceduralAssetOptions {
  /** Scene-object name. */
  name?: string;
  /** Material tint override. */
  color?: number | string;
  /** Metadata copied to the generated object. */
  userData?: JsonObject;
}

/** Normalized anchor used to place Director subjects and lights. */
export interface DirectorAnchor {
  /** Unique anchor identifier. */
  readonly id: string;
  /** Position in world coordinates. */
  readonly position: readonly number[];
  /** Euler rotation values in radians. */
  readonly rotation: readonly number[];
  /** Searchable tags. */
  readonly tags: readonly string[];
  /** Optional logical group. */
  readonly group: string | null;
}

/** Unnormalized anchor fields accepted from scene data. */
export interface DirectorAnchorInput {
  /** Identifier, or name used as fallback. */
  id?: string;
  /** Alternate identifier. */
  name?: string;
  /** Position in world coordinates. */
  position?: ArrayLike<number>;
  /** Euler rotation values in radians. */
  rotation?: ArrayLike<number>;
  /** Searchable tags. */
  tags?: readonly string[];
  /** Optional logical group. */
  group?: string | null;
}

/** Constraints used when querying normalized anchors. */
export interface DirectorAnchorFilter {
  /** Tags that must all be present. */
  tags?: readonly string[];
  /** Exact group match. */
  group?: string | null;
  /** World-space point for a radius test. */
  near?: ArrayLike<number>;
  /** Maximum distance from `near`, in scene units. */
  radius?: number;
}

/** Registered procedural or URI-backed asset description. */
export interface DirectorAssetDescriptor extends ProceduralAsset {
  /** Feature labels associated with the asset. */
  capabilities?: readonly string[];
  /** Authorized asset URI, or null for procedural geometry. */
  uri?: string | null;
}

/** Creates a scene object for a procedural asset and applies instance overrides. */
export declare function createProceduralAsset(asset: ProceduralAsset, options?: ProceduralAssetOptions): Object3D;

/** Validates anchor fields, fills defaults, and returns a frozen normalized anchor. */
export declare function normalizeAnchor(input: DirectorAnchorInput): Readonly<DirectorAnchor>;

/** Tests whether one anchor satisfies group, tag, and radius constraints. */
export declare function matchAnchor(anchor: DirectorAnchor, filter?: DirectorAnchorFilter): boolean;

/** Returns anchors satisfying all supplied filter constraints in input order. */
export declare function queryAnchors(anchors: readonly DirectorAnchor[], filter?: DirectorAnchorFilter): DirectorAnchor[];

/** Registry of procedural and URI-backed assets available to Director scenes. */
export declare class DirectorAssets {
  /** Registers one unique asset identifier and returns its frozen descriptor. */
  registerAsset(asset: DirectorAssetDescriptor): Readonly<DirectorAssetDescriptor>;
  /** Returns shallow copies of all registered asset descriptors. */
  listAssets(): DirectorAssetDescriptor[];
  /** Looks up an asset by identifier, returning null when absent. */
  getAsset(id: string): DirectorAssetDescriptor | null;
  /** Creates a scene object from a registered asset. */
  create(id: string, options?: ProceduralAssetOptions): Object3D;
}
