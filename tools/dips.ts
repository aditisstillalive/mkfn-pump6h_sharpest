// Dip study (research only, never run by the entry): does buying a pullback on a curve that has
// already proven itself make money on every real six-hour window?
//
// The public idea from the top of the e919cc81 final: wait until a coin's real SOL reserve has
// peaked at `proven` or more, buy when the reserve has fallen `dip` (a fraction of that peak) below
// it while still above `floor` x peak, and ride the recovery to a reserve target near completion.
// Fills land two slots after the deciding trade (the replay's latency); completion pays the
// curve's final price. Returns are per unit staked, net of the curve fee on both sides and the
// transaction fees at a 0.3 SOL stake; own price impact is left out (tools/lab.ts settles that).
//
//   node tools/dips.ts <kit dir> <windows dir> '<grid json>'

import { catalogue, discover, loadSim } from './windows.ts';
import { HOLDOUT_FROM, tapes, type Tape } from './study.ts';

export interface Dip {
  proven: number; // reserve peak the coin must have reached, SOL
  dip: number; // fall of the reserve from its peak that arms the entry, as a fraction of the peak
  floor: number; // reserve must still be at least this fraction of its peak
  minAge: number; // slots since create, at least
  confirm: number; // 1 = enter on the first buy once armed, 0 = on the arming trade
  exitRq: number; // reserve that banks the trade (completion pays the top)
  take: number; // price multiple that banks the trade (0 = none)
  stop: number; // fall from the entry price that exits
  hold: number; // slots the trade may last
  again: number; // entries per coin, at most
}

const FEE = 0.0125;
const TX = 0.000105 * 2;
const STAKE = 0.3;

function priceAt(t: Tape, from: number, slot: number): { i: number; price: number } {
  let i = from;
  while (i + 1 < t.ticks.length && t.ticks[i + 1]!.slot <= slot) i++;
  return { i, price: t.ticks[i]!.price };
}

export function dipTrades(t: Tape, f: Dip): number[] {
  const out: number[] = [];
  let peak = 0;
  let armed = false;
  let i = 0;
  while (i < t.ticks.length && out.length < f.again) {
    const k = t.ticks[i]!;
    if (t.completeSlot >= 0 && k.slot >= t.completeSlot) break;
    if (k.rq > peak) peak = k.rq;
    const inDip = peak >= f.proven && k.rq <= peak * (1 - f.dip) && k.rq >= peak * f.floor && k.slot - t.born >= f.minAge;
    if (!inDip) {
      armed = false;
      i++;
      continue;
    }
    const go = f.confirm ? armed && k.buy : true;
    armed = true;
    if (!go) {
      i++;
      continue;
    }
    if (t.completeSlot >= 0 && t.completeSlot <= k.slot + 2) break;
    const entry = priceAt(t, i, k.slot + 2);
    const p0 = entry.price;
    let exit = -1;
    let x = entry.i + 1;
    for (; x < t.ticks.length; x++) {
      const q = t.ticks[x]!;
      if (t.completeSlot >= 0 && q.slot >= t.completeSlot) break;
      const hit = q.rq >= f.exitRq || (f.take > 0 && q.price >= p0 * f.take) || q.price <= p0 * (1 - f.stop) || q.slot >= k.slot + 2 + f.hold;
      if (hit) {
        const e = priceAt(t, x, q.slot + 2);
        exit = e.price;
        x = e.i;
        break;
      }
    }
    if (exit < 0) exit = t.ticks[t.ticks.length - 1]!.price;
    out.push((exit / p0) * (1 - FEE) * (1 - FEE) - 1 - TX / STAKE);
    // after an exit, a fresh dip from the running peak may arm again
    armed = false;
    for (let y = i; y <= Math.min(x, t.ticks.length - 1); y++) if (t.ticks[y]!.rq > peak) peak = t.ticks[y]!.rq;
    i = x + 1;
  }
  return out;
}

export const DIP: Dip = { proven: 50, dip: 0.2, floor: 0.5, minAge: 300, confirm: 1, exitRq: 80, take: 0, stop: 0.3, hold: 6000, again: 1 };

if (import.meta.main) {
  const [kit, root, gridJson] = process.argv.slice(2);
  const sim = await loadSim(kit!);
  const ws = catalogue(sim, discover(kit!, root));
  const tps = new Map(ws.map((w) => [w.name, tapes(w)]));
  const grid: Record<string, number[]> = JSON.parse(gridJson ?? '{}');
  let fams: Dip[] = [{ ...DIP }];
  for (const [k, vs] of Object.entries(grid)) fams = fams.flatMap((f) => vs.map((v) => ({ ...f, [k]: v })));
  const rows = fams.map((f) => {
    const per = ws.map((w) => {
      let r = 0;
      let n = 0;
      for (const t of tps.get(w.name)!) for (const x of dipTrades(t, f)) {
        r += x;
        n++;
      }
      return { r, n, out: w.start >= HOLDOUT_FROM };
    });
    const sum = (a: typeof per) => a.reduce((s, x) => s + x.r, 0);
    return { f, per, ins: sum(per.filter((x) => !x.out)), held: sum(per.filter((x) => x.out)), n: per.reduce((s, x) => s + x.n, 0), wins: per.filter((x) => x.r > 0).length, worst: Math.min(...per.map((x) => x.r)) };
  });
  const by = process.env.SORT ?? 'ins';
  rows.sort((a, b) => (by === 'tot' ? b.ins + b.held - a.ins - a.held : by === 'held' ? b.held - a.held : b.ins - a.ins));
  const keys = Object.keys(grid);
  console.log(`${keys.join(' ').padEnd(28)} trades  in-smpl held-out  wins  worst   per-window (units of stake)`);
  for (const r of rows.slice(0, Number(process.env.TOP ?? 20))) {
    const id = keys.map((k) => (r.f as any)[k]).join(' ');
    console.log(`${id.padEnd(28)} ${String(r.n).padStart(6)} ${r.ins.toFixed(2).padStart(8)} ${r.held.toFixed(2).padStart(8)} ${String(r.wins).padStart(4)}/${ws.length} ${r.worst.toFixed(2).padStart(6)}   ${r.per.map((x) => x.r.toFixed(1)).join(' ')}`);
  }
}
