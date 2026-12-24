/** The capacity model's rules (ADR-016): which (cell, satellite) pairs are links and how many cells share a beam on
 * each, what a gateway carries given its antennas and filed spectrum, and what a satellite's own feeders carry. The
 * regional ladder and the country runs build their problems with these, so both apply the same physics. */
import type { Vec3 } from '../orbital/frames';
import { elevationDeg, footprintCells, gsoSeparationDeg, gsoSeparationLowerBoundDeg, type Site } from './geometry';
import type { AssumptionSet, GatewaySite, WhatIf } from './ladder';

const DEG = 180 / Math.PI;

/** The link rules in force: the assumption set's values with the what-ifs over them. */
export interface LinkRules {
  maskDeg: number;
  gsoDeg: number;
  tdm: number;
  spreadMax: number;
  nadirCells: number;
}

export function linkRules(a: AssumptionSet, w: WhatIf): LinkRules {
  return {
    maskDeg: w.maskDeg,
    gsoDeg: a.gsoExclusionDeg.value,
    tdm: a.tdm.value,
    spreadMax: a.beamSpreadMax.value,
    nadirCells: a.nadirFootprintCells.value,
  };
}

/** A link from a cell to a satellite, or null: above the mask and clear of the GSO arc. Its share is the TDM factor
 * times the spread its footprint allows (ADR-016 §2, §4). */
export function linkFor(st: Site, r: Vec3, rules: LinkRules): { el: number; share: number } | null {
  // most satellites a bucket search offers are below the mask: reject those on squares, without a root or an arcsine
  const dx = r[0] - st.o[0],
    dy = r[1] - st.o[1],
    dz = r[2] - st.o[2];
  const up = dx * st.up[0] + dy * st.up[1] + dz * st.up[2];
  const sm = Math.sin(rules.maskDeg / DEG);
  if (sm > 0 && (up <= 0 || up * up < sm * sm * (dx * dx + dy * dy + dz * dz) * (1 - 1e-9))) return null;
  const el = elevationDeg(st, r);
  if (el < rules.maskDeg) return null;
  // the bound decides most links in a few operations; the search runs only where the arc may be close
  if (
    rules.gsoDeg > 0 &&
    gsoSeparationLowerBoundDeg(st, r) < rules.gsoDeg &&
    gsoSeparationDeg(st, r, rules.gsoDeg) < rules.gsoDeg
  )
    return null;
  const spread =
    rules.spreadMax > 1
      ? Math.max(1, Math.min(rules.spreadMax, Math.floor(footprintCells(st, r, rules.nadirCells))))
      : 1;
  return { el, share: rules.tdm * spread };
}

/** A site's share of the full Ka uplink plan: its filed uplink over the plan (capped at 1), or 1 when nothing is
 * filed (assumed full). With `noUmfus`, the filed uplink outside 27.5–28.35 GHz. */
export function spectrumShare(g: GatewaySite, a: AssumptionSet, noUmfus = false): number {
  const filed = noUmfus ? g.kaUpNoUmfusGHz : g.kaUpGHz;
  return filed === undefined ? 1 : Math.min(1, filed / a.gatewayKaUpGHzFull.value);
}

/** Per-satellite feeder capacity from the assumption set, or nothing when it is uncapped. */
export function feederCapFor(a: AssumptionSet, Sn: number): { feederCap?: Float64Array } {
  const v = a.satelliteFeederMbps.value;
  return v === null ? {} : { feederCap: new Float64Array(Sn).fill(v) };
}

/** Gateway capacity: antennas × per-antenna rate × the site's spectrum share. */
export function gatewayCapacity(g: GatewaySite, a: AssumptionSet, noUmfus = false): number {
  return (g.dishes || a.gatewayDefaultDishes.value) * a.gatewayMbpsPerDish.value * spectrumShare(g, a, noUmfus);
}
