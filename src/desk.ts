// Desk: turns the tape into orders, one batch at a time. It owns the legs (a ride or a probe on one
// coin), reads fills back into them, and spends each batch's 16-order budget in a fixed order:
// exits first, so a buy never takes a sell's place, then the clips that build open rides, then new
// rides, then one probe. Every rule reads only the replay's messages: no clock, no randomness.

import type { Batch, BotState, OrderInput } from '../vendor/makefun-bot.ts';
import { Governor, type GovernorParams } from './governor.ts';
import { probeable, type QuotaParams } from './quota.ts';
import { fires, watchLevels, type RiderParams } from './rider.ts';
import { LAMPORTS, Tape, type Coin } from './tape.ts';

export interface DeskParams {
  rider: RiderParams;
  quota: QuotaParams;
  governor: GovernorParams;
}

/** Curve fee on a sell (0.95% protocol + 0.30% creator), used to mark holdings. */
const SELL_FEE = 0.0125;
/** Smallest clip worth a transaction, in lamports (also the bar's 0.01 SOL round-trip size). */
const MIN_CLIP = 10_000_000n;
/** Orders a batch may carry. */
const BUDGET = 16;
/** Position slots the replay allows; probes leave this many free for rides. */
const SLOTS = 5;
const RIDE_RESERVE = 3;

interface Leg {
  mint: string;
  kind: 'ride' | 'probe';
  opened: number;
  target: bigint;
  spent: bigint;
  refPrice: number;
  filledAt: number;
  exiting: boolean;
  why: string;
}

export interface DeskStats {
  rides: number;
  probes: number;
  completes: number;
  stops: number;
  takes: number;
  timeouts: number;
  probeTrips: number;
  rejected: number;
  failed: number;
}

const priceOf = (s: BotState, mint: string): number => {
  const c = s.curves.get(mint);
  return c === undefined || c.virtual_token_reserves === 0n ? 0 : Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
};

export class Desk {
  readonly tape: Tape;
  readonly gov: Governor;
  readonly legs = new Map<string, Leg>();
  /** Coins already traded: never opened twice. */
  readonly done = new Set<string>();
  readonly stats: DeskStats = { rides: 0, probes: 0, completes: 0, stops: 0, takes: 0, timeouts: 0, probeTrips: 0, rejected: 0, failed: 0 };
  readonly p: DeskParams;
  #lastProbe = -1e12;

  constructor(p: DeskParams) {
    this.p = p;
    this.tape = new Tape(watchLevels(p.rider));
    this.gov = new Governor(p.governor);
  }

