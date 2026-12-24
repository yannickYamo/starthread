/** Puchol 2022 regression: his US table's settings on a fleet as of his article (2 October 2022),
 * from the CelesTrak element files the Internet Archive kept on either side of that date, propagated to it with SGP4.
 * Run through `node scripts/puchol-2022.mjs`, which fetches the files and bundles this entry. */
import { readFileSync } from 'node:fs';
import { jday, propagate, twoline2satrec } from '../src/engine/orbital/satellite-shim';
import { eciToEcef, gmst, type Vec3 } from '../src/engine/orbital/frames';
import { runCountry, type CountryCells, type RunOptions } from '../src/engine/network/country';
import { assumptionsFor, type Scenario } from '../src/engine/network/levers';
import type { AssumptionSet, GatewaySite } from '../src/engine/network/ladder';

const [tleFile, label] = process.argv.slice(2) as [string, string];
const DATE = new Date('2022-10-02T12:00:00Z');
const D = process.env.STARTHREAD_DATA ?? 'public/data/';

/** The fleet at DATE, ECEF, operational altitudes only (520–600 km: raising and deorbiting satellites carry no users). */
function fleet(text: string): { positions: Float32Array; count: number; total: number } {
  const lines = text.split(/\r?\n/);
  const out: number[] = [];
  let total = 0;
  const jd = jday(DATE.getUTCFullYear(), DATE.getUTCMonth() + 1, DATE.getUTCDate(), 12, 0, 0);
  for (let i = 0; i + 2 < lines.length; i++) {
    if (!lines[i + 1]!.startsWith('1 ') || !lines[i + 2]!.startsWith('2 ')) continue;
    total++;
    const rec = twoline2satrec(lines[i + 1]!, lines[i + 2]!);
    const pv = propagate(rec, DATE);
    i += 2;
    if (!pv || typeof pv.position === 'boolean' || !pv.position) continue;
    const p = pv.position as { x: number; y: number; z: number };
    const v = pv.velocity as { x: number; y: number; z: number };
    const alt = Math.hypot(p.x, p.y, p.z) - 6378.137;
    if (alt < 520 || alt > 600) continue;
    const e = eciToEcef([p.x, p.y, p.z] as Vec3, [v.x, v.y, v.z] as Vec3, gmst(jd));
    out.push(...e.r, ...e.v);
  }
  return { positions: Float32Array.from(out), count: out.length / 6, total };
}

/** FCC SpaceX gateway sites first filed by DATE, at Puchol's eight active antennas each. */
function gateways(): GatewaySite[] {
  const doc = JSON.parse(readFileSync(D + 'ground-fcc.json', 'utf8')) as {
    nodes: { id: string; name: string; lat: number; lon: number; operator: string; kind: string; filedDate?: string }[];
  };
  return doc.nodes
    .filter((n) => n.operator === 'SpaceX' && n.kind === 'gateway' && (n.filedDate ?? '9') <= '2022-10-02')
    .map((n) => ({ id: n.id, name: n.name, lat: n.lat, lon: n.lon, status: 'licensed', dishes: 8 }));
}

/** His table (Medium, 2 October 2022), each row with the settings it states. */
const ROWS: { name: string; s: Scenario; priority: RunOptions['priority']; his: [number, number] }[] = [
  { name: '1 beam per area, 100 % TDM, nadir', s: { tdm: 1, maxBeamsPerCell: 1 }, priority: 'nadir', his: [16, 380] },
  { name: '2 beams, 25 % TDM', s: { tdm: 4, maxBeamsPerCell: 2 }, priority: 'nadir', his: [35, 180] },
  { name: '2 beams, 10 % TDM', s: { tdm: 10, maxBeamsPerCell: 2 }, priority: 'nadir', his: [71, 87] },
  {
    name: 'spread 5, 100 % TDM',
    s: { tdm: 1, beamSpreadMax: 5, maxBeamsPerCell: 1 },
    priority: 'nadir',
    his: [41, 153],
  },
  { name: 'spread 10', s: { tdm: 1, beamSpreadMax: 10, maxBeamsPerCell: 1 }, priority: 'nadir', his: [52, 113] },
  {
    name: 'spread unlimited (30)',
    s: { tdm: 1, beamSpreadMax: 30, maxBeamsPerCell: 1 },
    priority: 'nadir',
    his: [62, 85],
  },
  {
    name: '50 % TDM, spread 5, nadir',
    s: { tdm: 2, beamSpreadMax: 5, maxBeamsPerCell: 1 },
    priority: 'nadir',
    his: [67, 88],
  },
  {
    name: 'same, maximum slant',
    s: { tdm: 2, beamSpreadMax: 5, maxBeamsPerCell: 1 },
    priority: 'slant',
    his: [74, 75],
  },
  {
    name: 'max slant, 6 beams, 25 % TDM, spread 5',
    s: { tdm: 4, beamSpreadMax: 5, maxBeamsPerCell: 6 },
    priority: 'slant',
    his: [87, 71],
  },
];

const f = fleet(readFileSync(tleFile, 'utf8'));
const doc = JSON.parse(readFileSync(D + 'countries/USA.json', 'utf8')) as {
  iso3: string;
  name: string;
  cells: Omit<CountryCells, 'iso3' | 'name'>;
};
const cells: CountryCells = { iso3: doc.iso3, name: doc.name, ...doc.cells };
const base = JSON.parse(readFileSync(D + 'assumptions/gen1-puchol-2022.json', 'utf8')) as AssumptionSet;
const gw = gateways();
console.log(
  `\n${label}: ${f.total} satellites in the file, ${f.count} at 520–600 km on 2022-10-02; ${gw.length} FCC gateway sites filed by then\n`,
);
console.log('| Settings | Covered (his) | Mean per covered area, Mbps (his) | Homes at 5 Mbps |');
console.log('| --- | --- | --- | --- |');
for (const r of ROWS) {
  const m = runCountry({
    cells,
    positions: f.positions,
    count: f.count,
    gateways: gw,
    assumptions: assumptionsFor(base, r.s),
    options: {
      demandModel: 'capacity',
      priority: r.priority,
      popMin: 1,
      popMax: null,
      takeRate: 0.01,
      mbpsPerTerminal: 5,
      maskDeg: 25,
      noUmfus: false,
    },
  }).metrics;
  console.log(
    `| ${r.name} | ${(100 * m.coverage).toFixed(0)} % (${r.his[0]} %) | ${m.meanPerCoveredCellMbps.toFixed(0)} (${r.his[1]}) | ${Math.round(m.terminals / 1000)} k |`,
  );
}
