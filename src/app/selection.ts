/** One selected satellite, by NORAD id, across both engines: a marker that moves with the
 * satellite every frame, its sampled track in both scenes, the inspector's numbers, and the Follow pose. The selection
 * key is the catalogue id so the list, the globe, the map and the URL all agree. */
import * as THREE from 'three';
import { KM_TO_UNIT } from '../scene/globe';
import type { Track, Watched } from '../engine/orbital/messages';
import type { CameraPose } from '../scene/camera';
import type { OrbitalScene } from './scene';
import type { FleetFeed } from './fleet';
import { PALETTE } from '../palette';

/** How far around now the ground track is sampled, and how often: half an orbit each way (one Starlink orbit is
 * about 94 min), so the map shows one full revolution of the ground track. The globe draws the orbit ring itself. */
export const TRACK_PAST_S = 47 * 60;
export const TRACK_FUTURE_S = 47 * 60;
export const TRACK_STEP_S = 15;

export interface SelectionView {
  i: number;
  noradId: number;
  name: string;
  watched: Watched | null;
  track: Track | null;
}

function ringSprite(): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = PALETTE.signal;
  g.lineWidth = 5;
  g.beginPath();
  g.arc(32, 32, 24, 0, Math.PI * 2);
  g.stroke();
  const mat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true });
  mat.sizeAttenuation = false;
  const sp = new THREE.Sprite(mat);
  sp.scale.setScalar(0.05);
  sp.visible = false;
  sp.renderOrder = 11;
  return sp;
}

/** Compass heading of the ground track from an Earth-fixed velocity at a sub-point (degrees from north). */
export function trackHeading(latDeg: number, lonDeg: number, v: [number, number, number]): number {
  const la = (latDeg * Math.PI) / 180,
    lo = (lonDeg * Math.PI) / 180;
  const east = -Math.sin(lo) * v[0] + Math.cos(lo) * v[1];
  const north = -Math.sin(la) * Math.cos(lo) * v[0] - Math.sin(la) * Math.sin(lo) * v[1] + Math.cos(la) * v[2];
  return (Math.atan2(east, north) * 180) / Math.PI;
}

export class Selection {
  private i: number | null = null;
  private watched: Watched | null = null;
  private track: Track | null = null;
  private readonly marker = ringSprite();
  private readonly line: THREE.Line;
  /** the far side of the orbit, faint and dashed through the globe, so the ring always reads as a full circle */
  private readonly lineBehind: THREE.Line;
  private readonly lineGeo = new THREE.BufferGeometry();
  private readonly tmp = new THREE.Vector3();
  private lastTrackAt = 0;
  onChange: (view: SelectionView | null) => void = () => undefined;

  constructor(
    private readonly scene: OrbitalScene,
    private readonly feed: FleetFeed,
  ) {
    scene.scene.add(this.marker);
    const mat = new THREE.LineBasicMaterial({ color: PALETTE.signal, transparent: true, opacity: 0.85 });
    this.line = new THREE.Line(this.lineGeo, mat);
    this.line.frustumCulled = false;
    this.line.visible = false;
    this.line.renderOrder = 2;
    scene.scene.add(this.line);
    const behind = new THREE.LineDashedMaterial({
      color: PALETTE.signal,
      transparent: true,
      opacity: 0.45,
      dashSize: 0.012,
      gapSize: 0.01,
      depthTest: false,
      depthWrite: false,
    });
    this.lineBehind = new THREE.Line(this.lineGeo, behind);
    this.lineBehind.frustumCulled = false;
    this.lineBehind.visible = false;
    this.lineBehind.renderOrder = 1;
    scene.scene.add(this.lineBehind);
  }

  get index(): number | null {
    return this.i;
  }

  get noradId(): number | null {
    return this.i === null ? null : this.feed.fleet.noradId[this.i]!;
  }

  /** Resolve a NORAD id or a STARLINK-nnnn name to a fleet index. */
  find(query: string | number): number | null {
    const ids = this.feed.fleet.noradId;
    const num = typeof query === 'number' ? query : Number(String(query).trim());
    if (Number.isFinite(num)) for (let k = 0; k < ids.length; k++) if (ids[k] === num) return k;
    const m = /(?:starlink|kuiper|leo)[-\s]?(\d+)/i.exec(String(query));
    if (m) {
      const n = Number(m[1]);
      const names = this.feed.fleet.nameNum;
      for (let k = 0; k < names.length; k++) if (names[k] === n) return k;
    }
    return null;
  }

