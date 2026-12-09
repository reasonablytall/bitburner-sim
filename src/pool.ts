// Runs jobs in worker threads, a few at a time, with a watchdog that stops a run whose script
// holds the thread too long (an infinite loop without await would otherwise freeze it forever).
import { Worker } from "node:worker_threads";
import os from "node:os";
import { LiveStats, wallNow } from "./sim/live.js";
import type { Job } from "./job.js";
import type { RunResult, SimEvent } from "./sim/simulation.js";

export interface JobState {
  job: Job;
  live: LiveStats;
  status: "queued" | "running" | "done" | "failed";
  result?: RunResult;
  failure?: string;
}

export interface PoolOptions {
  concurrency: number;
  hangTimeoutMs: number;
  onEvent?: (state: JobState, e: SimEvent) => void;
  onFinish?: (state: JobState) => void;
}

export function defaultConcurrency(): number {
  return Math.max(1, Math.min(os.availableParallelism?.() ?? os.cpus().length, 8) - 1);
}

export async function runPool(jobs: Job[], opts: PoolOptions, states: JobState[]): Promise<void> {
  let next = 0;
  const workerUrl = new URL("./worker.js", import.meta.url);

  const runOne = (state: JobState) =>
    new Promise<void>((resolve) => {
      state.status = "running";
      const worker = new Worker(workerUrl, { workerData: { job: state.job, liveBuffer: state.live.buffer } });
      let settled = false;
      const finish = (status: "done" | "failed", failure?: string) => {
        if (settled) return;
        settled = true;
        clearInterval(watchdog);
        state.status = status;
        if (failure) state.failure = failure;
        state.live.set("done", 1);
        opts.onFinish?.(state);
        resolve();
      };
      const watchdog = setInterval(() => {
        const L = state.live;
        if (L.get("inScript") === 1) {
          const held = wallNow() - L.get("holdStartWall");
          if (held > opts.hangTimeoutMs) {
            const at = L.get("gameTimeMs");
            void worker.terminate();
            finish(
              "failed",
              `Script held the thread for over ${(opts.hangTimeoutMs / 1000).toFixed(0)}s of real time without ` +
                `yielding (at game time ${Math.round(at / 1000)}s). Likely a loop with no await.`,
            );
          }
        }
      }, 100);
      worker.on("message", (msg: { kind: string; event?: SimEvent; result?: RunResult; message?: string; stack?: string }) => {
        if (msg.kind === "event" && msg.event) opts.onEvent?.(state, msg.event);
        else if (msg.kind === "result") {
          state.result = msg.result;
          void worker.terminate();
          finish("done");
        } else if (msg.kind === "fatal") {
          void worker.terminate();
          finish("failed", msg.message ?? "unknown error");
        }
      });
      worker.on("error", (e) => finish("failed", e.message));
      worker.on("exit", (code) => {
        if (!settled) finish("failed", `worker exited with code ${code}`);
      });
    });

  const lanes = Array.from({ length: Math.min(opts.concurrency, jobs.length) }, async () => {
    while (next < states.length) {
      const s = states[next++];
      await runOne(s);
    }
  });
  await Promise.all(lanes);
}
