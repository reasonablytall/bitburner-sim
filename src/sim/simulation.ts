// One simulated run: sets up the game state from a scenario, runs the player's script on a virtual
// clock, steps the game's gang code, and collects metrics.
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import * as G from "../../game/generated/game.js";
import type { GangT, GangMemberT } from "../../game/generated/game.js";
import { createRng } from "./rng.js";
import { createNS, ReactStub, ScriptExit, NotSimulatedError } from "./ns.js";
import type { Scenario } from "./scenario.js";
import type { LoadedScript } from "./loader.js";
import { LiveStats, wallNow } from "./live.js";
import { HoldTracker, newMilestones, TERRITORY_MILESTONES, type HoldStats, type Milestones } from "./metrics.js";
import { checkCondition, type Condition, type Metric } from "./conditions.js";
import { formatDuration } from "../format.js";

const MS_PER_CYCLE = G.CONSTANTS.MilliPerCycle; // 200
const GANG_MIN_CYCLES = G.GangConstants.minCyclesToProcess; // 10
const VIRTUAL_EPOCH = Date.UTC(2026, 0, 1);
const SPIN_LIMIT = 1_000_000;

export interface RunOptions {
  scenario: Scenario;
  seed: string;
  durationMs: number;
  until: Condition[];
  script: LoadedScript;
  args: (string | number | boolean)[];
  lenient: boolean;
  traceFile?: string;
  traceIntervalMs: number;
  logFile?: string;
  live?: LiveStats;
  onEvent?: (e: SimEvent) => void;
}

export type SimEvent =
  | { type: "tprint"; gameMs: number; text: string }
  | { type: "warn"; gameMs: number; text: string }
  | { type: "death"; gameMs: number; member: string }
  | { type: "script-exit"; gameMs: number }
  | { type: "script-error"; gameMs: number; message: string };

export const STATS = ["hack", "str", "def", "dex", "agi", "cha"] as const;
export type Stat = (typeof STATS)[number];
export const SERIES_KEYS = [
  "t", "members", "respect", "respectRate", "wanted", "wantedPenalty", "money", "gangIncome", "gangExpenses",
  "incomeRate", "rep", "territory", "power", "clashWinChanceMin", "warfare", "deaths",
] as const;
/** Columnar time series sampled every traceIntervalMs of game time (t is game ms). */
export type Series = Record<(typeof SERIES_KEYS)[number], number[]>;
/** Per-member ascension multipliers, aligned with Series.t (null before recruitment / after death). */
export interface MemberSeries {
  asc: Record<Stat, (number | null)[]>;
  total: Record<Stat, (number | null)[]>;
  /** Skill levels. */
  level: Record<Stat, (number | null)[]>;
  /** Index into TaskUsage.names of the task the member spent most of each sample interval on. */
  task: (number | null)[];
  /** Bitmask (bit k = TaskUsage.names[k]) of other tasks the member also did during each interval. */
  other: number[];
}
/** What members were doing, measured at every gang update (the task in effect when gains are counted). */
export interface TaskUsage {
  names: string[];
  /** Total member-time per task, in game ms. */
  totalMs: number[];
  /** Average number of members on each task over each sample interval, aligned with Series.t. */
  members: number[][];
}
/**
 * Member-time spent on tasks that pay respect or money but that the member's stats are too low to
 * earn anything from (the game's gain formulas return 0 for them).
 */
export interface TooHard {
  totalMs: number;
  byTask: Record<string, number>;
  byMember: Record<string, number>;
  /** Times a member started such a stretch (a member moving onto a task too hard for them). */
  stretches: number;
  firstAtMs: number | null;
  /** Average number of members on a task too hard for them over each sample interval, aligned with Series.t. */
  members: number[];
  /** The same, split by task: taskMembers[k] is for TaskUsage.names[k]. */
  taskMembers: number[][];
}

function emptyStats(): Record<Stat, (number | null)[]> {
  return { hack: [], str: [], def: [], dex: [], agi: [], cha: [] };
}

export type EndReason = "duration" | "until" | "script-error";

