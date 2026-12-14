// bitburner-sim command line.
import { parseArgs } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { parseScenario, type Scenario } from "./sim/scenario.js";
import { parseConditions } from "./sim/conditions.js";
import { parseDuration, formatDuration } from "./format.js";
import { runPool, defaultConcurrency, type JobState } from "./pool.js";
import { LiveStats } from "./sim/live.js";
import { LiveView } from "./report/live.js";
import * as summary from "./report/summary.js";
import type { Job } from "./job.js";
import type { RunResult } from "./sim/simulation.js";
import { buildReport, outputBase, writeReport, type ReportGroup } from "./report/html.js";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

function openFile(file: string): void {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  try {
    spawn(cmd, [file], { stdio: "ignore", detached: true }).unref();
  } catch {
    /* best effort */
  }
}

const VERSION = "0.1.0";

const HELP = `bitburner-sim ${VERSION}: run Bitburner scripts against a deterministic, time-accelerated
simulation of the game (gangs for now).

Usage:
  bitburner-sim gang <script> [options] [-- script args...]
  bitburner-sim gang <scriptA> <scriptB> [options] [-- script args...]

With two scripts, both run on the same seeds and are compared side by side.

Options:
  --duration <t>        Game time to simulate (default 24h). Examples: 90m, 12h, 2d, 1d12h
  --until <cond>        Stop early when any condition holds, e.g. territory>=1,members>=12
                        (metrics: territory, members, respect, money, rep, power, wanted, income)
  --seed <s>            Seed for all randomness (default 1)
  --seeds <n>           Run n seeds (seed, seed+1, ...) and report median and p10/p90
  --jobs <n>            Runs in parallel (default ${defaultConcurrency()})
  --root <dir>          Directory that imports like "/lib/util.js" resolve against (default: script's dir)
  --lenient             Warn instead of failing when the script calls an ns function that isn't simulated
  --json <file>         Write full results as JSON
  --open                Open the HTML report when done (it is always written to a temp folder)
  --hang-timeout <t>    Fail a run if the script holds the thread this long without yielding (default 10s)
  --no-progress         Don't draw live progress. It's already off when stderr isn't a terminal,
                        when CI is set, and when TERM=dumb
  -h, --help            Show this help
  -v, --version         Show version
`;

function fail(msg: string, code = 2): never {
  process.stderr.write(`bitburner-sim: ${msg}\n`);
  process.exit(code);
}

function parseScriptArg(a: string): string | number | boolean {
  if (a === "true") return true;
  if (a === "false") return false;
  if (a.trim() !== "" && !isNaN(Number(a))) return Number(a);
  return a;
}

/** Live progress only for a person at a terminal: not when piped, in CI, on a dumb terminal, or when turned off. */
function showProgress(off: boolean): boolean {
  return !off && Boolean(process.stderr.isTTY) && !process.env.CI && process.env.TERM !== "dumb";
}

function seedList(base: string, n: number): string[] {
  if (n <= 1) return [base];
  const num = Number(base);
  return Array.from({ length: n }, (_, i) => (Number.isInteger(num) ? String(num + i) : `${base}-${i + 1}`));
}

const RUN_OPTIONS = {
  duration: { type: "string", default: "24h" },
  until: { type: "string" },
  seed: { type: "string", default: "1" },
  seeds: { type: "string", default: "1" },
  jobs: { type: "string" },
  root: { type: "string" },
  lenient: { type: "boolean", default: false },
  open: { type: "boolean", default: false },
  json: { type: "string" },
  "hang-timeout": { type: "string", default: "10s" },
  "no-progress": { type: "boolean", default: false },
  help: { type: "boolean", short: "h" },
} as const;

