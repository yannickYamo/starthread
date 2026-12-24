/** Frozen Python SGP4 samples shared by the frame and orbit-ring tests. */
import { readFileSync } from 'node:fs';
import type { OMMJsonObject } from 'satellite.js';
import type { Vec3 } from '../src/engine/orbital/frames';

interface Sample {
  iso: string;
  jd: number;
  gmst: number;
  eci_r: Vec3;
  ecef_r: Vec3;
  ecef_v: Vec3;
  look: Record<string, Vec3>;
}
interface Reference {
  observers: [string, number, number][];
  sats: { omm: OMMJsonObject; samples: Sample[] }[];
}
export const orbitReference = JSON.parse(
  readFileSync(new URL('../fixtures/orbits_reference.json', import.meta.url), 'utf8'),
) as Reference;