export interface RunResult {
  seed: string;
  scenario: string;
  territoryTickPhase: number;
  script: { entry: string; hash: string; files: string[]; args: (string | number | boolean)[] };
  game: { version: string; commit: string };
  simulatedMs: number;
  wallMs: number;
  endReason: EndReason;
  untilMet?: string;
  error?: { message: string; stack?: string };
  scriptExitedAtMs: number | null;
  final: {
    members: number;
    respect: number;
    territory: number;
    power: number;
    money: number;
    wanted: number;
    wantedPenalty: number;
    rep: number;
    gangIncome: number;
    gangExpenses: number;
    incomeRatePerSec: number;
    respectRatePerSec: number;
    warfareEngaged: boolean;
  };
  milestones: Milestones;
  health: {
    /** Wanted level penalty as the game shows it: the fraction of respect and money lost (0 = none). */
    wantedPenaltyAvg: number;
    wantedPenaltyMax: number;
    timeAbove10Ms: number;
    deaths: number;
    deathLog: { gameMs: number; member: string }[];
    ascensions: number;
    clashesWon: number;
    clashesLost: number;
  };
  scriptThread: HoldStats;
  apiCalls: Record<string, number>;
  notSimulated: Record<string, number>;
  logTail: string[];
  isHackingGang: boolean;
  series: Series;
  members: Record<string, MemberSeries>;
  tasks: TaskUsage;
  tooHard: TooHard;
}

interface Timer {
  due: number;
  seq: number;
  fn: () => void;
  id: number;
}

class TimerHeap {
  private h: Timer[] = [];
  private cancelled = new Set<number>();
  push(t: Timer) {
    const h = this.h;
    h.push(t);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(h[i], h[p])) {
        [h[i], h[p]] = [h[p], h[i]];
        i = p;
      } else break;
    }
  }
  private less(a: Timer, b: Timer) {
    return a.due < b.due || (a.due === b.due && a.seq < b.seq);
  }
  peek(): Timer | undefined {
    while (this.h.length && this.cancelled.has(this.h[0].id)) {
      this.cancelled.delete(this.h[0].id);
      this.pop();
    }
    return this.h[0];
  }
  pop(): Timer | undefined {
    const h = this.h;
    if (!h.length) return undefined;
    const top = h[0];
    const last = h.pop()!;
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < h.length && this.less(h[l], h[m])) m = l;
        if (r < h.length && this.less(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
      }
    }
    return top;
  }
  cancel(id: number) {
    this.cancelled.add(id);
  }
  clear() {
    this.h = [];
    this.cancelled.clear();
  }
}

const drain = () => new Promise<void>((r) => setImmediate(r));

export class Simulation {
  private now = 0;
  private cycle = 0;
  private timers = new TimerHeap();
  private timerSeq = 0;
  private gang!: GangT;
  private live: LiveStats;
  private holds = new HoldTracker();
  private apiCalls: Record<string, number> = {};
  private notSimulated: Record<string, number> = {};
  private logLines: string[] = [];
  private logStream: fs.WriteStream | null = null;
  private traceStream: fs.WriteStream | null = null;
  private nextTraceAt = 0;
  private scriptStopped = false;
  private scriptExitedAt: number | null = null;
  private scriptError: { message: string; stack?: string } | null = null;
  private exitHandlers = new Map<string, () => void>();
  private milestones = newMilestones();
  private deaths: { gameMs: number; member: string }[] = [];
  private ascensions = 0;
  private clashesWon = 0;
  private clashesLost = 0;
  private penaltyWeighted = 0;
  private territoryTickPhase = 0;
  private tasks: TaskUsage = { names: [], totalMs: [], members: [] };
  private bucketTaskMs: number[] = [];
  private tooHard: TooHard = { totalMs: 0, byTask: {}, byMember: {}, stretches: 0, firstAtMs: null, members: [], taskMembers: [] };
  private bucketTooHardMs = 0;
  private bucketTooHardTaskMs: number[] = [];
  private tooHardNow = new Set<string>();
  /** Per task: when the next too-hard warning may fire, and the gap after it (doubles each time). */
  private tooHardWarn = new Map<string, { nextAt: number; gapMs: number }>();
  private bucketMemberTask = new Map<string, Map<number, number>>();
  private series: Series = Object.fromEntries(SERIES_KEYS.map((k) => [k, []])) as unknown as Series;
  private memberSeries: Record<string, MemberSeries> = {};
  private penaltyMax = 0;
  private timeAbove10 = 0;
  private lastSampleAt = 0;
  private warned = new Set<string>();

  constructor(private opts: RunOptions) {
    this.live = opts.live ?? new LiveStats();
  }