  name(i: number): string {
    const prefix = this.feed.meta.namePrefix ?? 'STARLINK';
    const n = this.feed.fleet.nameNum[i]!;
    if (!n && prefix === 'STARLINK') return `NORAD ${this.feed.fleet.noradId[i]}`;
    return `${prefix}-${prefix === 'KUIPER' ? String(n).padStart(5, '0') : n}`; // Kuiper names are zero-padded in the catalogue
  }

  select(i: number | null): void {
    this.i = i;
    this.watched = null;
    this.track = null;
    this.lastTrackAt = 0;
    this.marker.visible = i !== null;
    this.line.visible = false;
    this.lineBehind.visible = false;
    this.feed.watch(i);
    if (i !== null) this.feed.requestTrack(i, TRACK_PAST_S, TRACK_FUTURE_S, TRACK_STEP_S);
    this.emit();
  }

  /** The worker's per-tick state of the watched satellite; the track is refreshed once a minute. */
  onWatched(w: Watched | null): void {
    if (this.i === null || !w || w.i !== this.i) return;
    this.watched = w;
    if (Date.now() - this.lastTrackAt > 60_000) {
      this.lastTrackAt = Date.now();
      this.feed.requestTrack(this.i, TRACK_PAST_S, TRACK_FUTURE_S, TRACK_STEP_S);
    }
    this.emit();
  }

  onTrack(t: Track): void {
    if (t.i !== this.i) return;
    this.track = t;
    // the globe shows the orbit itself (a closed ring through the satellite); the map shows the ground track
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k + 2 < t.ring.length; k += 3)
      if (!Number.isNaN(t.ring[k]!))
        pts.push(new THREE.Vector3(t.ring[k], t.ring[k + 1], t.ring[k + 2]).multiplyScalar(KM_TO_UNIT));
    this.lineGeo.setFromPoints(pts);
    this.lineBehind.computeLineDistances();
    this.line.visible = this.lineBehind.visible = pts.length > 1;
    this.emit();
  }

  private emit(): void {
    const i = this.i;
    this.onChange(
      i === null
        ? null
        : { i, noradId: this.feed.fleet.noradId[i]!, name: this.name(i), watched: this.watched, track: this.track },
    );
  }

  /** Current ECEF km of the selected satellite, interpolated between worker ticks. */
  positionKm(nowMs: number): [number, number, number] | null {
    const last = this.feed.last;
    if (this.i === null || !last) return null;
    const b = last.buf,
      k = this.i * 6,
      dt = Math.min(2, Math.max(0, (nowMs - last.tMs) / 1000));
    return [b[k]! + b[k + 3]! * dt, b[k + 1]! + b[k + 4]! * dt, b[k + 2]! + b[k + 5]! * dt];
  }

  /** Keep the marker's pixel size whatever the lens: `k` is tan(fov/2) over the base lens's (narrower lens, smaller k). */
  setLensScale(k: number): void {
    this.marker.scale.setScalar(0.05 * k);
  }

  /** Every frame: the marker on the selected satellite, where it is drawn this frame. */
  frame(nowMs: number): void {
    const p = this.positionKm(nowMs);
    if (p) this.marker.position.copy(this.tmp.set(p[0], p[1], p[2]).multiplyScalar(KM_TO_UNIT));
  }

  /** The camera pose that follows the satellite: above its sub-point, looking along the track. */
  followPose(nowMs: number): CameraPose | null {
    const p = this.positionKm(nowMs);
    const last = this.feed.last;
    if (!p || !last || this.i === null) return null;
    const r = Math.hypot(p[0], p[1], p[2]);
    const lat = (Math.asin(p[2] / r) * 180) / Math.PI;
    const lon = (Math.atan2(p[1], p[0]) * 180) / Math.PI;
    const k = this.i * 6;
    const bearing = trackHeading(lat, lon, [last.buf[k + 3]!, last.buf[k + 4]!, last.buf[k + 5]!]);
    return { lat, lon, altKm: 2200, pitchDeg: 35, bearingDeg: bearing };
  }
}
