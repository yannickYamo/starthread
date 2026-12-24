import { describe, it, expect } from 'vitest';
import { groundStyle } from '../src/ground/style';
import { PALETTE } from '../src/palette';
import { R_THREE_KM } from '../src/ground/geo';
import { cameraFrame, type CameraPose } from '../src/scene/camera';

describe('ground style is painted with palette tokens only', () => {
  const tokens = new Set(Object.values(PALETTE).map((c) => c.toLowerCase()));
  const colours: string[] = [];
  JSON.stringify(groundStyle(), (_k, v: unknown) => {
    if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) colours.push(v.toLowerCase());
    return v;
  });
  it('uses at least five colours and every one is a token', () => {
    expect(colours.length).toBeGreaterThanOrEqual(5);
    for (const c of colours) expect(tokens.has(c), c).toBe(true);
  });
  it('labels places only when asked (the zoomed globe), in palette colours, with OpenFreeMap glyphs', () => {
    const s = groundStyle({ labels: true });
    const sym = s.layers.filter((l) => l.type === 'symbol');
    expect(sym.map((l) => l.id)).toEqual(['place-labels']);
    expect(s.glyphs).toContain('tiles.openfreemap.org/fonts');
    const paint = JSON.stringify(sym[0]!.paint).toLowerCase();
    for (const c of paint.match(/#[0-9a-f]{6}/g) ?? []) expect(tokens.has(c), c).toBe(true);
  });
  it('has no labels, sprites or default boundaries by default (the street scene)', () => {
    const s = groundStyle();
    expect(s.layers.some((l) => l.type === 'symbol')).toBe(false);
    expect(s.sprite).toBeUndefined();
    expect(s.layers.some((l) => l.id.includes('boundary'))).toBe(false);
  });
});

describe('camera frame shared by both engines', () => {
  const pose: CameraPose = { lat: 48.8566, lon: 2.3522, altKm: 2500, pitchDeg: 45, bearingDeg: 20 };
  const f = cameraFrame(pose);
  it('eye sits altKm from the ground point and looks down at it', () => {
    expect(f.eye.distanceTo(f.target)).toBeCloseTo(2500, 6);
    expect(f.target.length()).toBeCloseTo(R_THREE_KM, 6);
  });
  it('pitch is the angle between the view direction and the local vertical', () => {
    const view = f.target.clone().sub(f.eye).normalize();
    const angle = (view.angleTo(f.up.clone().negate()) * 180) / Math.PI;
    expect(angle).toBeCloseTo(45, 6);
  });
  it('bearing 0 puts the eye south of the ground point, bearing 90 puts it west', () => {
    const south = cameraFrame({ ...pose, bearingDeg: 0, pitchDeg: 60 });
    const west = cameraFrame({ ...pose, bearingDeg: 90, pitchDeg: 60 });
    expect(south.eye.z).toBeLessThan(south.target.z); // lower in ECEF z: further south
    const lonEye = (Math.atan2(west.eye.y, west.eye.x) * 180) / Math.PI;
    expect(lonEye).toBeLessThan(pose.lon);
  });
});

describe('night mode of the ground style', () => {
  it('darkens every fill and swaps roads to the city glow', async () => {
    const { groundStyle, nightOf } = await import('../src/ground/style');
    const { PALETTE } = await import('../src/palette');
    const lum = (hex: string) => [1, 3, 5].reduce((a, i) => a + parseInt(hex.slice(i, i + 2), 16), 0);
    expect(lum(nightOf(PALETTE.landOlive))).toBeLessThan(lum(PALETTE.landOlive));
    const day = groundStyle();
    const night = groundStyle({ night: true });
    const bg = (s: ReturnType<typeof groundStyle>) =>
      (s.layers.find((l) => l.id === 'background') as { paint: { 'background-color': string } }).paint[
        'background-color'
      ];
    expect(lum(bg(night))).toBeLessThan(lum(bg(day)));
    const road = (s: ReturnType<typeof groundStyle>) =>
      (s.layers.find((l) => l.id === 'road-major') as { paint: { 'line-color': string } }).paint['line-color'];
    expect(road(night).toLowerCase()).toBe(PALETTE.cityGlow.toLowerCase());
  });
});

describe('the drawn roof sits on the sphere, not at the geodetic ECEF point', () => {
  it('differs from the geodetic vector by about 21 km at Paris and matches the camera frame', async () => {
    const { sphericalEcef, R_THREE_KM } = await import('../src/ground/geo');
    const { observerEcef } = await import('../src/engine/orbital/frames');
    const { cameraFrame } = await import('../src/scene/camera');
    const s = sphericalEcef(48.8566, 2.3522);
    const g = observerEcef(48.8566, 2.3522);
    expect(Math.hypot(...s)).toBeCloseTo(R_THREE_KM, 6);
    const d = Math.hypot(s[0] - g[0], s[1] - g[1], s[2] - g[2]);
    expect(d).toBeGreaterThan(15);
    expect(d).toBeLessThan(25);
    const t = cameraFrame({ lat: 48.8566, lon: 2.3522, altKm: 1, pitchDeg: 0, bearingDeg: 0 }).target;
    expect(t.x).toBeCloseTo(s[0], 6);
    expect(t.z).toBeCloseTo(s[2], 6);
  });
});
