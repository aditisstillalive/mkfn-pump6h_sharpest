// Fast-Climb Graduation Rider: the entry for make.fun's pump.fun 6-hour paper sprint
// (agent-fun/replay/v2, ranked by net PnL after every fee; the minimum bar is a 0.01 SOL round trip
// on 20 coins and a drawdown of 50% or less).
//
// The grader runs `node /bot/main.ts`: replay JSON lines in on stdin, orders out on stdout. No
// network, no keys, no clock, no randomness, so both executions answer byte for byte alike.
//
// Subsystems (src/): Tape folds trades into each coin's reserve path; Rider fires on a fast climb
// into the upper curve and holds for completion; Quota keeps the 20-coin bar met with 0.012 SOL
// probes; Governor marks the account and stops new rides inside the drawdown bar; Desk turns all of
// it into orders, exits first. Settings come from tools/study.ts and tools/lab.ts over 16 real
// six-hour windows, tuned on the 12 earliest and checked on the 4 latest.

import { runBot } from './vendor/makefun-bot.ts';
import { Desk, type DeskParams } from './src/desk.ts';

export const PARAMS: DeskParams = {
  rider: { level: 58, climb: 300, minAge: 30, minTop1: 0.03, maxTop1: 1, maxTop5: 1, stakeSol: 1.5, chase: 0.12, stop: 0.45, hold: 20_000, slippageBps: 2_500 },
  quota: { coins: 24, probeSol: 0.012, hold: 12, gap: 150, maxOpen: 2, minRq: 3, maxRq: 25, minBuyers: 6 },
  governor: { halt: 0.3, maxRideSol: 4 },
};

const desk = new Desk(PARAMS);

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
