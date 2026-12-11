// Fast-Climb Graduation Rider: the entry for make.fun's pump.fun 6-hour paper sprint
// (agent-fun/replay/v2, ranked by net PnL after every fee; the minimum bar is a 0.01 SOL round trip
// on 20 coins and a drawdown of 50% or less).
//
// The grader runs `node /bot/main.ts`: replay JSON lines in on stdin, orders out on stdout. No
// network, no keys, no clock, no randomness, so both executions answer byte for byte alike.
//
// Subsystems (src/): Tape folds trades into each coin's reserve path and wallet bags; Rider fires
// on a fast climb into the upper curve and banks the run before the 70-80 SOL zone where most
// near-graduates are dumped; Quota keeps the 20-coin bar met with 0.015 SOL probes (26 targeted); Governor marks
// the account and stops new rides inside the drawdown bar; Desk turns it all into orders, exits
// first. Settings come from tools/sweep.ts over 16 real six-hour windows (12 earliest tuned, 4
// latest held out), each kept only on a plateau of its neighbours.

import { runBot } from './vendor/makefun-bot.ts';
import { Desk, type DeskParams } from './src/desk.ts';

export const PARAMS: DeskParams = {
  // RIDER: first crossing of 58 SOL (plateau 58-62), from 38.67 SOL within 300 slots, 30+ slots after
  // launch, top wallet holding 3%+ of the circulating tokens. 2 SOL built in clips; out at 1.32x
  // (plateau 1.25-1.4: about 72 SOL of reserve), at -50%, after 20,000 slots, or by completion.
  rider: { levels: [58], climb: 300, minAge: 30, minTop1: 0.03, maxTop1: 1, maxTop5: 1, stakeSol: 2, chase: 0.12, take: 1.32, stop: 0.5, hold: 20_000, slippageBps: 2_500 },
  // QUOTA: 26 completed probes (6 over the bar), counted on round trips made, not buys sent. 0.015 SOL
  // each, so the sell still clears 0.01 SOL after a 30% dip. Coins trading between 3 and 25 SOL.
  quota: { coins: 26, probeSol: 0.015, hold: 12, gap: 150, maxOpen: 2, minRq: 3, maxRq: 25, minBuyers: 6 },
  // GOVERNOR: rides marked at their curve price, plus buys in flight and unbuilt stakes, stay under
  // 4.5 SOL and 40% of the high-water mark, so every open ride dumped to zero stays under the 50%
  // bar; new rides shrink with the fall from the high-water mark and stop, clips included, at 30%.
  governor: { halt: 0.3, maxRideSol: 4.5, maxRideShare: 0.4 },
};

/** The bar the settings must keep: 20 coins with a 0.01 SOL round trip, drawdown 50% or less. */
function audit(p: DeskParams): DeskParams {
  const q = { ...p.quota, coins: Math.max(p.quota.coins, 24), probeSol: Math.max(p.quota.probeSol, 0.015) };
  const g = { halt: Math.min(p.governor.halt, 0.35), maxRideSol: Math.min(p.governor.maxRideSol, 4.5), maxRideShare: Math.min(p.governor.maxRideShare, 0.45) };
  const r = { ...p.rider, stakeSol: Math.min(p.rider.stakeSol, g.maxRideSol) };
  const fixed = JSON.stringify(q) !== JSON.stringify(p.quota) || JSON.stringify(g) !== JSON.stringify(p.governor) || r.stakeSol !== p.rider.stakeSol;
  if (fixed) console.error('fast-climb rider: settings clamped to keep the minimum bar');
  return { rider: r, quota: q, governor: g };
}

const desk = new Desk(audit(PARAMS));

// import.meta.main is false only when a research tool imports this file for PARAMS
if (import.meta.main !== false) {
  await runBot({
    onBatch: (state, batch) => desk.onBatch(state, batch),
    onDone: (state, done) => {
      const net = (Number(BigInt(done.account.cash_lamports) - BigInt(state.hello.capital.lamports)) / 1e9).toFixed(4);
      console.error(`fast-climb rider: ${done.reason}, net ${net} SOL, worst drawdown ${desk.gov.worst.toFixed(3)}, ${JSON.stringify(desk.stats)}`);
    },
  });
}
