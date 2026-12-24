/** The instrument strip and panels: DOM only, no engine imports beyond types. */
import { COPY } from './copy';
import type { Candidate } from '../engine/orbital/messages';
import type { Place } from './geocode';
import type { SimClock } from '../engine/clock';
import { SCRUB_LIMIT_MS } from '../engine/clock';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface ReadoutRow {
  noradId: number;
  el: number;
  az: number;
  altKm: number;
  shellDeg: number;
}

export function showPlace(place: Place | null): void {
  $('place-sky').hidden = !place;
  $('place-name').textContent = place?.label ?? '';
  $('place-count').textContent = '—';
}

export function showSkyCount(count: number): void {
  const label = COPY.aboveMask(count);
  if ($('place-count').textContent !== label) $('place-count').textContent = label;
}

export function setCopy(text: string, small = ''): void {
  $('copy').textContent = text;
  const s = $('small');
  s.textContent = small;
  s.hidden = !small;
}

export function setFreshness(f: { text: string; stale: boolean; snapshot: string }, replay: boolean): void {
  $('age').textContent = replay ? f.snapshot : f.text;
  $('live').classList.toggle('stale', f.stale);
  $('livelabel').textContent = replay ? 'replay' : f.stale ? 'stale' : COPY.live;
}

export function setReadouts(r: ReadoutRow | null): void {
  const box = $('readouts');
  box.hidden = !r;
  if (!r) return;
  $('r-id').textContent = String(r.noradId);
  $('r-el').textContent = `${r.el.toFixed(0)}°`;
  $('r-az').textContent = `${r.az.toFixed(0)}°`;
  $('r-alt').textContent = `${r.altKm.toFixed(0)} km`;
  $('r-shell').textContent = `${r.shellDeg.toFixed(1)}°`;
}

export function slotLabel(id: string | null, local: boolean): void {
  const label = id === null ? 'No candidate' : `${id} · ${local ? 'serving this area' : 'best placed in the sky'}`;
  if ($('copy').textContent !== label) $('copy').textContent = label;
  const reason =
    id === null
      ? 'No satellite clears the elevation limit.'
      : local
        ? id +
          ' was stable and allocated local traffic. The model keeps a stable satellite within 10% of the leading allocation.'
        : id + ' was chosen by sky position. No recent stable local allocation qualified.';
  if ($('slot-reason').textContent !== reason) $('slot-reason').textContent = reason;
}

export function setSlotCountdown(ms: number | null): void {
  const el = $('r-slot');
  el.textContent = ms === null ? '' : `${(ms / 1000).toFixed(0)} s`;
  $('slotrow').hidden = ms === null;
}

export function setChips(
  cands: readonly Candidate[],
  ids: (i: number) => number,
  activeI: number,
  pinnedI: number,
  onPick: (i: number) => void,
  nextI = -1,
): void {
  const box = $('chips');
  // the modeled link first, then next in line, then the rest: the same order and colours as the threads
  const order = [...cands].sort((a, b) => rankOf(a.i) - rankOf(b.i));
  function rankOf(i: number): number {
    return i === activeI ? 0 : i === nextI ? 1 : 2;
  }
  box.replaceChildren(
    ...order.slice(0, 6).map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className =
        'chip' +
        (c.i === activeI ? ' active' : '') +
        (c.i === nextI ? ' next' : '') +
        (c.i === pinnedI ? ' pinned' : '');
      b.textContent = `${ids(c.i)} · ${c.el.toFixed(0)}°`;
      b.title =
        c.i === activeI
          ? 'the modeled link this slot'
          : c.i === nextI
            ? 'alternate candidate'
            : 'another satellite above 25°';
      b.setAttribute('aria-pressed', String(c.i === pinnedI));
      b.addEventListener('click', () => onPick(c.i));
      return b;
    }),
  );
  box.hidden = cands.length === 0;
  $('thread-legend').hidden = cands.length === 0;
  // with no modeled link (Amazon Leo: no published slot rule) the legend keeps only the satellites above the mask
  const modeled = activeI >= 0 || nextI >= 0;
  for (const el of document.querySelectorAll<HTMLElement>('#thread-legend .lg-modeled')) el.hidden = !modeled;
  $('lg-other').textContent = modeled ? 'other satellites above 25°' : 'satellites above 25°';
}

