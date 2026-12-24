/** SGP4 worker: propagates the whole fleet at 1 Hz into ECEF and computes look angles for one observer.
 * Buffers ping-pong by transfer (GitHub Pages cannot set the COOP/COEP headers SharedArrayBuffer needs). */
import { readFleet, type Fleet } from '../fleet/format';
import { satrecFromFleet, sat, jdFromDate, type Satrec } from './sgp4';
import { eciToEcef, gmst, lookAngles, geodeticAltitude, geodetic, type Vec3 } from './frames';
import type { Candidate, MainToWorker, Track, Watched, WorkerToMain } from './messages';
import { orbitRing } from './ring';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: WorkerToMain, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

let fleet: Fleet | null = null;
let recs: (Satrec | null)[] = [];
let observer: { lat: number; lon: number; h: number } | null = null;
let maskDeg = 25;
let watch: number | null = null;
/** The ranking rule: a candidate counts as stable when still above the mask this far ahead. */
const STABLE_AHEAD_S = 15;

/** ECEF position of satellite `i` at a time, or null when SGP4 fails. */
function ecefAt(i: number, date: Date): Vec3 | null {
  const rec = recs[i];
  const pv = rec ? sat.propagate(rec, date) : null;
  if (!pv) return null;
  return eciToEcef([pv.position.x, pv.position.y, pv.position.z], [0, 0, 0], gmst(jdFromDate(date))).r;
}

function stableAhead(i: number, tMs: number): boolean {
  if (!observer) return false;
  const r = ecefAt(i, new Date(tMs + STABLE_AHEAD_S * 1000));
  return r !== null && lookAngles(observer.lat, observer.lon, r, observer.h).el >= maskDeg;
}

function watchedState(i: number, r: Vec3): Watched {
  const g = geodetic(r);
  const la = observer ? lookAngles(observer.lat, observer.lon, r, observer.h) : { az: NaN, el: NaN, range: NaN };
  return { i, lat: g.lat, lon: g.lon, altKm: g.altKm, el: la.el, az: la.az, range: la.range };
}

function init(buf: ArrayBuffer): void {
  fleet = readFleet(buf);
  recs = [];
  let bad = 0;
  for (let i = 0; i < fleet.count; i++) {
    try {
      recs.push(satrecFromFleet(fleet, i));
    } catch {
      bad++;
      recs.push(null);
    }
  }
  post({ type: 'ready', count: fleet.count, bad });
}

function tick(tMs: number, buf: ArrayBuffer): void {
  if (!fleet) return;
  const n = fleet.count;
  const out = new Float32Array(buf.byteLength >= n * 6 * 4 ? buf : new ArrayBuffer(n * 6 * 4));
  const date = new Date(tMs);
  const theta = gmst(jdFromDate(date));
  const candidates: Candidate[] = [];
  let aboveHorizon = 0;
  let errors = 0;
  let watched: Watched | null = null;
  for (let i = 0; i < n; i++) {
    const rec = recs[i];
    const pv = rec ? sat.propagate(rec, date) : null;
    if (!pv) {
      errors++;
      out.fill(NaN, i * 6, i * 6 + 6);
      continue;
    }
    const e = eciToEcef(
      [pv.position.x, pv.position.y, pv.position.z],
      [pv.velocity.x, pv.velocity.y, pv.velocity.z],
      theta,
    );
    out.set(e.r, i * 6);
    out.set(e.v, i * 6 + 3);
    if (observer) {
      const la = lookAngles(observer.lat, observer.lon, e.r, observer.h);
      if (la.el > 0) aboveHorizon++;
      if (la.el >= maskDeg)
        candidates.push({ i, el: la.el, az: la.az, range: la.range, altKm: geodeticAltitude(e.r), stable: false });
    }
    if (i === watch) watched = watchedState(i, e.r);
  }
  // the published ranking rule: stable through the next slot first, then highest elevation
  for (const c of candidates) c.stable = stableAhead(c.i, tMs);
  candidates.sort((a, b) => Number(b.stable) - Number(a.stable) || b.el - a.el);
  post(
    {
      type: 'positions',
      tMs,
      buf: out.buffer,
      errors,
      aboveHorizon,
      candidateCount: candidates.length,
      candidates,
      watched,
    },
    [out.buffer],
  );
}

/** Sample a satellite's track around now with look angles from the observer; find the next mask crossing. */
function track(i: number, pastS: number, futureS: number, stepS: number, tMs = Date.now()): void {
  const n = Math.floor((pastS + futureS) / stepS) + 1;
  const samples = new Float32Array(n * 4);
  let exitS: number | null = null;
  let enterS: number | null = null;
  const nowAbove = (() => {
    const r = ecefAt(i, new Date(tMs));
    return r !== null && observer !== null && lookAngles(observer.lat, observer.lon, r, observer.h).el >= maskDeg;
  })();
  for (let k = 0; k < n; k++) {
    const dt = -pastS + k * stepS;
    const r = ecefAt(i, new Date(tMs + dt * 1000));
    if (!r) {
      samples.fill(NaN, k * 4, k * 4 + 4);
      continue;
    }
    const g = geodetic(r);
    const el = observer ? lookAngles(observer.lat, observer.lon, r, observer.h).el : NaN;
    samples.set([dt, g.lat, g.lon, g.altKm], k * 4);
    samples[k * 4 + 3] = g.altKm;
    if (dt > 0 && exitS === null && enterS === null) {
      if (nowAbove && el < maskDeg) exitS = dt;
      if (!nowAbove && el >= maskDeg) enterS = dt;
    }
  }
  const rec = recs[i];
  const ring = rec ? orbitRing(rec, tMs) : new Float32Array(0);
  const t: Track = { i, tMs, stepS, samples, exitS, enterS, ring };
  post({ type: 'track', track: t }, [samples.buffer, ring.buffer]);
}

/** The whole fleet at each requested instant, in the tick's layout (ECEF km and Earth-fixed km/s), NaN where SGP4 fails. */
function snapshot(id: number, times: number[]): void {
  const bufs = times.map((tMs) => {
    const out = new Float32Array(recs.length * 6);
    const date = new Date(tMs);
    const theta = gmst(jdFromDate(date));
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
      const pv = rec ? sat.propagate(rec, date) : null;
      if (!pv) {
        out.fill(NaN, i * 6, i * 6 + 6);
        continue;
      }
      const e = eciToEcef(
        [pv.position.x, pv.position.y, pv.position.z],
        [pv.velocity.x, pv.velocity.y, pv.velocity.z],
        theta,
      );
      out.set(e.r, i * 6);
      out.set(e.v, i * 6 + 3);
    }
    return out.buffer;
  });
  post({ type: 'snapshot', id, times, bufs }, bufs);
}

ctx.onmessage = (ev: MessageEvent<MainToWorker>) => {
  const m = ev.data;
  switch (m.type) {
    case 'init':
      init(m.fleet);
      break;
    case 'observer':
      observer = { lat: m.lat, lon: m.lon, h: m.h ?? 0 };
      if (m.maskDeg !== undefined) maskDeg = m.maskDeg;
      break;
    case 'watch':
      watch = m.i;
      break;
    case 'track':
      track(m.i, m.pastS, m.futureS, m.stepS, m.tMs);
      break;
    case 'tick':
      tick(m.tMs, m.buf);
      break;
    case 'snapshot':
      snapshot(m.id, m.times);
      break;
  }
};
