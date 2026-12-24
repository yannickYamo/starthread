/** How many satellites are above the mask over a point: the count the close view cannot show. From straight above,
 * a 60 km view rarely holds a satellite, although dozens fly over that ground's sky at once (their sub-points spread
 * over a thousand kilometres), so the close view says how many there are and offers the view from the ground. */
import { lookAngles } from '../engine/orbital/frames';
import * as hud from '../ui/hud';
import { pointPlace } from '../ui/geocode';
import type { Journey } from './journey';
import type { Positions } from './fleet';

export function countAboveMask(buf: Float32Array, count: number, lat: number, lon: number, maskDeg = 25): number {
  let n = 0;
  for (let i = 0; i < count; i++) {
    const x = buf[i * 6]!;
    if (Number.isNaN(x)) continue;
    if (lookAngles(lat, lon, [x, buf[i * 6 + 1]!, buf[i * 6 + 2]!]).el >= maskDeg) n++;
  }
  return n;
}

/** Below this view (km of ground, top to bottom) the hint appears. */
export const HINT_BELOW_VIEW_KM = 500;

/** Every worker tick: in a close free view, show how many satellites fly over its centre, with the way to see them. */
export function overheadHint(journey: Journey, p: Positions, count: number): void {
  const o = journey.orbit;
  if (journey.state !== 'landing' || o.viewKm > HINT_BELOW_VIEW_KM) {
    hud.setOverheadHint(null, () => undefined);
    return;
  }
  const { lat, lon } = o.pose();
  hud.setOverheadHint(countAboveMask(p.buf, count, lat, lon), () => journey.start(pointPlace(lat, lon)));
}
