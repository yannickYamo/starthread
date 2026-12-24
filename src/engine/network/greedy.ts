/** Greedy and demand-aware heuristics on the shared formulation, a line-for-line port of
 * `alloc/greedy.py`: every unit a satellite carries (background included) leaves through a direct gateway or a laser
 * path of at most `maxHops` edges to a satellite with one; routing is greedy on residual capacities, fewest hops first,
 * then the widest bottleneck. The demand-aware variant re-orders cells with a seeded generator and keeps the best. */
import { type Allocation, type Problem, C, G, L, S, linkCap, linkCells, objective, served } from './model';

export class InfeasibleError extends Error {}

export interface GreedyOptions {
  /** Continuity for one cell (`row`), remapped into this slot's sparse problem: the previous slot's link (`prior`, -1
   * when none) and the other stable links in order of preference. */
  continuity?: { row: number; links: number[]; prior: number };
  /** record why each satellite stopped serving each cell (default true; the ladder needs it, a country run does not) */
  recordReasons?: boolean;
  /** called every 2,000 cells or links with (done, total) */
  onProgress?: (done: number, total: number) => void;
}

/** A feeder route for one satellite: laser edge indices, the gateway, and the residual bottleneck. */
export interface Route {
  edges: number[];
  gateway: number;
  bottleneck: number;
}

export class GreedyState {
  readonly a: Float64Array;
  readonly b: Float64Array;
  readonly y: Float64Array;
  readonly f: Float64Array;
  readonly gwUsed: Float64Array;
  /** traffic each satellite sends down its own feeders */
  readonly feederUsed: Float64Array;
  /** beams in use per satellite, in beams: a link sharing a beam k ways occupies 1/k */
  readonly beamsUsed: Float64Array;
  /** beams assigned per cell, against maxBeamsPerCell */
  readonly cellBeams: Float64Array;
  /** traffic including background, counted against beams × beamCap */
  readonly satUsed: Float64Array;
  readonly unmet: Float64Array;
  /** why a cell stopped being served: per cell, per satellite tried */
  readonly reasons = new Map<number, Map<number, string>>();
  // Residual capacity only decreases during one solve. A failed route cannot reopen.
  private readonly unreachable: Uint8Array;
  private readonly n: number;
  private readonly k: number;
  /** per satellite: the gateways it sees directly, and its outgoing laser edges (index into p.laser) */
  private readonly feederOf: number[][];
  private readonly adj: { to: number; idx: number }[][];
  /** the search queue of `bestPath`, reused: every satellite enters at most once per search */
  private readonly bfs: {
    node: Int32Array;
    parent: Int32Array;
    edge: Int32Array;
    bn: Float64Array;
    seen: Int32Array;
    slot: Int32Array;
    stamp: number;
  };

  constructor(
    readonly p: Problem,
    /** country runs skip the per-satellite reasons (memory) and report progress */
    private readonly opts: GreedyOptions = {},
  ) {
    this.unreachable = new Uint8Array(S(p));
    this.n = C(p);
    this.k = G(p);
    this.a = new Float64Array(L(p));
    this.b = new Float64Array(L(p));
    this.cellBeams = new Float64Array(this.n);
    this.y = new Float64Array(S(p) * this.k);
    this.f = new Float64Array(p.laser.length);
    this.gwUsed = new Float64Array(this.k);
    this.feederUsed = new Float64Array(S(p));
    this.beamsUsed = new Float64Array(S(p));
    this.satUsed = new Float64Array(S(p));
    this.unmet = Float64Array.from(p.demand);
    this.feederOf = Array.from({ length: S(p) }, (_, s) => {
      const out: number[] = [];
      for (let g = 0; g < this.k; g++) if (p.feeder[s * this.k + g]) out.push(g);
      return out;
    });
    this.adj = Array.from({ length: S(p) }, () => []);
    p.laser.forEach((e, idx) => this.adj[e.from]!.push({ to: e.to, idx }));
    const n = S(p);
    this.bfs = {
      node: new Int32Array(n),
      parent: new Int32Array(n),
      edge: new Int32Array(n),
      bn: new Float64Array(n),
      seen: new Int32Array(n),
      slot: new Int32Array(n),
      stamp: 0,
    };
  }

