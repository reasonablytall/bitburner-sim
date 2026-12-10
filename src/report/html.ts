// Builds the self-contained HTML report: data as embedded JSON plus a hand-rolled renderer
// (client.js). Colours are Bitburner's default theme.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunResult, Series } from "../sim/simulation.js";
import { SERIES_KEYS } from "../sim/simulation.js";
import type { HoldHistogram } from "../sim/metrics.js";
import type { Summary } from "./summary.js";
import clientJs from "./client.js?text";

/** Bitburner's default theme (src/Themes/data/default). */
export const THEME = {
  primarylight: "#0f0",
  primary: "#0c0",
  primarydark: "#090",
  secondarylight: "#AAA",
  secondary: "#888",
  secondarydark: "#666",
  info: "#36c",
  infolight: "#69f",
  warning: "#cc0",
  error: "#c00",
  money: "#ffd700",
  hp: "#dd3434",
  hack: "#adff2f",
  combat: "#faffdf",
  cha: "#a671d1",
  int: "#6495ed",
  disabled: "#66cfbc",
  well: "#222",
  welllight: "#444",
  backgroundprimary: "#000",
};

const GROUP_COLORS = [THEME.primarylight, THEME.money];
const MEMBER_PALETTE = [
  "#0f0", "#69f", "#ffd700", "#a671d1", "#dd3434", "#66cfbc",
  "#faffdf", "#f80", "#AAA", "#090", "#36c", "#c0c",
];

/** Fixed colours per task so reports are comparable: respect green, money gold, fighting red, cleanup blue, training grey. */
const TASK_COLORS: Record<string, string> = {
  Unassigned: "#333",
  "Train Combat": "#888", "Train Hacking": "#AAA", "Train Charisma": "#666",
  "Territory Warfare": "#dd3434",
  "Vigilante Justice": "#69f", "Ethical Hacking": "#69f",
  Terrorism: "#0f0", Cyberterrorism: "#0f0",
  "Human Trafficking": "#ffd700", "Money Laundering": "#ffd700",
  "Mug People": "#090", Ransomware: "#090",
  "Deal Drugs": "#adff2f", Phishing: "#adff2f",
  "Strongarm Civilians": "#66cfbc", "Identity Theft": "#66cfbc",
  "Run a Con": "#a671d1", "DDoS Attacks": "#a671d1",
  "Armed Robbery": "#f80", "Plant Virus": "#f80",
  "Traffick Illegal Arms": "#c0c", "Fraud & Counterfeiting": "#c0c",
  "Threaten & Blackmail": "#faffdf",
};

export interface ReportGroup {
  label: string;
  results: RunResult[];
}

type Band = { p10: (number | null)[]; p50: (number | null)[]; p90: (number | null)[] };

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function bands(results: RunResult[]): { t: number[]; bands: Record<string, Band> } {
  const longest = results.reduce((a, r) => (r.series.t.length > a.series.t.length ? r : a));
  const t = longest.series.t;
  const out: Record<string, Band> = {};
  for (const key of SERIES_KEYS) {
    if (key === "t") continue;
    const b: Band = { p10: [], p50: [], p90: [] };
    for (let i = 0; i < t.length; i++) {
      const vals = results
        .map((r) => (r.series as Series)[key][i])
        .filter((v): v is number => v !== undefined && Number.isFinite(v))
        .sort((x, y) => x - y);
      // Only draw a point where at least half the runs still have data (others may have stopped early).
      if (vals.length * 2 < results.length || !vals.length) {
        b.p10.push(null);
        b.p50.push(null);
        b.p90.push(null);
      } else {
        b.p10.push(quantile(vals, 0.1));
        b.p50.push(quantile(vals, 0.5));
        b.p90.push(quantile(vals, 0.9));
      }
    }
    out[key] = b;
  }
  return { t, bands: out };
}

