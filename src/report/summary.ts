// Text summaries printed after runs finish: one run, many seeds of one script, or a comparison.
import type { RunResult } from "../sim/simulation.js";
import { formatDuration, formatMoney, formatPercent, formatShort } from "../format.js";
import path from "node:path";

type Row = [string, string, string?];

/** An aligned text table that also keeps its cells, so the HTML report can lay it out itself. */
export class Table {
  constructor(
    readonly rows: string[][],
    readonly headers?: string[],
  ) {}
  toString(): string {
    const all = this.headers ? [this.headers, ...this.rows] : this.rows;
    const n = Math.max(...all.map((r) => r.length));
    const widths = Array.from({ length: n }, (_, i) => Math.max(...all.map((r) => (r[i] ?? "").length)));
    return all.map((r) => r.map((cell, i) => (cell ?? "").padEnd(widths[i])).join("   ").trimEnd()).join("\n");
  }
}

/** A summary: lines of text and tables. String() gives the CLI text; the report renders the parts. */
export class Summary {
  constructor(readonly parts: (string | Table)[] = []) {}
  push(...p: (string | Table)[]): this {
    this.parts.push(...p);
    return this;
  }
  toString(): string {
    return this.parts.map(String).join("\n");
  }
}

function table(rows: Row[], headers?: string[]): Table {
  return new Table(rows.map((r) => r.filter((c) => c !== undefined) as string[]), headers);
}

function ms(v: number | null): string {
  return v === null ? "not reached" : formatDuration(v);
}

export function header(r: RunResult): string {
  return (
    `bitburner-sim · game ${r.game.version} (${r.game.commit}) · scenario ${r.scenario} · seed ${r.seed} · territory tick phase ${r.territoryTickPhase}\n` +
    `script ${path.relative(process.cwd(), r.script.entry)} (sha ${r.script.hash}) · simulated ${formatDuration(r.simulatedMs)} in ${formatDuration(r.wallMs)}`
  );
}

export function endLine(r: RunResult): string {
  switch (r.endReason) {
    case "until":
      return `Stopped: ${r.untilMet} reached at ${formatDuration(r.simulatedMs)}`;
    case "script-exit":
      return `Stopped: script exited at ${formatDuration(r.scriptExitedAtMs ?? r.simulatedMs)}`;
    case "script-error":
      return `Stopped: script error at ${formatDuration(r.scriptExitedAtMs ?? r.simulatedMs)}\n  ${r.error?.message.replace(/\n/g, "\n  ")}`;
    default:
      return r.scriptExitedAtMs !== null ? `Note: script exited at ${formatDuration(r.scriptExitedAtMs)}; the gang kept running.` : "";
  }
}

function topTimes(rec: Record<string, number>, n = 4): string {
  const e = Object.entries(rec).sort((a, b) => b[1] - a[1]);
  const shown = e.slice(0, n).map(([k, v]) => `${k} ${formatDuration(v)}`);
  if (e.length > n) shown.push(`+${e.length - n} more`);
  return shown.join(" · ");
}

/** Member-time on tasks that pay respect or money but paid that member nothing. */
function tooHardRows(r: RunResult): Row[] {
  const th = r.tooHard;
  const all = r.tasks.totalMs.reduce((a, b) => a + b, 0);
  if (!th.totalMs) return [["tasks too hard", "none (every member earned from their task)"]];
  return [
    [
      "tasks too hard",
      `${formatDuration(th.totalMs)} member-time (${formatPercent(all ? th.totalMs / all : 0)}) earning nothing, ` +
        `${th.stretches.toLocaleString()} times, first @ ${ms(th.firstAtMs)}`,
    ],
    ["  by task", topTimes(th.byTask)],
    ["  by member", topTimes(th.byMember)],
  ];
}

function scriptThreadRows(r: RunResult): Row[] {
  const t = r.scriptThread;
  return [
    ["script wakes", t.holds.toLocaleString()],
    ["thread held", `${t.totalMs.toFixed(1)}ms total, including ns calls (${formatPercent(t.shareOfWall)} of wall time)`],
    ["per wake", `mean ${t.meanMs.toFixed(3)}ms · p50 ${t.p50Ms.toFixed(3)} · p95 ${t.p95Ms.toFixed(3)} · p99 ${t.p99Ms.toFixed(3)}`],
    ["longest hold", `${t.maxMs.toFixed(2)}ms at game time ${formatDuration(t.maxAtGameMs)}`],
    ["holds > 200ms", `${t.over200ms}${t.over200ms ? "  (each would stall at least one game cycle in the real game)" : ""}`],
  ];
}

