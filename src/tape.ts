// Tape: what the bot remembers about every coin, folded from the replay's trade events.
//
// pump.fun's bonding curve makes price a function of the real SOL reserve alone
// (price = virtual SOL / virtual tokens, with virtual SOL = 30 SOL + real SOL), so the reserve path
// is the whole story of a coin: how fast it climbs, how high it has been, and whether it is about to
// complete (about 85 SOL of real reserve, where the replay closes every holder at the curve's top).

import type { ChainEvent } from '../vendor/makefun-bot.ts';

export const LAMPORTS = 1_000_000_000;

export interface Coin {
  mint: string;
  born: number;
  /** Real SOL reserve after the latest trade, in SOL. */
  rq: number;
  /** Highest real SOL reserve seen, in SOL. */
  peak: number;
  /** Lamports per raw token after the latest trade. */
  price: number;
  lastSlot: number;
  trades: number;
  buyers: Set<string>;
  /** Raw tokens each wallet holds, from its curve buys and sells (transfers off the curve are not seen). */
  holders: Map<string, bigint>;
  complete: boolean;
  /** Slot each watched reserve level was first reached (level -> slot). */
  reached: Map<number, number>;
}

export class Tape {
  readonly coins = new Map<string, Coin>();
  /** Reserve levels whose first-reach slot is recorded on every coin. */
  readonly watch: readonly number[];

  constructor(watch: readonly number[]) {
    this.watch = [...watch].sort((a, b) => a - b);
  }

  /** Fold one event in; returns the coin it touched (undefined for coins born before the window). */
  apply(e: ChainEvent, slot: number): Coin | undefined {
    if (e.event === 'CreateEvent') {
      const c: Coin = { mint: e.mint, born: slot, rq: 0, peak: 0, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), lastSlot: slot, trades: 0, buyers: new Set(), holders: new Map(), complete: false, reached: new Map() };
      this.coins.set(e.mint, c);
      return c;
    }
    const c = this.coins.get(e.mint);
    if (c === undefined) return undefined;
    if (e.event === 'CompleteEvent') {
      c.complete = true;
      return c;
    }
    c.rq = Number(e.real_quote_reserves) / LAMPORTS;
    c.price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
    c.lastSlot = slot;
    c.trades++;
    if (e.is_buy) c.buyers.add(e.user);
    const t = BigInt(e.token_amount);
    c.holders.set(e.user, (c.holders.get(e.user) ?? 0n) + (e.is_buy ? t : -t));
    if (c.rq > c.peak) {
      c.peak = c.rq;
      for (const lv of this.watch) if (c.rq >= lv && !c.reached.has(lv)) c.reached.set(lv, slot);
    }
    return c;
  }
}

/** Shares of the circulating tokens (those the curve has sold) held by the largest and the five largest wallets. */
export function concentration(c: Coin): { top1: number; top5: number } {
  const bags: bigint[] = [];
  let circ = 0n;
  for (const v of c.holders.values()) if (v > 0n) {
    bags.push(v);
    circ += v;
  }
  if (circ === 0n) return { top1: 0, top5: 0 };
  bags.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  let five = 0n;
  for (const v of bags.slice(0, 5)) five += v;
  return { top1: Number((bags[0]! * 10_000n) / circ) / 10_000, top5: Number((five * 10_000n) / circ) / 10_000 };
}