  // ---- setup ------------------------------------------------------------------------------
  private setupGame(): void {
    const s = this.opts.scenario;
    G.setGameRandom(createRng(this.opts.seed, "game"));
    G.resetPlayer();
    G.resetGangs();
    G.resetFactions(G.GangConstants.Names);
    G.GangPromise.promise = null;
    G.GangPromise.resolve = null;

    const mults = G.getBitNodeMultipliers(s.bitnode.n, s.bitnode.level ?? 1);
    if (s.bitnode.gangSoftcap !== undefined) mults.GangSoftcap = s.bitnode.gangSoftcap;
    G.replaceCurrentNodeMults(mults);

    if (!G.GangConstants.Names.includes(s.faction)) {
      throw new Error(`"${s.faction}" is not a gang faction. Options: ${G.GangConstants.Names.join(", ")}`);
    }
    const hacking = s.hacking ?? (s.faction === "NiteSec" || s.faction === "The Black Hand");
    G.Player.money = s.player.money;
    G.Player.karma = s.player.karma ?? -54000;
    G.Player.mults.faction_rep = s.player.factionRepMult;
    G.Player.bitNodeN = s.bitnode.n;
    G.Factions[s.faction].favor = s.player.factionFavor;

    const gang = new G.Gang(s.faction, hacking);
    gang.respect = s.gang.respect;
    gang.wanted = s.gang.wanted;
    gang.territoryWarfareEngaged = s.gang.territoryWarfareEngaged ?? false;
    gang.territoryClashChance = s.gang.territoryClashChance ?? 0;
    gang.storedCycles = Math.floor((s.gang.bonusTimeMs ?? 0) / MS_PER_CYCLE);
    // Where the 100-cycle territory/power clock stands when the script starts. Drawn from its own
    // seeded stream so it doesn't shift the game's rolls.
    const phase = s.gang.territoryTickPhase ?? Math.floor(createRng(this.opts.seed, "setup")() * 100);
    if (!(phase >= 0 && phase < G.GangConstants.CyclesPerTerritoryAndPowerUpdate)) {
      throw new Error(`scenario gang.territoryTickPhase must be 0-99, got ${phase}`);
    }
    gang.storedTerritoryAndPowerCycles = Math.floor(phase);
    this.territoryTickPhase = Math.floor(phase);
    gang.notifyMemberDeath = true;
    for (const spec of s.gang.members) {
      const m = new G.GangMember(spec.name);
      for (const [k, v] of Object.entries(spec)) {
        if (k === "name" || k === "task") continue;
        (m as Record<string, unknown>)[k] = Array.isArray(v) ? [...v] : v;
      }
      if (spec.task) m.assignToTask(spec.task);
      m.updateSkillLevels();
      gang.members.push(m);
    }
    G.Player.gang = gang;

    if (s.otherGangs && s.otherGangs !== "default") {
      const all = G.getAllGangs();
      for (const [name, v] of Object.entries(s.otherGangs)) {
        if (!all[name]) throw new Error(`Unknown gang in scenario.otherGangs: ${name}`);
        all[name].power = v.power;
        all[name].territory = v.territory;
      }
    }

    // Observe events by wrapping instance methods; the game code itself is untouched.
    const origClash = gang.clash.bind(gang);
    gang.clash = (won = false) => {
      if (won) this.clashesWon++;
      else this.clashesLost++;
      origClash(won);
    };
    const origKill = gang.killMember.bind(gang);
    gang.killMember = (member: GangMemberT) => {
      this.deaths.push({ gameMs: this.now, member: member.name });
      this.live.set("deaths", this.deaths.length);
      this.opts.onEvent?.({ type: "death", gameMs: this.now, member: member.name });
      origKill(member);
    };
    G.setDialogListener((text) => this.log(`[game] ${text}`));
    this.gang = gang;
  }

  // ---- script sandbox ---------------------------------------------------------------------
  private setTimer(ms: number, fn: () => void): number {
    const id = ++this.timerSeq;
    this.timers.push({ due: this.now + Math.max(0, Number(ms) || 0), seq: id, fn, id });
    return id;
  }

  private log(line: string): void {
    this.logLines.push(line);
    if (this.logLines.length > 200) this.logLines.splice(0, this.logLines.length - 200);
    this.logStream?.write(`[${formatDuration(this.now).padStart(7)}] ${line}\n`);
  }

  private warn(text: string): void {
    if (this.warned.has(text)) return;
    this.warned.add(text);
    this.opts.onEvent?.({ type: "warn", gameMs: this.now, text });
  }

  private playerInfo(): Record<string, unknown> {
    const p = G.Player;
    const skills = { hacking: 1, strength: 1, defense: 1, dexterity: 1, agility: 1, charisma: 1, intelligence: 0 };
    return {
      money: p.money,
      karma: p.karma,
      numPeopleKilled: 0,
      entropy: 0,
      bitNodeN: p.bitNodeN,
      city: "Sector-12",
      location: "Travel Agency",
      factions: [this.gang.facName],
      jobs: {},
      hp: { current: 10, max: 10 },
      skills,
      exp: { ...skills },
      mults: { faction_rep: p.mults.faction_rep },
      totalPlaytime: this.now,
      playtimeSinceLastAug: this.now,
      playtimeSinceLastBitnode: this.now,
    };
  }

