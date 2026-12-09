// Hand-written types for game/generated/game.js (copied there by scripts/build-game.mjs).
// Only what bitburner-sim uses; the values are the real game objects.
export interface GangMemberT {
  name: string;
  task: string;
  earnedRespect: number;
  hack: number; str: number; def: number; dex: number; agi: number; cha: number;
  upgrades: string[];
  augmentations: string[];
  updateSkillLevels(): void;
  assignToTask(task: string): boolean;
  getTask(): { name: string; baseRespect: number; baseMoney: number; baseWanted: number };
  calculateRespectGain(gang: GangT): number;
  calculateMoneyGain(gang: GangT): number;
  [k: string]: unknown;
}
export interface GangT {
  facName: string;
  members: GangMemberT[];
  wanted: number;
  respect: number;
  isHackingGang: boolean;
  respectGainRate: number;
  wantedGainRate: number;
  moneyGainRate: number;
  storedCycles: number;
  storedTerritoryAndPowerCycles: number;
  territoryClashChance: number;
  territoryWarfareEngaged: boolean;
  notifyMemberDeath: boolean;
  process(numCycles?: number): void;
  getPower(): number;
  getTerritory(): number;
  getWantedPenalty(): number;
  clash(won?: boolean): void;
  killMember(member: GangMemberT): void;
  ascendMember(member: GangMemberT, ws?: unknown): unknown;
  getDiscount(): number;
}
export declare const Gang: new (facName: string, hacking: boolean) => GangT;
export declare const GangMember: new (name: string) => GangMemberT;
export declare const GangPromise: { promise: Promise<number> | null; resolve: ((n: number) => void) | null };
export declare const GangConstants: {
  Names: string[];
  MaximumGangMembers: number;
  minCyclesToProcess: number;
  maxCyclesToProcess: number;
  CyclesPerTerritoryAndPowerUpdate: number;
  [k: string]: unknown;
};
export declare const GangMemberTasks: Record<string, unknown>;
export declare const GangMemberUpgrades: Record<string, unknown>;
export declare const GangFormulas: {
  calculateWantedPenalty(gang: unknown): number;
  calculateRespectGain(gang: unknown, member: unknown, task: unknown): number;
  calculateReputationGain(respect: number, favor: number, mult: number): number;
  calculateWantedLevelGain(gang: unknown, member: unknown, task: unknown): number;
  calculateMoneyGain(gang: unknown, member: unknown, task: unknown): number;
  calculateAscensionPointsGain(exp: number): number;
  calculateAscensionMult(points: number): number;
};
export declare function NetscriptGang(): Record<string, (ctx: unknown, ...args: unknown[]) => unknown>;
export declare function getBitNodeMultipliers(n: number, lvl: number): { GangSoftcap: number; [k: string]: unknown };
export declare function replaceCurrentNodeMults(m: unknown): void;
/** Live binding to the multipliers the game code currently reads. */
export declare const currentNodeMults: { GangSoftcap: number; [k: string]: unknown };
export declare const CONSTANTS: { MilliPerCycle: number; VersionString: string; [k: string]: unknown };
export declare function getAllGangs(): Record<string, { power: number; territory: number }>;
export declare function getClashWinChance(a: string, b: string): number;
export declare function resetGangs(): void;
export declare const Player: {
  money: number;
  karma: number;
  gang: GangT | null;
  mults: { faction_rep: number };
  ledger: { gangIncome: number; gangExpenses: number; otherIncome: number };
  bitNodeN: number;
  sourceFiles: Map<number, number>;
  gainMoney(amount: number, source: string): void;
  loseMoney(amount: number, source: string): void;
};
export declare function resetPlayer(): void;
export declare const Factions: Record<string, { name: string; playerReputation: number; favor: number }>;
export declare function resetFactions(names: readonly string[]): void;
export declare function setDialogListener(fn: (text: string) => void): void;
export declare function setGameRandom(fn: () => number): void;
export declare class NetscriptError extends Error {}
