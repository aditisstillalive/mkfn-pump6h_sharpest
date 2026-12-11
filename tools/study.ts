// Study (research only, never run by the entry): which entry triggers and exits make money on
// every real six-hour window, not just the dev day.
//
// Each coin's trade tape is replayed on its own. A trigger fires on the first trade that lifts the
// coin's real SOL reserve to a level, if the coin's age, its distinct buyers and its recent inflow
// pass the family's filters. The entry fills two slots later at the curve then (the replay's
// latency), the exit is decided on each later trade and fills two slots after it, and a completion
// pays the curve's final price. Returns are per unit staked, net of the 0.95% + 0.30% curve fee on
// each side and the per-transaction fee at a 0.3 SOL stake. Own price impact is left out, so these
// numbers flatter large stakes; the engine replay (tools/lab.ts) is what settles a setting.
//
//   node tools/study.ts <kit dir> <windows dir> '<grid json>'
//
// The grid maps a parameter to a list of values; every combination is scored and printed with its
// total, its in-sample and held-out totals, how many windows it won and its worst window.

import { catalogue, discover, loadSim, type Window } from './windows.ts';

export interface Family {
  level: number; // SOL of real reserve that fires
  minAge: number; // slots since create, at least
  maxAge: number; // slots since create, at most
  buyers: number; // distinct buying wallets, at least
  flowSlots: number; // inflow look-back
  flow: number; // net SOL in over the look-back, at least
  crowd: number; // distinct buying wallets over the look-back, at least
  climb: number; // slots from first standing at 2/3 of the level to the level, at most
  top1: number; // largest wallet's share of the tokens the curve has sold, at most
  take: number; // value multiple that banks the trade (0 = none)
  trail: number; // fall from the best price since entry that exits
  stop: number; // fall from the entry price that exits
  hold: number; // slots the trade may last
  stall: number; // slots without a new reserve high that exit
}

const FEE = 0.0125;
const TX = 0.000105 * 2;
const STAKE = 0.3;

interface Tick {
  slot: number;
  rq: number;
  price: number;
  buy: boolean;
  sol: number;
  /** Tokens moved, in millions. */
  tok: number;
  user: string;
}
export interface Tape {
  born: number;
  creator: string;
  ticks: Tick[];
  completeSlot: number;
}

export function tapes(w: Window): Tape[] {
  const by = new Map<string, Tape>();
  for (const e of w.ds.events) {
    if (e.event === 'CreateEvent') by.set(e.mint, { born: e.slot, creator: e.creator, ticks: [], completeSlot: -1 });
    const t = by.get(e.mint);
    if (t === undefined) continue;
    if (e.event === 'TradeEvent') {
      t.ticks.push({ slot: e.slot, rq: Number(e.real_quote_reserves) / 1e9, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), buy: e.is_buy, sol: Number(e.sol_amount) / 1e9, tok: Number(e.token_amount) / 1e12, user: e.user });
    } else if (e.event === 'CompleteEvent' && t.completeSlot < 0) t.completeSlot = e.slot;
  }
  return [...by.values()];
}

/** The curve's price as of `slot`: after the last trade at or before it. */
function priceAt(ticks: Tick[], from: number, slot: number): { i: number; price: number } {
  let i = from;
  while (i + 1 < ticks.length && ticks[i + 1]!.slot <= slot) i++;
  return { i, price: ticks[i]!.price };
}

