import { Group, Loader } from '@casimir-gpu/three';
/** Loads Wavefront OBJ geometry into Three.js groups and meshes. */
export class OBJLoader extends Loader {
  /** Parses OBJ text into a group of mesh objects. */
  parse(text: string): Group;
}
