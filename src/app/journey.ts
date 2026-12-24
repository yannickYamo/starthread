/** The Explore journey: the landing globe, one flight to a place, and the place's
 * free view ('ground'), all in the orbital scene with the detail map under it. One state machine owns the place, the modeled slot, the
 * threads and the HUD; the scene and the fleet feed are its inputs. */
import { Continuity } from '../engine/continuity';
import { showHistory } from '../ui/history';
import type * as THREE from 'three';
import { GlobeDetail } from './globe-detail';
import { applyPose, type CameraPose } from '../scene/camera';
import { sphericalEcef } from '../ground/geo';
import { type Assignment, nextSlot, nextInLine, msToNextSlot, sampledLink, type SlotState } from '../engine/slot';
import { operatorOf } from './ground-network';
import { COPY } from '../ui/copy';
import * as hud from '../ui/hud';
import type { Place } from '../ui/geocode';
import type { PerfRecorder } from '../diag/perf';
import type { OrbitalScene } from './scene';
import type { FleetFeed, Positions } from './fleet';
import type { Options } from './options';
import { writePlaceToUrl } from './options';
import { OrbitController, BASE_FOV_DEG, arcBetween } from './orbit';
import type { SimClock } from '../engine/clock';

export type JourneyState = 'landing' | 'descent' | 'ground' | 'follow';
/** The view a place opens at: a region about 800 km tall, where the satellites passing over it and the threads to the
 * ones above the place are in frame. The visitor zooms freely from there, in and out. */
export const ARRIVAL_VIEW_KM = 800;
/** Flight time: short hops are quick, a flight across the globe takes about six seconds. */
export function flightMs(arcRad: number, reducedMotion: boolean): number {
  return reducedMotion ? 0 : Math.round(1800 + 4200 * Math.min(1, arcRad / Math.PI));
}

export class Journey {
  state: JourneyState = 'landing';
  /** this slot's answer from the local allocation: `null` where none is modeled, `undefined` until the first arrives */
  assignment?: Assignment | null;
  private history = new Continuity();
  slot: SlotState | null = null;
  /** Called every frame by the orbital loop. */
  onFrame: (nowMs: number) => void = () => undefined;
  /** In the follow state, the pose to apply each frame. */
  followPose: (nowMs: number) => CameraPose | null = () => null;
  /** the vector map under the orbital scene when the camera comes close */
  readonly detail: GlobeDetail;
  /** A chip tap selects that satellite in the explorer. */
  onChipPick: (i: number) => void = () => undefined;
  /** The place changed (set or cleared). */
  onPlace: (p: Place | null) => void = () => undefined;
  private stateBeforeFollow: JourneyState = 'landing';
  place: Place | null = null;
  private roofKm: [number, number, number] | null = null;
  private pinned = -1;
  private showAllThreads = false;
  private run = 0;
  private runsLeft: number;
  readonly orbit: OrbitController;

  constructor(
    private readonly scene: OrbitalScene,
    private readonly feed: FleetFeed,
    private readonly opts: Options,
    private readonly perf: PerfRecorder | null,
    private readonly clock: SimClock,
  ) {
    this.runsLeft = opts.runs;
    this.orbit = new OrbitController(scene.canvas);
    this.detail = new GlobeDetail(scene, opts.diag);
    this.orbit.yaw = Math.atan2(scene.sunDir.y, scene.sunDir.x); // open on the sunlit side, whatever the hour
  }

  /** A place: one flight in the free view from wherever the visitor is, then the place's view, free to zoom. */
  start(p: Place, fly = true): void {
    this.place = p;
    this.roofKm = sphericalEcef(p.lat, p.lon); // drawn on the sphere; the worker keeps the geodetic observer for physics
    this.slot = null;
    this.assignment = undefined;
    this.history = new Continuity();
    showHistory(this.history);
    this.pinned = -1;
    writePlaceToUrl(p);
    this.feed.setObserver(p.lat, p.lon);
    this.scene.placeRoof(this.roofKm);
    hud.showPlace(p);
    if (this.slotModeled) hud.setCopy('Finding satellites…', COPY.beat5Small);
    else hud.setCopy(COPY.beat5Leo, COPY.beat5LeoSmall);
    this.onPlace(p);
    hud.showLanding(false);
    hud.setAnotherVisible(false);
    hud.setSlotCountdown(null);
    if (fly) this.fly(p);
  }

  /** The place again after a reload that kept the camera (the constellation switch): no flight, the view stays. */
  resume(p: Place): void {
    this.start(p, false);
    this.run++;
    this.state = 'descent';
    this.scene.threads.setVisible(true);
    this.arrive(p);
  }