export function flashRoof(): void {
  const el = $('hud');
  el.classList.remove('blink');
  void el.offsetWidth; // restart the animation
  el.classList.add('blink');
}

/** The landing is the explorable globe with the find panel; a journey swaps the find panel for the HUD. */
export function showLanding(show: boolean): void {
  $('find').hidden = !show;
  $('hud').hidden = show;
  $('strip').hidden = false;
  if (show) setPendingPoint(null, () => undefined);
}

/** A point the visitor clicked on the globe, offered as a start rather than started at once. */
export function setPendingPoint(p: Place | null, onStart: () => void): void {
  const box = $('pending');
  box.hidden = p === null;
  if (!p) return;
  $('pending-label').textContent =
    `${Math.abs(p.lat).toFixed(2)}°${p.lat >= 0 ? 'N' : 'S'} ${Math.abs(p.lon).toFixed(2)}°${p.lon >= 0 ? 'E' : 'W'}`;
  $<HTMLButtonElement>('start-here').onclick = onStart;
}

export function setSkipVisible(v: boolean): void {
  $('skip').hidden = !v;
}

export function setAnotherVisible(v: boolean): void {
  $('another').hidden = !v;
}

function say(message: string): void {
  $('landing-msg').textContent = message;
}

/** Wire the landing form: instant answers first (coordinates, local cities), the geocoder's
 * answers merged in when they arrive, a visible waiting state, and a failure that never blocks the visitor. */
export function bindLanding(opts: {
  instant: (q: string) => Place[];
  search: ((q: string) => Promise<Place[] | null>) & { cancel: () => void };
  locate: () => Promise<Place>;
  onPick: (p: Place) => void;
  enabled: boolean;
}): void {
  const q = $<HTMLInputElement>('q');
  const list = $('results');
  let current: Place[] = [];
  let revision = 0;
  const cancel = () => {
    revision++;
    opts.search.cancel();
    say('');
  };
  const pick = (place: Place) => {
    cancel();
    opts.onPick(place);
  };
  const render = () => {
    list.replaceChildren(...current.map((p) => resultButton(p, () => pick(p))));
    list.hidden = current.length === 0;
  };
  if (!opts.enabled) say(COPY.geocoderDown);
  q.addEventListener('input', () => {
    cancel();
    const request = revision;
    const v = q.value;
    current = opts.instant(v);
    render();
    if (v.trim().length < 3 || !opts.enabled) return say('');
    say(COPY.searching);
    opts.search(v).then(
      (r) => {
        if (request !== revision) return;
        if (r === null) return say(''); // superseded by a newer query
        const seen = new Set(current.map((p) => p.label));
        current = [...current, ...r.filter((p) => !seen.has(p.label))];
        render();
        say(current.length ? '' : COPY.noResults);
      },
      () => {
        if (request === revision) say(current.length ? '' : COPY.geocoderDown);
      },
    );
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && current[0]) pick(current[0]);
    if (e.key === 'Escape') {
      cancel();
      current = [];
      render();
    }
    if (e.key === 'ArrowDown') list.querySelector<HTMLButtonElement>('button')?.focus();
  });
  $('locate').addEventListener('click', () => {
    cancel();
    const request = revision;
    say('…');
    opts.locate().then(
      (p) => {
        if (request === revision) pick(p);
      },
      (e: Error) => request === revision && say(`Could not read your location (${e.message}).`),
    );
  });
}

