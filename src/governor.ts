// Governor: marks the account the way the replay does (cash plus every holding sold into its curve
// now, net of the curve fee) and keeps the fall from its high-water mark well inside the 50%
// drawdown bar. New rides shrink as the account falls and stop at the halt level.

export interface GovernorParams {
  /** Fall from the high-water mark at which no new ride opens. */
  halt: number;
  /** Most SOL held in rides at once (marked value, buys in flight and unbuilt stakes). */
  maxRideSol: number;
  /** Most of the high-water mark held in rides at once. */
  maxRideShare: number;
}

export class Governor {
  peak = 0;
  equity = 0;
  worst = 0;
  readonly p: GovernorParams;
  constructor(p: GovernorParams) {
    this.p = p;
  }

  mark(equity: number): void {
    this.equity = equity;
    if (equity > this.peak) this.peak = equity;
    const dd = this.drawdown();
    if (dd > this.worst) this.worst = dd;
  }

  drawdown(): number {
    return this.peak > 0 ? (this.peak - this.equity) / this.peak : 0;
  }

  /** Share of a full stake a new ride may take now: 1 at the high-water mark, 0 at the halt. */
  scale(): number {
    const s = 1 - this.drawdown() / this.p.halt;
    return s > 0 ? s : 0;
  }
}
