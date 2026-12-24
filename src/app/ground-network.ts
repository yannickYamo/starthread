/** The documented ground network: nodes from `public/data/ground.json` with provenance,
 * drawn in both engines, and geometric line of sight from a selected node to the satellites above its mask. A line
 * here is a possibility of geometry, never an observed link; the UI says so beside the layer. */
import * as THREE from 'three';
import { KM_TO_UNIT } from '../scene/globe';
import { lookAngles } from '../engine/orbital/frames';
import { sphericalEcefAt } from '../ground/geo';
import type { OrbitalScene } from './scene';
import type { FleetFeed } from './fleet';
import { PALETTE } from '../palette';
import { CITIES } from '../ui/cities';

export interface Frequency {
  band: string;
  direction: 'up' | 'down' | 'both';
  lowGHz: number;
  highGHz: number;
}

export interface GroundNode {
  id: string;
  kind: 'gateway' | 'pop' | 'ttc' | 'facility' | 'unknown';
  operator?: string;
  name: string;
  lat: number;
  lon: number;
  precisionKm: number;
  status: string;
  dishes: number;
  source: string;
  licence: string;
  osmIds?: string[];
  lastEdit?: string | null;
  /** FCC filings: antennas by size, bands and ranges, call sign, file numbers and dates */
  antennas?: { count: number; diameterM: number }[];
  bands?: string[];
  frequencies?: Frequency[];
  callSign?: string | null;
  fileNumbers?: string[];
  filedDate?: string | null;
  grantedDate?: string | null;
  /** points of presence: Starlink's site code (e.g. snjecax1), the airport code and the announced prefixes */
  code?: string;
  iata?: string;
  prefixes?: number;
  country?: string;
  /** regulator registers: the OpenStreetMap sites this one replaces, and the register's reference */
  supersedes?: string[];
  reference?: string;
  /** facilities (PeeringDB): street address and who runs the building (e.g. Equinix) */
  address?: string;
  facilityOperator?: string;
}

/** An internet exchange where the network has ports (PeeringDB), located through the city it names. */
export interface Exchange {
  id: string;
  name: string;
  longName: string;
  city: string;
  country: string;
  ports: number;
  speedGbps: number;
}

interface PeeringDoc {
  fetchedAt: string;
  attribution: string;
  facilities: {
    id: string;
    name: string;
    operator: string;
    address: string;
    city: string;
    country: string;
    lat: number;
    lon: number;
  }[];
  exchanges: Exchange[];
}

/** Colours by kind: gateways brass, points of presence signal teal, facilities paper. */
const KIND_COLOUR: Record<GroundNode['kind'], string> = {
  gateway: PALETTE.brass,
  pop: PALETTE.signal,
  facility: PALETTE.paper,
  ttc: PALETTE.brass,
  unknown: PALETTE.landTundra,
};

function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

export interface GroundDataset {
  version: number;
  builtAt: string;
  osmDataDate?: string;
  /** the date the source's data stops (FCC IBFS froze on 2026-07-16) */
  dataDate?: string;
  attribution: string;
  coverage: string;
  counts: { nodes: number; gateways: number; unknown: number };
  nodes: GroundNode[];
}

/** Who runs the constellation being shown, as the FCC filings name it; every other source (OpenStreetMap's mapped
 * sites, Starlink's PoP table, PeeringDB AS14593) is Starlink's own. */
export function operatorOf(namePrefix: string | undefined): string {
  return (namePrefix ?? 'STARLINK') === 'KUIPER' ? 'Amazon Leo' : 'SpaceX';
}

/** Gateways use a 25° mask like terminals in this release; the number is an assumption and is labelled as such. */
export const GATEWAY_MASK_DEG = 25;

export class GroundNetwork {
  nodes: GroundNode[] = [];
  enabled = false;
  selectedId: string | null = null;
  dataset: GroundDataset | null = null;
  /** every loaded source document, for the sheet's provenance line */
  sources: GroundDataset[] = [];

  sourceSummary(): string {
    return (
      this.sources
        .map((d) => {
          const name = d.attribution.split(/[,;]/)[0]!.split('. ')[0]!;
          const date = d.dataDate ?? d.osmDataDate;
          return date ? `${name} (data to ${date.slice(0, 10)})` : name;
        })
        .join(', ') || 'loading'
    );
  }
  /** a node id from the URL to select once the dataset has loaded */
  pendingSelect: string | null = null;
  /** exchanges the network has ports on (PeeringDB) */
  exchanges: Exchange[] = [];
  private readonly points: THREE.Points;
  private readonly losLines: THREE.LineSegments;
  private readonly losGeo = new THREE.BufferGeometry();

