/** Starthread Explore (Release A) entry: load the fleet, build the orbital scene, start the feed, wire the landing and
 * the HUD, and hand control to the journey. Diagnostics live on `globalThis.__starthread` when `?diag=1`. */
import { bindWorld } from './app/world-map';
import { Governor, initialTier, machineHints, startGovernor } from './app/quality';
import { makeSatellites, type SatelliteLayer } from './scene/globe';
import { createOrbitalScene } from './app/scene';
import { loadFleet, startFleetFeed, dataDir } from './app/fleet';
import { SimClock } from './engine/clock';
import { writeParam } from './app/options';
import { Journey } from './app/journey';
import { Explorer } from './app/explorer';
import { scenarioOf } from './app/understand';
import { pointPlace } from './ui/geocode';
import { parseOptions, writePlaceToUrl } from './app/options';
import { freshness } from './app/freshness';
import { preloadGround } from './ground/map';
import { startPerf } from './diag/perf';
import * as hud from './ui/hud';
import { debouncedSearch, locate, localCities, parseCoords } from './ui/geocode';

const opts = parseOptions(location.search, matchMedia('(prefers-reduced-motion: reduce)').matches);
const canvas = document.getElementById('scene') as HTMLCanvasElement;
writePlaceToUrl(opts.place);
const scene = createOrbitalScene(canvas, import.meta.env.BASE_URL, opts.diag);
const perf = opts.perf ? startPerf(__COMMIT__, [canvas]) : null;
const clock = new SimClock();
function fleetError() {
  document.getElementById('livelabel')!.textContent = 'unavailable';
  document.getElementById('age')!.textContent = 'Fleet data unavailable. Reload to try again.';
  document.getElementById('landing-foot')!.textContent = 'Fleet data unavailable. Reload to try again.';
}
const loaded = await loadFleet(dataDir(import.meta.env.BASE_URL, opts.constellation)).catch((error: unknown) => {
  fleetError();
  throw error;
});
const { meta } = loaded;
if (freshness(meta, Date.now()).stale) {
  clock.useReplay(meta.buildMs);
  const reset = document.getElementById('time-live')!;
  document.getElementById('time-scrub')!.setAttribute('aria-label', 'Scrub time, minutes from replay');
  reset.textContent = 'Reset';
  reset.title = 'Return to the fleet replay';
}
let sats: SatelliteLayer | null = null;

const feed = startFleetFeed(
  loaded,
  {
    onError: fleetError,
    onReady() {
      sats = makeSatellites(meta.count);
      scene.scene.add(sats.mesh);
      explorer.sats = sats; // shell isolation and picking need the layer
      document.getElementById('count-landing')!.textContent = meta.count.toLocaleString();
      if (opts.place) {
        if (restoredView) journey.resume(opts.place);
        else journey.start(opts.place);
      }
      if (opts.sat !== null) explorer.selectByQuery(opts.sat);
    },
    onPositions(p) {
      sats?.update(p.buf);
      hud.setFreshness(freshness(meta, Date.now()), clock.replay);
      // The journey first: at a slot boundary the explorer's solve starts from the slot still on screen.
      journey.onPositions(p);
      explorer.onPositions(p);
    },
    onTrack(t) {
      explorer.selection.onTrack(t);
    },
  },
  () => clock.now(),
);
const journey = new Journey(scene, feed, opts, perf, clock);
const explorer = new Explorer(scene, feed, journey, import.meta.env.BASE_URL);
journey.onChipPick = (i) => explorer.select(i);
const restoredView = takeView();
if (restoredView) {
  journey.orbit.yaw = restoredView.yaw;
  journey.orbit.pitch = restoredView.pitch;
  journey.orbit.setView(restoredView.viewKm);
}
const clearWorld = bindWorld(scene, feed, explorer, journey);
journey.onPlace = (p) => {
  clearWorld();
  explorer.setPlace(p);
};
scene.renderer.setAnimationLoop(() => {
  sats?.setTime(clock.now(), feed.last?.tMs ?? 0);
  journey.loop();
});

/** The camera carried across the constellation switch's reload, so the view stays where the visitor left it. The key
 * is a literal: these run before later module constants are initialised. */
function saveView(): void {
  const o = journey.orbit;
  try {
    sessionStorage.setItem('starthread.view', JSON.stringify({ yaw: o.yaw, pitch: o.pitch, viewKm: o.viewKm }));
  } catch {
    /* storage blocked: the switch still works, with the arrival flight */
  }
}
function takeView(): { yaw: number; pitch: number; viewKm: number } | null {
  try {
    const v = sessionStorage.getItem('starthread.view');
    sessionStorage.removeItem('starthread.view');
    return v ? (JSON.parse(v) as { yaw: number; pitch: number; viewKm: number }) : null;
  } catch {
    return null;
  }
}

