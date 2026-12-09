// The `ns` object handed to the player's script. Gang functions are the game's own implementations;
// the rest is a small shim. Anything not simulated throws NotSimulated when called (or warns, with --lenient).
import * as G from "../../game/generated/game.js";
import { formatNumber, formatTimeLong } from "../format.js";

export class NotSimulatedError extends Error {
  constructor(readonly fnPath: string) {
    super(`NotSimulated: ${fnPath} is outside what bitburner-sim simulates (gang only for now).`);
    this.name = "NotSimulatedError";
  }
}

/** Thrown by ns.exit() and by ns calls after the script was stopped. */
export class ScriptExit extends Error {
  constructor() {
    super("ns.exit() called");
    this.name = "ScriptExit";
  }
}

export interface NsHost {
  args: (string | number | boolean)[];
  scriptName: string;
  lenient: boolean;
  formulas: boolean;
  now(): number;
  sleep(ms: number): Promise<void>;
  log(line: string): void;
  tprint(line: string): void;
  clearLog(): void;
  getLog(): string[];
  countCall(fnPath: string): void;
  countNotSimulated(fnPath: string): void;
  warn(text: string): void;
  isStopped(): boolean;
  onExit(fn: () => void, id: string): void;
  player(): Record<string, unknown>;
  gangEvents: { onAscend(): void };
}

type AnyFn = (...args: unknown[]) => unknown;

function argsToString(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === "string") return a;
      if (a === null || a === undefined) return String(a);
      if (typeof a === "object") {
        try {
          return JSON.stringify(a);
        } catch {
          return String(a);
        }
      }
      return String(a);
    })
    .join("");
}