  constructor(
    private readonly scene: OrbitalScene,
    private readonly feed: FleetFeed,
  ) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    this.points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        vertexColors: true,
        size: 7,
        sizeAttenuation: false,
        depthTest: true,
        transparent: true,
        opacity: 0.95,
      }),
    );
    this.points.visible = false;
    this.points.frustumCulled = false;
    scene.scene.add(this.points);
    this.losLines = new THREE.LineSegments(
      this.losGeo,
      new THREE.LineDashedMaterial({
        color: PALETTE.signal,
        transparent: true,
        opacity: 0.5,
        dashSize: 0.004,
        gapSize: 0.004,
      }),
    );
    this.losLines.visible = false;
    this.losLines.frustumCulled = false;
    scene.scene.add(this.losLines);
  }

  /** Each source stays its own file (OSMF collective-database guideline): OSM sites, FCC filings, the PoP table. */
  async load(base: string): Promise<void> {
    // The PoP table and peering records are optional pipeline outputs: request them only in a build that has them.
    const extras = import.meta.env['VITE_GROUND_EXTRAS'] === '1';
    const files = ['ground.json', 'ground-fcc.json', 'ground-regulators.json', ...(extras ? ['pops.json'] : [])];
    const peering = extras
      ? fetch(`${base}data/peering.json`)
          .then((r) => (r.ok ? (r.json() as Promise<PeeringDoc>) : null))
          .catch(() => null)
      : Promise.resolve(null);
    const docs = await Promise.all(
      files.map(async (f) => {
        const res = await fetch(`${base}data/${f}`);
        return res.ok ? ((await res.json().catch(() => null)) as GroundDataset | null) : null;
      }),
    );
    const loaded = docs.filter((d): d is GroundDataset => d !== null);
    if (!loaded.length) return;
    this.dataset = loaded[0]!;
    this.sources = loaded;
    // a gateway's capacity scales with its antennas: the filed count where the FCC gives one
    // only the shown constellation's network: Amazon's gateways never serve Starlink and the reverse
    const op = operatorOf(this.feed.meta.namePrefix);
    this.nodes = loaded
      .flatMap((d) => d.nodes)
      .map((n) => ({
        ...n,
        operator: n.operator ?? 'SpaceX',
        dishes: n.dishes || (n.antennas ?? []).reduce((a, x) => a + x.count, 0),
      }))
      .filter((n) => n.operator === op);
    // a regulator's site replaces the mapped site it was found at, so one gateway is counted once
    const superseded = new Set(this.nodes.flatMap((n) => n.supersedes ?? []));
    this.nodes = this.nodes.filter((n) => !superseded.has(n.id));
    const pdb = op === 'SpaceX' ? await peering : null; // PeeringDB here is AS14593, Starlink's network
    if (pdb) {
      this.exchanges = pdb.exchanges;
      this.nodes.push(
        ...pdb.facilities.map((f): GroundNode => ({
          id: f.id,
          kind: 'facility',
          operator: 'SpaceX',
          facilityOperator: f.operator,
          name: f.name,
          lat: f.lat,
          lon: f.lon,
          precisionKm: 0.1,
          status: 'declared',
          dishes: 0,
          source: 'PeeringDB',
          licence: pdb.attribution,
          address: f.address,
          country: f.country,
        })),
      );
      this.sources = [...loaded, { attribution: 'PeeringDB', dataDate: pdb.fetchedAt.slice(0, 10) } as GroundDataset];
    }
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    for (const n of this.nodes) {
      const r = sphericalEcefAt(n.lat, n.lon, 0.5); // on the drawn sphere, where the map puts the site
      pos.push(r[0] * KM_TO_UNIT, r[1] * KM_TO_UNIT, r[2] * KM_TO_UNIT);
      c.set(KIND_COLOUR[n.kind] ?? PALETTE.landTundra);
      col.push(c.r, c.g, c.b);
    }
    this.points.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.points.geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  }

  /** Sites grow as the view narrows so they stay visible and clickable: 6 px for the whole Earth, up to 16 px. */
  setViewKm(viewKm: number): void {
    const px = Math.max(6, Math.min(16, 6 + 10 * (1 - Math.log10(Math.max(60, viewKm) / 60) / Math.log10(17000 / 60))));
    (this.points.material as THREE.PointsMaterial).size = px;
  }

  /** The site under a click: nearest drawn node within the click radius, skipping those behind the Earth. */
  pick(camera: THREE.Camera, clientX: number, clientY: number, width: number, height: number): string | null {
    if (!this.enabled) return null;
    const size = (this.points.material as THREE.PointsMaterial).size;
    let best: string | null = null;
    let bestD = Math.max(12, size / 2 + 6);
    const v = new THREE.Vector3();
    const toCam = new THREE.Vector3();
    for (const n of this.nodes) {
      const r = sphericalEcefAt(n.lat, n.lon, 0.5);
      v.set(r[0], r[1], r[2]).multiplyScalar(KM_TO_UNIT);
      toCam.copy(camera.position).sub(v);
      if (toCam.dot(v) <= 0) continue; // on the far side of the globe
      v.project(camera);
      if (v.z >= 1) continue;
      const d = Math.hypot(((v.x + 1) / 2) * width - clientX, ((1 - v.y) / 2) * height - clientY);
      if (d < bestD) {
        bestD = d;
        best = n.id;
      }
    }
    return best;
  }

  /** Around a site: facilities within 80 km, and exchanges whose city is within 100 km (by the local gazetteer or a
   * facility in that city). A point of presence is a city-level point, so this is "in its metro", not "inside it". */
  around(node: GroundNode): { facilities: GroundNode[]; exchanges: Exchange[] } {
    const facilities = this.nodes
      .filter((n) => n.kind === 'facility' && n.id !== node.id && haversineKm(n, node) <= 80)
      .sort((a, b) => haversineKm(a, node) - haversineKm(b, node));
    const cityAt = (city: string, country: string) =>
      CITIES.find((c) => c.name.toLowerCase() === city.toLowerCase()) ??
      this.nodes.find(
        (n) =>
          n.kind === 'facility' && n.address?.toLowerCase().includes(`${city.toLowerCase()}, ${country.toLowerCase()}`),
      );
    const exchanges = this.exchanges.filter((x) => {
      const at = cityAt(x.city, x.country);
      return at ? haversineKm(at, node) <= 100 : false;
    });
    return { facilities, exchanges };
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.points.visible = on;
    this.losLines.visible = on && this.selectedId !== null;
    if (!on) this.selectedId = null;
  }

  select(id: string | null): void {
    this.selectedId = id;
    this.losLines.visible = this.enabled && id !== null;
    this.updateLos();
  }

  /** Satellites above the gateway mask from the selected node, as ECEF segments node→satellite (geometry only). */
  updateLos(): void {
    const node = this.nodes.find((n) => n.id === this.selectedId);
    const last = this.feed.last;
    if (!node || !last || !this.enabled) return;
    const o = sphericalEcefAt(node.lat, node.lon, 0);
    const verts: number[] = [];
    for (let i = 0; i < this.feed.count; i++) {
      const r: [number, number, number] = [last.buf[i * 6]!, last.buf[i * 6 + 1]!, last.buf[i * 6 + 2]!];
      if (Number.isNaN(r[0])) continue;
      if (lookAngles(node.lat, node.lon, r).el < GATEWAY_MASK_DEG) continue;
      verts.push(
        o[0] * KM_TO_UNIT,
        o[1] * KM_TO_UNIT,
        o[2] * KM_TO_UNIT,
        r[0] * KM_TO_UNIT,
        r[1] * KM_TO_UNIT,
        r[2] * KM_TO_UNIT,
      );
    }
    this.losGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    this.losLines.computeLineDistances();
  }

  /** Count of satellites in geometric line of sight of the selected node, for the sheet. */
  losCount(): number {
    return this.losGeo.getAttribute('position')?.count / 2 || 0;
  }
}

/** A site's line of sight to a satellite: elevation, range, and whether it clears the mask (geometry only). */
export function siteLineOfSight(
  node: { lat: number; lon: number },
  satKm: [number, number, number],
  maskDeg: number,
): { el: number; rangeKm: number; inView: boolean } {
  const la = lookAngles(node.lat, node.lon, satKm);
  return { el: la.el, rangeKm: la.range, inView: la.el >= maskDeg };
}
