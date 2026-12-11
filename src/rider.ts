// Rider: the graduation trade. A coin that climbs fast into the upper curve is bought and held for
// its completion, where the replay closes every holder at the curve's top price.
//
// Why this trigger (tools/study.ts over 16 real six-hour windows): of the coins that organically
// reach 60 SOL of real reserve, about 55% go on to complete, for a 1.6x price; the rest stall and
// are dumped, often to zero in one trade. A plain level crossing loses to those dumps. Coins that
// went from two thirds of the level to the level within a few hundred slots completed more often,
// so the climb speed is the filter. The exit is wide on purpose: a tight stop shakes out a third of
// the coins that later complete.

import { concentration, type Coin } from './tape.ts';

export interface RiderParams {
  /** Real SOL reserves whose first crossing fires a ride: a coin that misses the filters at one level may pass them at the next. */
  levels: number[];
  /** Most slots from first standing at two thirds of the level to the level. */
  climb: number;
  /** Fewest slots since launch: launches bundled into a few slots are not rides. */
  minAge: number;
  /**
   * Largest wallet's share of the circulating tokens, at least. A coin carried to the upper curve by
   * many small wallets and no real holder is how a sybil pump looks, and those are sold together.
   */
  minTop1: number;
  /** Largest wallet's share of the circulating tokens, at most. */
  maxTop1: number;
  /** Five largest wallets' share, at most. */
  maxTop5: number;
  /** SOL to put into a ride, built in clips under the depth cap. */
  stakeSol: number;
  /** Stop building once the price is this far above the trigger price. */
  chase: number;
  /** Sell everything once the price reaches this multiple of the average entry (0 = hold for completion). */
  take: number;
  /** Sell everything once the price falls this far below the average entry. */
  stop: number;
  /** Slots a ride may last before it is closed. */
  hold: number;
  /** Buy slippage, in basis points. */
  slippageBps: number;
}

/** The reserve at which a coin's climb clock starts, for a ride level. */
export const climbFrom = (level: number): number => Math.round(level * (2 / 3) * 100) / 100;

/** Every reserve level the tape must stamp for these settings. */
export const watchLevels = (p: RiderParams): number[] => p.levels.flatMap((lv) => [climbFrom(lv), lv]);

/** True on the batch a coin first reaches a ride level, if the climb, age and holder filters pass. */
export function fires(c: Coin, p: RiderParams, level: number, slot: number): boolean {
  const at = c.reached.get(level);
  // reached[] stamps the first crossing; the settled reserve must still be at the level, or a coin
  // that spiked through it and dumped back in the same slot would be bought at the post-dump price
  if (at !== slot || c.complete || c.rq < level) return false;
  if (slot - c.born < p.minAge) return false;
  const from = c.reached.get(climbFrom(level));
  if (from === undefined || slot - from > p.climb) return false;
  const k = concentration(c);
  return k.top1 >= p.minTop1 && k.top1 <= p.maxTop1 && k.top5 <= p.maxTop5;
}
