// What the CLI sends to a worker for one simulated run.
import type { Scenario } from "./sim/scenario.js";
import type { Condition } from "./sim/conditions.js";

export interface Job {
  id: number;
  label: string;
  scriptPath: string;
  root?: string;
  scenario: Scenario;
  seed: string;
  durationMs: number;
  until: Condition[];
  args: (string | number | boolean)[];
  lenient: boolean;
  stopOnScriptExit: boolean;
  traceFile?: string;
  traceIntervalMs: number;
  logFile?: string;
}
