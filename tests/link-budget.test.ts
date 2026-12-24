/** The link budget against the worked example computed independently with ITU-Rpy (research note, 2026-10-27). */
import { describe, expect, it } from 'vitest';
import { beamMbps, esN0, linkFactor, rainDb, REFERENCE_MBPS, type RainGrid } from '../src/engine/network/link-budget';

const slant = (h: number, el: number) => {
  const R = 6371,
    e = (el * Math.PI) / 180;
  return Math.sqrt((R + h) ** 2 - (R * Math.cos(e)) ** 2) - R * Math.sin(e);
};

describe('the Ku beam budget', () => {
  it('gives Puchol’s 700 Mbps at zenith in clear sky', () => {
    expect(esN0(90, 550)).toBeCloseTo(13.2, 1);
    expect(REFERENCE_MBPS).toBeCloseTo(704, 0);
  });
  it('loses about a third at 25° in clear sky, from scan loss and the longer air path', () => {
    expect(esN0(25, slant(550, 25))).toBeCloseTo(10.0, 0);
    expect(beamMbps(esN0(25, slant(550, 25)))).toBeCloseTo(453, 0);
  });
  it('steps down with rain as the worked example does', () => {
    // Miami, 0.1 % of the year at zenith: 4.1 dB rain (+ clear air) -> QPSK 3/4, 340 Mbps
    expect(beamMbps(esN0(90, 550, 4.1))).toBeCloseTo(340, 0);
    // Nairobi 0.01 % at 25°: 10.7 dB -> outage
    expect(beamMbps(esN0(25, slant(550, 25), 10.7))).toBe(0);
  });
  it('never lifts a link above the ceiling', () => {
    for (let el = 25; el <= 90; el += 5) expect(linkFactor(el, slant(550, el))).toBeLessThanOrEqual(1);
    expect(linkFactor(90, 550)).toBe(1);
  });
});

describe('the rain grid', () => {
  const g: RainGrid = {
    lat0: -70,
    lon0: -180,
    stepDeg: 1,
    rows: 150,
    cols: 360,
    pPercent: [0.1, 0.01],
    elevationsDeg: [25, 40, 60, 90],
    dbPerStep: 0.25,
    data: new Uint8Array(2 * 4 * 150 * 360),
  };
  // one cell (51.5 N, 0.13 W): 4, 3, 2, 1 dB at 25/40/60/90° for 0.1 %
  const row = 121,
    col = 179;
  [16, 12, 8, 4].forEach((v, e) => (g.data[(e * 150 + row) * 360 + col] = v));
  it('reads a place, interpolates in elevation and clamps at the ends', () => {
    expect(rainDb(g, 0.1, 51.5, -0.13, 40)).toBe(3);
    expect(rainDb(g, 0.1, 51.5, -0.13, 50)).toBeCloseTo(2.5, 9);
    expect(rainDb(g, 0.1, 51.5, -0.13, 10)).toBe(4);
    expect(rainDb(g, 0.1, 51.5, -0.13, 90)).toBe(1);
  });
  it('is dry elsewhere, off the grid and for an unknown level', () => {
    expect(rainDb(g, 0.01, 51.5, -0.13, 40)).toBe(0);
    expect(rainDb(g, 0.1, 85, 0, 40)).toBe(0);
    expect(rainDb(g, 1, 51.5, -0.13, 40)).toBe(0);
  });
});
