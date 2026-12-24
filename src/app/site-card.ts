/** Keep registry facts separate from simulated values in each ground site row. */
import type { Exchange, GroundNode } from './ground-network';

export interface SiteRow {
  label: string;
  value: string;
  /** where the value comes from: a filing or registry, or the model */
  kind: 'filed' | 'declared' | 'listed' | 'mapped' | 'assumed' | 'modeled';
}

export interface SiteCard {
  title: string;
  subtitle: string;
  rows: SiteRow[];
  facilities: { id: string; name: string; km: number }[];
  exchanges: { name: string; longName: string; speedGbps: number; ports: number }[];
  note: string;
}

export interface SiteContext {
  around: { facilities: GroundNode[]; exchanges: Exchange[] };
  /** satellites above the gateway mask from this site now (geometry) */
  inView: number;
  maskDeg: number;
  /** what the current place's modeled slot routes through this site, if anything */
  routed: { mbps: number; capacityMbps: number; place: string } | null;
  /** a place is set and its ladder has run */
  modelRan: boolean;
}

const KIND_LABEL: Record<GroundNode['kind'], string> = {
  gateway: 'gateway (feeder earth station)',
  pop: 'point of presence (where Starlink meets the internet)',
  facility: 'colocation facility (PeeringDB)',
  ttc: 'telemetry, tracking and command',
  unknown: 'earth station, purpose not stated',
};

function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

function ghz(lo: number, hi: number): string {
  return `${lo.toFixed(1)}–${hi.toFixed(1)} GHz`;
}

function filingRows(n: GroundNode): SiteRow[] {
  const rows: SiteRow[] = [];
  const antennas = n.antennas ?? [];
  if (antennas.length)
    rows.push({
      label: 'antennas',
      value: antennas.map((a) => `${a.count} × ${a.diameterM} m`).join(', '),
      kind: 'filed',
    });
  if (n.bands?.length) rows.push({ label: 'bands', value: n.bands.join(' and '), kind: 'filed' });
  for (const dir of ['up', 'down'] as const) {
    const f = (n.frequencies ?? []).filter((x) => x.direction === dir);
    if (f.length)
      rows.push({
        label: dir === 'up' ? 'uplink' : 'downlink',
        value: f.map((x) => `${x.band} ${ghz(x.lowGHz, x.highGHz)}`).join(', '),
        kind: 'filed',
      });
  }
  if (n.callSign) rows.push({ label: 'call sign', value: n.callSign, kind: 'filed' });
  if (n.fileNumbers?.length) rows.push({ label: 'filings', value: n.fileNumbers.join(', '), kind: 'filed' });
  if (n.filedDate || n.grantedDate)
    rows.push({
      label: 'dates',
      value: `filed ${n.filedDate ?? '—'}${n.grantedDate ? ` · granted ${n.grantedDate}` : ''}`,
      kind: 'filed',
    });
  return rows;
}

function popRows(n: GroundNode): SiteRow[] {
  const rows: SiteRow[] = [];
  if (n.code)
    rows.push({
      label: 'site code',
      value: `${n.code} (Starlink's name for this PoP: the city and state, then a site number; it appears in its reverse DNS)`,
      kind: 'listed',
    });
  if (n.iata)
    rows.push({
      label: 'airport',
      value: `${n.iata} (the PoP is placed at its city, ±${n.precisionKm} km)`,
      kind: 'listed',
    });
  if (n.prefixes)
    rows.push({ label: 'address blocks', value: `${n.prefixes} announced from this PoP`, kind: 'listed' });
  return rows;
}

function modelRows(n: GroundNode, ctx: SiteContext): SiteRow[] {
  if (n.kind !== 'gateway') return [];
  const rows: SiteRow[] = [
    { label: 'elevation mask', value: `${ctx.maskDeg}° (assumed; not in the filing)`, kind: 'assumed' },
    {
      label: 'satellites in view',
      value: `${ctx.inView} above ${ctx.maskDeg}° now (geometry, not links)`,
      kind: 'modeled',
    },
  ];
  if (ctx.routed)
    rows.push({
      label: 'links in use',
      value: `${(ctx.routed.mbps / 1000).toFixed(1)} of ${(ctx.routed.capacityMbps / 1000).toFixed(1)} Gbps routed for ${ctx.routed.place} this slot`,
      kind: 'modeled',
    });
  else
    rows.push({
      label: 'links in use',
      value: ctx.modelRan
        ? 'none routed for the current place this slot'
        : 'choose a place to see what the model routes here',
      kind: 'modeled',
    });
  return rows;
}

export function siteCard(n: GroundNode, ctx: SiteContext): SiteCard {
  const rows: SiteRow[] = [
    {
      label: 'status',
      value: n.status,
      kind:
        n.kind === 'facility'
          ? 'declared'
          : n.kind === 'pop'
            ? 'listed'
            : n.source.includes('OSM') || n.source.includes('OpenStreetMap')
              ? 'mapped'
              : 'filed',
    },
    ...(n.facilityOperator
      ? [{ label: 'building run by', value: n.facilityOperator, kind: 'declared' as const }]
      : n.operator && n.fileNumbers?.length
        ? [{ label: 'operator', value: n.operator, kind: 'filed' as const }]
        : []),
    ...(n.address ? [{ label: 'address', value: n.address, kind: 'declared' as const }] : []),
    ...filingRows(n),
    ...popRows(n),
    ...modelRows(n, ctx),
  ];
  return {
    title: n.name,
    subtitle: `${KIND_LABEL[n.kind]} · ${n.lat.toFixed(4)}°, ${n.lon.toFixed(4)}° · ${n.source}`,
    rows,
    facilities: ctx.around.facilities
      .slice(0, 8)
      .map((f) => ({ id: f.id, name: f.name, km: Math.round(kmBetween(f, n)) })),
    exchanges: ctx.around.exchanges.map((x) => ({
      name: x.name,
      longName: x.longName,
      speedGbps: x.speedGbps,
      ports: x.ports,
    })),
    note:
      n.kind === 'gateway'
        ? 'Filed values come from the operator’s FCC filings; the model’s values are this slot’s geometry and allocation, never an observed link.'
        : n.kind === 'pop' || n.kind === 'facility'
          ? 'Facilities and exchanges are what the network declares on PeeringDB; a point of presence is a city-level point.'
          : 'Mapped by OpenStreetMap volunteers; absence of detail is not evidence.',
  };
}
