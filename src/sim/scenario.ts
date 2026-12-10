// A scenario is the starting state for a run: a fresh gang by default, or JSON on stdin that
// overrides any part of it.

export interface MemberSpec {
  name: string;
  task?: string;
  [field: string]: unknown; // any GangMember field: hack_exp, str_mult, str_asc_points, upgrades, augmentations...
}

export interface Scenario {
  name: string;
  description?: string;
  /** Gang faction, e.g. "Slum Snakes". NiteSec and The Black Hand are hacking gangs. */
  faction: string;
  /** Override hacking/combat (defaults from the faction, as in the game). */
  hacking?: boolean;
  bitnode: { n: number; level?: number; gangSoftcap?: number };
  player: {
    money: number;
    /** Flat income from everything that isn't the gang, in $/s of game time. */
    incomePerSec: number;
    factionFavor: number;
    factionRepMult: number;
    karma?: number;
    /** Whether Formulas.exe is owned (ns.formulas.gang). */
    formulas: boolean;
  };
  gang: {
    respect: number;
    wanted: number;
    territoryWarfareEngaged?: boolean;
    territoryClashChance?: number;
    /** Stored bonus time, in ms. */
    bonusTimeMs?: number;
    /**
     * Game cycles already counted toward the next territory/power update (0-99; one update per 100
     * cycles). In a real game this phase is arbitrary relative to when a script starts, so by default
     * it is drawn from the seed rather than always 0.
     */
    territoryTickPhase?: number;
    members: MemberSpec[];
  };
  /** Power and territory for every gang, or "default" for the game's fresh start. */
  otherGangs?: Record<string, { power: number; territory: number }> | "default";
}

export const fresh: Scenario = {
  name: "fresh",
  description: "Brand new Slum Snakes gang in BitNode 2: no members, $1b, no outside income.",
  faction: "Slum Snakes",
  bitnode: { n: 2, level: 1 },
  player: { money: 1e9, incomePerSec: 0, factionFavor: 0, factionRepMult: 1, karma: -54000, formulas: true },
  gang: { respect: 1, wanted: 1, members: [] },
  otherGangs: "default",
};

/** Read a scenario from JSON text (e.g. stdin). Empty text means the default fresh gang. */
export function parseScenario(text: string): Scenario {
  if (!text.trim()) return structuredClone(fresh);
  let raw: Partial<Scenario>;
  try {
    raw = JSON.parse(text) as Partial<Scenario>;
  } catch (e) {
    throw new Error(`scenario on stdin is not valid JSON: ${(e as Error).message}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("scenario on stdin must be a JSON object");
  return mergeScenario({ name: "custom", ...raw });
}

/** Fill in anything a scenario leaves out from the fresh gang. */
export function mergeScenario(raw: Partial<Scenario>): Scenario {
  const base = structuredClone(fresh);
  return {
    ...base,
    ...raw,
    bitnode: { ...base.bitnode, ...raw.bitnode },
    player: { ...base.player, ...raw.player },
    gang: { ...base.gang, ...raw.gang },
  } as Scenario;
}
