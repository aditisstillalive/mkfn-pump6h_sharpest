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
| Rider | `src/rider.ts` | fires on a coin's first crossing of 58 SOL reached from 2/3 of that within 300 slots, with a real top holder; banks at 1.32x (about 72 SOL), else completion, a -50% stop or a time limit |
| Quota | `src/quota.ts` | 0.015 SOL probes until 26 coins hold a round trip (counted on trips made, so failed or rejected buys do not use it up) |
| Governor | `src/governor.ts` | marks the account as the replay does; caps rides (marked value + buys in flight + unbuilt stakes) at 4.5 SOL and 45% of the high-water mark; shrinks, then halts new rides and clips at a 30% fall |
| Desk | `src/desk.ts` | legs, fills, and each batch's 16-order budget: exits, then clips under the 1% depth cap, then rides, then a probe; triggers judged on the slot's settled state |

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
- Rides fail in two ways: coins that stall at 70-80 SOL and are dumped, and coins carried up by many
  tiny wallets (top holder under ~3%: a sybil pump, sold together). Banking at 1.32x, before the
  stall zone, is what turned the rider positive; completions from 58 SOL pay only ~1.2-1.5x after
  latency, own impact and fees.
- Larger stakes lose more than they gain: building and selling 3 SOL moves a 60 SOL curve against you.

## Results

Lab = the kit's engine port on each window (`node tools/lab.ts <kit> <windows>`), net SOL.
In-sample = the 12 windows from Nov 2 to Nov 28 08:00; held out = the 4 from Nov 28 17:00 to Dec 10.

| Pass | In-sample total / mean | Held-out total / mean | Windows > 0 | Windows > +1 SOL | Worst | Max DD |
| --- | --- | --- | --- | --- | --- | --- |
| 1: hold for completion, 1.5 SOL | +2.82 / +0.24 | -0.77 / -0.19 | 7 | 4 | -1.47 | 0.23 |
| 2: bank at 1.32x, 2 SOL, 4.5 SOL ride cap | +9.69 / +0.81 | +1.72 / +0.43 | 9 | 8 | -1.81 | 0.19 |
| 3: review fixes (quota on trips, marked ride cap, settled-slot trigger) | +10.06 / +0.84 | +0.94 / +0.23 | 10 | 7 | -1.81 | 0.19 |
| 4: trigger needs the settled reserve still at the level; 40% ride share | +10.30 / +0.86 | +0.28 / +0.07 | 10 | 7 | -1.81 | 0.19 |

Pass 4 per window:

| Window | dev-s1 | dev-s2 | dev-s3 | dev-s4 | 11-24 | 11-25 | 11-26 | 11-27 s1 | 11-27 s2 | 11-27 s3 | 11-27 s4 | 11-28 a | **11-28 b** | **12-01** | **12-03** | **12-10** |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Net SOL | -0.02 | +1.14 | +1.45 | +2.31 | -0.24 | +1.29 | -1.72 | +0.02 | -0.02 | +4.81 | +0.55 | +0.75 | -1.20 | +1.85 | -1.81 | +1.44 |

Pass 4 drops rides on coins that crossed 58 SOL and fell back below it within the same slot (they
were bought at the post-dump price). That removed one ride in each of four windows: +1.00 on
dev-s4, -0.28, -0.47 and -0.66 on the other three, -0.41 SOL in all. The fix is kept because the
rule is meant to buy a coin standing at the level; four trades are too few to call those rides an
edge. A 40% ride share (was 45%) changed no window: the 4.5 SOL cap binds first.

Bold = held out. Bar met on 16 of 16 windows (26+ coins with a round trip each).

**The held-out windows are not clean.** I looked at them while choosing the pass-2 settings (take,
stake, levels), so they informed those choices and the held-out totals above flatter the bot. The
1.32x take was also the in-sample optimum (1.25-1.4 all improve on both sets), but read the
held-out numbers as a sanity check, not an unbiased forecast.

Stake A/B after pass 4 (all 16 windows):

| Stake | Windows > 0 | Windows > +1 SOL | Worst window | Worst drawdown |
| --- | --- | --- | --- | --- |
| 1.5 SOL | 11 | 5 | -1.37 | 0.150 |
| **2 SOL (chosen)** | 10 | 7 | -1.81 | 0.192 |
| 2.5 SOL | 10 | 7 | -2.25 | 0.238 |

2 SOL has the best share of windows above +1 SOL (about what a paid place took on past finals)
with drawdown well under the 50% bar in every window. Most of a window's PnL comes from one to three rides: this is a
right-tailed strategy, sized so that every open ride dumped at once stays inside the 50% bar.

Kit grader (`grade-local --driver docker`, 24-hour dev day): pass 1 net -0.36 SOL. Pass 2 net
+3.96 SOL (90% interval +0.81 to +7.28), +2.02 without its 3 best coins, +3.37 at twice the fees,
33 coins with a round trip, max drawdown 0.09, reproduced byte for byte. Pass 3: +3.96 SOL, 36 coins,
max drawdown 0.09, reproduced byte for byte. Pass 4: +4.95 SOL (90% interval +2.42 to +7.96), +3.00
without its 3 best coins, +4.38 at twice the fees, 35 coins with a round trip, max drawdown 0.07,
reproduced byte for byte. On the kit's 20 stress
copies (each coin stitched from other coins' trade blocks, so no run carries on inside a coin) it
loses: median -2.14, p10 -2.86, p90 +0.59 SOL, 16 of 20 below zero, drawdown inside the bar. A ride
strategy needs continuation inside a coin, which those copies remove by construction; the real
windows above are the test that counts.

### A truly unseen window, and the dip-buying alternative

The e919cc81 sprint's final window (Dec 11 18:25 to Dec 12 00:26 UTC) was published after every
setting here was fixed, so no tuning saw it. The pass-4 bot nets **+1.04 SOL** on it in the lab
(6 rides, 32 coins with a round trip, max drawdown 0.13). Across all 17 windows the total is
+11.62 SOL, 11 of 17 windows are above 0, and the bar is met in all 17.

Most of the top public titles of that final describe buying dips on mature curves and selling near
completion. `tools/dips.ts` scores that idea, written from the description alone: a coin whose
reserve has peaked at `proven` SOL or more, bought when the reserve falls `dip` below that peak
(above a floor), and exited at a reserve target near completion, a take-profit, a stop or a time
limit. Re-entries model the pyramid. Units are stakes, net of fees, without price impact; the
rider on the same scale makes +2.97 over 17 windows and is above 0 in 11.

| Dip family (proven / dip / floor / exit) | 17-window total | Windows > 0 | Unseen window |
| --- | --- | --- | --- |
| Best total of about 750 settings (50 / 0.25 / 0.7 / reserve 75) | +3.61 | 9 | -1.0 |
| Positive on the unseen window (70 / 0.25 / 0.4 / 1.2x) | +2.19 | 9 | +0.3 |
| Same with 3 re-entries (pyramid) | +1.37 | 8 | -0.4 |
| Rider, pass-4 settings | +2.97 | 11 | +0.1 |

The best dip setting is the maximum of a large grid, and it barely tops the rider's single
setting while losing on the unseen window. Every dip setting that does well on the unseen window
is below the rider over the 17. Re-entries make it worse. No dip variant beats the rider across
all windows, so none was built into the entry.

## Run it

```sh
node main.ts   # reads the replay's JSON lines on stdin, answers orders on stdout
```

Research tools (never run by the entry) take the unpacked kit and a folder of window directories:
`tools/study.ts`, `tools/features.ts`, `tools/wallets.ts`, `tools/lab.ts`, `tools/dips.ts`.

## License

MIT