/** The landing: address box with instant local answers, device location, and a click on the globe. */
function bindLanding(): void {
  const photon = debouncedSearch(300);
  hud.bindLanding({
    enabled: meta.flags?.geocoderEnabled !== false,
    locate,
    onPick: (p) => journey.start(p),
    instant: (q) => {
      const c = parseCoords(q);
      return c ? [c] : localCities(q);
    },
    search: photon,
  });
  canvas.addEventListener('click', (e) => {
    if (journey.orbit.consumedClick) return; // a drag turned the globe; it is not a pick
    const i = explorer.pickOrbital(e.clientX, e.clientY);
    if (i !== null) return explorer.select(i);
    const site = explorer.pickSite(e.clientX, e.clientY);
    if (site) return explorer.openSite(site);
    if (journey.state !== 'landing') return;
    const pt = explorer.globePoint(e.clientX, e.clientY);
    if (!pt) return;
    const place = pointPlace(pt.lat, pt.lon);
    hud.setPendingPoint(place, () => journey.start(place)); // offered, not started: the visitor decides
  });
}

function bindControls(): void {
  document.getElementById('skip')!.addEventListener('click', () => void journey.skipToGround());
  document.getElementById('another')!.addEventListener('click', () => journey.backToLanding());
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    // Escape lands the flight wherever focus is (it is still in the address box after Enter); Space only when not typing
    const typing = document.activeElement?.tagName === 'INPUT';
    if (journey.state !== 'descent' && e.key === 'Escape' && !typing) {
      // Escape lets go of what is selected: the satellite first, then the ground site
      if (explorer.selection.index !== null) explorer.select(null);
      else if (explorer.ground.selectedId !== null) {
        explorer.ground.select(null);
        writeParam('node', null);
        explorer.renderGround();
      } else if (!document.getElementById('sheet')!.hidden) document.getElementById('sheet-close')!.click();
      return;
    }
    if (journey.state === 'descent' && (e.key === 'Escape' || (e.key === ' ' && !typing))) {
      e.preventDefault();
      void journey.skipToGround();
    }
  });
  const helpBtn = document.getElementById('helpbtn')!;
  helpBtn.addEventListener('click', () => {
    const legend = document.getElementById('legend')!;
    legend.hidden = !legend.hidden;
    helpBtn.setAttribute('aria-expanded', String(!legend.hidden));
  });
}

const governor = new Governor(
  opts.quality ?? initialTier(machineHints(scene.renderer.getContext())),
  opts.quality !== null,
);
startGovernor(governor, () => [
  scene,
  ...[journey.detail.map].filter((g): g is NonNullable<typeof g> => g !== null),
  { setQuality: (_s, tier) => (document.body.dataset['quality'] = `${tier}${opts.quality ? ' (pinned)' : ' (auto)'}`) },
]);

bindLanding();
bindControls();
if (opts.timeOffsetMin !== null) clock.setOffset(opts.timeOffsetMin * 60000);
hud.bindTime(clock, (t) => writeParam('t', t));
hud.bindConstellation(opts.constellation, (c) => {
  writeParam('c', c === 'leo' ? 'leo' : null);
  writeParam('sat', null); // catalogue numbers belong to one constellation
  saveView();
  location.reload(); // a different artifact and worker: a reload, with the camera carried across it
});
if (opts.node) explorer.ground.pendingSelect = opts.node;
explorer.restore(opts.tab, opts.mission);
if (opts.place) preloadGround();
else hud.showLanding(true);

if (opts.diag || opts.perf) {
  (globalThis as { __starthread?: unknown }).__starthread = {
    journey,
    feed,
    scene,
    explorer,
    get quality() {
      return { tier: governor.tier, p90: governor.p90 };
    },
    get state() {
      return journey.state;
    },
    get slot() {
      return journey.slot;
    },
    get candidates() {
      return feed.last?.candidates ?? [];
    },
    /** the current slot's problem and browser allocations, for the Python reference (M3) */
    exportScenario: () =>
      journey.place
        ? scenarioOf(explorer.understand, {
            modelVersion: __COMMIT__,
            fleetBuildMs: meta.buildMs,
            constellation: opts.constellation,
            place: journey.place,
          })
        : null,
    /** the slot under every assumption set, region extent and what-if (M3 sensitivity) */
    sensitivity: () => explorer.understand.sensitivity(),
  };
}
