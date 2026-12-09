// Minimal replacement for Netscript/NetscriptHelpers: argument coercion, logging and error messages.
import type { NetscriptContext } from "bbsrc:Netscript/APIWrapper";

export interface SimWorkerScript {
  log(func: string, txt: () => string): void;
}

export class NetscriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NetscriptError";
  }
}

function errorMessage(ctx: NetscriptContext, msg: string, type = "RUNTIME"): NetscriptError {
  return new NetscriptError(`${type} ERROR\n${ctx.functionPath}: ${msg}`);
}

function string(ctx: NetscriptContext, argName: string, v: unknown): string {
  if (typeof v === "number") v = v + "";
  if (typeof v !== "string") throw errorMessage(ctx, `${argName} expected to be a string. Is ${typeof v}`, "TYPE");
  return v;
}

function number(ctx: NetscriptContext, argName: string, v: unknown): number {
  if (typeof v === "string") {
    const x = parseFloat(v);
    if (!isNaN(x)) return x;
  } else if (typeof v === "number") {
    if (isNaN(v)) throw errorMessage(ctx, `'${argName}' is NaN.`);
    return v;
  }
  throw errorMessage(ctx, `'${argName}' must be a number.`, "TYPE");
}

function log(ctx: NetscriptContext, message: () => string): void {
  (ctx.workerScript as unknown as SimWorkerScript).log(ctx.functionPath, message);
}

export const helpers = { errorMessage, string, number, log };