  private createContext(): vm.Context {
    const sim = this;
    const scriptRandom = createRng(this.opts.seed, "script");
    const consoleShim = {
      log: (...a: unknown[]) => sim.log(`console: ${a.map(String).join(" ")}`),
      info: (...a: unknown[]) => sim.log(`console: ${a.map(String).join(" ")}`),
      warn: (...a: unknown[]) => sim.log(`console.warn: ${a.map(String).join(" ")}`),
      error: (...a: unknown[]) => sim.log(`console.error: ${a.map(String).join(" ")}`),
      debug: () => {},
      table: () => {},
    };
    const ctx = vm.createContext({
      console: consoleShim,
      React: ReactStub,
      ReactDOM: { render: () => {}, createPortal: () => null },
      __now: () => VIRTUAL_EPOCH + sim.now,
      __perfNow: () => sim.now,
      __random: scriptRandom,
      setTimeout: (fn: () => void, ms?: number, ...a: unknown[]) => sim.setTimer(ms ?? 0, () => fn(...(a as []))),
      clearTimeout: (id: number) => sim.timers.cancel(id),
      setInterval: (fn: () => void, ms?: number) => {
        // Re-arms under the same id so clearInterval works.
        const period = Math.max(1, Number(ms) || 0);
        const id = ++sim.timerSeq;
        const arm = (due: number) => sim.timers.push({ due, seq: ++sim.timerSeq, fn: tick, id });
        const tick = () => {
          arm(sim.now + period);
          fn();
        };
        arm(sim.now + period);
        return id;
      },
      clearInterval: (id: number) => sim.timers.cancel(id),
      queueMicrotask,
      structuredClone,
      TextEncoder,
      TextDecoder,
      URL,
    });
    vm.runInContext(
      `(() => {
        Math.random = __random;
        const RealDate = Date;
        class SimDate extends RealDate {
          constructor(...a) { if (a.length === 0) super(__now()); else super(...a); }
          static now() { return __now(); }
        }
        globalThis.Date = SimDate;
        globalThis.performance = { now: __perfNow, timeOrigin: __now() - __perfNow() };
        globalThis.window = globalThis;
        globalThis.globalThis = globalThis;
      })();`,
      ctx,
    );
    return ctx;
  }

  /** Let the script run until it is waiting on the clock again, timing how long it held the thread. */
  private async hold(fn?: () => void): Promise<void> {
    const start = wallNow();
    const startNs = process.hrtime.bigint();
    this.live.set("holdStartWall", start);
    this.live.set("inScript", 1);
    try {
      fn?.();
    } finally {
      await drain();
      const ms = Number(process.hrtime.bigint() - startNs) / 1e6;
      this.live.set("inScript", 0);
      this.holds.add(ms, this.now);
      this.live.set("holds", this.holds.count);
      this.live.set("holdTotalMs", this.holds.total);
      this.live.set("holdMaxMs", this.holds.max);
      this.live.set("holdMaxAtGameMs", this.holds.maxAt);
    }
  }

  private stopScript(): void {
    if (this.scriptStopped) return;
    this.scriptStopped = true;
    this.timers.clear();
    for (const fn of this.exitHandlers.values()) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  }

