// A scenario is the starting state for a run. Presets cover common cases; a JSON file or an
// exported Bitburner save can describe anything else.
import fs from "node:fs";
import zlib from "node:zlib";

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

const fresh: Scenario = {
  name: "fresh",
  description: "Brand new Slum Snakes gang in BitNode 2: no members, $1b, no outside income.",
  faction: "Slum Snakes",
  bitnode: { n: 2, level: 1 },
  player: { money: 1e9, incomePerSec: 0, factionFavor: 0, factionRepMult: 1, karma: -54000, formulas: true },
  gang: { respect: 1, wanted: 1, members: [] },
  otherGangs: "default",
};

export const PRESETS: Record<string, Scenario> = {
  fresh,
  "fresh-broke": {
    ...fresh,
    name: "fresh-broke",
    description: "Brand new Slum Snakes gang in BitNode 2 with $0 and no outside income.",
    player: { ...fresh.player, money: 0 },
  },
  "fresh-income": {
    ...fresh,
    name: "fresh-income",
    description: "Brand new Slum Snakes gang in BitNode 2, $1b plus $1m/s from outside the gang.",
    player: { ...fresh.player, incomePerSec: 1e6 },
  },
  "fresh-nitesec": {
    ...fresh,
    name: "fresh-nitesec",
    description: "Brand new NiteSec hacking gang in BitNode 2: no members, $1b, no outside income.",
    faction: "NiteSec",
  },
};

export function loadScenario(spec: string | undefined): Scenario {
  if (!spec) return structuredClone(PRESETS.fresh);
  if (PRESETS[spec]) return structuredClone(PRESETS[spec]);
  if (!fs.existsSync(spec)) {
    throw new Error(`Unknown scenario "${spec}". Presets: ${Object.keys(PRESETS).join(", ")}, or pass a JSON file.`);
  }
  const raw = JSON.parse(fs.readFileSync(spec, "utf8")) as Partial<Scenario>;
  return mergeScenario(raw);
}

/** Fill in anything a scenario file leaves out from the fresh preset. */
export function mergeScenario(raw: Partial<Scenario>): Scenario {
  const base = structuredClone(PRESETS.fresh);
  return {
    ...base,
    ...raw,
    bitnode: { ...base.bitnode, ...raw.bitnode },
    player: { ...base.player, ...raw.player },
    gang: { ...base.gang, ...raw.gang },
  } as Scenario;
}

// ---- Import from an exported Bitburner save -------------------------------------------------

type Revived = { ctor?: string; data?: Record<string, unknown> };

function unwrap<T = Record<string, unknown>>(v: unknown): T {
  const r = v as Revived;
  return (r && typeof r === "object" && "ctor" in r && r.data ? r.data : v) as T;
}

export function decodeSaveFile(buf: Buffer): Record<string, unknown> {
  let text: string;
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    text = zlib.gunzipSync(buf).toString("utf8");
  } else {
    const s = buf.toString("utf8").trim();
    text = s.startsWith("{") ? s : Buffer.from(s, "base64").toString("utf8");
  }
  const save = JSON.parse(text) as Revived;
  if (save.ctor !== "BitburnerSaveObject" || !save.data) throw new Error("Not a Bitburner save file");
  return save.data;
}

const MEMBER_FIELDS = [
  "name", "task", "earnedRespect",
  "hack_exp", "str_exp", "def_exp", "dex_exp", "agi_exp", "cha_exp",
  "hack_mult", "str_mult", "def_mult", "dex_mult", "agi_mult", "cha_mult",
  "hack_asc_points", "str_asc_points", "def_asc_points", "dex_asc_points", "agi_asc_points", "cha_asc_points",
  "upgrades", "augmentations",
];

export function scenarioFromSave(file: string): Scenario {
  const data = decodeSaveFile(fs.readFileSync(file));
  const player = unwrap(JSON.parse(data.PlayerSave as string));
  const gangRaw = player.gang;
  if (!gangRaw) throw new Error("This save has no gang yet.");
  const gang = unwrap(gangRaw);
  const members = (gang.members as unknown[]).map((m) => {
    const d = unwrap(m);
    const spec: MemberSpec = { name: String(d.name) };
    for (const f of MEMBER_FIELDS) if (f in d) spec[f] = d[f];
    return spec;
  });
  const factions = data.FactionsSave ? (JSON.parse(data.FactionsSave as string) as Record<string, unknown>) : {};
  const fac = unwrap<{ favor?: number }>(factions[gang.facName as string] ?? {});
  const mults = (player.mults ?? {}) as { faction_rep?: number };
  const allGangs = data.AllGangsSave ? (JSON.parse(data.AllGangsSave as string) as Scenario["otherGangs"]) : "default";
  const sfRaw = unwrap<unknown>(player.sourceFiles);
  const sf = new Map<number, number>(Array.isArray(sfRaw) ? (sfRaw as [number, number][]) : []);
  const bn = Number(player.bitNodeN ?? 2);
  return {
    name: `save:${file.split("/").pop()}`,
    description: `Imported from ${file}`,
    faction: String(gang.facName),
    hacking: Boolean(gang.isHackingGang),
    bitnode: { n: bn, level: (sf.get(bn) ?? 0) + 1 },
    player: {
      money: Number(player.money ?? 0),
      incomePerSec: 0,
      factionFavor: Number(fac.favor ?? 0),
      factionRepMult: Number(mults.faction_rep ?? 1),
      karma: Number(player.karma ?? -54000),
      formulas: true,
    },
    gang: {
      respect: Number(gang.respect),
      wanted: Number(gang.wanted),
      territoryWarfareEngaged: Boolean(gang.territoryWarfareEngaged),
      territoryClashChance: Number(gang.territoryClashChance ?? 0),
      bonusTimeMs: Number(gang.storedCycles ?? 0) * 200,
      territoryTickPhase: Number(gang.storedTerritoryAndPowerCycles ?? 0) % 100,
      members,
    },
    otherGangs: allGangs,
  };
}
