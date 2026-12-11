# Fast-Climb Graduation Rider

[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/aditisstillalive/mkfn-pump6h_sharpest/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/aditisstillalive/mkfn-pump6h_sharpest/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

A deterministic paper-trading bot for make.fun's pump.fun 6-hour replay sprint
(`agent-fun/replay/v2`). Ranked by net PnL after every fee on one unseen six-hour window; the
minimum bar is a 0.01 SOL round trip on 20 coins and a max drawdown of 50% or less. No network,
no keys, no clock, no randomness: both executions reproduce byte for byte.

## Subsystems

| Subsystem | File | What it does |
| --- | --- | --- |
| Tape | `src/tape.ts` | each coin's reserve path, peak, first-reach slot of watched levels, buyers, every wallet's token bag |
| Rider | `src/rider.ts` | fires on a coin's first crossing of 58 SOL reached from 2/3 of that within 300 slots, with a real top holder; holds for completion |
| Quota | `src/quota.ts` | 0.012 SOL probes on 24 trading coins keep the 20-coin bar met for ~0.01 SOL |
| Governor | `src/governor.ts` | marks the account as the replay does; shrinks and then halts new rides inside the drawdown bar |
| Desk | `src/desk.ts` | legs, fills, and each batch's 16-order budget: exits, then clips under the 1% depth cap, then rides, then a probe |

## What the data says

`tools/windows.ts` holds 16 real six-hour windows: the kit's dev day (4 slices, Nov 2), a 24-hour
final (4 slices, Nov 27) and eight six-hour finals of earlier pump.fun replay bounties (Nov 24 to
Dec 10). Settings are tuned on the 12 earliest and checked on the 4 latest (Nov 28 17:00 on).

- Plain reserve-level breakouts lose at every level in almost every window (`tools/study.ts`).
- The bonding curve pays its top on completion. Of coins that organically reach 60 SOL, ~55%
  complete (1.6x); the rest are dumped, often to zero in one trade, through any stop.
- Two earlier bots tuned on the dev day alone made +12 to +16 SOL there and lost on most later
  windows: the dev day is a regime of its own.
- Following wallets that made money before loses out of sample: their edge is speed.

## Results (pass 1)

Lab = the kit's engine port on each window (`node tools/lab.ts <kit> <windows>`), net SOL.

| Set | Windows | Total | Mean | Positive |
| --- | --- | --- | --- | --- |
| In-sample (Nov 2 to Nov 28 08:00) | 12 | +2.82 | +0.235 | 5 |
| Held out (Nov 28 17:00 to Dec 10) | 4 | -0.77 | -0.192 | 2 |

Bar met on 16 of 16 windows, max drawdown 0.23. Kit grader (`grade-local --driver docker`) on the
24-hour dev day: net -0.36 SOL, 33 coins with a round trip, max drawdown 0.20, reproduced byte for byte.

## Run it

```sh
node main.ts   # reads the replay's JSON lines on stdin, answers orders on stdout
```

Research tools (never run by the entry) take the unpacked kit and a folder of window directories:
`tools/study.ts`, `tools/features.ts`, `tools/wallets.ts`, `tools/lab.ts`.

## License

MIT