export function single(r: RunResult): Summary {
  const f = r.final;
  const m = r.milestones;
  const h = r.health;
  const out = new Summary([header(r), ""]);
  out.push(
    table(
      KEY_METRICS.map((k) => [k.label, ms(k.get(r))]),
      ["key metrics", "time"],
    ),
    "",
  );
  out.push(
    table(
      [
        ["members", String(f.members), m.maxMembers !== null ? `12 @ ${ms(m.maxMembers)}` : "12 not reached"],
        ["respect", formatShort(f.respect), `+${formatShort(f.respectRatePerSec)}/s at end`],
        ["territory", formatPercent(f.territory), Object.entries(m.territory).map(([k, v]) => (v === null ? `${k} not reached` : `${k} @ ${ms(v)}`)).join(" · ")],
        ["power", formatShort(f.power), m.warfareEngaged !== null ? `warfare on @ ${ms(m.warfareEngaged)}` : "warfare never on"],
        ["gang income", formatMoney(f.gangIncome), `${formatMoney(f.incomeRatePerSec)}/s at end`],
        ["equipment spent", formatMoney(f.gangExpenses)],
        ["money at end", formatMoney(f.money)],
        ["faction rep", formatShort(f.rep)],
        ["wanted penalty", `avg -${formatPercent(h.wantedPenaltyAvg, 2)}`, `worst -${formatPercent(h.wantedPenaltyMax, 2)} · over 10% for ${formatDuration(h.timeAbove10Ms)}`],
        ["deaths / ascensions", `${h.deaths} / ${h.ascensions}`],
        ["clashes won / lost", `${h.clashesWon.toLocaleString()} / ${h.clashesLost.toLocaleString()}`],
      ],
      ["", "final", "milestones"],
    ),
  );
  out.push("", table(tooHardRows(r)));
  out.push("", table(scriptThreadRows(r)));
  out.push("", "API calls: " + topCalls(r.apiCalls));
  const ns = Object.entries(r.notSimulated);
  out.push(`Not simulated: ${ns.length ? ns.map(([k, v]) => `${k} ×${v}`).join(", ") : "none"}`);
  const end = endLine(r);
  if (end) out.push("", end);
  return out;
}

function topCalls(calls: Record<string, number>, n = 8): string {
  const e = Object.entries(calls).sort((a, b) => b[1] - a[1]);
  const shown = e.slice(0, n).map(([k, v]) => `${k} ${v.toLocaleString()}`);
  if (e.length > n) shown.push(`+${e.length - n} more`);
  return shown.join(" · ") || "none";
}

// ---- aggregates across seeds ---------------------------------------------------------------

export interface Metric {
  label: string;
  get: (r: RunResult) => number | null;
  fmt: (v: number) => string;
  better: "higher" | "lower";
  diff: "percent" | "absolute";
  fmtDiff?: (v: number) => string;
}

/** Headline times shown first in every summary. */
export const KEY_METRICS: Metric[] = [
  { label: "12 members", get: (r) => r.milestones.maxMembers, fmt: formatDuration, better: "lower", diff: "absolute" },
  { label: "min clash win > 50%", get: (r) => r.milestones.clashWin50 ?? null, fmt: formatDuration, better: "lower", diff: "absolute" },
  { label: "100% territory", get: (r) => r.milestones.territory["100%"], fmt: formatDuration, better: "lower", diff: "absolute" },
];

export const METRICS: Metric[] = [
  { label: "respect", get: (r) => r.final.respect, fmt: formatShort, better: "higher", diff: "percent" },
  { label: "gang income", get: (r) => r.final.gangIncome, fmt: formatMoney, better: "higher", diff: "percent" },
  { label: "income rate at end", get: (r) => r.final.incomeRatePerSec, fmt: (v) => formatMoney(v) + "/s", better: "higher", diff: "percent" },
  { label: "faction rep", get: (r) => r.final.rep, fmt: formatShort, better: "higher", diff: "percent" },
  { label: "territory", get: (r) => r.final.territory, fmt: (v) => formatPercent(v), better: "higher", diff: "absolute" },
  { label: "power", get: (r) => r.final.power, fmt: formatShort, better: "higher", diff: "percent" },
  { label: "members", get: (r) => r.final.members, fmt: (v) => String(Math.round(v)), better: "higher", diff: "absolute" },
  { label: "50% territory at", get: (r) => r.milestones.territory["50%"], fmt: formatDuration, better: "lower", diff: "absolute" },
  { label: "wanted penalty avg", get: (r) => r.health.wantedPenaltyAvg, fmt: (v) => "-" + formatPercent(v, 2), fmtDiff: (v) => formatPercent(v, 2), better: "lower", diff: "absolute" },
  { label: "too-hard member-time", get: (r) => r.tooHard.totalMs, fmt: formatDuration, better: "lower", diff: "absolute" },
  { label: "deaths", get: (r) => r.health.deaths, fmt: (v) => formatShort(v), better: "lower", diff: "absolute" },
  { label: "equipment spent", get: (r) => r.final.gangExpenses, fmt: formatMoney, better: "lower", diff: "percent" },
  { label: "script busy (total)", get: (r) => r.scriptThread.totalMs, fmt: (v) => `${v.toFixed(0)}ms`, better: "lower", diff: "percent" },
  { label: "script p95 hold", get: (r) => r.scriptThread.p95Ms, fmt: (v) => `${v.toFixed(3)}ms`, better: "lower", diff: "percent" },
  { label: "script longest hold", get: (r) => r.scriptThread.maxMs, fmt: (v) => `${v.toFixed(1)}ms`, better: "lower", diff: "percent" },
];

