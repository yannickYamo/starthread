import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { globeRotation } from '../src/scene/orientation';
import { observerEcef } from '../src/engine/orbital/frames';

/** The painted texture is equirectangular with column 0 at longitude −180 and row 0 at latitude +90; TextureLoader
 * flips Y, so the uv of (lat, lon) is ((lon+180)/360, (lat+90)/180). A vertex with that uv, after the globe's
 * rotation, must sit on the ECEF unit vector of (lat, lon), because satellites and the camera live in ECEF. */
describe('globe orientation matches the ECEF frame', () => {
  const geo = new THREE.SphereGeometry(1, 96, 64);
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const m = new THREE.Matrix4().makeRotationFromEuler(globeRotation());

  function vertexFor(lat: number, lon: number): THREE.Vector3 {
    const u = (lon + 180) / 360;
    const v = (lat + 90) / 180;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < uv.count; i++) {
      const d = Math.hypot(uv.getX(i) - u, uv.getY(i) - v);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return new THREE.Vector3().fromBufferAttribute(pos, best).applyMatrix4(m);
  }

  for (const [name, lat, lon] of [
    ['Paris', 48.8566, 2.3522],
    ['Sydney', -33.87, 151.21],
    ['Quito', -0.18, -78.47],
    ['north pole', 89.9, 0],
    ['Greenwich equator', 0, 0],
    ['Tokyo', 35.68, 139.69],
  ] as const) {
    it(`${name} (${lat}, ${lon}) lands on its ECEF direction`, () => {
      const got = vertexFor(lat, lon).normalize();
      const e = observerEcef(lat, lon);
      const want = new THREE.Vector3(e[0], e[1], e[2]).normalize();
      const angleDeg = (got.angleTo(want) * 180) / Math.PI;
      expect(angleDeg).toBeLessThan(3); // vertex spacing is 3.75° in longitude
    });
  }
});
