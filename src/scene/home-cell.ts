/** The place's cell: the H3 resolution-5 hexagon the place falls in (about 252 km², the
 * grid the network model and the country runs use), filled, with two rings of neighbours outlined so the grid reads
 * at the map's scale. Not drawn for Amazon Leo, whose grid is unknown. */
import * as THREE from 'three';
import { cellToBoundary, gridDisk, latLngToCell } from 'h3-js';
import { KM_TO_UNIT } from './globe';
import { sphericalEcefAt } from '../ground/geo';
import { PALETTE } from '../palette';

export const HOME_CELL_RES = 5;
const ALT_KM = 3;
const RINGS = 2; // own cell plus 18 neighbours, about 100 km across // just above the ground, below the demand cells

/** The place's cell and its ring of neighbours, as [lat, lon] boundaries. */
export function homeCellRings(
  lat: number,
  lon: number,
): { id: string; own: [number, number][]; ring: [number, number][][] } {
  const id = latLngToCell(lat, lon, HOME_CELL_RES);
  return {
    id,
    own: cellToBoundary(id),
    ring: gridDisk(id, RINGS)
      .filter((c) => c !== id)
      .map((c) => cellToBoundary(c) as [number, number][]),
  };
}

export interface HomeCell {
  group: THREE.Group;
  set(lat: number, lon: number): string;
  clear(): void;
}

function outline(rings: [number, number][][], color: string, opacity: number): THREE.LineSegments {
  const pos: number[] = [];
  for (const r of rings)
    for (let k = 0; k < r.length; k++) {
      for (const [la, lo] of [r[k]!, r[(k + 1) % r.length]!]) {
        const p = sphericalEcefAt(la, lo, ALT_KM);
        pos.push(p[0] * KM_TO_UNIT, p[1] * KM_TO_UNIT, p[2] * KM_TO_UNIT);
      }
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const line = new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
  );
  line.frustumCulled = false;
  line.renderOrder = 6;
  return line;
}

function fill(r: [number, number][]): THREE.Mesh {
  const pts = r.map(([la, lo]) => sphericalEcefAt(la, lo, ALT_KM).map((x) => x * KM_TO_UNIT));
  const c = [0, 1, 2].map((j) => pts.reduce((a, p) => a + p[j]!, 0) / pts.length);
  const pos: number[] = [];
  for (let k = 0; k < pts.length; k++) pos.push(...c, ...pts[k]!, ...pts[(k + 1) % pts.length]!);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      color: PALETTE.space,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return mesh;
}

export function makeHomeCell(): HomeCell {
  const group = new THREE.Group();
  group.visible = false;
  const dispose = () => {
    for (const c of [...group.children]) {
      group.remove(c);
      (c as THREE.Mesh).geometry.dispose();
    }
  };
  return {
    group,
    set(lat, lon) {
      dispose();
      const h = homeCellRings(lat, lon);
      // the panels' navy reads on the map, where the cell matters (it is a few pixels across from orbit)
      group.add(outline(h.ring, PALETTE.space, 0.8), outline([h.own], PALETTE.space, 1), fill(h.own));
      group.visible = true;
      return h.id;
    },
    clear() {
      dispose();
      group.visible = false;
    },
  };
}