  onBatch(s: BotState, b: Batch): OrderInput[] {
    this.#readFills(s, b);
    const touched: Coin[] = [];
    const triggers: Coin[] = [];
    for (const e of b.events) {
      const c = this.tape.apply(e, b.slot);
      if (c === undefined || e.event !== 'TradeEvent') continue;
      if (!touched.includes(c)) touched.push(c);
    }
    // triggers are judged on the slot's settled state: every event folded in, completions included
    for (const c of touched) {
      if (c.complete) continue;
      for (const lv of this.p.rider.levels) if (fires(c, this.p.rider, lv, b.slot) && !triggers.includes(c)) triggers.push(c);
    }
    this.gov.mark(this.#equity(s));

    const out: OrderInput[] = [];
    let free = s.freeCashLamports() - s.txFeeLamports() * 20n;
    const tx = s.txFeeLamports();
    const pendingOn = (mint: string, side?: 'buy' | 'sell') => {
      for (const p of s.pending.values()) if (p.order.mint === mint && (side === undefined || p.order.side === side)) return true;
      return false;
    };

    // Exits
    for (const leg of [...this.legs.values()]) {
      const h = s.positions.get(leg.mint);
      const held = h !== undefined && h.token_amount > 0n;
      if (!leg.exiting && held) {
        if (leg.kind === 'ride') {
          const entry = Number(h.cost_lamports) / Number(h.token_amount);
          const px = priceOf(s, leg.mint);
          if (px <= entry * (1 - this.p.rider.stop)) this.#exit(leg, 'stop');
          else if (this.p.rider.take > 0 && px >= entry * this.p.rider.take) this.#exit(leg, 'take');
          else if (b.slot - leg.opened >= this.p.rider.hold) this.#exit(leg, 'timeout');
        } else if (leg.filledAt >= 0 && b.slot - leg.filledAt >= this.p.quota.hold) this.#exit(leg, 'probe');
      }
      if (held && leg.exiting && !pendingOn(leg.mint, 'sell') && out.length < BUDGET) {
        out.push({ side: 'sell', mint: leg.mint, token_amount: h.token_amount, max_slippage_bps: 10_000 });
        free -= tx;
        continue;
      }
      // a leg with nothing held and nothing in flight is over once it is exiting or never filled
      if (!held && !pendingOn(leg.mint) && (leg.exiting || (leg.spent === 0n && b.slot - leg.opened > 20))) this.#close(leg);
    }

    // New rides (their first clip goes out with the builder below). Room is measured on what the
    // rides are worth now, plus buys in flight and stakes not yet built, against the high-water mark.
    const rideCap = Math.min(this.p.governor.maxRideSol, this.p.governor.maxRideShare * this.gov.peak);
    for (const c of triggers) {
      if (this.legs.has(c.mint) || this.done.has(c.mint) || this.legs.size >= SLOTS) continue;
      const stake = this.p.rider.stakeSol * this.gov.scale();
      const target = BigInt(Math.floor(Math.min(stake, rideCap - this.#rideExposure(s)) * LAMPORTS));
      if (target < MIN_CLIP * 5n) continue;
      this.legs.set(c.mint, { mint: c.mint, kind: 'ride', opened: b.slot, target, spent: 0n, refPrice: c.price, filledAt: -1, exiting: false, why: '' });
      this.stats.rides++;
    }

    // Builder: one clip per open ride per batch, under the depth cap and the chase limit; none once
    // the governor has halted
    const halted = this.gov.scale() <= 0;
    for (const leg of this.legs.values()) {
      if (leg.kind !== 'ride' || leg.exiting || halted || out.length >= BUDGET) continue;
      let inFlight = 0n;
      for (const p of s.pending.values()) if (p.order.mint === leg.mint && p.order.side === 'buy') inFlight += BigInt(p.order.quote_lamports);
      const left = leg.target - leg.spent - inFlight;
      if (left < MIN_CLIP || priceOf(s, leg.mint) > leg.refPrice * (1 + this.p.rider.chase)) continue;
      const cap = (s.maxBuyLamports(leg.mint) * 95n) / 100n;
      let clip = left < cap ? left : cap;
      if (clip > free - tx) clip = free - tx;
      if (clip < MIN_CLIP) continue;
      out.push({ side: 'buy', mint: leg.mint, quote_lamports: clip, max_slippage_bps: this.p.rider.slippageBps });
      free -= clip + tx;
    }

    // Quota: one probe at a time on a coin that is trading now
    const q = this.p.quota;
    let probesOpen = 0;
    for (const l of this.legs.values()) if (l.kind === 'probe') probesOpen++;
    // counted on probes that made the round trip or still hold a filled or pending buy, so a probe
    // whose buy failed or was rejected does not use up the quota
    if (this.stats.probeTrips + probesOpen < q.coins && b.slot - this.#lastProbe >= q.gap && probesOpen < q.maxOpen && probesOpen + 1 + Math.max(this.legs.size - probesOpen, RIDE_RESERVE) <= SLOTS && out.length < BUDGET) {
      const lamports = BigInt(Math.round(q.probeSol * LAMPORTS));
      for (const c of touched) {
        if (this.legs.has(c.mint) || this.done.has(c.mint) || !probeable(c, q, b.slot)) continue;
        if (s.maxBuyLamports(c.mint) < lamports || free < lamports + tx * 2n) continue;
        out.push({ side: 'buy', mint: c.mint, quote_lamports: lamports, max_slippage_bps: 1_500 });
        this.legs.set(c.mint, { mint: c.mint, kind: 'probe', opened: b.slot, target: lamports, spent: 0n, refPrice: c.price, filledAt: -1, exiting: false, why: '' });
        this.stats.probes++;
        this.#lastProbe = b.slot;
        break;
      }
    }
    return out;
  }

  #exit(leg: Leg, why: string): void {
    leg.exiting = true;
    leg.why = why;
    if (why === 'stop') this.stats.stops++;
    else if (why === 'timeout') this.stats.timeouts++;
    else if (why === 'take') this.stats.takes++;
  }

  #close(leg: Leg): void {
    if (leg.kind === 'probe' && leg.spent > 0n) this.stats.probeTrips++;
    this.legs.delete(leg.mint);
    this.done.add(leg.mint);
  }

  #readFills(s: BotState, b: Batch): void {
    for (const f of b.fills) {
      const leg = this.legs.get(f.mint);
      if (f.status === 'rejected') this.stats.rejected++;
      else if (f.status === 'failed') this.stats.failed++;
      if (leg === undefined) continue;
      if (f.client_id.startsWith('_')) {
        // the replay closed it: a completion pays the curve's top; flatten ends the window
        if (f.client_id.startsWith('_complete')) this.stats.completes++;
        leg.exiting = true;
        leg.why = 'closed';
        continue;
      }
      if (f.side === 'buy' && f.status === 'filled') {
        leg.spent += BigInt(f.quote_lamports);
        if (leg.filledAt < 0) leg.filledAt = f.slot;
      }
    }
    void s;
  }

  /** SOL in rides: holdings marked into their curves, buys in flight, and stakes not yet built. */
  #rideExposure(s: BotState): number {
    let x = 0;
    for (const l of this.legs.values()) {
      if (l.kind !== 'ride') continue;
      const h = s.positions.get(l.mint);
      if (h !== undefined) x += Number(h.token_amount) * priceOf(s, l.mint) * (1 - SELL_FEE);
      let inFlight = 0n;
      for (const p of s.pending.values()) if (p.order.mint === l.mint && p.order.side === 'buy') inFlight += BigInt(p.order.quote_lamports);
      x += Number(inFlight);
      if (!l.exiting) {
        const unbuilt = l.target - l.spent - inFlight;
        if (unbuilt > 0n) x += Number(unbuilt);
      }
    }
    return x / LAMPORTS;
  }

  #equity(s: BotState): number {
    let e = Number(s.cash);
    for (const [mint, h] of s.positions) e += Number(h.token_amount) * priceOf(s, mint) * (1 - SELL_FEE);
    return e / LAMPORTS;
  }
}