  private startScript(): Promise<void> {
    const { script } = this.opts;
    const sim = this;
    const ns = createNS({
      args: this.opts.args,
      scriptName: path.relative(script.root, script.entry),
      lenient: this.opts.lenient,
      formulas: this.opts.scenario.player.formulas,
      now: () => this.now,
      sleep: (ms) => new Promise<void>((resolve) => this.setTimer(ms, resolve)),
      log: (line) => this.log(line),
      tprint: (text) => {
        this.log(`tprint: ${text}`);
        this.opts.onEvent?.({ type: "tprint", gameMs: this.now, text });
      },
      clearLog: () => {
        this.logLines = [];
      },
      getLog: () => this.logLines,
      countCall: (fn) => {
        this.apiCalls[fn] = (this.apiCalls[fn] ?? 0) + 1;
      },
      countNotSimulated: (fn) => {
        this.notSimulated[fn] = (this.notSimulated[fn] ?? 0) + 1;
      },
      warn: (t) => this.warn(t),
      isStopped: () => this.scriptStopped,
      onExit: (fn, id) => this.exitHandlers.set(id, fn),
      player: () => this.playerInfo(),
      gangEvents: { onAscend: () => sim.ascensions++ },
    });

    const ctx = this.createContext();
    const module = { exports: {} as Record<string, unknown> };
    const wrapper = vm.runInContext(`(function (module, exports) {${script.code}\n})`, ctx, {
      filename: script.entry,
    }) as (m: unknown, e: unknown) => void;
    wrapper(module, module.exports);
    const main = module.exports.main;
    if (typeof main !== "function") throw new Error(`${script.entry} does not export a main(ns) function`);

    const onDone = () => {
      if (this.scriptExitedAt === null) this.scriptExitedAt = this.now;
      this.opts.onEvent?.({ type: "script-exit", gameMs: this.now });
      this.stopScript();
    };
    const onError = (e: unknown) => {
      if (e instanceof ScriptExit) return onDone();
      if (this.scriptStopped) return; // e.g. a sleep resolving after exit
      const err = e instanceof Error ? e : new Error(String(e));
      this.scriptError = { message: err.message, stack: err.stack };
      this.scriptExitedAt = this.now;
      this.opts.onEvent?.({ type: "script-error", gameMs: this.now, message: err.message });
      this.stopScript();
    };
    return this.hold(() => {
      try {
        Promise.resolve((main as (ns: unknown) => unknown)(ns)).then(onDone, onError);
      } catch (e) {
        onError(e);
      }
    });
  }

  // ---- sampling -----------------------------------------------------------------------------
  private values(): Record<Metric, number> {
    const g = this.gang;
    return {
      territory: g.getTerritory(),
      members: g.members.length,
      respect: g.respect,
      money: G.Player.money,
      rep: G.Factions[g.facName].playerReputation,
      power: g.getPower(),
      wanted: g.wanted,
      income: (g.moneyGainRate * 1000) / MS_PER_CYCLE,
    };
  }

  private sample(force = false): void {
    const g = this.gang;
    const v = this.values();
    // getWantedPenalty() is the multiplier on gains (1 = no penalty). Report it the way the game's
    // UI does ("Wanted Level Penalty: -X%"), as the fraction lost.
    const penalty = 1 - g.getWantedPenalty();
    const dt = this.now - this.lastSampleAt;
    this.penaltyWeighted += penalty * dt;
    if (penalty > 0.1) this.timeAbove10 += dt;
    this.penaltyMax = Math.max(this.penaltyMax, penalty);
    this.lastSampleAt = this.now;

    const ms = this.milestones;
    if (ms.maxMembers === null && v.members >= G.GangConstants.MaximumGangMembers) ms.maxMembers = this.now;
    if (ms.warfareEngaged === null && g.territoryWarfareEngaged) ms.warfareEngaged = this.now;
    for (const t of TERRITORY_MILESTONES) {
      const key = `${t * 100}%`;
      if (ms.territory[key] === null && v.territory >= t - 1e-9) ms.territory[key] = this.now;
    }

    let minWin = 1;
    const all = G.getAllGangs();
    for (const name of Object.keys(all)) {
      if (name === g.facName || all[name].territory <= 0) continue;
      minWin = Math.min(minWin, G.getClashWinChance(g.facName, name));
    }
    if (ms.clashWin50 === null && minWin > 0.5) ms.clashWin50 = this.now;

    const L = this.live;
    L.set("gameTimeMs", this.now);
    L.set("respect", v.respect);
    L.set("respectRate", (g.respectGainRate * 1000) / MS_PER_CYCLE);
    L.set("wanted", v.wanted);
    L.set("wantedPenalty", penalty);
    L.set("money", v.money);
    L.set("gangIncomeRate", v.income);
    L.set("rep", v.rep);
    L.set("territory", v.territory);
    L.set("power", v.power);
    L.set("members", v.members);
    L.set("clashWinChanceMin", minWin);
    L.set("warfare", g.territoryWarfareEngaged ? 1 : 0);

    if (this.now >= this.nextTraceAt || force) {
      if (force && this.series.t.length && this.series.t[this.series.t.length - 1] === this.now) return;
      this.nextTraceAt = this.now + this.opts.traceIntervalMs;
      const row = {
        t: this.now,
        members: v.members,
        respect: v.respect,
        respectRate: (g.respectGainRate * 1000) / MS_PER_CYCLE,
        wanted: v.wanted,
        wantedPenalty: penalty,
        money: v.money,
        gangIncome: G.Player.ledger.gangIncome,
        gangExpenses: G.Player.ledger.gangExpenses,
        incomeRate: v.income,
        rep: v.rep,
        territory: v.territory,
        power: v.power,
        clashWinChanceMin: minWin,
        warfare: g.territoryWarfareEngaged ? 1 : 0,
        deaths: this.deaths.length,
      };
      for (const k of SERIES_KEYS) this.series[k].push(row[k]);
      this.recordMembers();
      this.traceStream?.write(JSON.stringify(row) + "\n");
    }
  }