function mergedHistogram(results: RunResult[]): HoldHistogram {
  const counts: number[] = [];
  const overUs: number[] = [];
  for (const r of results) {
    const h = r.scriptThread.histogram;
    h.counts.forEach((n, i) => (counts[i] = (counts[i] ?? 0) + n));
    overUs.push(...h.overUs);
  }
  return { counts: Array.from(counts, (n) => n ?? 0), overUs };
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** The summary as HTML: text runs as preformatted text, tables as tables that stack on narrow screens. */
function summaryHtml(sum: Summary): string {
  const out: string[] = [];
  let text: string[] = [];
  const flush = () => {
    while (text.length && !text[0].trim()) text.shift();
    while (text.length && !text[text.length - 1].trim()) text.pop();
    if (text.length) out.push(`<pre class="summary">${esc(text.join("\n"))}</pre>`);
    text = [];
  };
  for (const p of sum.parts) {
    if (typeof p === "string") {
      text.push(p);
      continue;
    }
    flush();
    const h = p.headers ?? [];
    const head = h.length ? `<thead><tr>${h.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>` : "";
    const cap = h[0] ? `<caption>${esc(h[0])}</caption>` : "";
    const body = p.rows
      .map((r) => `<tr>${r.map((c, i) => `<td${i && h[i] ? ` data-h="${esc(h[i])}"` : ""}>${esc(c)}</td>`).join("")}</tr>`)
      .join("");
    const kv = Math.max(...p.rows.map((r) => r.length)) <= 2; // label and one value: one line each on phones
    out.push(`<table class="sum${kv ? " kv" : ""}">${cap}${head}<tbody>${body}</tbody></table>`);
  }
  flush();
  return out.join("\n");
}

export function buildReport(opts: { title: string; summary: Summary; groups: ReportGroup[] }): string {
  const groups = opts.groups
    .filter((g) => g.results.length)
    .map((g, i) => {
      const first = g.results[0];
      const base = {
        label: g.label,
        color: GROUP_COLORS[i % GROUP_COLORS.length],
        isHackingGang: first.isHackingGang,
        members: first.members,
        memberSeed: first.seed,
        tasks: first.tasks,
        tooHard: first.tooHard,
        taskColors: first.tasks.names.map((n) => TASK_COLORS[n] ?? "#fff"),
        histogram: mergedHistogram(g.results),
      };
      if (g.results.length === 1) return { ...base, t: first.series.t, series: first.series };
      return { ...base, ...bands(g.results) };
    });
  const data = { theme: THEME, palette: MEMBER_PALETTE, groups };
  // 5 significant digits is far more than a chart can show and keeps the file small.
  const json = JSON.stringify(data, (_k, v) =>
    typeof v === "number" && !Number.isInteger(v) && Number.isFinite(v) ? Number(v.toPrecision(5)) : v,
  ).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)}</title>
