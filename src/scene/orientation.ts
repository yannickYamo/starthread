/** Align the painted globe with the orbital coordinate system (ADR-002). */
import * as THREE from 'three';

/** Rotation that puts a Three.js SphereGeometry (poles on ±Y, u=0.5 at +X) into the ECEF frame used by the
 * satellites and the camera (pole on +Z, longitude 0 on +X, longitude 90°E on +Y). Pinned by tests/scene.test.ts. */
export function globeRotation(): THREE.Euler {
  return new THREE.Euler(Math.PI / 2, 0, 0, 'XYZ');
}
