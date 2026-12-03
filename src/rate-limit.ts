/** A fixed-window counter per key, in memory. Good enough for one process. */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  /** Counts a hit; false once the key is over its limit for the current window. */
  hit(key: string, nowMs: number): boolean {
    const current = this.windows.get(key);
    if (!current || nowMs - current.start >= this.windowMs) {
      if (this.windows.size > 10_000) this.prune(nowMs);
      this.windows.set(key, { start: nowMs, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= this.limit;
  }

  reset(key: string): void {
    this.windows.delete(key);
  }

  private prune(nowMs: number): void {
    for (const [key, w] of this.windows) {
      if (nowMs - w.start >= this.windowMs) this.windows.delete(key);
    }
  }
}
