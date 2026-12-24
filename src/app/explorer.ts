/** The exploration surfaces on top of the journey: selecting and following one satellite, the complete overhead
 * list, and the ground network. Owns the sheet and the picking; the journey owns the camera. */
import { frameCountry } from './country-data';
import { forecastCard } from '../ui/forecast';
import * as THREE from 'three';
import { KM_TO_UNIT, type SatelliteLayer } from '../scene/globe';
import { SOURCE } from '../engine/fleet/format';
import type { Positions, FleetFeed } from './fleet';
import type { Place } from '../ui/geocode';
import type { Journey } from './journey';
import type { OrbitalScene } from './scene';
import { Selection, type SelectionView } from './selection';
import { GroundNetwork, operatorOf, siteLineOfSight } from './ground-network';
import { writeSatToUrl, writeParam } from './options';
import * as sheet from '../ui/sheet';
import { shellsOf, type Shell } from '../engine/shells';
import { Understand } from './understand';
import { MissionControl } from './mission';
import { BASE_FOV_DEG } from './orbit';
import { renderGroundPane } from './ground-panel';
import { overheadHint } from './overhead';
import { FleetOffice } from './fleet-office';
import { signalPath } from '../engine/network/path';
import type { Ladder } from '../engine/network/ladder';
import { GreedyState } from '../engine/network/greedy';
import { showLocal, regionDescription } from '../ui/local';
import { CountryRun } from './country-run';

export class Explorer {
  readonly selection: Selection;
  readonly ground: GroundNetwork;
  readonly understand: Understand;
  readonly mission: MissionControl;
  readonly countryRun: CountryRun;
  readonly fleetOffice = new FleetOffice();
  private query = '';
  private sort: sheet.SortKey = 'el';
  private following = false;
  private readonly ray = new THREE.Raycaster();
  private shells: Shell[] = [];
  private shellSelected: number | null = null;
  /** the Three.js satellite layer, set once the fleet is ready, for dimming */
  sats: Pick<SatelliteLayer, 'setDim' | 'pixelSize'> | null = null;

  constructor(
    private readonly scene: OrbitalScene,
    private readonly feed: FleetFeed,
    private readonly journey: Journey,
    base: string,
  ) {
    this.selection = new Selection(scene, feed);
    this.ground = new GroundNetwork(scene, feed);
    this.understand = new Understand(feed, this.ground, base);
    this.mission = new MissionControl(
      this.understand,
      scene,
      journey,
      {
        modelVersion: __COMMIT__,
        constellation: 'starlink',
      },
      feed,
    );
    this.countryRun = new CountryRun(scene, feed, this.understand, base, (country) =>
      frameCountry(journey.orbit, country),
    );
    this.mission.overlayOverride = () => this.countryRun.showing;
    const updateForecast = forecastCard();
    this.understand.onChange = (l) => {
      showLocal(l, this.understand);
      this.journey.assignment = this.understand.assignment(l);
      updateForecast(l, this.understand, feed.fleet);
      this.renderProvenance();
      this.renderWhy(l);
      this.mission.onLadder();
    };
    this.loadData(base);
    this.bindFrame();
    this.bindSheet();
  }

  private loadData(base: string): void {
    void this.ground.load(base).then(() => {
      this.ground.setEnabled(true); // the first screen shows the documented ground network
      if (this.ground.pendingSelect) this.ground.select(this.ground.pendingSelect);
      this.renderGround();
      this.renderProvenance();
      if (operatorOf(this.feed.meta.namePrefix) === 'SpaceX') {
        void this.understand.load().then(() => {
          document.getElementById('why-open')!.hidden = false;
        });
        void this.countryRun.init().then(() => {
          document.getElementById('coverage-open')!.hidden = this.countryRun.index.length === 0;
        });
      } else sheet.modelNotRun(); // the model's assumption sets are Starlink's; Amazon has published none
    });
    void this.fleetOffice.load(base).then(() => this.renderFleet());
  }

  private bindFrame(): void {
    const { scene, journey } = this;
    this.selection.onChange = (v) => this.renderInspector(v);
    journey.onFrame = (now) => {
      // sprites drawn at a fixed screen size scale with the lens; undo that so markers stay the same size when zooming
      const k = Math.tan((scene.camera.fov * Math.PI) / 360) / Math.tan((BASE_FOV_DEG * Math.PI) / 360);
      scene.setLensScale(k);
      scene.threads.setLensScale(k);
      this.selection.setLensScale(k);
      this.selection.frame(now);
      this.ground.setViewKm(journey.orbit.viewKm);
    };
    journey.followPose = (now) => this.selection.followPose(now);
  }