export interface Dist {
  n: number;
  missing: number;
  median: number;
  p10: number;
  p90: number;
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function dist(results: RunResult[], m: Metric): Dist {
  const vals = results.map(m.get);
  const present = vals.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
  return {
    n: present.length,
    missing: vals.length - present.length,
    median: quantile(present, 0.5),
    p10: quantile(present, 0.1),
    p90: quantile(present, 0.9),
  };
}

function fmtDist(d: Dist, m: Metric): string {
  if (d.n === 0) return "not reached";
  let s = `${m.fmt(d.median)} [${m.fmt(d.p10)} – ${m.fmt(d.p90)}]`;
  if (d.missing) s += ` (${d.missing} never)`;
  return s;
}

/** Key metric across seeds: median [p10 – p90] of the seeds that got there, and how many did. */
function fmtKey(d: Dist, m: Metric): string {
  const reached = `${d.n}/${d.n + d.missing} seeds`;
  if (d.n === 0) return `not reached (0/${d.missing} seeds)`;
  if (d.n + d.missing === 1) return m.fmt(d.median);
  return `${m.fmt(d.median)} [${m.fmt(d.p10)} – ${m.fmt(d.p90)}] · ${reached}`;
}

export function aggregate(results: RunResult[], title: string): Summary {
  const keys: Row[] = KEY_METRICS.map((m) => [m.label, fmtKey(dist(results, m), m)]);
  const rows: Row[] = METRICS.map((m) => [m.label, fmtDist(dist(results, m), m)]);
  return new Summary([title, "", table(keys, ["key metrics", "median [p10 – p90] · seeds reached"]), "", table(rows, ["", "median [p10 – p90]"])]);
}

export function compare(a: RunResult[], b: RunResult[], labelA: string, labelB: string, title: string): Summary {
  const keyRows = KEY_METRICS.map((m) => {
    const da = dist(a, m);
    const db = dist(b, m);
    return [m.label, fmtKey(da, m), fmtKey(db, m), diffText(da, db, m)];
  });
  const rows: string[][] = [];
  for (const m of METRICS) rows.push([m.label, fmtDist(dist(a, m), m), fmtDist(dist(b, m), m), diffText(dist(a, m), dist(b, m), m)]);
  const k = tableN(keyRows, ["key metrics", labelA, labelB, `${labelB} vs ${labelA}`]);
  const t = tableN(rows, ["", labelA, labelB, `${labelB} vs ${labelA}`]);
  return new Summary([title, "", k, "", t, "", "Values are median [p10 – p90] over seeds; ▲ means B is better on that metric."]);
}

function diffText(da: Dist, db: Dist, m: Metric): string {
  let diff = "";
  if (!da.n !== !db.n) return `only ${db.n ? "B" : "A"} reached  ${db.n ? "▲" : "▼"}`;
  if (da.n && db.n) {
    const delta = db.median - da.median;
    if (Math.abs(delta) <= 1e-12) return "same";
    if (m.diff === "percent" && da.median !== 0) diff = `${delta >= 0 ? "+" : ""}${((delta / Math.abs(da.median)) * 100).toFixed(1)}%`;
    else if (m.fmt === formatDuration) diff = `${delta >= 0 ? "+" : "-"}${formatDuration(Math.abs(delta))}`;
    else diff = `${delta >= 0 ? "+" : "-"}${(m.fmtDiff ?? m.fmt)(Math.abs(delta))}`;
    const better = m.better === "higher" ? delta > 0 : delta < 0;
    if (Math.abs(delta) > 1e-12) diff += better ? "  ▲" : "  ▼";
  }
  return diff;
}

function tableN(rows: string[][], headers: string[]): Table {
  return new Table(rows, headers);
}
