import { BufferGeometry, Loader } from '@casimir-gpu/three';
/** Loads binary or ASCII Polygon File Format geometry. */
export class PLYLoader extends Loader {
  /** Parses binary or ASCII PLY into geometry. */
  parse(data: ArrayBuffer | string): BufferGeometry;
}
