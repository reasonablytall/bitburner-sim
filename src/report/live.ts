// Live progress while runs are in flight. On a terminal it redraws a status block in place (on stderr,
// so stdout stays clean for the summary); otherwise it prints a line every 10% of progress.
import type { JobState } from "../pool.js";
import { wallNow } from "../sim/live.js";
import { formatDuration, formatMoney, formatPercent, formatShort } from "../format.js";

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[22m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[22m`,
  green: (s: string) => `\x1b[32m${s}\x1b[39m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[39m`,
  red: (s: string) => `\x1b[31m${s}\x1b[39m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[39m`,
};

const SPARK = "▁▂▃▄▅▆▇█";
type HistKey = "respect" | "wantedPenalty" | "territory" | "power" | "gangIncomeRate";
interface History {
  t: number[];
  v: Record<HistKey, number[]>;
}

/**
 * Unicode sparkline over game time [0, now]: each character is a time bucket showing the last
 * sample in it (carried forward through empty buckets), scaled between the min and max seen.
 */
export function sparkline(t: number[], v: number[], width: number, log = false): string {
  if (t.length === 0) return "";
  const end = t[t.length - 1] || 1;
  const buckets: (number | null)[] = new Array(width).fill(null);
  for (let i = 0; i < t.length; i++) {
    const b = Math.min(width - 1, Math.floor((t[i] / end) * width));
    buckets[b] = v[i];
  }
  let last: number | null = null;
  const vals = buckets.map((x) => (x === null ? last : (last = x)));
  const tf = (x: number) => (log ? Math.log10(Math.max(x, 1e-9)) : x);
  const usable = (x: number | null): x is number => x !== null && Number.isFinite(x) && (!log || x > 0);
  const present = vals.filter(usable).map(tf);
  if (!present.length) return "";
  const lo = Math.min(...present);
  const hi = Math.max(...present);
  return vals
    .map((x) => {
      if (x === null) return " ";
      if (!usable(x)) return SPARK[0];
      const f = hi > lo ? (tf(x) - lo) / (hi - lo) : 0;
      return SPARK[Math.min(SPARK.length - 1, Math.round(f * (SPARK.length - 1)))];
    })
    .join("");
}

/** Cut a string to a visible width, keeping ANSI colour codes intact. */
function truncate(s: string, width: number): string {
  let out = "";
  let visible = 0;
  for (let i = 0; i < s.length; ) {
    if (s[i] === "\x1b") {
      const m = /^\x1b\[[0-9;?]*[A-Za-z]/.exec(s.slice(i));
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    const cp = s.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    if (visible >= width) {
      i += ch.length;
      continue;
    }
    out += ch;
    visible++;
    i += ch.length;
  }
  return out + "\x1b[0m";
}

function bar(frac: number, width: number): string {
  const f = Math.max(0, Math.min(1, frac));
  const full = Math.floor(f * width);
  return "█".repeat(full) + (full < width ? "░".repeat(width - full) : "");
}

export class LiveView {
  private lastLines = 0;
  private timer: NodeJS.Timeout | null = null;
  private readonly tty: boolean;
  private lastPct = new Map<number, number>();
  private out = process.stderr;
  private history = new Map<number, History>();

  constructor(
    private states: JobState[],
    private header: string,
    private enabled: boolean,
  ) {
    this.tty = Boolean(process.stderr.isTTY) && enabled;
  }

  start(): void {
    if (!this.enabled) return;
    if (this.tty) {
      this.out.write("\x1b[?25l");
      // Always give the cursor back, even on Ctrl-C.
      process.once("exit", () => this.out.write("\x1b[?25h"));
      process.once("SIGINT", () => process.exit(130));
    }
    this.timer = setInterval(() => this.draw(), this.tty ? 100 : 1000);
    this.draw();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (!this.enabled) return;
    this.draw();
    if (this.tty) this.out.write("\x1b[?25h");
    this.lastLines = 0;
  }

  /** Print a line above the live block (tprint output, deaths, warnings). */
  print(line: string): void {
    if (this.tty) this.paint([line]);
    else this.out.write(line + "\n");
  }

  /**
   * Repaint in place with a single write: jump to the top of the old block, overwrite each line
   * and clear only its leftover tail (\x1b[K), then clear anything below. Nothing is ever blanked
   * before the new frame is on screen, and the whole frame sits inside a synchronized-output
   * block (\x1b[?2026h/l) so terminals that support it swap it in atomically. Lines are cut to
   * the terminal width so wrapping can't throw off the line count.
   */
  private paint(above: string[] = []): void {
    this.record();
    const cols = process.stderr.columns || 80;
    const frame = this.states.length === 1 ? this.single(this.states[0]) : this.multi();
    let out = "\x1b[?2026h";
    if (this.lastLines > 0) out += `\x1b[${this.lastLines}A\r`;
    for (const l of above) out += l + "\x1b[K\n"; // scrolls out of the block, so not truncated
    for (const l of frame) out += truncate(l, cols - 1) + "\x1b[K\n";
    out += "\x1b[J\x1b[?2026l";
    this.out.write(out);
    this.lastLines = frame.length;
  }

  private record(): void {
    for (const s of this.states) {
      if (s.status === "queued") continue;
      const L = s.live.snapshot();
      let h = this.history.get(s.job.id);
      if (!h) {
        h = { t: [], v: { respect: [], wantedPenalty: [], territory: [], power: [], gangIncomeRate: [] } };
        this.history.set(s.job.id, h);
      }
      if (h.t.length && h.t[h.t.length - 1] >= L.gameTimeMs) continue;
      h.t.push(L.gameTimeMs);
      for (const k of Object.keys(h.v) as HistKey[]) h.v[k].push(L[k]);
      // Keep memory bounded on long runs: thin out every other point past 4,000.
      if (h.t.length > 4000) {
        h.t = h.t.filter((_, i) => i % 2 === 0);
        for (const k of Object.keys(h.v) as HistKey[]) h.v[k] = h.v[k].filter((_, i) => i % 2 === 0);
      }
    }
  }

  private spark(id: number, key: HistKey, width: number, log = false): string {
    const h = this.history.get(id);
    return h ? c.green(sparkline(h.t, h.v[key], width, log)) : "";
  }

  private draw(): void {
    if (this.tty) {
      this.paint();
    } else {
      this.record();
      for (const s of this.states) {
        if (s.status !== "running") continue;
        const L = s.live.snapshot();
        const pct = Math.floor((L.gameTimeMs / L.durationMs) * 10) * 10;
        if (pct > (this.lastPct.get(s.job.id) ?? -1)) {
          this.lastPct.set(s.job.id, pct);
          this.out.write(
            `[${s.job.label}] ${pct}% ${formatDuration(L.gameTimeMs)} · members ${L.members} · respect ${formatShort(L.respect)} · ` +
              `territory ${formatPercent(L.territory)} · money ${formatMoney(L.money)} · script busy ${L.holdTotalMs.toFixed(0)}ms\n`,
          );
        }
      }
    }
  }

  private scriptLine(L: Record<string, number>, wall: number): string {
    const busyShare = wall > 0 ? L.holdTotalMs / wall : 0;
    const state = L.inScript ? c.yellow(`● in script ${(wallNow() - L.holdStartWall).toFixed(0)}ms`) : c.dim("○ waiting");
    return (
      `${c.dim("script   ")} ${Math.round(L.holds).toLocaleString()} wakes · busy ${formatDuration(L.holdTotalMs)}` +
      ` (${formatPercent(busyShare)} of wall) · max ${L.holdMaxMs.toFixed(1)}ms @ ${formatDuration(L.holdMaxAtGameMs)} · ${state}`
    );
  }

  private single(s: JobState): string[] {
    const L = s.live.snapshot();
    const wall = L.wallStartMs ? wallNow() - L.wallStartMs : 0;
    const frac = L.durationMs ? L.gameTimeMs / L.durationMs : 0;
    const speed = wall > 0 ? L.gameTimeMs / wall : 0;
    const width = Math.max(20, Math.min(60, (process.stderr.columns || 80) - 12));
    const status =
      s.status === "failed" ? c.red("failed") : s.status === "done" ? c.green("done") : s.status === "queued" ? "starting" : "";
    const sw = Math.max(10, Math.min(40, (process.stderr.columns || 80) - 42));
    const row = (label: string, value: string, key: HistKey, log = false) =>
      `${c.dim(label.padEnd(15))}${value.padEnd(26)}${this.spark(s.job.id, key, sw, log)}`;
    return [
      c.bold(this.header),
      `${c.cyan(bar(frac, width))} ${formatPercent(frac)} ${status}`,
      `${c.dim("game time")} ${formatDuration(L.gameTimeMs)} / ${formatDuration(L.durationMs)}   ${c.dim("speed")} ${Math.round(speed).toLocaleString("en-US")}x   ${c.dim("wall")} ${formatDuration(wall)}`,
      `${c.dim("members")} ${L.members} / ${L.maxMembers}   ${c.dim("deaths")} ${L.deaths}   ${c.dim("warfare")} ${L.warfare ? c.yellow("on") : "off"}   ${c.dim("min clash win")} ${formatPercent(L.clashWinChanceMin)}   ${c.dim("too hard")} ${L.tooHardNow ? c.yellow(String(L.tooHardNow)) : "0"} (${formatDuration(L.tooHardMs)})`,
      row("respect", `${formatShort(L.respect)} (+${formatShort(L.respectRate)}/s)`, "respect", true),
      row("wanted penalty", `-${formatPercent(L.wantedPenalty, 2)}`, "wantedPenalty"),
      row("territory", formatPercent(L.territory), "territory"),
      row("power", formatShort(L.power), "power", true),
      row("gang income", `${formatMoney(L.gangIncomeRate)}/s`, "gangIncomeRate", true),
      `${c.dim("money".padEnd(15))}${formatMoney(L.money)}   ${c.dim("faction rep")} ${formatShort(L.rep)}`,
      this.scriptLine(L, wall),
    ];
  }

  private multi(): string[] {
    const lines = [c.bold(this.header)];
    let done = 0;
    const shown = this.states.length > 12 ? this.states.filter((s) => s.status === "running") : this.states;
    for (const s of this.states) if (s.status === "done" || s.status === "failed") done++;
    for (const s of shown) {
      const L = s.live.snapshot();
      const frac = L.durationMs ? L.gameTimeMs / L.durationMs : 0;
      const tag =
        s.status === "queued" ? c.dim("queued") : s.status === "failed" ? c.red("failed") : s.status === "done" ? c.green("done") : "";
      lines.push(
        `${s.job.label.padEnd(18).slice(0, 18)} ${c.cyan(bar(frac, 20))} ${formatPercent(frac).padStart(6)} ` +
          `${c.dim("mem")} ${String(L.members).padStart(2)} ${c.dim("resp")} ${formatShort(L.respect).padStart(8)} ` +
          `${c.dim("terr")} ${formatPercent(L.territory).padStart(6)} ${c.dim("$")}${formatShort(L.money).padStart(8)} ` +
          `${c.dim("busy")} ${formatDuration(L.holdTotalMs).padStart(6)} ${this.spark(s.job.id, "respect", 12, true)} ${tag}`,
      );
    }
    lines.push(c.dim(`${done}/${this.states.length} runs finished`));
    return lines;
  }
}
