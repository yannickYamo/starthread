/** The fleet feed: load `fleet.bin` and `meta.json`, keep the ids and inclinations on the main thread for the readouts,
 * and run the SGP4 worker at 1 Hz. */
import { readFleet, type Fleet } from '../engine/fleet/format';
import type { Candidate, MainToWorker, Track, Watched, WorkerToMain } from '../engine/orbital/messages';

export interface Meta {
  /** 'STARLINK' or 'KUIPER': names are the prefix plus the stored number */
  namePrefix?: string;
  count: number;
  buildMs: number;
  epochAgeH?: { median: number };
  flags?: { geocoderEnabled?: boolean };
}

export interface Positions {
  tMs: number;
  buf: Float32Array;
  aboveHorizon: number;
  candidateCount: number;
  candidates: Candidate[];
  watched: Watched | null;
}

export interface FleetFeed {
  meta: Meta;
  fleet: Fleet;
  count: number;
  /** the latest positions, once the worker has answered */
  last: Positions | null;
  setObserver(lat: number, lon: number): void;
  /** Ask the worker to report one satellite's state every tick (null to stop). */
  watch(i: number | null): void;
  /** Ask for a sampled track; answered through `onTrack`. */
  requestTrack(i: number, pastS: number, futureS: number, stepS: number): void;
  /** ECEF km of satellite `i` from the last tick. */
  satPos(i: number): [number, number, number];
  shellDeg(i: number): number;
  /** The whole fleet at each time in the tick's layout (ECEF km, Earth-fixed km/s), propagated in the orbital worker. */
  snapshots(times: number[]): Promise<Float32Array[]>;
}

/** Artifacts live under `data/` (Starlink) or `data/leo/` (Amazon Leo); same format, same pipeline. */
export function dataDir(base: string, constellation: 'starlink' | 'leo'): string {
  return constellation === 'leo' ? `${base}data/leo/` : `${base}data/`;
}

export async function loadFleet(dir: string): Promise<{ meta: Meta; buf: ArrayBuffer; fleet: Fleet }> {
  const [metadata, binary] = await Promise.all([fetch(`${dir}meta.json`), fetch(`${dir}fleet.bin`)]);
  if (!metadata.ok || !binary.ok) throw new Error('Fleet data unavailable');
  const meta = (await metadata.json()) as Meta & { version: number };
  const buf = await binary.arrayBuffer();
  const fleet = readFleet(buf);
  if (
    !fleet.count ||
    !Number.isFinite(fleet.buildMs) ||
    meta.version !== fleet.version ||
    meta.count !== fleet.count ||
    meta.buildMs !== fleet.buildMs
  )
    throw new Error('Fleet data and metadata do not match');
  return { meta, buf, fleet };
}

function snapshotRequests(send: (m: MainToWorker) => void) {
  let nextSnapshot = 1;
  const waiting = new Map<
    number,
    { resolve: (b: Float32Array[]) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  let failed = false;
  return {
    failed: () => failed,
    fail() {
      failed = true;
      for (const entry of waiting.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Orbit propagation failed'));
      }
      waiting.clear();
    },
    receive(m: Extract<WorkerToMain, { type: 'snapshot' }>) {
      const entry = waiting.get(m.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      entry.resolve(m.bufs.map((b) => new Float32Array(b)));
      waiting.delete(m.id);
    },
    request: (times: number[]) =>
      new Promise<Float32Array[]>((resolve, reject) => {
        if (failed) return reject(new Error('Orbit propagation unavailable'));
        const id = nextSnapshot++;
        send({ type: 'snapshot', id, times });
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error('Orbit propagation timed out'));
        }, 60000);
        waiting.set(id, { resolve, reject, timer });
      }),
  };
}
/** Only one propagation can be in flight. A place change invalidates the old
 * answer and asks for a fresh one as soon as the worker is free. */
export function observerTicks(request: () => void) {
  let pending = false,
    invalid = false;
  function tick() {
    if (pending) return;
    pending = true;
    request();
  }
  return {
    tick,
    changed() {
      invalid = pending;
      tick();
    },
    accept() {
      pending = false;
      if (!invalid) return true;
      invalid = false;
      tick();
      return false;
    },
  };
}

export function startFleetFeed(
  { meta, buf, fleet }: Awaited<ReturnType<typeof loadFleet>>,
  handlers: {
    onError: () => void;
    onReady: () => void;
    onPositions: (p: Positions) => void;
    onTrack: (t: Track) => void;
  },
  now: () => number = Date.now,
): FleetFeed {
  // readFleet copies every array before the original buffer moves to the worker.
  const count = meta.count;
  const worker = new Worker(new URL('../engine/orbital/worker.ts', import.meta.url), { type: 'module' });
  const send = (m: MainToWorker, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
  const ticks = observerTicks(() => send({ type: 'tick', tMs: now(), buf: new ArrayBuffer(count * 24) }));
  const snapshots = snapshotRequests(send);
  let interval: ReturnType<typeof setInterval>;
  worker.onerror = worker.onmessageerror = () => {
    if (snapshots.failed()) return;
    clearInterval(interval);
    worker.terminate();
    feed.last = null;
    snapshots.fail();
    handlers.onError();
  };
  const feed: FleetFeed = {
    meta,
    fleet,
    count,
    last: null,
    setObserver: (lat, lon) => {
      send({ type: 'observer', lat, lon, maskDeg: 25 });
      if (feed.last) feed.last = { ...feed.last, candidates: [], candidateCount: 0, aboveHorizon: 0 };
      ticks.changed();
    },
    watch: (i) => send({ type: 'watch', i }),
    requestTrack: (i, pastS, futureS, stepS) => send({ type: 'track', i, pastS, futureS, stepS, tMs: now() }),
    satPos(i) {
      const b = feed.last!.buf;
      return [b[i * 6]!, b[i * 6 + 1]!, b[i * 6 + 2]!];
    },
    shellDeg: (i) => (fleet.inclo[i]! * 180) / Math.PI,
    snapshots: snapshots.request,
  };
  worker.onmessage = (ev: MessageEvent<WorkerToMain>) => {
    const m = ev.data;
    if (m.type === 'ready') {
      handlers.onReady();
      ticks.tick();
      interval = setInterval(ticks.tick, 1000);
    } else if (m.type === 'positions') {
      if (!ticks.accept()) return;
      feed.last = {
        tMs: m.tMs,
        buf: new Float32Array(m.buf),
        aboveHorizon: m.aboveHorizon,
        candidateCount: m.candidateCount,
        candidates: m.candidates,
        watched: m.watched,
      };
      handlers.onPositions(feed.last);
    } else if (m.type === 'track') handlers.onTrack(m.track);
    else if (m.type === 'snapshot') {
      snapshots.receive(m);
    }
  };
  send({ type: 'init', fleet: buf }, [buf]);
  return feed;
}
