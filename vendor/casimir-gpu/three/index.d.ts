/** Unified r187 Three.js data model. */
export * from './r187-types/index.js';
/** Casimir-only renderer, GPU, physics, media, and tooling types. */
export * from './native-exports.js';
export {
	NodeMaterial, MeshBasicNodeMaterial, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial,
	MeshLambertNodeMaterial, MeshPhongNodeMaterial, MeshNormalNodeMaterial, MeshToonNodeMaterial,
	MeshMatcapNodeMaterial, PointsNodeMaterial, LineBasicNodeMaterial, LineDashedNodeMaterial,
	SpriteNodeMaterial,
} from './r187-types/src/materials/nodes/NodeMaterials.js';