  /** Credit each member's current task with the game time about to be processed. */
  private countTasks(ms: number): void {
    for (const m of this.gang.members) {
      let k = this.tasks.names.indexOf(m.task);
      if (k < 0) {
        k = this.tasks.names.push(m.task) - 1;
        this.tasks.totalMs.push(0);
        this.tasks.members.push([]);
        this.bucketTaskMs.push(0);
      }
      this.tasks.totalMs[k] += ms;
      this.bucketTaskMs[k] += ms;
      let acc = this.bucketMemberTask.get(m.name);
      if (!acc) this.bucketMemberTask.set(m.name, (acc = new Map()));
      acc.set(k, (acc.get(k) ?? 0) + ms);
    }
    this.countTooHard(ms);
  }

  /**
   * Find members on a task that pays respect or money but pays them nothing, using the game's own
   * gain formulas with the stats in effect for the update about to run.
   */
  private countTooHard(ms: number): void {
    const th = this.tooHard;
    const now = new Set<string>();
    const byTask = new Map<string, { names: string[]; missing: Set<string> }>();
    for (const m of this.gang.members) {
      const task = m.getTask();
      const missing: string[] = [];
      if (task.baseRespect > 0 && !(m.calculateRespectGain(this.gang) > 0)) missing.push("respect");
      if (task.baseMoney > 0 && !(m.calculateMoneyGain(this.gang) > 0)) missing.push("money");
      if (!missing.length) continue;
      const key = `${m.name}\u0000${m.task}`;
      now.add(key);
      th.totalMs += ms;
      th.byTask[m.task] = (th.byTask[m.task] ?? 0) + ms;
      th.byMember[m.name] = (th.byMember[m.name] ?? 0) + ms;
      this.bucketTooHardMs += ms;
      const k = this.tasks.names.indexOf(m.task);
      this.bucketTooHardTaskMs[k] = (this.bucketTooHardTaskMs[k] ?? 0) + ms;
      if (!this.tooHardNow.has(key)) {
        th.stretches++;
        th.firstAtMs ??= this.now;
      }
      let e = byTask.get(m.task);
      if (!e) byTask.set(m.task, (e = { names: [], missing: new Set() }));
      e.names.push(m.name);
      for (const x of missing) e.missing.add(x);
    }
    this.tooHardNow = now;
    this.live.set("tooHardNow", now.size);
    this.live.set("tooHardMs", th.totalMs);
    // Warn the first time a task is too hard for someone, then again after 1h, 2h, 4h... of game time.
    for (const [task, e] of byTask) {
      const w = this.tooHardWarn.get(task) ?? { nextAt: -Infinity, gapMs: 3_600_000 / 2 };
      if (this.now < w.nextAt) continue;
      w.gapMs *= 2;
      w.nextAt = this.now + w.gapMs;
      this.tooHardWarn.set(task, w);
      const who = e.names.length > 3 ? `${e.names.slice(0, 3).join(", ")} +${e.names.length - 3}` : e.names.join(", ");
      this.opts.onEvent?.({
        type: "warn",
        gameMs: this.now,
        text: `${task} too hard for ${who} (no ${[...e.missing].join(" or ")}); ${formatDuration(th.byTask[task])} member-time so far`,
      });
    }
  }

