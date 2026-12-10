import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = path.join(root, "bin/bitburner-sim.js");
const fx = (f) => path.join(root, "test/fixtures", f);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bbsim-test-"));

function run(args, opts = {}) {
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", timeout: 120_000, ...opts });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function json(args, opts = {}) {
  const file = path.join(tmp, `r${Math.random().toString(36).slice(2)}.json`);
  const r = run([...args, "--json", file], opts);
  return { ...r, data: JSON.parse(fs.readFileSync(file, "utf8")) };
}

test("runs an example script and reports metrics", () => {
  const { code, data } = json(["gang", path.join(root, "examples/basic-gang.js"), "--duration", "6h"]);
  assert.equal(code, 0);
  const r = data.runs[0].result;
  assert.equal(r.simulatedMs, 6 * 3600_000);
  assert.ok(r.final.members >= 3);
  assert.ok(r.final.respect > 1);
  assert.ok(r.scriptThread.holds > 10_000);
  assert.deepEqual(r.notSimulated, {});
});

test("same seed gives identical results; different seed differs", () => {
  const args = ["gang", path.join(root, "examples/warfare-gang.js"), "--duration", "20h"];
  const a = json([...args, "--seed", "7"]).data.runs[0].result;
  const b = json([...args, "--seed", "7"]).data.runs[0].result;
  const c = json([...args, "--seed", "8"]).data.runs[0].result;
  assert.deepEqual(a.final, b.final);
  assert.deepEqual(a.health, b.health);
  assert.notDeepEqual(a.final, c.final);
});

test("TypeScript, root-relative imports, virtual Date and sleep", () => {
  const { code, err } = run(["gang", fx("ts-import.ts"), "--duration", "1m"]);
  assert.equal(code, 0, err);
  assert.match(err, /recruited m1 rand=true t=1767225600000/);
  assert.match(err, /after sleep t=1767225605000/);
});

test("nextUpdate resolves every 2s of game time, 5s chunks with bonus time", () => {
  const plain = run(["gang", fx("next-update.js"), "--duration", "1m"]);
  assert.match(plain.err, /2000,2000,2000,2000,2000/);
  const bonus = run(["gang", fx("next-update.js"), "--duration", "1m"], { input: JSON.stringify({ gang: { bonusTimeMs: 60_000 } }) });
  assert.match(bonus.err, /5000,5000,5000,5000,5000/);
});

test("--until stops early", () => {
  const { data } = json(["gang", path.join(root, "examples/basic-gang.js"), "--duration", "3d", "--until", "members>=12"]);
  const r = data.runs[0].result;
  assert.equal(r.endReason, "until");
  assert.equal(r.final.members, 12);
  assert.equal(r.simulatedMs, r.milestones.maxMembers);
});

test("calling an unsimulated ns function fails the run, or warns with --lenient", () => {
  const strict = run(["gang", fx("not-simulated.js"), "--duration", "1m"]);
  assert.equal(strict.code, 1);
  assert.match(strict.out + strict.err, /NotSimulated: ns\.hack/);
  const lenient = run(["gang", fx("not-simulated.js"), "--duration", "1m", "--lenient"]);
  assert.equal(lenient.code, 0);
  assert.match(lenient.err, /ns\.hack\(\) is not simulated/);
});

test("concurrent ns calls fail like in the game", () => {
  const r = run(["gang", fx("concurrent.js"), "--duration", "1m"]);
  assert.equal(r.code, 1);
  assert.match(r.out + r.err, /Concurrent calls to Netscript functions are not allowed/);
});

test("a script that never yields is stopped by the hang timeout", () => {
  const r = run(["gang", fx("busy-loop.js"), "--duration", "1m", "--hang-timeout", "1s"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /held the thread for over 1s/);
});

test("multiple seeds and compare produce aggregate tables", () => {
  const multi = run(["gang", path.join(root, "examples/basic-gang.js"), "--duration", "2h", "--seeds", "3"]);
  assert.equal(multi.code, 0, multi.err);
  assert.match(multi.out, /median \[p10 – p90\]/);
  const cmp = run([
    "gang",
    path.join(root, "examples/basic-gang.js"), path.join(root, "examples/warfare-gang.js"),
    "--duration", "2h", "--seeds", "2",
  ]);
  assert.equal(cmp.code, 0, cmp.err);
  assert.match(cmp.out, /warfare-gang\.js vs basic-gang\.js/);
  const three = run(["gang", fx("busy-loop.js"), fx("busy-loop.js"), fx("busy-loop.js")]);
  assert.notEqual(three.code, 0);
  assert.match(three.err, /one script to run, or two to compare/);
});

test("scenario JSON on stdin overrides the fresh gang", () => {
  const args = ["gang", fx("warfare-task.js"), "--duration", "1m"];
  const r = json(args, { input: JSON.stringify({ name: "hack", faction: "NiteSec", player: { money: 0 } }) });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.data.runs[0].result.scenario, "hack");
  const empty = json(args, { input: "" });
  assert.equal(empty.data.runs[0].result.scenario, "fresh");
  const bad = run(args, { input: "{not json" });
  assert.notEqual(bad.code, 0);
  assert.match(bad.err, /not valid JSON/);
});

test("territory tick phase is seeded, can be pinned, and power grows from Territory Warfare members", () => {
  const args = ["gang", fx("warfare-task.js"), "--duration", "10m"];
  const phases = new Set(["1", "2", "3", "4"].map((s) => json([...args, "--seed", s]).data.runs[0].result.territoryTickPhase));
  assert.ok(phases.size > 1, "phase should vary with the seed");
  const r = json(args, { input: JSON.stringify({ gang: { territoryTickPhase: 42 } }) }).data.runs[0].result;
  assert.equal(r.territoryTickPhase, 42);
  assert.ok(r.final.power > 1, `power should grow, got ${r.final.power}`);
  assert.ok(r.final.wantedPenalty >= 0 && r.final.wantedPenalty < 1);
});

test("every run writes an HTML report with series, member multipliers and a hold histogram", () => {
  const r = run(["gang", path.join(root, "examples/basic-gang.js"), "--duration", "3h", "--seeds", "2"]);
  assert.equal(r.code, 0, r.err);
  const m = r.out.match(/Report: (file:\/\/\S+)/);
  assert.ok(m, "report path printed");
  const html = fs.readFileSync(new URL(m[1]), "utf8");
  const data = JSON.parse(html.match(/<script id="report-data" type="application\/json">(.*?)<\/script>/s)[1]);
  const g = data.groups[0];
  assert.ok(g.bands.respect.p50.length > 100);
  assert.ok(Object.keys(g.members).length >= 3);
  const m1 = Object.values(g.members)[0];
  assert.equal(m1.asc.str.length, g.t.length);
  assert.ok(g.histogram.counts.reduce((a, b) => a + b, 0) > 1000);
  // Task usage: member-time adds up to the members present, and every member has a task row.
  assert.ok(g.tasks.names.includes("Train Combat"));
  assert.equal(g.tasks.members.length, g.tasks.names.length);
  assert.equal(m1.task.length, g.t.length);
  assert.equal(m1.level.str.length, g.t.length);
  assert.doesNotMatch(html, /<script src=/, "no external scripts");
});

