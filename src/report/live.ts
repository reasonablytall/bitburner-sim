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

  constructor(
    private states: JobState[],
    private header: string,
    private enabled: boolean,
  ) {
    this.tty = Boolean(process.stderr.isTTY) && enabled;
  }

  start(): void {
    if (!this.enabled) return;
    if (this.tty) this.out.write("\x1b[?25l");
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
    if (this.tty) {
      this.clear();
      this.out.write(line + "\n");
      this.draw();
    } else {
      this.out.write(line + "\n");
    }
  }

  private clear(): void {
    if (this.lastLines > 0) {
      this.out.write(`\x1b[${this.lastLines}A\x1b[0J`);
      this.lastLines = 0;
    }
  }

  private draw(): void {
    if (this.tty) {
      const lines = this.states.length === 1 ? this.single(this.states[0]) : this.multi();
      this.clear();
      this.out.write(lines.join("\n") + "\n");
      this.lastLines = lines.length;
    } else {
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
    const width = Math.max(20, Math.min(60, (process.stderr.columns ?? 80) - 12));
    const status =
      s.status === "failed" ? c.red("failed") : s.status === "done" ? c.green("done") : s.status === "queued" ? "starting" : "";
    return [
      c.bold(this.header),
      `${c.cyan(bar(frac, width))} ${formatPercent(frac)} ${status}`,
      `${c.dim("game time")} ${formatDuration(L.gameTimeMs)} / ${formatDuration(L.durationMs)}   ${c.dim("speed")} ${formatShort(Math.round(speed))}x   ${c.dim("wall")} ${formatDuration(wall)}`,
      `${c.dim("members  ")} ${L.members} / ${L.maxMembers}   ${c.dim("respect")} ${formatShort(L.respect)} (+${formatShort(L.respectRate)}/s)   ${c.dim("wanted penalty")} -${formatPercent(L.wantedPenalty, 2)}`,
      `${c.dim("territory")} ${formatPercent(L.territory)}   ${c.dim("power")} ${formatShort(L.power)}   ${c.dim("min clash win")} ${formatPercent(L.clashWinChanceMin)}   ${c.dim("warfare")} ${L.warfare ? c.yellow("on") : "off"}   ${c.dim("deaths")} ${L.deaths}`,
      `${c.dim("money    ")} ${formatMoney(L.money)}   ${c.dim("gang income")} ${formatMoney(L.gangIncomeRate)}/s   ${c.dim("faction rep")} ${formatShort(L.rep)}`,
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
          `${c.dim("busy")} ${formatDuration(L.holdTotalMs).padStart(6)} ${tag}`,
      );
    }
    lines.push(c.dim(`${done}/${this.states.length} runs finished`));
    return lines;
  }
}
