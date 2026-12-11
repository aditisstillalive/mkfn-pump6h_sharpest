// Sweep (research only): many settings through the engine port on every real window, loading the
// windows once. One axis at a time around the entry's PARAMS, so a value is kept only on a plateau.
//
//   node tools/sweep.ts <kit dir> <windows dir> '<axis json>'
//   e.g. '{"rider.take":[1.2,1.3,1.4], "rider.stakeSol":[1.5,2.5]}'  (axes are swept one at a time)
//
// Per setting: in-sample and held-out totals, windows above zero and above +1 SOL (about what a
// paid place took on past finals), the worst window and the worst drawdown.

import { PARAMS } from '../main.ts';
import { runWindow } from './lab.ts';
import { catalogue, discover, loadSim } from './windows.ts';

function setPath(base: any, path: string, v: unknown): any {
  const [head, ...rest] = path.split('.');
  return { ...base, [head!]: rest.length === 0 ? v : setPath(base[head!], rest.join('.'), v) };
}

const [kit, root, axesJson, baseJson] = process.argv.slice(2);
const sim = await loadSim(kit!);
const ws = catalogue(sim, discover(kit!, root));
let base: any = PARAMS;
for (const [k, v] of Object.entries(JSON.parse(baseJson ?? '{}'))) base = setPath(base, k, v);
const axes = JSON.parse(axesJson ?? '{}') as Record<string, unknown[]>;
const runs: { label: string; p: any }[] = [{ label: 'base', p: base }];
for (const [k, vs] of Object.entries(axes)) for (const v of vs) runs.push({ label: `${k}=${JSON.stringify(v)}`, p: setPath(base, k, v) });
console.log('setting                               in-smpl  held-out  >0   >1   worst  max-dd  per-window');
for (const r of runs) {
  const rows = ws.map((w) => runWindow(sim, w, r.p));
  const ins = rows.filter((x) => !x.held).reduce((a, x) => a + x.net, 0);
  const out = rows.filter((x) => x.held).reduce((a, x) => a + x.net, 0);
  const pos = rows.filter((x) => x.net > 0).length;
  const big = rows.filter((x) => x.net > 1).length;
  const worst = Math.min(...rows.map((x) => x.net));
  const dd = Math.max(...rows.map((x) => x.dd));
  const bar = rows.every((x) => x.coins >= 20 && x.dd <= 0.5) ? '' : ' BAR-MISS';
  console.log(`${r.label.padEnd(36)} ${ins.toFixed(2).padStart(8)} ${out.toFixed(2).padStart(9)} ${String(pos).padStart(3)} ${String(big).padStart(4)} ${worst.toFixed(2).padStart(7)} ${dd.toFixed(3).padStart(7)}  ${rows.map((x) => x.net.toFixed(1)).join(' ')}${bar}`);
}
