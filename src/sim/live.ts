// Live stats shared between a simulation worker and the CLI through a SharedArrayBuffer, so the CLI
// can draw progress (and notice a script that never yields) without any messages from the worker.
export const LIVE_FIELDS = [
  "gameTimeMs",
  "durationMs",
  "respect",
  "respectRate", // per second
  "wanted",
  "wantedPenalty",
  "money",
  "gangIncomeRate", // per second
  "rep",
  "territory",
  "power",
  "members",
  "maxMembers",
  "inScript", // 1 while the player's script holds the thread
  "holdStartWall", // wall-clock ms (performance.timeOrigin based) when the current hold started
  "holds", // number of times the script was resumed
  "holdTotalMs",
  "holdMaxMs",
  "holdMaxAtGameMs",
  "wallStartMs",
  "done",
  "deaths",
  "clashWinChanceMin",
  "warfare",
  "tooHardNow", // members on a task their stats are too low to earn anything from
  "tooHardMs", // cumulative member-time spent that way
] as const;

export type LiveField = (typeof LIVE_FIELDS)[number];
export const LIVE_INDEX = Object.fromEntries(LIVE_FIELDS.map((f, i) => [f, i])) as Record<LiveField, number>;

export class LiveStats {
  readonly arr: Float64Array;
  constructor(readonly buffer: SharedArrayBuffer = new SharedArrayBuffer(LIVE_FIELDS.length * 8)) {
    this.arr = new Float64Array(buffer);
  }
  get(f: LiveField): number {
    return this.arr[LIVE_INDEX[f]];
  }
  set(f: LiveField, v: number): void {
    this.arr[LIVE_INDEX[f]] = v;
  }
  snapshot(): Record<LiveField, number> {
    const out = {} as Record<LiveField, number>;
    for (const f of LIVE_FIELDS) out[f] = this.arr[LIVE_INDEX[f]];
    return out;
  }
}

export function wallNow(): number {
  return performance.timeOrigin + performance.now();
}