  private fly(p: Place): void {
    this.run++;
    this.state = 'descent';
    this.scene.threads.setVisible(true);
    hud.setSkipVisible(true);
    this.perf?.mark(`descent${this.run}`);
    const o = this.orbit;
    const arc = arcBetween(
      { yaw: o.yaw, pitch: o.pitch },
      { yaw: (p.lon * Math.PI) / 180, pitch: (p.lat * Math.PI) / 180 },
    );
    const ms = this.opts.skip ? 0 : flightMs(arc, this.opts.reducedMotion);
    o.flyTo(p.lat, p.lon, ARRIVAL_VIEW_KM, ms, () => this.arrive(p));
  }

  /** The flight ended (landed, skipped or interrupted by the visitor): the place's view, free from here. */
  private arrive(p: Place): void {
    if (this.place !== p || this.state !== 'descent') return;
    this.state = 'ground';
    hud.setSkipVisible(false);
    hud.setAnotherVisible(true);
    // The first tick after observer selection supplies the new sky. The cached tick
    // may still describe the previous location, especially on a skipped flight.
    this.perf?.mark(`ground${this.run}`);
    this.perf?.endRun(this.run);
    if (--this.runsLeft > 0) setTimeout(() => this.fly(p), 1000);
    else this.perf?.finish();
  }

  /** Simulation time now (the satellites are drawn at this instant). */
  simNow(): number {
    return this.clock.now();
  }

  /** A new place without the flight (a mission jump). */
  jump(p: Place): void {
    this.start(p);
    this.skipToGround();
  }

  /** The threads shown and their ranks, chosen on each worker tick and drawn every frame. */
  /** Starlink only: the modeled 15 s slot, its link and next in line */
  get slotModeled(): boolean {
    return operatorOf(this.feed.meta.namePrefix) === 'SpaceX';
  }

  private threadSet: { sats: number[]; activeIdx: number; nextIdx: number } = { sats: [], activeIdx: -1, nextIdx: -1 };

  /** Every frame: each thread ends where its satellite is drawn now (the tick's position plus velocity × elapsed time,
   * exactly as the satellite shader extrapolates), so threads move as smoothly as the satellites. */
  private drawThreads(nowMs: number): void {
    const last = this.feed.last;
    if (!this.roofKm || !last || !this.threadSet.sats.length) return;
    const dt = Math.min(2, Math.max(0, (nowMs - last.tMs) / 1000));
    const b = last.buf;
    const positions = this.threadSet.sats.map((i): [number, number, number] => {
      const k = i * 6;
      return [b[k]! + b[k + 3]! * dt, b[k + 1]! + b[k + 4]! * dt, b[k + 2]! + b[k + 5]! * dt];
    });
    this.scene.threads.update(this.roofKm, positions, this.threadSet.activeIdx, this.threadSet.nextIdx);
  }

  private recordChoice(slot: SlotState, time: number) {
    const name = slot.active < 0 ? null : this.feed.fleet.nameNum[slot.active]!;
    const norad = slot.active < 0 ? null : this.feed.fleet.noradId[slot.active]!;
    // The history counts allocated links where an allocation is modeled, as the forecast does; see `sampledLink`.
    const link = sampledLink(slot, this.assignment);
    if (link !== undefined) this.history.sample(time, link === null ? null : this.feed.fleet.noradId[link]!);
    showHistory(this.history);
    hud.slotLabel(name ? `STARLINK-${name}` : norad === null ? null : `NORAD ${norad}`, slot.local === true);
  }

  /** Threads, readouts and chips from the latest candidates; the blink when the modeled slot changes. */
  onPositions = (p: Positions): void => {
    if (!this.place || !this.roofKm || this.state === 'landing') return;
    hud.showSkyCount(p.candidateCount);
    const prev = this.slot;
    // the 15 s slot and its handover rule are Starlink's (ADR-009); nothing is modeled for Amazon Leo
    const slot = this.slotModeled
      ? nextSlot(this.slot, p.candidates, p.tMs, this.assignment)
      : { active: -1, since: this.clock.now() };
    this.slot = slot;
    if (this.state !== 'follow' && this.slotModeled) this.recordChoice(slot, p.tMs);
    const changed = prev !== null && prev.active !== slot.active && slot.active >= 0;
    // the modeled link, then the alternate, then the rest
    const following = this.slotModeled ? nextInLine(slot.active, p.candidates) : -1;
    const rank = (i: number) => (i === slot.active ? 0 : i === following ? 1 : 2);
    const ordered = [...p.candidates].sort((a, b) => rank(a.i) - rank(b.i));
    // The ribbon pool is bounded. Selection above uses the entire sky.
    const shown = ordered.slice(0, this.showAllThreads ? 32 : hud.FEW_THREADS);
    this.threadSet = {
      sats: shown.map((c) => c.i),
      activeIdx: shown.findIndex((c) => c.i === slot.active),
      nextIdx: shown.findIndex((c) => c.i === following),
    };
    this.drawThreads(this.clock.now());
    if (changed) hud.flashRoof();
    this.refreshPanels(p, slot);
  };