  /** Ascension multipliers per member at this sample, with and without equipment and augs. */
  private recordMembers(): void {
    const n = this.series.t.length; // index of the sample just pushed is n - 1
    const F = G.GangFormulas;
    for (const m of this.gang.members) {
      let rec = this.memberSeries[m.name];
      if (!rec) {
        rec = {
          asc: emptyStats(),
          total: emptyStats(),
          level: emptyStats(),
          task: new Array(n - 1).fill(null),
          other: new Array(n - 1).fill(0),
        };
        for (const st of STATS) {
          rec.asc[st] = new Array(n - 1).fill(null);
          rec.total[st] = new Array(n - 1).fill(null);
          rec.level[st] = new Array(n - 1).fill(null);
        }
        this.memberSeries[m.name] = rec;
      }
      for (const st of STATS) {
        const asc = F.calculateAscensionMult(m[`${st}_asc_points`] as number);
        rec.asc[st].push(asc);
        rec.total[st].push(asc * (m[`${st}_mult`] as number));
        rec.level[st].push(m[st] as number);
      }
    }
    // Task usage over the interval that just ended.
    const span = n > 1 ? this.series.t[n - 1] - this.series.t[n - 2] : 0;
    for (let k = 0; k < this.tasks.names.length; k++) {
      while (this.tasks.members[k].length < n - 1) this.tasks.members[k].push(0);
      this.tasks.members[k].push(span > 0 ? this.bucketTaskMs[k] / span : 0);
      this.bucketTaskMs[k] = 0;
    }
    while (this.tooHard.members.length < n - 1) this.tooHard.members.push(0);
    this.tooHard.members.push(span > 0 ? this.bucketTooHardMs / span : 0);
    this.bucketTooHardMs = 0;
    for (let k = 0; k < this.tasks.names.length; k++) {
      const arr = (this.tooHard.taskMembers[k] ??= []);
      while (arr.length < n - 1) arr.push(0);
      arr.push(span > 0 ? (this.bucketTooHardTaskMs[k] ?? 0) / span : 0);
      this.bucketTooHardTaskMs[k] = 0;
    }
    for (const [name, acc] of this.bucketMemberTask) {
      const rec = this.memberSeries[name];
      if (!rec) continue;
      while (rec.task.length < n - 1) rec.task.push(null);
      while (rec.other.length < n - 1) rec.other.push(0);
      let best: number | null = null;
      for (const [k, ms] of acc) if (best === null || ms > acc.get(best)!) best = k;
      rec.task[n - 1] = best;
      let mask = 0;
      for (const k of acc.keys()) if (k !== best && k < 31) mask |= 1 << k;
      rec.other[n - 1] = mask;
    }
    this.bucketMemberTask.clear();
    // Pad members who died (or were renamed away) so every array stays aligned with series.t.
    for (const rec of Object.values(this.memberSeries)) {
      while (rec.task.length < n) rec.task.push(null);
      while (rec.other.length < n) rec.other.push(0);
      for (const st of STATS) {
        while (rec.asc[st].length < n) rec.asc[st].push(null);
        while (rec.total[st].length < n) rec.total[st].push(null);
        while (rec.level[st].length < n) rec.level[st].push(null);
      }
    }
  }

  // ---- main loop ----------------------------------------------------------------------------
  async run(): Promise<RunResult> {
    const o = this.opts;
    const wallStart = wallNow();
    this.live.set("wallStartMs", wallStart);
    this.live.set("durationMs", o.durationMs);
    this.live.set("maxMembers", G.GangConstants.MaximumGangMembers);
    if (o.logFile) {
      fs.mkdirSync(path.dirname(path.resolve(o.logFile)), { recursive: true });
      this.logStream = fs.createWriteStream(o.logFile);
    }
    if (o.traceFile) {
      fs.mkdirSync(path.dirname(path.resolve(o.traceFile)), { recursive: true });
      this.traceStream = fs.createWriteStream(o.traceFile);
    }

    this.setupGame();
    this.sample();
    await this.startScript();

    let endReason: EndReason = "duration";
    let untilMet: string | undefined;
    let spins = 0;
    let lastSpinAt = -1;
    const incomePerMs = o.scenario.player.incomePerSec / 1000;

    while (true) {
      if (this.scriptError) {
        endReason = "script-error";
        break;
      }
      const cyclesToGang = Math.max(1, GANG_MIN_CYCLES - this.gang.storedCycles);
      const gangAt = (this.cycle + cyclesToGang) * MS_PER_CYCLE;
      const timer = this.timers.peek();

      if (timer && timer.due <= gangAt) {
        if (timer.due > o.durationMs) break;
        if (timer.due > this.now) this.addIncome((timer.due - this.now) * incomePerMs);
        this.now = Math.max(this.now, timer.due);
        if (this.now === lastSpinAt) {
          if (++spins > SPIN_LIMIT) {
            this.scriptError = {
              message: `Script woke up ${SPIN_LIMIT.toLocaleString()} times without game time passing (sleep(0) loop?).`,
            };
            endReason = "script-error";
            break;
          }
        } else {
          spins = 0;
          lastSpinAt = this.now;
        }
        await this.hold(() => {
          for (let t = this.timers.peek(); t && t.due <= this.now; t = this.timers.peek()) {
            this.timers.pop();
            t.fn();
          }
        });
        continue;
      }

      if (gangAt > o.durationMs) {
        this.addIncome((o.durationMs - this.now) * incomePerMs);
        this.now = o.durationMs;
        break;
      }
      this.addIncome((gangAt - this.now) * incomePerMs);
      this.now = gangAt;
      this.cycle += cyclesToGang;
      this.countTasks(cyclesToGang * MS_PER_CYCLE);
      const waiting = G.GangPromise.resolve !== null;
      this.gang.process(cyclesToGang);
      this.sample();
      if (waiting && !this.scriptStopped) await this.hold();

      if (o.until.length) {
        const vals = this.values();
        const hit = o.until.find((c) => checkCondition(c, vals));
        if (hit) {
          endReason = "until";
          untilMet = hit.text;
          break;
        }
      }
    }

    this.sample(true);
    this.live.set("gameTimeMs", this.now);
    this.live.set("done", 1);
    this.stopScript();
    const wallMs = wallNow() - wallStart;
    await Promise.all([closeStream(this.logStream), closeStream(this.traceStream)]);
    return this.result(endReason, untilMet, wallMs);
  }

