/** Town scale on the coverage map: in a close view, the country's areas near the centre of the screen
 * are drawn as their populated 5 km² parts (H3 resolution 7, `<ISO3>.towns.bin`), so the map shows where in an area
 * people live. The parts take their area's colour on the Service map and their own people on the People map; the
 * model itself stays per area. */
import * as THREE from 'three';
import { cellToBoundary, childPosToCell } from 'h3-js';
import { KM_TO_UNIT } from '../scene/globe';
import type { CountryCells } from '../engine/network/country';
import type { CellOverlay, CellStyle } from '../scene/cells';

/** Per area, its populated parts: positions among the area's children and people, quantized (32 · log10(1 + p)). */
export interface Towns {
  start: Int32Array;
  pos: Uint8Array;
  q: Uint8Array;
}

export function decodeTowns(buf: ArrayBuffer, areas: number): Towns {
  const b = new Uint8Array(buf);
  const start = new Int32Array(areas + 1);
  let k = 0,
    n = 0;
  for (let a = 0; a < areas; a++) {
    const m = b[k++] ?? 0;
    start[a + 1] = start[a]! + m;
    k += 2 * m;
    n += m;
  }
  const pos = new Uint8Array(n),
    q = new Uint8Array(n);
  k = 0;
  for (let a = 0, t = 0; a < areas; a++) {
    const m = b[k++] ?? 0;
    for (let j = 0; j < m; j++, t++) {
      pos[t] = b[k++]!;
      q[t] = b[k++]!;
    }
  }
  return { start, pos, q };
}

/** People in a part, from its quantized value. */
export const townPeople = (q: number): number => 10 ** (q / 32) - 1;

const R_KM = 6371.0088;
const DEG = Math.PI / 180;

/** The areas whose centre lies within radiusKm of (lat, lon). */
export function areasNear(cells: Pick<CountryCells, 'lat' | 'lon'>, lat: number, lon: number, radiusKm: number) {
  const out: number[] = [];
  const c = Math.cos(radiusKm / R_KM);
  const s0 = Math.sin(lat * DEG),
    c0 = Math.cos(lat * DEG);
  cells.lat.forEach((la, i) => {
    const cos = s0 * Math.sin(la * DEG) + c0 * Math.cos(la * DEG) * Math.cos((cells.lon[i]! - lon) * DEG);
    if (cos >= c) out.push(i);
  });
  return out;
}

/** Where the view is: the globe point at the centre of the screen and the camera's distance to it, or null. */
export function viewFocus(camera: THREE.PerspectiveCamera): { lat: number; lon: number; km: number } | null {
  const o = camera.position.clone();
  const d = new THREE.Vector3();
  camera.getWorldDirection(d);
  // |o + t d| = 1 (the globe in scene units)
  const b = o.dot(d),
    cc = o.lengthSq() - 1;
  const disc = b * b - cc;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  if (t <= 0) return null;
  const p = o.addScaledVector(d, t);
  return { lat: Math.asin(p.z / p.length()) / DEG, lon: Math.atan2(p.y, p.x) / DEG, km: t / KM_TO_UNIT };
}

/** The parts of the given areas, with their boundaries and, per part, the area it belongs to and its people. */
export function townParts(cells: Pick<CountryCells, 'h3'>, t: Towns, areas: number[]) {
  const parts: { boundary: [number, number][]; background: boolean }[] = [],
    area: number[] = [],
    q: number[] = [];
  for (const a of areas)
    for (let k = t.start[a]!; k < t.start[a + 1]!; k++) {
      parts.push({ boundary: cellToBoundary(childPosToCell(t.pos[k]!, cells.h3[a]!, 7)), background: false });
      area.push(a);
      q.push(t.q[k]!);
    }
  return { parts, area, q };
}

/** Draw the focused areas' parts: the area's value on the Service map, their own people (over the country's most
 * populated part) on the People map; areas without a value (not in the run) are left out. */
export function drawTowns(
  overlay: CellOverlay,
  cells: Pick<CountryCells, 'h3'>,
  t: { towns: Towns; maxQ: number },
  focus: number[],
  value: Map<number, number>,
  style: CellStyle,
  service: boolean,
): void {
  const areas = focus.filter((a) => value.has(a));
  if (!areas.length) return overlay.clear();
  const { parts, area, q } = townParts(cells, t.towns, areas);
  overlay.set(
    parts,
    Float32Array.from(parts, (_, k) => (service ? value.get(area[k]!)! : q[k]! / t.maxQ)),
    null,
    style,
  );
  overlay.setWipe(1);
}

/** A repeating task that runs only between `start` and `stop`. */
export function poll(task: () => void, ms: number): { start(): void; stop(): void } {
  let timer: ReturnType<typeof setInterval> | undefined;
  return {
    start: () => void (timer ??= setInterval(task, ms)),
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}
