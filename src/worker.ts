// Runs one simulation in a worker thread. Live numbers go through the shared buffer; events and the
// final result go back as messages.
import { parentPort, workerData } from "node:worker_threads";
import { Simulation } from "./sim/simulation.js";
import { loadScript } from "./sim/loader.js";
import { LiveStats } from "./sim/live.js";
import type { Job } from "./job.js";

const { job, liveBuffer } = workerData as { job: Job; liveBuffer: SharedArrayBuffer };

async function main() {
  const script = await loadScript(job.scriptPath, job.root);
  const live = new LiveStats(liveBuffer);
  const sim = new Simulation({
    scenario: job.scenario,
    seed: job.seed,
    durationMs: job.durationMs,
    until: job.until,
    script,
    args: job.args,
    lenient: job.lenient,
    stopOnScriptExit: job.stopOnScriptExit,
    traceFile: job.traceFile,
    traceIntervalMs: job.traceIntervalMs,
    logFile: job.logFile,
    live,
    onEvent: (e) => parentPort!.postMessage({ kind: "event", event: e }),
  });
  const result = await sim.run();
  parentPort!.postMessage({ kind: "result", result });
}

main().catch((e: unknown) => {
  const err = e instanceof Error ? e : new Error(String(e));
  parentPort!.postMessage({ kind: "fatal", message: err.message, stack: err.stack });
});
