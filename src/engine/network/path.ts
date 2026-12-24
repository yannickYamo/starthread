/** The signal path: user → satellite → (laser hops) → gateway → PoP → internet, with
 * a light-time floor per hop computed from the modeled geometry. No latency is predicted: the floor is physics, the
 * operator's own figures are quoted beside it, and congestion and routing are not guessed. */
import { lookAngles, observerEcef, type Vec3 } from '../orbital/frames';

const C_KM_PER_MS = 299.792458;
/** Fibre runs slower and longer than the great circle; ~1 ms of round trip per 100 km of route is the usual rule. */
const FIBRE_MS_PER_100KM_RTT = 1.0;

export type HopKind = 'computed' | 'inferred' | 'hypothetical' | 'not modeled';

export interface Hop {
  from: string;
  to: string;
  kind: HopKind;
  distanceKm: number;
  /** one-way light time in ms, or null when not modeled */
  oneWayMs: number | null;
  note: string;
}

export interface SignalPath {
  hops: Hop[];
  /** round-trip light-time floor over the modeled hops, ms */
  floorRttMs: number;
  /** the operator's public statement, quoted, never our number */
  operatorStatement: string;
}

const OPERATOR_STATEMENT =
  'Starlink states a 25-60 ms range on land and a 20 ms median goal; propagation is 1.8-3.6 ms per leg in its own decomposition (2024).';

export interface PathInput {
  place: { lat: number; lon: number };
  satelliteKm: Vec3;
  satelliteName: string;
  /** laser hops as satellite positions in order, empty for a direct feeder */
  relays: { name: string; km: Vec3 }[];
  gateway: { name: string; lat: number; lon: number; status: string } | null;
  pop: { name: string; lat: number; lon: number } | null;
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function greatCircleKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = 6371.0088;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180,
    dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

export function signalPath(input: PathInput): SignalPath {
  const hops: Hop[] = [];
  const user = observerEcef(input.place.lat, input.place.lon);
  const up = lookAngles(input.place.lat, input.place.lon, input.satelliteKm);
  hops.push({
    from: 'your terminal',
    to: input.satelliteName,
    kind: 'computed',
    distanceKm: up.range,
    oneWayMs: up.range / C_KM_PER_MS,
    note: `slant range at ${up.el.toFixed(0)}° elevation`,
  });
  let prev = { name: input.satelliteName, km: input.satelliteKm };
  for (const r of input.relays) {
    const d = dist(prev.km, r.km);
    hops.push({
      from: prev.name,
      to: r.name,
      kind: 'hypothetical',
      distanceKm: d,
      oneWayMs: d / C_KM_PER_MS,
      note: 'laser hop under the assumed topology; drawn only when no listed gateway is in view',
    });
    prev = r;
  }
  if (input.gateway) {
    const g = observerEcef(input.gateway.lat, input.gateway.lon);
    const d = dist(prev.km, g);
    hops.push({
      from: prev.name,
      to: input.gateway.name,
      kind: 'inferred',
      distanceKm: d,
      oneWayMs: d / C_KM_PER_MS,
      note: `nearest listed gateway in view (${input.gateway.status}); the list is incomplete`,
    });
    if (input.pop) {
      const gc = greatCircleKm(input.gateway, input.pop);
      hops.push({
        from: input.gateway.name,
        to: input.pop.name,
        kind: 'inferred',
        distanceKm: gc,
        oneWayMs: (gc / 100) * FIBRE_MS_PER_100KM_RTT * 0.5,
        note: 'terrestrial fibre to the nearest listed point of presence; route length unknown, ~1 ms per 100 km round trip assumed',
      });
    }
  } else
    hops.push({
      from: prev.name,
      to: 'gateway',
      kind: 'not modeled',
      distanceKm: NaN,
      oneWayMs: null,
      note: 'no listed gateway in view and no laser path under the assumptions',
    });
  hops.push({
    from: input.pop?.name ?? 'point of presence',
    to: 'the internet',
    kind: 'not modeled',
    distanceKm: NaN,
    oneWayMs: null,
    note: 'peering and the far end are not modeled',
  });
  const floorRttMs = 2 * hops.reduce((acc, h) => acc + (h.oneWayMs ?? 0), 0);
  void user;
  return { hops, floorRttMs, operatorStatement: OPERATOR_STATEMENT };
}
