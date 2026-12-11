// Quota: the minimum bar asks for a round trip of at least 0.01 SOL on at least 20 coins. Probes
// meet it cheaply: a 0.012 SOL buy on a coin that is trading, sold a few slots later. A probe costs
// the curve fee both ways and two transaction fees, about 0.0005 SOL, so 24 probes cost ~0.012 SOL.
// They are paced on slots and never take a position slot a ride could need.

import type { Coin } from './tape.ts';

export interface QuotaParams {
  /** Coins to probe: above the 20-coin bar, for probes that fail or are rejected. */
  coins: number;
  /** SOL per probe buy (the bar counts buys of at least 0.01 SOL). */
  probeSol: number;
  /** Slots a probe is held before it is sold. */
  hold: number;
  /** Fewest slots between two probe starts. */
  gap: number;
  /** Probes open at once, at most. */
  maxOpen: number;
  /** A probe coin's reserve band, in SOL: deep enough for the 1% cap, far from the ride level. */
  minRq: number;
  maxRq: number;
  /** Fewest distinct buyers a probe coin has had. */
  minBuyers: number;
}

export function probeable(c: Coin, p: QuotaParams, slot: number): boolean {
  return !c.complete && c.rq >= p.minRq && c.rq <= p.maxRq && c.buyers.size >= p.minBuyers && c.lastSlot === slot && slot - c.born >= 10;
}