function sprintf(fmt: string, ...args: unknown[]): string {
  let i = 0;
  return fmt.replace(/%([-+0 #]*)(\d+)?(?:\.(\d+))?([sdifjxo%])/g, (m, _flags, width, prec, conv) => {
    if (conv === "%") return "%";
    const v = args[i++];
    let s: string;
    switch (conv) {
      case "d":
      case "i":
        s = String(Math.trunc(Number(v)));
        break;
      case "f":
        s = prec !== undefined ? Number(v).toFixed(Number(prec)) : String(Number(v));
        break;
      case "j":
        s = JSON.stringify(v);
        break;
      case "x":
        s = Math.trunc(Number(v)).toString(16);
        break;
      case "o":
        s = Math.trunc(Number(v)).toString(8);
        break;
      default:
        s = String(v);
    }
    if (width) s = s.padStart(Number(width));
    return s;
  });
}

export function createNS(host: NsHost): unknown {
  const disabled = new Set<string>();
  let runningFn: string | null = null;

  const ws = {
    log(func: string, txt: () => string) {
      if (disabled.has("ALL") || disabled.has(func)) return;
      host.log(`${func}: ${txt()}`);
    },
  };

  function ctxFor(fnPath: string) {
    return { workerScript: ws, function: fnPath.split(".").pop()!, functionPath: fnPath };
  }

  function guard(fnPath: string, allowWhileSleeping = false) {
    if (host.isStopped()) throw new ScriptExit();
    if (runningFn && !allowWhileSleeping) {
      throw new Error(
        `CONCURRENCY ERROR\n${fnPath}: Concurrent calls to Netscript functions are not allowed! ` +
          `Did you forget to await hack(), grow(), or some other promise-returning function?\n` +
          `Currently running: ${runningFn}\nTried to run: ${fnPath}`,
      );
    }
    host.countCall(fnPath);
  }

  /** A callable, indexable placeholder for any API we don't simulate. */
  function notSimulated(fnPath: string): unknown {
    const fn = function () {};
    return new Proxy(fn, {
      get(_t, key) {
        if (typeof key === "symbol" || key === "then") return undefined;
        return notSimulated(`${fnPath}.${key}`);
      },
      apply() {
        host.countNotSimulated(fnPath);
        if (host.lenient) {
          host.warn(`${fnPath}() is not simulated; returned undefined`);
          return undefined;
        }
        throw new NotSimulatedError(fnPath);
      },
    });
  }

  function namespace(prefix: string, impl: Record<string, unknown>): unknown {
    return new Proxy(impl, {
      get(target, key) {
        if (typeof key === "symbol") return undefined;
        if (Object.hasOwn(target, key)) return target[key];
        if (key === "then") return undefined;
        return notSimulated(`${prefix}.${key}`);
      },
      set() {
        throw new TypeError("ns instances are not modifiable!");
      },
    });
  }

  function wrap(fnPath: string, fn: AnyFn, allowWhileSleeping = false): AnyFn {
    return (...args: unknown[]) => {
      guard(fnPath, allowWhileSleeping);
      return fn(...args);
    };
  }

  // ---- ns.gang: the game's own NetscriptGang implementation -----------------------------------
  const internalGang = G.NetscriptGang();
  const gang: Record<string, unknown> = {};
  for (const key of Object.getOwnPropertyNames(internalGang)) {
    const fn = internalGang[key];
    if (typeof fn !== "function") continue;
    const path = `gang.${key}`;
    const ctx = ctxFor(path);
    gang[key] = wrap(path, (...args) => {
      const out = fn(ctx, ...args);
      if (key === "ascendMember" && out) host.gangEvents.onAscend();
      return out;
    });
  }

  // ---- ns.formulas.gang ---------------------------------------------------------------------
  const F = G.GangFormulas;
  function needFormulas(path: string) {
    if (!host.formulas) throw new Error(`${path}: Requires Formulas.exe to run.`);
  }
  const formulasGang: Record<string, AnyFn> = {
    wantedPenalty: (g) => F.calculateWantedPenalty(g),
    respectGain: (g, m, t) => F.calculateRespectGain(g, m, t),
    reputationGain: (g, m, t, favor, mult) =>
      F.calculateReputationGain(F.calculateRespectGain(g, m, t), Number(favor), Number(mult)),
    wantedLevelGain: (g, m, t) => F.calculateWantedLevelGain(g, m, t),
    moneyGain: (g, m, t) => F.calculateMoneyGain(g, m, t),
    ascensionPointsGain: (exp) => F.calculateAscensionPointsGain(Number(exp)),
    ascensionMultiplier: (points) => F.calculateAscensionMult(Number(points)),
  };
  const formulasGangWrapped: Record<string, unknown> = {};
  for (const [k, fn] of Object.entries(formulasGang)) {
    const path = `formulas.gang.${k}`;
    formulasGangWrapped[k] = wrap(path, (...a) => {
      needFormulas(path);
      return fn(...a);
    });
  }

  // ---- logging -------------------------------------------------------------------------------
  const top: Record<string, unknown> = {
    args: host.args,
    pid: 1,
    enums: {
      FactionName: { ...(G as unknown as { FactionName: object }).FactionName },
      GangTaskName: { ...(G as unknown as { GangTaskNameEnum: object }).GangTaskNameEnum },
    },
    print: wrap("print", (...a) => host.log(argsToString(a))),
    printf: wrap("printf", (fmt, ...a) => host.log(sprintf(String(fmt), ...a))),
    printRaw: wrap("printRaw", () => host.log("<react element>")),
    tprint: wrap("tprint", (...a) => host.tprint(argsToString(a))),
    tprintf: wrap("tprintf", (fmt, ...a) => host.tprint(sprintf(String(fmt), ...a))),
    tprintRaw: wrap("tprintRaw", () => host.tprint("<react element>")),
    clearLog: wrap("clearLog", () => host.clearLog()),
    disableLog: wrap("disableLog", (fn) => {
      disabled.add(String(fn));
    }),
    enableLog: wrap("enableLog", (fn) => {
      if (fn === "ALL") disabled.clear();
      else disabled.delete(String(fn));
    }),
    isLogEnabled: wrap("isLogEnabled", (fn) => !disabled.has("ALL") && !disabled.has(String(fn))),
    getScriptLogs: wrap("getScriptLogs", () => host.getLog().slice()),

    // ---- time ----
    sleep: (ms: unknown) => {
      guard("sleep");
      const n = Number(ms);
      if (isNaN(n)) throw new Error(`sleep: 'millis' is NaN.`);
      ws.log("sleep", () => `Sleeping for ${formatTimeLong(n, true)}.`);
      runningFn = "sleep";
      return host.sleep(n).then(() => {
        runningFn = null;
        if (host.isStopped()) throw new ScriptExit();
        return true;
      });
    },
    asleep: (ms: unknown) => {
      guard("asleep", true);
      return host.sleep(Number(ms)).then(() => true);
    },

    // ---- script / process ----
    getScriptName: wrap("getScriptName", () => host.scriptName),
    getHostname: wrap("getHostname", () => "home"),
    exit: (() => {
      host.countCall("exit");
      throw new ScriptExit();
    }) as AnyFn,
    atExit: wrap("atExit", (fn, id = "default") => {
      if (typeof fn === "function") host.onExit(fn as () => void, String(id));
    }),
    fileExists: wrap("fileExists", (f) => String(f).toLowerCase() === "formulas.exe" && host.formulas),

    // ---- player ----
    getPlayer: wrap("getPlayer", () => host.player()),
    getServerMoneyAvailable: wrap("getServerMoneyAvailable", (h) =>
      String(h) === "home" ? (host.player().money as number) : 0,
    ),

    // ---- formatting ----
    format: namespace("format", {
      number: wrap("format.number", (n, d = 3, start = 1000) => formatNumber(Number(n), Number(d), Number(start))),
      ram: wrap("format.ram", (n, d = 2) => `${Number(n).toFixed(Number(d))}GB`),
      percent: wrap("format.percent", (n, d = 2) => `${(Number(n) * 100).toFixed(Number(d))}%`),
      time: wrap("format.time", (ms, showMs = false) => formatTimeLong(Number(ms), Boolean(showMs))),
    }),

    // ---- UI: accepted and ignored ----
    ui: new Proxy(
      {},
      {
        get(_t, key) {
          if (typeof key === "symbol" || key === "then") return undefined;
          return () => undefined;
        },
      },
    ),

    gang: namespace("gang", gang),
    formulas: namespace("formulas", { gang: namespace("formulas.gang", formulasGangWrapped) }),
  };

  return namespace("ns", top);
}

/** Enough of React for scripts that render tail windows (we never render). */
export const ReactStub = {
  createElement: () => null,
  Fragment: "Fragment",
  useState: (init: unknown) => [typeof init === "function" ? (init as () => unknown)() : init, () => {}],
  useEffect: () => {},
  useLayoutEffect: () => {},
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (fn: unknown) => fn,
  useRef: (v: unknown) => ({ current: v }),
  useReducer: (_r: unknown, init: unknown) => [init, () => {}],
  useContext: () => undefined,
  createContext: (v: unknown) => ({ Provider: "Provider", Consumer: "Consumer", _v: v }),
  memo: (c: unknown) => c,
  forwardRef: (c: unknown) => c,
};