  private bindSheet(): void {
    const { feed, scene } = this;
    const tab = (t: sheet.Tab, coverage = false): void => {
      // the Coverage button shows Mission's country run alone; any tab click shows the full pane
      sheet.openSheet(t, coverage);
      writeParam('tab', t === 'sky' ? null : t);
      this.renderProvenance();
      if (t === 'fleet') this.renderFleet();
      if (t === 'why') this.renderWhy(this.understand.ladder);
      if (t === 'mission') this.mission.render();
      else if (!this.countryRun.showing) scene.cells.clear(); // the demand cells belong to Mission Control
    };
    document.getElementById('why-open')!.addEventListener('click', () => tab('why'));
    // the coverage simulation: Mission's country run, opened on the place's country with its people on the map
    document.getElementById('coverage-open')!.addEventListener('click', () => {
      tab('mission', true);
      void this.countryRun.open(this.journey.place?.lat, this.journey.place?.lon);
    });
    sheet.bindSheet({
      tab: (t) => tab(t),
      close: () => {
        sheet.closeSheet();
        if (!this.countryRun.showing) scene.cells.clear(); // a country map stays until cleared
        writeParam('tab', null);
      },
      search: (q) => {
        this.query = q;
        if (feed.last) this.renderSky(feed.last);
      },
      sort: (k) => {
        this.sort = k;
        if (feed.last) this.renderSky(feed.last);
      },
    });
  }

  /** One line under every pane: which data versions and which assumption set the numbers on screen come from. */
  renderProvenance(): void {
    const built = new Date(this.feed.meta.buildMs).toISOString().slice(0, 16).replace('T', ' ');
    const ground = this.ground.sourceSummary();
    const parts = [
      `elements built ${built} UTC (CelesTrak)`,
      `ground: ${ground}`,
      this.understand.region
        ? `region ${this.understand.region.name}: ${this.understand.region.source.name.split(',')[0]}`
        : null,
      this.understand.assumptions && !document.body.classList.contains('coverage-mode')
        ? `place assumptions ${this.understand.assumptions.id}`
        : null,
      `model ${__COMMIT__}`,
      document.body.dataset['quality'] ? `rendering ${document.body.dataset['quality']}` : null,
    ];
    const el = document.getElementById('provenance');
    if (el) el.textContent = parts.filter(Boolean).join(' · ');
  }

  /** A shared link's sheet tab and mission, applied once the data they need has loaded. */
  restore(tab: string | null, mission: string | null): void {
    const tabs: sheet.Tab[] = ['sky', 'sat', 'ground', 'fleet', 'why', 'mission'];
    const t = mission ? 'mission' : tabs.find((x) => x === tab);
    if (!t) return;
    sheet.openSheet(t);
    this.renderProvenance();
    if (t === 'fleet') this.renderFleet();
    if (t === 'mission') {
      this.mission.render();
      if (mission) void this.understand.ready.then(() => this.mission.pickMission(mission));
    }
  }

  /** Select by fleet index; `open` shows the inspector. */
  /** A new place for the ladder. */
  setPlace(p: Place | null): void {
    this.countryRun.resetPlace();
    void this.understand.setPlace(p);
    // the model's cell grid is drawn for Starlink only; Amazon's grid is unknown
    const starlink = operatorOf(this.feed.meta.namePrefix) === 'SpaceX';
    if (p && starlink) this.scene.homeCell.set(p.lat, p.lon);
    else this.scene.homeCell.clear();
  }

  select(i: number | null, open = true): void {
    this.selection.select(i);
    writeSatToUrl(this.selection.noradId);
    if (i !== null && open) sheet.openSheet('sat');
    if (i === null && this.following) void this.toggleFollow();
  }

  selectByQuery(q: string | number): boolean {
    const i = this.selection.find(q);
    if (i !== null) this.select(i);
    return i !== null;
  }

  async toggleFollow(): Promise<void> {
    if (this.following) {
      this.following = false;
      this.journey.stopFollow();
    } else if (this.selection.index !== null) {
      this.following = true;
      await this.journey.startFollow();
    }
    if (this.feed.last) this.selection.onWatched(this.feed.last.watched);
  }

  /** Every worker tick. */
  onPositions(p: Positions): void {
    overheadHint(this.journey, p, this.feed.count);
    this.understand.onTick(p.tMs, this.journey.slot);
    this.selection.onWatched(p.watched);
    this.renderSky(p);
    this.ground.updateLos();
    this.applyDim(p);
  }

