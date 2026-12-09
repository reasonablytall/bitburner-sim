// Bundle side of the fidelity check: run the shared scenario against game/generated/game.js
// (stubbed Player/Factions/etc.) and write the snapshots as JSON.
// Usage: node fidelity/bundle-side.mjs <out.json>
import fs from "node:fs";
import * as G from "../game/generated/game.js";
import { runScenario } from "./actions.mjs";

const out = process.argv[2];
if (!out) throw new Error("usage: bundle-side.mjs <out.json>");

// Same state as a fresh BitNode-1 save (what bitburner-src's Jest setup produces).
G.resetPlayer();
G.resetGangs();
G.resetFactions(G.GangConstants.Names);
G.GangPromise.promise = null;
G.GangPromise.resolve = null;
G.replaceCurrentNodeMults(G.getBitNodeMultipliers(1, 1));
G.Player.karma = G.GangConstants.GangKarmaRequirement;
G.Player.mults.faction_rep = 1;

const internal = G.NetscriptGang();
const gangApi = {};
for (const key of Object.getOwnPropertyNames(internal)) {
  if (typeof internal[key] !== "function") continue;
  const ctx = { workerScript: { log() {} }, function: key, functionPath: `gang.${key}` };
  gangApi[key] = (...args) => internal[key](ctx, ...args);
}

const result = runScenario({
  setRandom: G.setGameRandom,
  // The stub Player has no startGang(); this mirrors PlayerObject.startGang.
  createGang(faction, hacking) {
    G.Player.gang = new G.Gang(faction, hacking);
    G.Factions[faction].playerReputation = 0;
  },
  ns: { gang: gangApi },
  Player: G.Player,
  Factions: G.Factions,
  getAllGangs: G.getAllGangs,
  gangMoney: () => ({ income: G.Player.ledger.gangIncome, expenses: -G.Player.ledger.gangExpenses }),
  info: {
    bitNodeN: G.Player.bitNodeN,
    gangSoftcap: G.currentNodeMults.GangSoftcap,
    factionRepMult: G.Player.mults.faction_rep,
  },
});

fs.writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
console.log(`bundle side: ${result.snapshots.length} snapshots -> ${out}`);
