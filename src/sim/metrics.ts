// Per-run metric accumulation: milestones, time-weighted health stats and script hold times.

export interface HoldStats {
  holds: number;
  totalMs: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  maxAtGameMs: number;
  over200ms: number;
  shareOfWall: number;
}

export class HoldTracker {
  private samples: number[] = [];
  total = 0;
  max = 0;
  maxAt = 0;
  over200 = 0;

  add(ms: number, gameMs: number): void {
    this.samples.push(ms);
    this.total += ms;
    if (ms > this.max) {
      this.max = ms;
      this.maxAt = gameMs;
    }
    if (ms > 200) this.over200++;
  }

  get count(): number {
    return this.samples.length;
  }

  summarize(wallMs: number): HoldStats {
    const sorted = Float64Array.from(this.samples).sort();
    const pct = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
    return {
      holds: sorted.length,
      totalMs: this.total,
      meanMs: sorted.length ? this.total / sorted.length : 0,
      p50Ms: pct(0.5),
      p95Ms: pct(0.95),
      p99Ms: pct(0.99),
      maxMs: this.max,
      maxAtGameMs: this.maxAt,
      over200ms: this.over200,
      shareOfWall: wallMs > 0 ? this.total / wallMs : 0,
    };
  }
}

export const TERRITORY_MILESTONES = [0.25, 0.5, 0.75, 1] as const;

export interface Milestones {
  maxMembers: number | null;
  warfareEngaged: number | null;
  territory: Record<string, number | null>;
}

export function newMilestones(): Milestones {
  return {
    maxMembers: null,
    warfareEngaged: null,
    territory: Object.fromEntries(TERRITORY_MILESTONES.map((t) => [`${t * 100}%`, null])),
  };
}
