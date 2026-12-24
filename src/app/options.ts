import { CITIES } from '../ui/cities';
/** URL and environment options, parsed once (URL state; diagnostics are never on by default). */
import type { StyleOptions } from '../ground/style';
import type { Place, Precision } from '../ui/geocode';
import { parseTier, type Tier } from './quality';

export interface Options {
  /** keep drawing buffers and expose the continuity checks */
  diag: boolean;
  /** `prefers-reduced-motion` or `&skip=1`: no descent, short fades, no idle drift */
  reducedMotion: boolean;
  skip: boolean;
  /** freeze the descent at t seconds (diagnostics) */
  pauseAt: number | null;
  /** record frame times and show the report; repeat the descent `runs` times */
  perf: boolean;
  runs: number;
  buildings: StyleOptions['buildings'];
  street: { zoom: number; pitch: number } | undefined;
  /** a visit to reproduce (`?fly=lat,lon&q=label&p=precision`) */
  place: Place | null;
  /** a satellite to select on load (`&sat=NORAD`) */
  sat: number | null;
  /** which constellation's artifact to load: Starlink (default) or Amazon Leo (`&c=leo`), orbits only for Leo */
  constellation: 'starlink' | 'leo';
  /** a ground node to select on load (`&node=id`) */
  node: string | null;
  /** the sheet tab to open on load (`&tab=why`) */
  tab: string | null;
  /** a mission to open on load (`&mission=clinic`) */
  mission: string | null;
  /** a pinned quality tier (`&quality=low|medium|high`); null = automatic */
  quality: Tier | null;
  /** simulation time as minutes from now (`&t=-90`), within the clock's scrub range; null = live */
  timeOffsetMin: number | null;
}

/** A finite number from the query, or null. */
function numParam(p: URLSearchParams, key: string): number | null {
  const v = p.get(key);
  return v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
}

/** `?fly=lat,lon&q=label&p=precision` as a place, or null. */
function placeParam(p: URLSearchParams): Place | null {
  const fly = p.get('fly');
  if (!fly) return null;
  const [lat, lon] = fly.split(',').map(Number) as [number, number];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const q = p.get('q');
  return {
    lat,
    lon,
    label: q ?? `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
    precision: (p.get('p') as Precision | null) ?? 'area',
    areaName: q ?? undefined,
  };
}

export function parseOptions(search: string, reducedMotionMedia: boolean): Options {
  const p = new URLSearchParams(search);
  const build = p.get('build');
  return {
    diag: p.has('diag'),
    reducedMotion: reducedMotionMedia,
    skip: p.has('skip'),
    pauseAt: numParam(p, 'pause'),
    perf: p.has('perf'),
    runs: Math.max(1, numParam(p, 'runs') ?? 1),
    buildings: build === 'off' || build === 'settle' ? build : 'on',
    street: p.has('zoom') ? { zoom: Number(p.get('zoom')), pitch: numParam(p, 'pitch') ?? 45 } : undefined,
    place: placeParam(p),
    sat: numParam(p, 'sat'),
    constellation: p.get('c') === 'leo' ? 'leo' : 'starlink',
    node: p.get('node'),
    tab: p.get('tab'),
    mission: p.get('mission'),
    timeOffsetMin: numParam(p, 't'),
    quality: parseTier(p.get('quality')),
  };
}

/** Only share known city centres. Never copy a free-form label into the URL. */
export function writePlaceToUrl(place: Place | null): void {
  const u = new URL(location.href);
  for (const k of ['fly', 'q', 'p']) u.searchParams.delete(k);
  const city = place?.precision === 'area' && CITIES.find((c) => c.lat === place.lat && c.lon === place.lon);
  if (city) {
    u.searchParams.set('fly', `${city.lat.toFixed(5)},${city.lon.toFixed(5)}`);
    u.searchParams.set('q', city.name);
    u.searchParams.set('p', 'area');
  }
  history.replaceState(null, '', u);
}

/** Write or clear the selected satellite in the URL (the NORAD id is the stable key). */
export function writeSatToUrl(noradId: number | null): void {
  const u = new URL(location.href);
  if (noradId === null) u.searchParams.delete('sat');
  else u.searchParams.set('sat', String(noradId));
  history.replaceState(null, '', u);
}

/** Write or clear one URL parameter without a navigation. */
export function writeParam(key: string, value: string | null): void {
  const u = new URL(location.href);
  if (value === null) u.searchParams.delete(key);
  else u.searchParams.set(key, value);
  history.replaceState(null, '', u);
}