  /** Fewest-hop, then widest, residual path from satellite `s` to a gateway; null when none. A breadth-first search
   * in the order of `alloc/greedy.py` (frontier in discovery order, edges in input order, the first widest wins),
   * kept in flat arrays with parent pointers so a hop copies no paths. */
  bestPath(s: number): Route | null {
    const q = this.bfs;
    if (++q.stamp === 0x7fffffff) {
      q.seen.fill(0);
      q.stamp = 1;
    }
    q.node[0] = s;
    q.parent[0] = -1;
    q.edge[0] = -1;
    q.bn[0] = Infinity;
    q.seen[s] = q.stamp;
    q.slot[s] = 0;
    let start = 0,
      end = 1;
    for (let hop = 0; hop <= this.p.maxHops; hop++) {
      const best = this.widestGateway(start, end);
      if (best) return best;
      if (hop === this.p.maxHops) return null;
      const next = this.expand(start, end);
      start = end;
      end = next;
      if (start === end) return null;
    }
    return null;
  }

  /** The widest residual direct feeder reachable from any node of the frontier (entries start..end of the queue). */
  private widestGateway(start: number, end: number): Route | null {
    const q = this.bfs;
    let at = -1,
      gateway = -1,
      bottleneck = 0;
    for (let i = start; i < end; i++) {
      const node = q.node[i]!;
      for (const g of this.feederOf[node]!) {
        const own = this.p.feederCap ? this.p.feederCap[node]! - this.feederUsed[node]! : Infinity;
        const res = Math.min(q.bn[i]!, this.p.gwCap[g]! - this.gwUsed[g]!, own);
        if (res > 1e-9 && (at < 0 || res > bottleneck)) {
          at = i;
          gateway = g;
          bottleneck = res;
        }
      }
    }
    if (at < 0) return null;
    const edges: number[] = [];
    for (let i = at; q.parent[i]! >= 0; i = q.parent[i]!) edges.push(q.edge[i]!);
    return { edges: edges.reverse(), gateway, bottleneck };
  }

  /** One more laser hop from every frontier node, over edges with residual capacity, never revisiting a satellite;
   * appends the new frontier after `end` and returns its end. */
  private expand(start: number, end: number): number {
    const q = this.bfs;
    let next = end;
    for (let i = start; i < end; i++)
      for (const { to, idx } of this.adj[q.node[i]!]!) {
        // Earlier layers win on hop count. Within the next layer keep the widest prefix.
        const seen = q.seen[to] === q.stamp;
        const slot = seen ? q.slot[to]! : next;
        if (slot < end) continue;
        const res = Math.min(q.bn[i]!, this.p.laser[idx]!.cap - this.f[idx]!);
        if (res <= 1e-9 || (seen && res <= q.bn[slot]!)) continue;
        if (!seen) {
          q.seen[to] = q.stamp;
          q.slot[to] = next++;
          q.node[slot] = to;
        }
        q.parent[slot] = i;
        q.edge[slot] = idx;
        q.bn[slot] = res;
      }
    return next;
  }

  commit(s: number, r: Route, amount: number): void {
    for (const idx of r.edges) this.f[idx] = this.f[idx]! + amount;
    const last = r.edges.length ? this.p.laser[r.edges[r.edges.length - 1]!]!.to : s;
    this.y[last * this.k + r.gateway] = this.y[last * this.k + r.gateway]! + amount;
    this.gwUsed[r.gateway] = this.gwUsed[r.gateway]! + amount;
    this.feederUsed[last] = this.feederUsed[last]! + amount;
  }