  private finalTasks(): TaskUsage {
    const n = this.series.t.length;
    for (const arr of this.tasks.members) while (arr.length < n) arr.push(0);
    while (this.tooHard.members.length < n) this.tooHard.members.push(0);
    for (let k = 0; k < this.tasks.names.length; k++) {
      const arr = (this.tooHard.taskMembers[k] ??= []);
      while (arr.length < n) arr.push(0);
    }
    return this.tasks;
  }

  private addIncome(amount: number): void {
    if (amount > 0) G.Player.gainMoney(amount, "other");
  }

  private result(endReason: EndReason, untilMet: string | undefined, wallMs: number): RunResult {
    const g = this.gang;
    const v = this.values();
    const o = this.opts;
    const meta = gameMeta();
    return {
      seed: o.seed,
      scenario: o.scenario.name,
      territoryTickPhase: this.territoryTickPhase,
      script: { entry: o.script.entry, hash: o.script.hash, files: o.script.files, args: o.args },
      game: meta,
      simulatedMs: this.now,
      wallMs,
      endReason,
      untilMet,
      error: this.scriptError ?? undefined,
      scriptExitedAtMs: this.scriptExitedAt,
      final: {
        members: v.members,
        respect: v.respect,
        territory: v.territory,
        power: v.power,
        money: v.money,
        wanted: v.wanted,
        wantedPenalty: 1 - g.getWantedPenalty(),
        rep: v.rep,
        gangIncome: G.Player.ledger.gangIncome,
        gangExpenses: G.Player.ledger.gangExpenses,
        incomeRatePerSec: v.income,
        respectRatePerSec: (g.respectGainRate * 1000) / MS_PER_CYCLE,
        warfareEngaged: g.territoryWarfareEngaged,
      },
      milestones: this.milestones,
      health: {
        wantedPenaltyAvg: this.now > 0 ? this.penaltyWeighted / this.now : 1 - g.getWantedPenalty(),
        wantedPenaltyMax: this.penaltyMax,
        timeAbove10Ms: this.timeAbove10,
        deaths: this.deaths.length,
        deathLog: this.deaths,
        ascensions: this.ascensions,
        clashesWon: this.clashesWon,
        clashesLost: this.clashesLost,
      },
      scriptThread: this.holds.summarize(wallMs),
      apiCalls: this.apiCalls,
      notSimulated: this.notSimulated,
      logTail: this.logLines.slice(-20),
      isHackingGang: g.isHackingGang,
      series: this.series,
      members: this.memberSeries,
      tasks: this.finalTasks(),
      tooHard: this.tooHard,
    };
  }
}

function closeStream(s: fs.WriteStream | null): Promise<void> {
  return new Promise((r) => (s ? s.end(r) : r()));
}

let metaCache: { version: string; commit: string } | null = null;
export function gameMeta(): { version: string; commit: string } {
  if (!metaCache) {
    const here = path.dirname(new URL(import.meta.url).pathname);
    for (const p of ["../game/generated/game.meta.json", "../../game/generated/game.meta.json"]) {
      const f = path.resolve(here, p);
      if (fs.existsSync(f)) {
        const m = JSON.parse(fs.readFileSync(f, "utf8"));
        metaCache = { version: m.version, commit: m.commit };
        break;
      }
    }
    metaCache ??= { version: G.CONSTANTS.VersionString, commit: "unknown" };
  }
  return metaCache;
}

export { NotSimulatedError };