/** Per unit staked, every trade the family takes on one tape. */
export function trades(t: Tape, f: Family, end: number): number[] {
  const out: number[] = [];
  const buyers = new Set<string>();
  const recent = new Map<string, number>();
  const held = new Map<string, number>();
  let fired = false;
  let j0 = 0;
  let inflow = 0;
  let twoThirds = -1;
  for (let i = 0; i < t.ticks.length && !fired; i++) {
    const k = t.ticks[i]!;
    if (k.buy) {
      buyers.add(k.user);
      recent.set(k.user, (recent.get(k.user) ?? 0) + 1);
    }
    held.set(k.user, (held.get(k.user) ?? 0) + (k.buy ? k.tok : -k.tok));
    inflow += k.buy ? k.sol : -k.sol;
    while (t.ticks[j0]!.slot < k.slot - f.flowSlots) {
      const o = t.ticks[j0]!;
      inflow -= o.buy ? o.sol : -o.sol;
      if (o.buy) {
        const c = recent.get(o.user)! - 1;
        if (c === 0) recent.delete(o.user);
        else recent.set(o.user, c);
      }
      j0++;
    }
    if (twoThirds < 0 && k.rq >= f.level * (2 / 3)) twoThirds = k.slot;
    const prev = i > 0 ? t.ticks[i - 1]!.rq : 0;
    if (!(k.rq >= f.level && prev < f.level)) continue;
    fired = true;
    const age = k.slot - t.born;
    if (age < f.minAge || age > f.maxAge || buyers.size < f.buyers || inflow < f.flow || recent.size < f.crowd || k.slot - twoThirds > f.climb) break;
    let circ = 0;
    let top = 0;
    for (const v of held.values()) if (v > 0) {
      circ += v;
      if (v > top) top = v;
    }
    if (top > f.top1 * circ) break;
    if (t.completeSlot >= 0 && t.completeSlot <= k.slot + 2) break;
    const entry = priceAt(t.ticks, i, k.slot + 2);
    const p0 = entry.price;
    let best = p0;
    let bestSlot = k.slot;
    let exit = -1;
    for (let x = entry.i + 1; x < t.ticks.length; x++) {
      const q = t.ticks[x]!;
      if (t.completeSlot >= 0 && q.slot >= t.completeSlot) break;
      if (q.price > best) {
        best = q.price;
        bestSlot = q.slot;
      }
      const hit = (f.take > 0 && q.price >= p0 * f.take) || q.price <= best * (1 - f.trail) || q.price <= p0 * (1 - f.stop) || q.slot >= k.slot + 2 + f.hold || q.slot - bestSlot > f.stall;
      if (hit) {
        exit = priceAt(t.ticks, x, q.slot + 2).price;
        break;
      }
    }
    if (exit < 0) {
      // completion pays the last curve price; otherwise the window's end flattens at the last price
      exit = t.ticks[t.ticks.length - 1]!.price;
      void end;
    }
    out.push((exit / p0) * (1 - FEE) * (1 - FEE) - 1 - TX / STAKE);
  }
  return out;
}

export function scoreFamily(ws: Window[], tps: Map<string, Tape[]>, f: Family) {
  const per: { name: string; r: number; n: number }[] = [];
  for (const w of ws) {
    let r = 0;
    let n = 0;
    for (const t of tps.get(w.name)!) for (const x of trades(t, f, w.ds.endSlot)) {
      r += x;
      n++;
    }
    per.push({ name: w.name, r, n });
  }
  return per;
}

function combos(grid: Record<string, number[]>, base: Family): Family[] {
  let out: Family[] = [{ ...base }];
  for (const [k, vs] of Object.entries(grid)) {
    const next: Family[] = [];
    for (const f of out) for (const v of vs) next.push({ ...f, [k]: v });
    out = next;
  }
  return out;
}

export const BASE: Family = { level: 30, minAge: 30, maxAge: 1e9, buyers: 0, flowSlots: 100, flow: -1e9, crowd: 0, climb: 1e9, top1: 1, take: 0, trail: 0.99, stop: 0.6, hold: 20000, stall: 1e9 };

/** Windows from this start on are held out: tuned on before it, reported after it. */
export const HOLDOUT_FROM = '2026-11-28T17';

if (import.meta.main) {
  const [kit, root, gridJson] = process.argv.slice(2);
  const sim = await loadSim(kit!);
  const ws = catalogue(sim, discover(kit!, root));
  const tps = new Map(ws.map((w) => [w.name, tapes(w)]));
  const rows = combos(JSON.parse(gridJson ?? '{}'), BASE).map((f) => {
    const per = scoreFamily(ws, tps, f);
    const ins = per.filter((_, i) => ws[i]!.start < HOLDOUT_FROM);
    const out = per.filter((_, i) => ws[i]!.start >= HOLDOUT_FROM);
    const sum = (a: typeof per) => a.reduce((s, x) => s + x.r, 0);
    return { f, per, tot: sum(per), ins: sum(ins), out: sum(out), wins: per.filter((x) => x.r > 0).length, worst: Math.min(...per.map((x) => x.r)), n: per.reduce((s, x) => s + x.n, 0) };
  });
  const by = process.env.SORT ?? "ins";
  rows.sort((a, b) => (by === "min" ? Math.min(b.ins / 3, b.out) - Math.min(a.ins / 3, a.out) : by === "tot" ? b.tot - a.tot : b.ins - a.ins));
  const keys = Object.keys(JSON.parse(gridJson ?? '{}'));
  console.log(`${keys.join(' ').padEnd(30)}   trades   in-smpl  held-out  wins  worst   per-window`);
  for (const r of rows.slice(0, Number(process.env.TOP ?? 25))) {
    const id = keys.map((k) => (r.f as any)[k]).join(' ');
    console.log(`${id.padEnd(30)} ${String(r.n).padStart(7)} ${r.ins.toFixed(2).padStart(9)} ${r.out.toFixed(2).padStart(9)} ${String(r.wins).padStart(4)}/${ws.length} ${r.worst.toFixed(2).padStart(6)}   ${r.per.map((x) => x.r.toFixed(1)).join(' ')}`);
  }
}
