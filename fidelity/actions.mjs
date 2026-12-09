// Fidelity scenario shared by both sides of `npm run fidelity`:
//   - real-game side: runs inside bitburner-src's own Jest environment (real-side.jest.ts)
//   - bundle side:    runs against game/generated/game.js (bundle-side.mjs)
// Both feed the same seeded random stream to the game and perform the same actions in the same order,
// then record snapshots of the full gang state. The two snapshot files must be byte-identical.
//
// This file is plain ES module JavaScript with no imports so it can be copied into the bitburner-src
// checkout and loaded by Jest's Babel transform unchanged.

export const SEED = 0xb17b0e5;
export const TOTAL_TICKS = 5000;
export const SNAPSHOT_EVERY = 25;
export const START_MONEY = 1e13;

const TASK_ROTATION = [
  "Train Combat",
  "Mug People",
  "Terrorism",
  "Human Trafficking",
  "Territory Warfare",
  "Vigilante Justice",
];

/** mulberry32: tiny, fast, well-known 32-bit PRNG. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function plain(obj, skip = []) {
  const out = {};
  for (const k of Object.keys(obj).sort()) {
    if (skip.includes(k)) continue;
    const v = obj[k];
    if (typeof v === "function") continue;
    out[k] = Array.isArray(v) ? [...v] : v;
  }
  return out;
}

/**
 * @param env {{
 *   createGang(faction: string, hacking: boolean): void, // side-specific gang creation
 *   setRandom(fn: () => number): void,                   // install the RNG the game code reads
 *   ns: { gang: Record<string, Function> },              // the game's ns.gang implementation
 *   Player: any, Factions: Record<string, any>, getAllGangs(): Record<string, any>,
 *   gangMoney(): { income: number, expenses: number },   // money ledger for gang sources
 *   info: Record<string, unknown>,                       // environment facts to compare (mults etc.)
 * }} env
 */
export function runScenario(env) {
  const rand = mulberry32(SEED);
  let draws = 0;
  env.setRandom(() => {
    draws++;
    return rand();
  });

  const faction = "Slum Snakes";
  env.createGang(faction, false);
  const { Player, Factions, ns } = env;
  const g = ns.gang;
  Player.money = START_MONEY;
  const gang = Player.gang;

  const snapshots = [];
  const events = [];
  const snapshot = (tick) => {
    const all = env.getAllGangs();
    snapshots.push({
      tick,
      rngDraws: draws,
      money: Player.money,
      gangMoney: env.gangMoney(),
      factionRep: Factions[faction].playerReputation,
      factionFavor: Factions[faction].favor,
      gang: plain(gang, ["members"]),
      members: gang.members.map((m) => plain(m)),
      allGangs: Object.fromEntries(
        Object.keys(all)
          .sort()
          .map((k) => [k, { power: all[k].power, territory: all[k].territory }]),
      ),
      gangInfo: g.getGangInformation(),
    });
  };

  let recruited = 0;
  const equipment = g.getEquipmentNames();

  snapshot(0);
  for (let tick = 1; tick <= TOTAL_TICKS; tick++) {
    // Recruit as respect allows; new members start on Train Combat.
    while (g.canRecruitMember()) {
      const name = `member-${++recruited}`;
      if (!g.recruitMember(name)) throw new Error(`recruit ${name} failed`);
      g.setMemberTask(name, "Train Combat");
      events.push({ tick, recruit: name });
    }

    // Rotate task assignments; switch most of the gang to Vigilante Justice while the wanted penalty is bad.
    if (tick % 10 === 0) {
      const names = g.getMemberNames();
      const penaltyBad = gang.respect / (gang.respect + gang.wanted) < 0.9;
      names.forEach((name, i) => {
        let task = TASK_ROTATION[(i + Math.floor(tick / 150)) % TASK_ROTATION.length];
        if (tick < 300) task = i % 2 ? "Mug People" : "Train Combat";
        if (penaltyBad && i % 3 !== 0) task = "Vigilante Justice";
        if (gang.territoryWarfareEngaged && i % 2 === 1) task = "Territory Warfare";
        g.setMemberTask(name, task);
      });
    }

    // Buy a couple of not-yet-owned items for everyone.
    if (tick % 200 === 0) {
      for (const name of g.getMemberNames()) {
        const info = g.getMemberInformation(name);
        const owned = new Set([...info.upgrades, ...info.augmentations]);
        let bought = 0;
        for (const eq of equipment) {
          if (bought >= 3) break;
          if (owned.has(eq)) continue;
          if (g.purchaseEquipment(name, eq)) bought++;
        }
      }
    }

    // Ascend members whose strength multiplier would grow by 50%+.
    if (tick % 400 === 0) {
      for (const name of g.getMemberNames()) {
        const res = g.getAscensionResult(name);
        if (res && res.str >= 1.5) {
          g.ascendMember(name);
          events.push({ tick, ascend: name });
        }
      }
    }

    if (tick === 1200) g.setTerritoryWarfare(true);
    if (tick === 4200) g.setTerritoryWarfare(false); // clash chance decays from here

    // Mostly normal 10-cycle updates; occasionally a big chunk that goes through stored (bonus) cycles.
    const before = gang.members.length;
    gang.process(tick % 500 === 250 ? 1500 : 10);
    if (gang.members.length < before) events.push({ tick, deaths: before - gang.members.length });

    if (tick % SNAPSHOT_EVERY === 0) snapshot(tick);
  }

  return { info: env.info, seed: SEED, ticks: TOTAL_TICKS, events, snapshots };
}
