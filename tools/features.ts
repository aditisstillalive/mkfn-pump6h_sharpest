// Features (research only): for every reserve-level trigger on every window, the tape's state at
// the trigger and the trade's outcome under one fixed exit, then the outcome by feature quintile,
// counted per window, so a feature is kept only when it sorts outcomes the same way across windows.
//
//   node tools/features.ts <kit dir> <windows dir> <level> [trail] [stop] [hold]

import { catalogue, discover, loadSim } from './windows.ts';
import { tapes } from './study.ts';

const FEE = 0.0125;

interface Row {
  win: string;
  out: number;
  f: Record<string, number>;
}

const [kit, root, lv, tr, st, ho] = process.argv.slice(2);
const level = Number(lv ?? 30);
const trail = Number(tr ?? 0.3);
const stop = Number(st ?? 0.25);
const hold = Number(ho ?? 1500);
const sim = await loadSim(kit!);
const ws = catalogue(sim, discover(kit!, root));
const rows: Row[] = [];
for (const w of ws) {
  for (const t of tapes(w)) {
    const k = t.ticks;
    const buyers = new Set<string>();
    const sellers = new Set<string>();
    const spentBy = new Map<string, number>();
    const held = new Map<string, number>();
    let buys = 0;
    let sells = 0;
    let sellSol = 0;
    let buySol = 0;
    let peak = 0;
    for (let i = 0; i < k.length; i++) {
      const x = k[i]!;
      held.set(x.user, (held.get(x.user) ?? 0) + (x.buy ? x.tok : -x.tok));
      if (x.buy) {
        buyers.add(x.user);
        buys++;
        buySol += x.sol;
        spentBy.set(x.user, (spentBy.get(x.user) ?? 0) + x.sol);
      } else {
        sellers.add(x.user);
        sells++;
        sellSol += x.sol;
        spentBy.set(x.user, (spentBy.get(x.user) ?? 0) - x.sol);
      }
      const prevRq = i > 0 ? k[i - 1]!.rq : 0;
      if (x.rq > peak) peak = x.rq;
      if (!(x.rq >= level && prevRq < level)) continue;
      if (peak > x.rq + 1e-9 && peak >= level + 0.5) break; // a second crossing: only the first counts
      if (t.completeSlot >= 0 && t.completeSlot <= x.slot + 2) break;
      const win = (n: number) => {
        let inS = 0;
        let outS = 0;
        let nb = 0;
        const u = new Set<string>();
        for (let j = i; j >= 0 && k[j]!.slot >= x.slot - n; j--) {
          if (k[j]!.buy) {
            inS += k[j]!.sol;
            nb++;
            u.add(k[j]!.user);
          } else outS += k[j]!.sol;
        }
        return { net: inS - outS, nb, u: u.size, sellShare: inS + outS > 0 ? outS / (inS + outS) : 0 };
      };
      const w100 = win(100);
      const w400 = win(400);
      let top = 0;
      for (const v of spentBy.values()) if (v > top) top = v;
      // token concentration: circulating = tokens the curve has sold (1e9 supply, 793.1M on the curve at birth, in millions)
      const hs = [...held.values()].filter((v) => v > 0).sort((a, b) => b - a);
      const circ = hs.reduce((a, b) => a + b, 0);
      const top1 = (hs[0] ?? 0) / circ;
      const top5 = hs.slice(0, 5).reduce((a, b) => a + b, 0) / circ;
      const creatorShare = Math.max(0, held.get(t.creator) ?? 0) / circ;
      const holders = hs.filter((v) => v > circ * 0.001).length;
      // climb: slots since the reserve first stood at 2/3 and 1/3 of the level
      const firstAt = (lvl: number) => {
        for (let j = 0; j <= i; j++) if (k[j]!.rq >= lvl) return k[j]!.slot;
        return x.slot;
      };
      const climb23 = x.slot - firstAt(level * 0.67);
      const climb13 = x.slot - firstAt(level * 0.33);
      // entry and exit as tools/study.ts takes them
      let e = i;
      while (e + 1 < k.length && k[e + 1]!.slot <= x.slot + 2) e++;
      const p0 = k[e]!.price;
      let best = p0;
      let px = -1;
      for (let j = e + 1; j < k.length; j++) {
        const q = k[j]!;
        if (t.completeSlot >= 0 && q.slot >= t.completeSlot) break;
        if (q.price > best) best = q.price;
        if (q.price <= best * (1 - trail) || q.price <= p0 * (1 - stop) || q.slot >= x.slot + 2 + hold) {
          let m = j;
          while (m + 1 < k.length && k[m + 1]!.slot <= q.slot + 2) m++;
          px = k[m]!.price;
          break;
        }
      }
      if (px < 0) px = k[k.length - 1]!.price;
      rows.push({
        win: w.name,
        out: (px / p0) * (1 - FEE) ** 2 - 1,
        f: {
          age: x.slot - t.born,
          buyers: buyers.size,
          sellers: sellers.size,
          trades: buys + sells,
          sellShareAll: sellSol / (buySol + sellSol),
          net100: w100.net,
          u100: w100.u,
          sell100: w100.sellShare,
          net400: w400.net,
          u400: w400.u,
          topShare: top / x.rq,
          solPerBuyer: buySol / Math.max(1, buyers.size),
          lastBuy: x.buy ? x.sol : 0,
          climb23,
          climb13,
          top1,
          top5,
          creatorShare,
          holders,
        },
      });
      break;
    }
  }
}

console.log(`level ${level} trail ${trail} stop ${stop} hold ${hold}: ${rows.length} triggers, mean ${(rows.reduce((s, r) => s + r.out, 0) / rows.length).toFixed(3)}`);
const names = Object.keys(rows[0]!.f);
for (const n of names) {
  const sorted = [...rows].sort((a, b) => a.f[n]! - b.f[n]!);
  const q = 5;
  const parts: string[] = [];
  for (let b = 0; b < q; b++) {
    const s = sorted.slice(Math.floor((b * sorted.length) / q), Math.floor(((b + 1) * sorted.length) / q));
    const mean = s.reduce((a, r) => a + r.out, 0) / s.length;
    // how many windows this bucket made money in (windows with at least one trade in it)
    const byWin = new Map<string, number>();
    for (const r of s) byWin.set(r.win, (byWin.get(r.win) ?? 0) + r.out);
    const pos = [...byWin.values()].filter((v) => v > 0).length;
    parts.push(`${s[0]!.f[n]!.toFixed(2)}..${s[s.length - 1]!.f[n]!.toFixed(2)}: ${mean >= 0 ? '+' : ''}${mean.toFixed(3)} ${pos}/${byWin.size}`);
  }
  console.log(n.padEnd(13), parts.join(' | '));
}
