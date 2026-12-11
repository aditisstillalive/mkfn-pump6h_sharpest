// Wallets (research only): does following wallets that made money before still pay after?
//
// 1. Score every wallet on the training windows: its net SOL per coin (sells less buys, plus the
//    tokens it still holds at the coin's last price), with a floor on how many coins it traded.
// 2. On the test windows, every buy by a wallet in the top set opens a paper trade two slots later
//    (the replay's latency); it closes two slots after the leader's first sell of that coin, or on a
//    stop, or at a time limit, and a completion pays the curve's final price. One trade per coin.
//
//   node tools/wallets.ts <kit dir> <windows dir> [split ISO]
//
// The leader set is learned before the split and tested after it, so the test is out of sample.

import { catalogue, discover, loadSim, type Window } from './windows.ts';
import { tapes, type Tape } from './study.ts';

const FEE = 0.0125;

export interface WalletScore {
  pnl: number; // SOL, marked
  coins: number;
  wins: number;
}

/** Net SOL of every wallet on every coin of the windows. */
export function scoreWallets(ws: Window[], tps: Map<string, Tape[]>): Map<string, WalletScore> {
  const out = new Map<string, WalletScore>();
  for (const w of ws) {
    for (const t of tps.get(w.name)!) {
      const pos = new Map<string, { sol: number; tok: number }>();
      for (const k of t.ticks) {
        const r = pos.get(k.user) ?? { sol: 0, tok: 0 };
        if (k.buy) {
          r.sol -= k.sol;
          r.tok += k.tok;
        } else {
          r.sol += k.sol;
          r.tok -= k.tok;
        }
        pos.set(k.user, r);
      }
      const last = t.ticks.length > 0 ? t.ticks[t.ticks.length - 1]!.price : 0;
      for (const [u, r] of pos) {
        const mark = r.sol + (Math.max(0, r.tok) * 1e12 * last) / 1e9;
        const s = out.get(u) ?? { pnl: 0, coins: 0, wins: 0 };
        s.pnl += mark;
        s.coins++;
        if (mark > 0) s.wins++;
        out.set(u, s);
      }
    }
  }
  return out;
}

export interface FollowRule {
  minCoins: number; // leader traded at least this many training coins
  minPerCoin: number; // leader's SOL per coin, at least
  minWinRate: number; // share of training coins the leader made money on, at least
  minAge: number; // slots since create before a follow, at least
  maxRq: number; // reserve above which a follow is not taken
  minBuy: number; // leader's buy size in SOL, at least
  stop: number; // price fall from entry that exits
  hold: number; // slots a trade may last
  exitOnLeaderSell: boolean;
}

export const RULE: FollowRule = { minCoins: 5, minPerCoin: 0.05, minWinRate: 0.5, minAge: 2, maxRq: 80, minBuy: 0.1, stop: 0.4, hold: 3000, exitOnLeaderSell: true };

export function leaders(scores: Map<string, WalletScore>, r: FollowRule): Set<string> {
  const out = new Set<string>();
  for (const [u, s] of scores) if (s.coins >= r.minCoins && s.pnl / s.coins >= r.minPerCoin && s.wins / s.coins >= r.minWinRate) out.add(u);
  return out;
}

function stateAt(t: Tape, from: number, slot: number) {
  let i = from;
  while (i + 1 < t.ticks.length && t.ticks[i + 1]!.slot <= slot) i++;
  return i;
}

/** Follow trades on one tape: per unit staked. */
export function follow(t: Tape, lead: Set<string>, r: FollowRule): number[] {
  const k = t.ticks;
  for (let i = 0; i < k.length; i++) {
    const x = k[i]!;
    if (!x.buy || !lead.has(x.user) || x.sol < r.minBuy) continue;
    if (x.slot - t.born < r.minAge || x.rq > r.maxRq) continue;
    if (t.completeSlot >= 0 && t.completeSlot <= x.slot + 2) return [];
    const e = stateAt(t, i, x.slot + 2);
    const p0 = k[e]!.price;
    const leader = x.user;
    for (let j = e + 1; j < k.length; j++) {
      const q = k[j]!;
      if (t.completeSlot >= 0 && q.slot >= t.completeSlot) break;
      const sold = r.exitOnLeaderSell && !q.buy && q.user === leader;
      if (sold || q.price <= p0 * (1 - r.stop) || q.slot >= x.slot + 2 + r.hold) {
        const px = k[stateAt(t, j, q.slot + 2)]!.price;
        return [(px / p0) * (1 - FEE) ** 2 - 1];
      }
    }
    return [(k[k.length - 1]!.price / p0) * (1 - FEE) ** 2 - 1];
  }
  return [];
}

if (import.meta.main) {
  const [kit, root, splitArg] = process.argv.slice(2);
  const split = splitArg ?? '2026-11-28T17';
  const sim = await loadSim(kit!);
  const ws = catalogue(sim, discover(kit!, root));
  const tps = new Map(ws.map((w) => [w.name, tapes(w)]));
  const train = ws.filter((w) => w.start < split);
  const test = ws.filter((w) => w.start >= split);
  const scores = scoreWallets(train, tps);
  const grid: Partial<FollowRule>[] = [];
  for (const minCoins of [3, 6, 12]) for (const minPerCoin of [0.02, 0.1, 0.3]) for (const minWinRate of [0.4, 0.6]) for (const exitOnLeaderSell of [true, false]) for (const minBuy of [0.05, 0.5]) grid.push({ minCoins, minPerCoin, minWinRate, exitOnLeaderSell, minBuy });
  const rows = grid.map((g) => {
    const r = { ...RULE, ...g };
    const lead = leaders(scores, r);
    const per = test.map((w) => {
      let s = 0;
      let n = 0;
      for (const t of tps.get(w.name)!) for (const v of follow(t, lead, r)) {
        s += v;
        n++;
      }
      return { s, n };
    });
    return { g, lead: lead.size, per, tot: per.reduce((a, x) => a + x.s, 0), n: per.reduce((a, x) => a + x.n, 0) };
  });
  rows.sort((a, b) => b.tot - a.tot);
  console.log(`train ${train.length} windows, test ${test.length} (${test.map((w) => w.name).join(' ')})`);
  for (const x of rows.slice(0, 20)) console.log(JSON.stringify(x.g).padEnd(95), 'leaders', String(x.lead).padStart(5), 'trades', String(x.n).padStart(4), 'test', x.tot.toFixed(2).padStart(7), 'mean', (x.tot / Math.max(1, x.n)).toFixed(3), '|', x.per.map((p) => `${p.s.toFixed(1)}/${p.n}`).join(' '));
}