<style>
  :root { color-scheme: dark; }
  html, body { overflow-x: clip; }
  body { margin: 0; padding: 16px 20px 40px; background: ${THEME.backgroundprimary}; color: ${THEME.primary};
         font: 13px/1.4 JetBrainsMono, "JetBrains Mono", "Courier New", monospace; }
  h1 { font-size: 16px; color: ${THEME.primarylight}; margin: 0 0 12px; font-weight: normal; }
  h2 { font-size: 14px; color: ${THEME.primarylight}; margin: 28px 0 4px; font-weight: normal;
       border-bottom: 1px solid ${THEME.welllight}; padding-bottom: 4px; }
  .note { color: ${THEME.secondary}; margin: 4px 0 10px; }
  pre.summary { color: ${THEME.primary}; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0 0 14px; font: inherit; }
  table.sum { border-collapse: collapse; margin: 0 0 14px; }
  table.sum caption { display: none; text-align: left; color: ${THEME.primarylight}; }
  table.sum th { text-align: left; font-weight: normal; color: ${THEME.primary}; padding: 0 24px 0 0; white-space: nowrap; }
  table.sum td { padding: 0 24px 0 0; vertical-align: top; }
  table.sum td:first-child { white-space: nowrap; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(420px, 100%), 1fr)); gap: 14px 18px; }
  .chart { border: 1px solid ${THEME.well}; padding: 6px 6px 4px; }
  .chart-title { color: ${THEME.primarylight}; margin: 0 0 4px 4px; }
  .plot { position: relative; width: 100%; }
  canvas { display: block; image-rendering: pixelated; image-rendering: crisp-edges; cursor: crosshair; }
  .labels span { position: absolute; color: ${THEME.secondary}; font-size: 11px; pointer-events: none; white-space: nowrap; }
  .labels .yl { left: 0; text-align: right; }
  .labels .xl { width: 60px; text-align: center; }
  .readout { display: none; position: absolute; top: 8px; min-width: 170px; background: #000; border: 1px solid ${THEME.welllight};
             padding: 4px 6px; font-size: 11px; color: ${THEME.primary}; pointer-events: none; z-index: 2; }
  .readout i, .legend i { display: inline-block; width: 8px; height: 8px; margin-right: 5px; }
  .dim { color: ${THEME.secondary}; }
  .chart.wide { grid-column: 1 / -1; }
  .grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tasks { padding: 4px 4px 2px; }
  .trow { display: grid; grid-template-columns: 170px minmax(0, 1fr) 120px; gap: 8px; align-items: center; margin: 3px 0; font-size: 12px; }
  .tname { color: ${THEME.secondarylight}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tbar { height: 10px; }
  .tbar b { display: block; height: 10px; box-sizing: border-box; border: 1px solid; min-width: 2px; }
  .tval { color: ${THEME.primary}; text-align: right; white-space: nowrap; }
  .legend { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 4px 4px 0; font-size: 11px; color: ${THEME.secondarylight}; }
  @media (max-width: 700px) {
    body { padding: 12px 10px 32px; font-size: 12px; }
    .grid { gap: 12px; }
    .grid.two { grid-template-columns: minmax(0, 1fr); }
    .trow { grid-template-columns: minmax(0, 9em) minmax(0, 1fr) auto; }
    table.sum, table.sum tbody, table.sum tr, table.sum td { display: block; width: 100%; box-sizing: border-box; }
    table.sum caption { display: block; margin-bottom: 4px; }
    table.sum thead { display: none; }
    table.sum tr { padding: 4px 0; border-bottom: 1px solid ${THEME.well}; }
    table.sum td { padding: 0; white-space: normal; }
    table.sum td:first-child { color: ${THEME.primarylight}; }
    table.sum td + td { padding-left: 1.5em; }
    table.sum td:empty { display: none; }
    table.sum.kv tr { display: flex; gap: 1em; justify-content: space-between; }
    table.sum.kv td { width: auto; }
    table.sum.kv td + td { padding-left: 0; text-align: right; }
    table.sum.kv td[data-h]::before { content: none; }
    table.sum td[data-h]::before { content: attr(data-h) ": "; color: ${THEME.secondary}; }
  }
</style>
</head>
<body>
<h1>${esc(opts.title)}</h1>
<div class="summary-wrap">${summaryHtml(opts.summary)}</div>
<div id="charts"></div>
<script id="report-data" type="application/json">${json}</script>
<script>${clientJs}</script>
</body>
</html>
`;
}

/** Write the report into the OS temp folder and return its path. */
/** Path prefix in the temp folder for one invocation's files: report, traces and logs. */
export function outputBase(scriptLabel: string): string {
  const dir = path.join(os.tmpdir(), "bitburner-sim");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const safe = scriptLabel.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 60);
  return path.join(dir, `${stamp}-${safe}`);
}

export function writeReport(html: string, base: string): string {
  const file = `${base}.report.html`;
  fs.writeFileSync(file, html);
  return file;
}
