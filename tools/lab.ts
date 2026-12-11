// Lab (research only, never run by the entry): the entry's own Desk through the kit's engine port
// on every real six-hour window, the way the grader would replay it.
//
//   node tools/lab.ts <kit dir> <windows dir> ['<params override json>']
//
// Per window: net PnL, coins with a closed round trip (the bar needs 20), max drawdown (the bar
// needs 0.5 or less), net without the 3 best coins, and the Desk's own tallies. Windows before
// HOLDOUT_FROM are the in-sample set the settings were tuned on; the rest are held out.

import { Desk, type DeskParams } from '../src/desk.ts';
import { PARAMS } from '../main.ts';
import { HOLDOUT_FROM } from './study.ts';
import { catalogue, discover, loadSim, type Window } from './windows.ts';

function merge<T>(base: T, over: any): T {
  if (over === undefined || over === null || typeof over !== 'object') return over ?? base;
  const out: any = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = typeof v === 'object' && v !== null && !Array.isArray(v) ? merge((base as any)[k], v) : v;
  return out;
}

export interface LabRow {
  name: string;
  held: boolean;
  net: number;
  coins: number;
  dd: number;
  noTop3: number;
  stats: Desk['stats'];
}

export function runWindow(sim: any, w: Window, p: DeskParams): LabRow {
  const desk = new Desk(p);
  const r = sim.simulate(w.ds, sim.makeHello('7'), { onBatch: (s: any, b: any) => desk.onBatch(s, b) });
  const per = [...(r.perMint as Map<string, bigint>).values()].map((v) => Number(v) / 1e9).sort((a, b) => b - a);
  const net = Number(r.netPnl) / 1e9;
  const trips = new Set<string>((r.trips as { mint: string }[]).map((t) => t.mint));
  return { name: w.name, held: w.start >= HOLDOUT_FROM, net, coins: trips.size, dd: r.maxDrawdown, noTop3: net - per.slice(0, 3).filter((x) => x > 0).reduce((a, b) => a + b, 0), stats: desk.stats };
}

if (import.meta.main) {
  const [kit, root, over] = process.argv.slice(2);
  const p = merge(PARAMS, over ? JSON.parse(over) : undefined);
  const sim = await loadSim(kit!);
  const ws = catalogue(sim, discover(kit!, root));
  const rows = ws.map((w) => runWindow(sim, w, p));
  console.log('window        set       net SOL  no-top3  coins  max-dd  rides completes stops timeouts probes');
  for (const r of rows) {
    const s = r.stats;
    console.log(`${r.name.padEnd(13)} ${r.held ? 'held-out' : 'in-smpl '} ${r.net.toFixed(3).padStart(8)} ${r.noTop3.toFixed(3).padStart(8)} ${String(r.coins).padStart(6)} ${r.dd.toFixed(3).padStart(7)} ${String(s.rides).padStart(6)} ${String(s.completes).padStart(9)} ${String(s.stops).padStart(5)} ${String(s.timeouts).padStart(8)} ${String(s.probeTrips).padStart(6)}`);
  }
  const sum = (a: LabRow[]) => a.reduce((x, r) => x + r.net, 0);
  const ins = rows.filter((r) => !r.held);
  const out = rows.filter((r) => r.held);
  const bar = rows.filter((r) => r.coins >= 20 && r.dd <= 0.5).length;
  console.log(`in-sample ${ins.length} windows: total ${sum(ins).toFixed(3)}, mean ${(sum(ins) / ins.length).toFixed(3)}, positive ${ins.filter((r) => r.net > 0).length}`);
  console.log(`held-out  ${out.length} windows: total ${sum(out).toFixed(3)}, mean ${(sum(out) / out.length).toFixed(3)}, positive ${out.filter((r) => r.net > 0).length}`);
  console.log(`all: total ${sum(rows).toFixed(3)}, worst ${Math.min(...rows.map((r) => r.net)).toFixed(3)}, max dd ${Math.max(...rows.map((r) => r.dd)).toFixed(3)}, bar met in ${bar}/${rows.length}`);
}