function resultButton(p: Place, onPick: () => void): HTMLLIElement {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = p.label;
  b.addEventListener('click', onPick);
  li.appendChild(b);
  return li;
}

/** The threads toggle: a few by default, up to 32 on request. */
export function setThreadsToggle(total: number, showingAll: boolean, onToggle: () => void): void {
  const b = $<HTMLButtonElement>('threads-toggle');
  b.hidden = total <= FEW_THREADS;
  b.textContent = showingAll ? COPY.threadsFew : COPY.threadsSome(total);
  b.onclick = onToggle;
}

/** How many threads Explore draws unless the visitor asks for all: the modeled one plus five. */
export const FEW_THREADS = 6;

/** The time control: 1× speed, pause, 30x, and a scrub over ±3 days; anything but live is warm. */
/** The time controls; `onTime` gets the offset in whole minutes when not live (null when live), for the URL. */
export function bindTime(clock: SimClock, onTime: (minutes: string | null) => void = () => undefined): void {
  let lastT: string | null = null;
  const label = $('time-label');
  const scrub = $<HTMLInputElement>('time-scrub');
  const render = () => {
    const live = clock.isLive;
    const off = clock.offset;
    const sign = off >= 0 ? '+' : '−';
    const h = Math.abs(off) / 3600_000;
    const arrows = clock.speed > 1 ? '▷▷' : '▷';
    label.textContent =
      live || (clock.replay && clock.speed === 1 && Math.abs(off) < 1500)
        ? '1× speed'
        : clock.speed === 0
          ? `❚❚ ${sign}${h.toFixed(1)} h`
          : `${arrows} ${clock.speed}x ${sign}${h.toFixed(1)} h`;

    label.classList.toggle('warm', !live);
    $('live').classList.toggle('sim', !live);
    if (document.activeElement !== scrub) scrub.value = String(Math.round(off / 60000));
    const t = live || (clock.replay && Math.abs(off) < 1500) ? null : String(Math.round(off / 60000));
    if (t !== lastT) {
      lastT = t;
      onTime(t);
    }
  };
  clock.onChange = render;
  $('time-live').addEventListener('click', () => clock.live());
  $('time-pause').addEventListener('click', () => clock.setRate(clock.speed === 0 ? 1 : 0));
  $('time-fast').addEventListener('click', () => clock.setRate(clock.speed === 30 ? 1 : 30));
  scrub.min = String(-SCRUB_LIMIT_MS / 60000);
  scrub.max = String(SCRUB_LIMIT_MS / 60000);
  scrub.addEventListener('input', () => clock.setOffset(Number(scrub.value) * 60000));
  setInterval(render, 1000);
  render();
}

/** The constellation switch: Starlink or Amazon Leo (orbits only; nothing below "visible" is claimed for Leo). */
export function bindConstellation(current: 'starlink' | 'leo', onChange: (c: 'starlink' | 'leo') => void): void {
  const sel = $<HTMLSelectElement>('constellation');
  sel.value = current;
  sel.addEventListener('change', () => onChange(sel.value as 'starlink' | 'leo'));
  $('leo-note').hidden = current !== 'leo';
}

/** The strip's marker for anything on screen that is not the live network (a scenario, a window, a counterfactual). */
export function setProjected(text: string | null): void {
  const el = $('projected');
  el.hidden = text === null;
  el.textContent = text ? `projected · ${text}` : '';
}

/** The close view's hint: how many satellites are above the mask over the view's centre, and a way to see them. */
export function setOverheadHint(n: number | null, onStart: () => void): void {
  const box = $('overhead-hint');
  box.hidden = n === null;
  if (n === null) return;
  $('overhead-text').textContent =
    n === 0
      ? 'No satellite is above 25° over this spot right now.'
      : `${n} satellites are above 25° over this spot right now, most far beyond this view’s edges.`;
  $<HTMLButtonElement>('overhead-start').onclick = onStart;
}
