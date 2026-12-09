// Compare fidelity snapshot files for exact equality and report the first differences.
// Usage: node fidelity/compare.mjs real.json bundle.json
import fs from "node:fs";

const [aPath, bPath] = process.argv.slice(2);
const a = JSON.parse(fs.readFileSync(aPath, "utf8"));
const b = JSON.parse(fs.readFileSync(bPath, "utf8"));

const diffs = [];
function walk(x, y, path) {
  if (diffs.length >= 20) return;
  if (Object.is(x, y)) return;
  if (x && y && typeof x === "object" && typeof y === "object" && Array.isArray(x) === Array.isArray(y)) {
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    for (const k of keys) walk(x[k], y[k], `${path}${Array.isArray(x) ? `[${k}]` : `.${k}`}`);
    return;
  }
  diffs.push(`${path}: real=${JSON.stringify(x)} bundle=${JSON.stringify(y)}`);
}
walk(a, b, "$");

const snaps = a.snapshots?.length ?? 0;
const last = a.snapshots?.[snaps - 1];
const members = last?.members?.length ?? 0;
const summary =
  `${a.ticks} ticks, ${snaps} snapshots, ${a.events?.length ?? 0} events, ` +
  `${last?.rngDraws ?? 0} RNG draws, ${members} members at end`;
if (diffs.length) {
  console.error(`fidelity: MISMATCH (${summary})`);
  for (const d of diffs) console.error("  " + d);
  process.exit(1);
}
const same = fs.readFileSync(aPath, "utf8") === fs.readFileSync(bPath, "utf8");
console.log(`fidelity: OK - identical (${summary})${same ? "" : " [note: files differ in formatting only]"}`);
