import { BufferGeometry, Loader } from '@casimir-gpu/three';
/** Loads binary or ASCII stereolithography geometry. */
export class STLLoader extends Loader {
  /** Parses binary or ASCII STL into indexed geometry. */
  parse(data: ArrayBuffer | string): BufferGeometry;
}
