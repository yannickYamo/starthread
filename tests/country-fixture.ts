/** Deterministic Walker shell, demand grid and feeder inputs for country allocation tests. */
import { polygonToCells, cellToLatLng } from 'h3-js';
import type { CountryCells, CountryInput, RunOptions } from '../src/engine/network/country';
import type { AssumptionSet } from '../src/engine/network/ladder';
import { assumptionsFor, type Scenario } from '../src/engine/network/levers';
const v = <T>(value: T) => ({ value, provenance: 'assumed' as const, source: '' });
const A: AssumptionSet = {
  id: 't',
  title: 't',
  units: 'Mbps',
  userMaskDeg: v(25),
  gatewayMaskDeg: v(25),
  beamsPerSatellite: v(48),
  mbpsPerBeam: v(700),
  tdm: v(1),
  gatewayMbpsPerDish: v(10000),
  gatewayDefaultDishes: v(8),
  laserMbpsPerLink: v(2000),
  laserNeighbours: v(4),
  laserMaxRangeKm: v(2600),
  laserHopLimit: v(2),
  backgroundWeight: v(0.8),
  gatewayStatusesCounted: v(['licensed']),
  gsoExclusionDeg: v(10),
  nadirFootprintCells: v(1),
  beamSpreadMax: v(1),
  maxBeamsPerCell: v<number | null>(1),
  gatewayKaUpGHzFull: v(2.1),
  satelliteFeederMbps: v<number | null>(null),
};

/** A Walker shell at t = 0: `planes` × `per` satellites, circular, inclination `inc`, altitude `alt` (ECEF km). */
function walker(planes: number, per: number, incDeg: number, alt: number): Float32Array {
  const out = new Float32Array(planes * per * 6);
  const a = 6378.137 + alt,
    i = (incDeg * Math.PI) / 180;
  for (let p = 0; p < planes; p++)
    for (let k = 0; k < per; k++) {
      const O = (2 * Math.PI * p) / planes,
        u = (2 * Math.PI * k) / per + (Math.PI * p) / (planes * per);
      out.set(
        [
          a * (Math.cos(O) * Math.cos(u) - Math.sin(O) * Math.sin(u) * Math.cos(i)),
          a * (Math.sin(O) * Math.cos(u) + Math.cos(O) * Math.sin(u) * Math.cos(i)),
          a * Math.sin(u) * Math.sin(i),
        ],
        (p * per + k) * 6,
      );
    }
  return out;
}

/** A synthetic country: every res-5 cell of a lat/lon box, population falling off from its centre. */
function boxCountry(lat0: number, lat1: number, lon0: number, lon1: number): CountryCells {
  const h3 = polygonToCells(
    [
      [lat0, lon0],
      [lat0, lon1],
      [lat1, lon1],
      [lat1, lon0],
    ],
    5,
  );
  const ll = h3.map((h) => cellToLatLng(h));
  const cLat = (lat0 + lat1) / 2,
    cLon = (lon0 + lon1) / 2;
  return {
    iso3: 'TST',
    name: 'Testland',
    h3,
    lat: ll.map((x) => x[0]),
    lon: ll.map((x) => x[1]),
    population: ll.map(([la, lo]) => Math.round(20000 * Math.exp(-((la - cLat) ** 2 + (lo - cLon) ** 2) / 8))),
  };
}

const shell = walker(72, 22, 53, 550);
const country = boxCountry(36, 42, -100, -90);
// a 3 × 3 grid of full-plan gateways over the box, so beams rather than gateways bind in the lever tests
const gateways = [37, 39, 41].flatMap((lat, a) =>
  [-98, -95, -92].map((lon, b) => ({
    id: `g${a}${b}`,
    name: `G${a}${b}`,
    lat,
    lon,
    status: 'licensed',
    dishes: 8,
    kaUpGHz: 2.1,
    kaUpNoUmfusGHz: 1.25,
  })),
);
const OPTS: RunOptions = {
  demandModel: 'capacity',
  priority: 'nadir',
  popMin: 0,
  popMax: null,
  takeRate: 0.01,
  mbpsPerTerminal: 5,
  maskDeg: 25,
  noUmfus: false,
};
const input = (s: Scenario = {}, o: Partial<RunOptions> = {}): CountryInput => ({
  cells: country,
  positions: shell,
  count: shell.length / 6,
  gateways,
  assumptions: assumptionsFor(A, s),
  options: { ...OPTS, ...o, noUmfus: s.noUmfus ?? o.noUmfus ?? false },
});

export { v, A, boxCountry, shell, country, gateways, OPTS, input };
