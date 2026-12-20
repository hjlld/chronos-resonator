import type { ShapeDescriptor } from '@casimir-gpu/jolt-physics';
import type { PhysicsBodyOptions, PhysicsGeometrySource } from './PhysicsWorld.js';

/** Shape-selection fields accepted during extraction. */
export interface ShapeExtractionOptions extends PhysicsBodyOptions {
  /** Explicit shape selection alias. */
  shape?: PhysicsBodyOptions['shapeType'];
  /** Explicit collision selection alias. */
  collisionType?: PhysicsBodyOptions['shapeType'];
}
/**
 * Selects a collision shape from explicit options or geometry data.
 */

export declare function extractCollisionShape(source: PhysicsGeometrySource, options?: ShapeExtractionOptions, motionName?: string): ShapeDescriptor;
