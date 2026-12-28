/** How often each visitor may try. In memory: it slows guessing down, and a restart forgiving everybody is fine. */
export class Attempts {
  private seen = new Map<string, { count: number; until: number }>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  /** Whether there are none left, without counting this one. */
  spent(visitor: string): boolean {
    const entry = this.seen.get(visitor)
    return !!entry && entry.until > this.now() && entry.count >= this.limit
  }

  /** Counts one more. True when it is one too many. */
  tooMany(visitor: string): boolean {
    const now = this.now()
    if (this.seen.size > 10_000) {
      for (const [name, { until }] of this.seen) if (until <= now) this.seen.delete(name)
      if (this.seen.size > 10_000) this.seen.clear()
    }
    const entry = this.seen.get(visitor)
    if (!entry || entry.until <= now) {
      this.seen.set(visitor, { count: 1, until: now + this.windowMs })
      return false
    }
    entry.count += 1
    return entry.count > this.limit
  }
}
