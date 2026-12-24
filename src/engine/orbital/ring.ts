/** The orbit as a closed ring (the selected satellite's path in space): one period of inertial positions, each turned
 * into the Earth-fixed frame of one instant, so the ring closes and passes through the satellite at that instant. The
 * ground track differs: the Earth turns under the ring, about 23° of longitude per Starlink orbit. */
import { sat, jdFromDate, type Satrec } from './sgp4';
import { eciToEcef, gmst } from './frames';

export function orbitRing(rec: Satrec, tMs: number, samples = 180): Float32Array {
  const ring = new Float32Array((samples + 1) * 3);
  const periodS = ((2 * Math.PI) / rec.no) * 60; // rec.no: mean motion in rad/min
  const theta = gmst(jdFromDate(new Date(tMs)));
  for (let k = 0; k <= samples; k++) {
    const pv = sat.propagate(rec, new Date(tMs + (k / samples) * periodS * 1000));
    if (!pv) {
      ring.fill(NaN, k * 3, k * 3 + 3);
      continue;
    }
    ring.set(eciToEcef([pv.position.x, pv.position.y, pv.position.z], [0, 0, 0], theta).r, k * 3);
  }
  return ring;
}