  routeBackground(): void {
    const p = this.p;
    for (let s = 0; s < S(this.p); s++) {
      let amt = p.background[s]!;
      if (amt <= 0) continue;
      if (amt > p.beams[s]! * p.beamCap[s]! + 1e-9)
        throw new InfeasibleError(`background on sat ${s} exceeds its capacity`);
      while (amt > 1e-9) {
        const r = this.bestPath(s);
        if (!r) throw new InfeasibleError(`background on sat ${s} has no feeder path`);
        const take = Math.min(amt, r.bottleneck);
        this.commit(s, r, take);
        amt -= take;
      }
      this.satUsed[s] = this.satUsed[s]! + p.background[s]!;
    }
  }

  /** Why link l of cell c cannot take more traffic now, or null when it can. */
  private blocked(c: number, l: number): string | null {
    const p = this.p;
    const s = p.linkSat[l]!;
    if (this.a[l]! >= linkCap(p, l, s) - 1e-9) return 'per-beam share used';
    if (this.b[l]! === 0) {
      if (this.beamsUsed[s]! + 1 / p.share[l]! > p.beams[s]! + 1e-9) return 'beams exhausted';
      if (this.cellBeams[c]! + 1 > p.maxBeamsPerCell + 1e-9) return 'beams per cell capped';
    }
    if (this.satUsed[s]! >= p.beams[s]! * p.beamCap[s]! - 1e-9) return 'satellite capacity exhausted';
    return null;
  }

  /** First link wins ties, matching the original stable reduction without a temporary list. */
  private bestLink(c: number): number {
    const p = this.p;
    let best = -1,
      largest = -Infinity;
    for (let l = p.cellStart[c]!; l < p.cellStart[c + 1]!; l++) {
      const s = p.linkSat[l]!;
      const reason = this.blocked(c, l);
      if (reason) {
        this.why(c, s, reason);
        continue;
      }
      if (this.unreachable[s]) {
        this.why(c, s, 'no feeder path with residual capacity');
        continue;
      }
      const left = p.beams[s]! * p.beamCap[s]! - this.satUsed[s]!;
      if (left > largest) {
        largest = left;
        best = l;
      }
    }
    return this.retainLink(c, best);
  }

  // Only the first beam gets continuity preference. Keep the scheduler's normal
  // cell order and never reserve capacity ahead of higher-priority traffic.
  private retainLink(c: number, best: number): number {
    const plan = this.opts.continuity;
    if (!plan || plan.row !== c || best < 0 || this.cellBeams[c] !== 0) return best;
    const target = this.room(c, best);
    // The previous satellite first, then the stable ones in the plan's order (longest stay first). A link is taken
    // only when it carries as much as the ordinary winner would, on a route with that much room.
    for (const l of [plan.prior, ...plan.links]) {
      if (l < 0) continue;
      if (l === best) return best;
      if (this.blocked(c, l) || this.room(c, l) < target) continue;
      const path = this.bestPath(this.p.linkSat[l]!);
      if (path && path.bottleneck >= target) return l;
    }
    return best;
  }

  private why(c: number, s: number, reason: string): void {
    if (this.opts.recordReasons === false) return;
    let m = this.reasons.get(c);
    if (!m) {
      m = new Map<number, string>();
      this.reasons.set(c, m);
    }
    if (!m.has(s)) m.set(s, reason);
  }

  /** Move up to `want` on link l through the best feeder path; returns what moved, 0 when no path has room. */
  private take(c: number, l: number, want: number): number {
    const p = this.p;
    const s = p.linkSat[l]!;
    const r = this.unreachable[s] ? null : this.bestPath(s);
    if (!r) {
      this.unreachable[s] = 1;
      this.why(c, s, 'no feeder path with residual capacity');
      return 0;
    }
    const take = Math.min(want, r.bottleneck);
    this.commit(s, r, take);
    if (this.b[l] === 0) {
      this.b[l] = 1;
      this.beamsUsed[s] = this.beamsUsed[s]! + 1 / p.share[l]!;
      this.cellBeams[c] = this.cellBeams[c]! + 1;
    }
    this.a[l] = this.a[l]! + take;
    this.satUsed[s] = this.satUsed[s]! + take;
    this.unmet[c] = this.unmet[c]! - take;
    return take;
  }