  private refreshPanels(p: Positions, slot: SlotState): void {
    const pinnedUp = this.pinned >= 0 && p.candidates.some((x) => x.i === this.pinned);
    const show = p.candidates.find((c) => c.i === (pinnedUp ? this.pinned : slot.active));
    const ids = this.feed.fleet.noradId;
    hud.setReadouts(
      show
        ? { noradId: ids[show.i]!, el: show.el, az: show.az, altKm: show.altKm, shellDeg: this.feed.shellDeg(show.i) }
        : null,
    );
    hud.setChips(
      p.candidates,
      (i) => ids[i]!,
      slot.active,
      this.pinned,
      (i) => {
        this.pinned = this.pinned === i ? -1 : i;
        this.onPositions(this.feed.last!);
      },
      this.threadSet.sats[this.threadSet.nextIdx] ?? -1,
    );
    hud.setThreadsToggle(p.candidates.length, this.showAllThreads, () => {
      this.showAllThreads = !this.showAllThreads;
      this.onPositions(this.feed.last!);
    });
  }

  /** Skip (Space, Esc, the button): land now. */
  skipToGround(): void {
    if (this.state === 'descent') this.orbit.endFlight(true);
  }

  /** Follow a satellite (or show a region from above) from the landing or a place. */
  async startFollow(): Promise<void> {
    if (this.state === 'follow' || this.state === 'descent') return;
    this.stateBeforeFollow = this.state;
    this.state = 'follow';
    hud.setAnotherVisible(false);
    await Promise.resolve();
  }

  /** A fixed pose high over a point (Mission Control's region view), drawn by the orbital scene like a follow. */
  private overviewPose: CameraPose | null = null;

  get overview(): boolean {
    return this.overviewPose !== null;
  }

  async showOverview(lat: number, lon: number, altKm = 900): Promise<void> {
    this.overviewPose = { lat, lon, altKm, pitchDeg: 0, bearingDeg: 0 };
    await this.startFollow();
  }

  hideOverview(): void {
    if (!this.overviewPose) return;
    this.overviewPose = null;
    this.stopFollow();
  }

  /** Back to where the follow started: the place's free view, or the landing. */
  stopFollow(): void {
    if (this.state !== 'follow') return;
    this.state = this.stateBeforeFollow === 'ground' ? 'ground' : 'landing';
    hud.setAnotherVisible(this.state === 'ground');
  }

  backToLanding(): void {
    this.orbit.endFlight(false);
    this.state = 'landing';
    this.place = null;
    this.threadSet = { sats: [], activeIdx: -1, nextIdx: -1 };
    this.onPlace(null);
    this.scene.threads.setVisible(false);
    this.scene.placeRoof(null);
    hud.setReadouts(null);
    hud.setChips(
      [],
      () => 0,
      -1,
      -1,
      () => undefined,
    );
    hud.setSlotCountdown(null);
    hud.setAnotherVisible(false);
    hud.showLanding(true);
    writePlaceToUrl(null);
  }

  /** Every frame: the free view in every state but follow (landing, flight and place share one camera). */
  loop = (): void => {
    const now = this.clock.now();
    this.scene.updateSun(now);
    this.scene.threads.setTime(now / 1000);
    this.onFrame(now);
    let detailPose: CameraPose | null;
    if (this.state === 'follow') {
      resetLens(this.scene.camera); // only the free view zooms with the lens
      detailPose = this.overviewPose ?? this.followPose(now);
      if (detailPose) applyPose(this.scene.camera, detailPose);
    } else {
      this.orbit.apply(this.scene.camera, performance.now(), this.opts.reducedMotion);
      detailPose = this.orbit.pose();
    }
    if (this.state === 'ground' || this.state === 'descent')
      hud.setSlotCountdown(this.slotModeled ? msToNextSlot(now) : null);
    if (this.place) this.drawThreads(now);
    this.detail.frame(detailPose);
    this.scene.updateSky(now);
    this.scene.renderer.render(this.scene.scene, this.scene.camera);
  };
}

/** The base lens (MapLibre's field of view and a near plane for orbital distances) for every view but the free one. */
function resetLens(camera: THREE.PerspectiveCamera): void {
  if (camera.fov === BASE_FOV_DEG && camera.near === 0.01) return;
  camera.fov = BASE_FOV_DEG;
  camera.near = 0.01;
  camera.updateProjectionMatrix();
}