  /** Which satellites stay bright: a selected shell, else at a place every satellite above its mask (so the threads'
   * satellites stand out from the eleven thousand others), else all of them. */
  private applyDim(p: Positions | null = this.feed.last): void {
    let mask: Uint8Array | null = null;
    if (this.shellSelected !== null) {
      mask = new Uint8Array(this.feed.count);
      for (const i of this.shells.find((s) => s.inclDeg === this.shellSelected)?.indices ?? []) mask[i] = 1;
    } else if (this.journey.place && p?.candidates.length) {
      mask = new Uint8Array(this.feed.count);
      for (const c of p.candidates) mask[c.i] = 1;
    }
    this.sats?.setDim(mask);
  }

  private renderSky(p: Positions): void {
    const q = this.query.trim().toLowerCase();
    const ids = this.feed.fleet.noradId;
    const rows = p.candidates
      .map((c) => ({
        i: c.i,
        noradId: ids[c.i]!,
        name: this.selection.name(c.i),
        el: c.el,
        az: c.az,
        shellDeg: this.feed.shellDeg(c.i),
        stable: c.stable,
      }))
      .filter((r) => !q || r.name.toLowerCase().includes(q) || String(r.noradId).includes(q))
      .sort((a, b) => (this.sort === 'el' ? b.el - a.el : this.sort === 'az' ? a.az - b.az : a.shellDeg - b.shellDeg));
    const searchHits: sheet.SkyModel['searchHits'] = [];
    if (q.length >= 3 && rows.length === 0) {
      const hit = this.selection.find(q);
      if (hit !== null) searchHits.push({ i: hit, noradId: ids[hit]!, name: this.selection.name(hit) });
    }
    const active = this.journey.slot?.active ?? -1;
    const placed = this.journey.place !== null;
    sheet.renderSky(
      {
        placed,
        aboveHorizon: p.aboveHorizon,
        aboveMask: p.candidateCount,
        activeId: active >= 0 ? ids[active]! : null,
        rows: placed ? rows : [],
        searchHits,
      },
      (i) => this.select(i),
    );
  }

  private renderInspector(v: SelectionView | null): void {
    const model =
      v === null
        ? null
        : {
            ...v,
            shellDeg: this.feed.shellDeg(v.i),
            source: SOURCE[this.feed.fleet.source[v.i]!] ?? 'gp',
            epochAgeH: (Date.now() / 86400000 + 2440587.5 - this.feed.fleet.epochJd[v.i]!) * 24,
            following: this.following,
            aboveMask: !!v.watched && v.watched.el >= 25,
            preferred: this.journey.slot?.active === v.i,
            site: this.siteLine(v.i),
          };
    sheet.renderInspector(model, { follow: () => void this.toggleFollow(), deselect: () => this.select(null) });
  }

  /** Geometry between the selected satellite and the selected ground site: elevation, slant range, in view. */
  private siteLine(i: number): string | null {
    const node = this.ground.nodes.find((n) => n.id === this.ground.selectedId);
    if (!node || !this.feed.last) return null;
    const los = siteLineOfSight(node, this.feed.satPos(i), 25);
    return `${node.name}: ${los.inView ? 'in view' : 'not in view'} · ${los.el.toFixed(0)}° · ${los.rangeKm.toFixed(0)} km`;
  }

  /** The allocated satellite's hops: relays from its feeder route, its gateway, the nearest listed PoP. */
  private pathFor(l: Ladder): ReturnType<typeof signalPath> | null {
    const v = l.verdicts.find((x) => x.rung === 'allocated');
    const place = this.journey.place;
    const problem = l.problem;
    if (!v || !place || !problem) return null;
    const s = l.satIndex.indexOf(v.i);
    const route = s >= 0 ? new GreedyState(problem).bestPath(s) : null;
    const relays = (route?.edges ?? []).map((e) => {
      const to = problem.laser[e]!.to;
      const si = l.satIndex[to]!;
      return { name: this.selection.name(si), km: this.feed.satPos(si) };
    });
    const gw = v.gateway ? (this.ground.nodes.find((n) => n.name === v.gateway) ?? null) : null;
    const pops = this.ground.nodes.filter((n) => n.kind === 'pop');
    const pop =
      gw && pops.length
        ? pops.map((n) => ({ n, d: (n.lat - gw.lat) ** 2 + (n.lon - gw.lon) ** 2 })).sort((a, b) => a.d - b.d)[0]!.n
        : null;
    return signalPath({
      place,
      satelliteKm: this.feed.satPos(v.i),
      satelliteName: this.selection.name(v.i),
      relays,
      gateway: gw ? { name: gw.name, lat: gw.lat, lon: gw.lon, status: gw.status } : null,
      pop: pop ? { name: pop.name, lat: pop.lat, lon: pop.lon } : null,
    });
  }