/** One script runs it; two scripts compare them on the same seeds. */
// Read all of stdin. A stream rather than fs.readFileSync(0), which throws EAGAIN when stdin is a
// non-blocking pipe that has no data yet. If stdin stays open and silent, say what we're waiting for.
async function readStdin(): Promise<string> {
  const hint = setTimeout(() => {
    process.stderr.write("bitburner-sim: waiting for scenario JSON on stdin (use < /dev/null for a fresh gang)\n");
  }, 3000);
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  } finally {
    clearTimeout(hint);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function runCommand(argv: string[]): Promise<number> {
  const dd = argv.indexOf("--");
  const scriptArgs = dd >= 0 ? argv.slice(dd + 1).map(parseScriptArg) : [];
  const { values: o, positionals } = parseArgs({
    args: dd >= 0 ? argv.slice(0, dd) : argv,
    options: RUN_OPTIONS,
    allowPositionals: true,
  });
  if (o.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (positionals.length < 1 || positionals.length > 2) fail("give one script to run, or two to compare. See --help.");
  const kind: "run" | "compare" = positionals.length === 1 ? "run" : "compare";
  for (const p of positionals) if (!fs.existsSync(p)) fail(`script not found: ${p}`);

  let scenario: Scenario, durationMs: number, traceIntervalMs: number, hangTimeoutMs: number;
  let until;
  try {
    // Scenario JSON on stdin, when stdin isn't a terminal; otherwise a fresh gang.
    scenario = parseScenario(process.stdin.isTTY ? "" : await readStdin());
    durationMs = parseDuration(o.duration!);
    // About 1,500 samples per run, on a multiple of the gang's 2s update.
    traceIntervalMs = Math.max(2000, Math.round(durationMs / 1500 / 2000) * 2000);
    hangTimeoutMs = parseDuration(o["hang-timeout"]!);
    until = parseConditions(o.until);
  } catch (e) {
    fail((e as Error).message);
  }
  const nSeeds = Math.max(1, parseInt(o.seeds!, 10) || 1);
  const seeds = seedList(o.seed!, nSeeds);
  const many = seeds.length > 1 || kind === "compare";

  const labels = positionals.map((p) => path.basename(p));
  if (labels.length === 2 && labels[0] === labels[1]) labels.splice(0, 2, `A:${labels[0]}`, `B:${labels[1]}`);

  // The report, traces and logs all go to the temp folder under one name.
  const base = outputBase(labels.join("-vs-"));
  const fileFor = (tag: string, ext: string) => `${base}${many ? `.${tag}` : ""}.${ext}`;
  const jobs: Job[] = [];
  positionals.forEach((scriptPath, si) => {
    for (const seed of seeds) {
      const tag = kind === "compare" ? `${labels[si]}.seed-${seed}` : `seed-${seed}`;
      jobs.push({
        id: jobs.length,
        label: kind === "compare" ? `${labels[si]} #${seed}` : `seed ${seed}`,
        scriptPath: path.resolve(scriptPath),
        root: o.root ? path.resolve(o.root) : undefined,
        scenario,
        seed,
        durationMs,
        until,
        args: scriptArgs,
        lenient: o.lenient!,
        traceFile: fileFor(tag, "trace.jsonl"),
        traceIntervalMs,
        logFile: fileFor(tag, "log"),
      });
    }
  });

  const states: JobState[] = jobs.map((job) => ({ job, live: new LiveStats(), status: "queued" }));
  const headerText =
    kind === "run"
      ? `bitburner-sim gang ${positionals[0]} · scenario ${scenario.name} · ${seeds.length > 1 ? `${seeds.length} seeds` : `seed ${seeds[0]}`}`
      : `bitburner-sim gang ${positionals.join(" vs ")} · scenario ${scenario.name} · ${seeds.length} seeds · ${formatDuration(durationMs)}`;
  const view = new LiveView(states, headerText, showProgress(o["no-progress"]!));
  const prefix = (s: JobState) => (states.length > 1 ? `[${s.job.label}] ` : "");
  view.start();
  const concurrency = o.jobs ? Math.max(1, parseInt(o.jobs, 10)) : defaultConcurrency();
  await runPool(jobs, {
    concurrency,
    hangTimeoutMs,
    onEvent: (s, e) => {
      const t = formatDuration(e.gameMs).padStart(6);
      if (e.type === "tprint") view.print(`${prefix(s)}${t}  ${e.text}`);
      else if (e.type === "death") view.print(`${prefix(s)}${t}  ✝ ${e.member} died in a territory clash`);
      else if (e.type === "warn") view.print(`${prefix(s)}${t}  warning: ${e.text}`);
      else if (e.type === "script-error") view.print(`${prefix(s)}${t}  script error: ${e.message.split("\n")[0]}`);
    },
  }, states);
  view.stop();

  const results = states.filter((s) => s.result).map((s) => s.result!) as RunResult[];
  const failed = states.filter((s) => s.status === "failed");
  for (const s of failed) process.stderr.write(`\n${s.job.label} failed: ${s.failure}\n`);

  let text: summary.Summary | null = null;
  let groups: ReportGroup[] = [];
  if (kind === "run") {
    if (results.length === 1) text = summary.single(results[0]);
    else if (results.length > 1) {
      text = summary.aggregate(
        results,
        `${summary.header(results[0]).split("\n")[0].replace(/ · seed \S+/, ` · ${results.length} seeds`)}\n` +
          `script ${positionals[0]} · ${formatDuration(durationMs)} each`,
      );
      const ends = results.map(summary.endLine).filter(Boolean);
      if (ends.length) text.push("", ...new Set(ends));
    }
    groups = [{ label: labels[0], results }];
  } else {
    const a = states.filter((s, i) => i < seeds.length && s.result).map((s) => s.result!);
    const b = states.filter((s, i) => i >= seeds.length && s.result).map((s) => s.result!);
    if (a.length && b.length) {
      text = summary.compare(
        a,
        b,
        labels[0],
        labels[1],
        `bitburner-sim compare · game ${a[0].game.version} (${a[0].game.commit}) · scenario ${scenario.name} · ${seeds.length} seeds · ${formatDuration(durationMs)}`,
      );
    }
    groups = [{ label: labels[0], results: a }, { label: labels[1], results: b }];
  }
  if (text) process.stdout.write("\n" + String(text) + "\n");

  if (results.length) {
    const title = kind === "run" ? `bitburner-sim · ${positionals[0]}` : `bitburner-sim · ${labels[0]} vs ${labels[1]}`;
    const file = writeReport(buildReport({ title, summary: text ?? new summary.Summary(), groups }), base);
    // All three as file:// URLs, which most terminals make clickable.
    const url = (p: string) => pathToFileURL(p).href;
    const outs = (ext: string) => (many ? `${url(`${base}.`)}*.${ext}  (${jobs.length} files)` : url(`${base}.${ext}`));
    process.stdout.write(`\nReport: ${url(file)}\nTrace:  ${outs("trace.jsonl")}\nLog:    ${outs("log")}\n`);
    if (o.open) openFile(file);
  }

  if (o.json) {
    fs.mkdirSync(path.dirname(path.resolve(o.json)), { recursive: true });
    const payload = {
      version: VERSION,
      command: kind,
      scenario,
      runs: states.map((s) => ({ label: s.job.label, status: s.status, failure: s.failure, result: s.result })),
    };
    fs.writeFileSync(o.json, JSON.stringify(payload, null, 2) + "\n");
  }

  const bad = failed.length > 0 || results.some((r) => r.endReason === "script-error");
  return bad ? 1 : 0;
}

export async function main(argv: string[]): Promise<number> {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help" || argv[0] === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (argv[0] === "-v" || argv[0] === "--version") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (argv[0] !== "gang") fail(`unknown mechanic "${argv[0]}". Only "gang" is simulated so far. See --help.`);
  return runCommand(argv.slice(1));
}