  /** What link l could still carry for its cell: unmet demand, the link's beam share, the satellite's capacity. */
  private room(c: number, l: number): number {
    const p = this.p;
    const s = p.linkSat[l]!;
    return Math.min(this.unmet[c]!, linkCap(p, l, s) - this.a[l]!, p.beams[s]! * p.beamCap[s]! - this.satUsed[s]!);
  }

  /** Cells in `order`; each takes from its satellite with the most capacity left until served or stuck. */
  serve(order: number[]): void {
    for (let k = 0; k < order.length; k++) {
      const c = order[k]!;
      if (k % 2000 === 0) this.opts.onProgress?.(k, order.length);
      while (this.unmet[c]! > 1e-9) {
        const l = this.bestLink(c);
        if (l < 0) break;
        this.take(c, l, this.room(c, l));
      }
    }
  }

  /** Links in `order` (Puchol's priorities): each link takes what it can for its cell, once. */
  serveLinks(order: ArrayLike<number>): void {
    const cellOf = linkCells(this.p);
    for (let k = 0; k < order.length; k++) {
      const l = order[k]!;
      if (k % 2000 === 0) this.opts.onProgress?.(k, order.length);
      const c = cellOf[l]!;
      while (this.unmet[c]! > 1e-9 && !this.blocked(c, l)) if (this.take(c, l, this.room(c, l)) <= 1e-12) break;
    }
  }

  allocation(): Allocation {
    return { a: this.a, b: this.b, y: this.y, f: this.f };
  }
}

/** Cells in descending weight × demand unless an order is given. */
export function solveGreedy(
  p: Problem,
  order?: number[],
  opts: GreedyOptions = {},
): { allocation: Allocation; state: GreedyState } {
  const st = new GreedyState(p, opts);
  st.routeBackground();
  const ord =
    order ?? [...Array(C(p)).keys()].sort((x, y) => p.weight[y]! * p.demand[y]! - p.weight[x]! * p.demand[x]!);
  st.serve(ord);
  return { allocation: st.allocation(), state: st };
}

/** Puchol's priorities (ADR-016 §6): links served by the satellite's elevation from the cell, highest first ("nadir")
 * or lowest first ("maximum slant"). Ties keep link order. Needs `linkEl`. */
export function solvePriority(
  p: Problem,
  mode: 'nadir' | 'slant',
  opts: GreedyOptions = {},
): { allocation: Allocation; state: GreedyState } {
  if (!p.linkEl) throw new Error('priority orders need link elevations');
  const el = p.linkEl;
  const st = new GreedyState(p, opts);
  st.routeBackground();
  // index order breaks ties, as Python's stable sort does; a typed array sorts a country's millions of links fast
  const order = Uint32Array.from({ length: L(p) }, (_, l) => l).sort(
    mode === 'nadir' ? (x, y) => el[y]! - el[x]! || x - y : (x, y) => el[x]! - el[y]! || x - y,
  );
  st.serveLinks(order);
  return { allocation: st.allocation(), state: st };
}

/** Deterministic seeded generator (mulberry32) so a run reproduces from its seed. */
export function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Greedy start, then randomised re-orderings biased toward weighted unmet demand; keep the best. */
export function solveDemandAware(p: Problem, iters = 200, seed = 0): { allocation: Allocation; state: GreedyState } {
  let best = solveGreedy(p);
  let bestObj = objective(p, best.allocation);
  const rand = rng(seed);
  for (let it = 0; it < iters; it++) {
    const unmet = served(p, best.allocation).map((v, c) => p.demand[c]! - v);
    const order = [...Array(C(p)).keys()].sort((x, y) => {
      const kx = p.weight[x]! * (unmet[x]! + 0.1 * p.demand[x]!) * (0.5 + rand());
      const ky = p.weight[y]! * (unmet[y]! + 0.1 * p.demand[y]!) * (0.5 + rand());
      return ky - kx;
    });
    const cand = solveGreedy(p, order);
    const obj = objective(p, cand.allocation);
    if (obj > bestObj + 1e-9) {
      best = cand;
      bestObj = obj;
    }
  }
  return best;
}
