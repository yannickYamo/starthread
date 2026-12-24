/** Address lookup: three tiers so a slow or absent geocoder never
 * blocks exploring. Coordinates pasted as "lat, lon" and a local city list answer instantly; Photon (komoot, keyless,
 * OSM-backed) answers when it can, debounced, cached, cancelled and timed out; the device's own geolocation and a click
 * on the globe are the other ways in. Every hit's precision is classified so a centroid is never shown as a roof. */
import { CITIES } from './cities';
export type Precision = 'house' | 'street' | 'area' | 'device' | 'point';

export interface Place {
  lat: number;
  lon: number;
  label: string;
  precision: Precision;
  /** what the centroid is of, for the precision sentence ("the centre of Lyon") */
  areaName?: string;
}

export const PHOTON = 'https://photon.komoot.io/api/';
/** The public Photon instance is best-effort and has answered in 4-6 s from here; past this we give up on it. */
export const PHOTON_TIMEOUT_MS = 8000;

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    state?: string;
    country?: string;
    postcode?: string;
    locality?: string;
    district?: string;
    osm_key?: string;
    osm_value?: string;
    type?: string;
  };
}

/** Photon's `type` is place/house/street/locality/city/district/county/state/country; osm_key narrows it. */
export function classify(p: PhotonFeature['properties']): Precision {
  if (p.housenumber || p.type === 'house') return 'house';
  if (p.type === 'street' || p.osm_key === 'highway') return 'street';
  return 'area';
}

export function labelOf(p: PhotonFeature['properties']): string {
  const first = [p.housenumber, p.street ?? p.name].filter(Boolean).join(' ');
  const parts = [
    first,
    p.name && p.name !== p.street && !p.housenumber && p.name !== first ? p.name : '',
    p.locality ?? p.district ?? '',
    p.city && p.city !== p.name ? p.city : '',
    p.country,
  ].filter((x, i, a) => x && a.indexOf(x) === i);
  return parts.join(', ');
}

export function toPlace(f: PhotonFeature): Place {
  const p = f.properties;
  const precision = classify(p);
  return {
    lon: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
    label: labelOf(p),
    precision,
    areaName: precision === 'area' ? (p.name ?? p.city ?? p.postcode ?? 'that place') : undefined,
  };
}

const cache = new Map<string, Place[]>();

export async function search(q: string, signal?: AbortSignal): Promise<Place[]> {
  const key = q.trim().toLowerCase();
  if (key.length < 3) return [];
  const hit = cache.get(key);
  if (hit) return hit;
  const url = `${PHOTON}?q=${encodeURIComponent(key)}&limit=5&lang=en`;
  const timeout = AbortSignal.timeout(PHOTON_TIMEOUT_MS);
  const res = await fetch(url, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`photon ${res.status}`);
  const json = (await res.json()) as { features: PhotonFeature[] };
  const seen = new Set<string>();
  const places = json.features.map(toPlace).filter((pl) => !seen.has(pl.label) && seen.add(pl.label));
  cache.set(key, places);
  return places;
}

/** Debounce a search box: resolves with the latest query's results, dropping stale ones. */
export function debouncedSearch(delayMs = 300) {
  let pending: (() => void) | undefined;
  function cancel() {
    pending?.();
    pending = undefined;
  }
  function lookup(q: string): Promise<Place[] | null> {
    cancel();
    // Do not send a coordinate pair or its partially typed prefix to Photon.
    if (q.trim().length < 3 || /^[+.,0-9\s-]+$/.test(q)) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => {
        search(q, ctrl.signal).then(resolve, reject);
      }, delayMs);
      pending = () => {
        clearTimeout(timer);
        resolve(null);
        ctrl.abort();
      };
    });
  }
  return Object.assign(lookup, { cancel });
}

export function locate(): Promise<Place> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('no geolocation'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'Your location', precision: 'device' }),
      (err) => reject(new Error(err.message)),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  });
}

/** "48.85, 2.35" or "48.85 2.35" or "-18.14,178.44": a point with its own precision. */
export function parseCoords(q: string): Place | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q);
  if (!m) return null;
  const lat = Number(m[1]),
    lon = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, precision: 'point' };
}

/** Instant suggestions from the local gazetteer: prefix match on the city name, accent-insensitive. */
export function localCities(q: string, limit = 5): Place[] {
  const fold = (t: string) =>
    t
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const key = fold(q.trim());
  if (key.length < 2) return [];
  return CITIES.filter((c) => fold(c.name).startsWith(key))
    .slice(0, limit)
    .map((c) => ({ lat: c.lat, lon: c.lon, label: `${c.name}, ${c.country}`, precision: 'area', areaName: c.name }));
}

/** A place from a click on the globe. */
export function pointPlace(lat: number, lon: number): Place {
  return { lat, lon, label: `${lat.toFixed(2)}, ${lon.toFixed(2)}`, precision: 'point' };
}