  renderWhy(l: Ladder | null): void {
    const u = this.understand;
    sheet.renderWhy(
      {
        ladder: l,
        assumptionTitle: u.assumptions ? `${u.assumptions.title} (${u.assumptions.id})` : 'loading assumptions…',
        regionLine: regionDescription(u.region),
        maskDeg: u.whatIf.maskDeg,
        demandMultiplier: u.whatIf.demandMultiplier,
        disabled: u.whatIf.disabledGateways,
        path: l ? this.pathFor(l) : null,
        name: (i) => this.selection.name(i),
        noradId: (i) => this.feed.fleet.noradId[i]!,
      },
      {
        mask: (d) => u.setWhatIf({ maskDeg: d }),
        demand: (x) => u.setWhatIf({ demandMultiplier: x }),
        gateway: (id) => u.toggleGateway(id),
        pick: (i) => this.select(i),
      },
    );
  }

  renderFleet(): void {
    if (!this.shells.length) this.shells = shellsOf(this.feed.fleet);
    sheet.renderFleet(
      this.shells,
      this.feed.count,
      this.shellSelected,
      this.feed.meta.namePrefix ?? 'STARLINK',
      (incl) => {
        this.shellSelected = incl;
        this.applyDim();
        this.renderFleet();
      },
    );
    this.renderFleetOffice();
  }

  /** The Fleet Office sections; the batch button hands over to Mission. */
  private renderFleetOffice(): void {
    if ((this.feed.meta.namePrefix ?? 'STARLINK') !== 'STARLINK') return; // the filed plan is Starlink's
    this.fleetOffice.render(this.feed.fleet, this.shells, this.shellSelected, {
      rerender: () => this.renderFleetOffice(),
      batch: () => {
        sheet.openSheet('mission');
        this.mission.testBatch();
      },
    });
  }
  renderGround(): void {
    renderGroundPane(this.ground, this.understand, () => this.renderGround());
  }

  /** A ground site clicked on the globe: show the network, select it and open its card. */
  openSite(id: string): void {
    if (!this.ground.enabled) this.ground.setEnabled(true);
    this.ground.select(id);
    writeParam('node', id);
    sheet.openSheet('ground');
    this.renderGround();
  }

  /** The ground site under a click on the globe, if any. */
  pickSite(clientX: number, clientY: number): string | null {
    return this.ground.pick(this.scene.camera, clientX, clientY, innerWidth, innerHeight);
  }

  /** Turn the globe to face a point, keeping the zoom (a country picked in Coverage). */
  /** Pick a satellite under a click in the orbital scene (nearest projected point within `radiusPx`). */
  /** Pick the satellite under a click on the globe: positions extrapolated to this frame exactly as the shader draws
   * them (a satellite moves 7.6 km a second, many pixels when zoomed in), and a target at least 14 px or half the
   * drawn disc plus a margin, whichever is larger. */
  pickOrbital(clientX: number, clientY: number, radiusPx = 14): number | null {
    const last = this.feed.last;
    if (!last) return null;
    const cam = this.scene.camera;
    const W = innerWidth,
      H = innerHeight;
    const v = new THREE.Vector3();
    const dt = (this.journey.simNow() - last.tMs) / 1000;
    // the typical satellite is at about 500 km: its distance from the camera sets the drawn size
    const drawn = this.sats?.pixelSize(Math.max(0.02, cam.position.length() - 1 - 500 * KM_TO_UNIT), H, cam.fov) ?? 3;
    let best = -1,
      bestD = Math.max(radiusPx, drawn / 2 + 8);
    for (let i = 0; i < this.feed.count; i++) {
      const k = i * 6;
      v.set(
        last.buf[k]! + last.buf[k + 3]! * dt,
        last.buf[k + 1]! + last.buf[k + 4]! * dt,
        last.buf[k + 2]! + last.buf[k + 5]! * dt,
      ).multiplyScalar(KM_TO_UNIT);
      const toSat = v.clone().sub(cam.position);
      const t = Math.max(0, Math.min(1, -cam.position.dot(toSat) / toSat.lengthSq()));
      if (cam.position.clone().addScaledVector(toSat, t).lengthSq() < 1) continue;
      v.project(cam);
      if (v.z >= 1) continue;
      const d = Math.hypot(((v.x + 1) / 2) * W - clientX, ((1 - v.y) / 2) * H - clientY);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best >= 0 ? best : null;
  }

  /** A click on the globe at the landing: the point under the cursor, for a journey from there. */
  globePoint(clientX: number, clientY: number): { lat: number; lon: number } | null {
    this.ray.setFromCamera(
      new THREE.Vector2((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1),
      this.scene.camera,
    );
    const hit = this.ray.intersectObject(this.scene.globe.mesh, false)[0];
    if (!hit) return null;
    const p = hit.point.normalize();
    return { lat: (Math.asin(p.z) * 180) / Math.PI, lon: (Math.atan2(p.y, p.x) * 180) / Math.PI };
  }
}
