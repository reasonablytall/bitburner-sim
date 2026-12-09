// Real-game side of bitburner-sim's fidelity check. scripts/fidelity.sh copies this file (as fidelity.test.ts) and
// actions.mjs (as actions.js) into <bitburner-src>/test/jest/bitburner-sim-fidelity/, runs it with
// bitburner-src's own Jest setup (fully booted game: real Player, Factions, BitNode, Netscript API),
// and removes the copies afterwards. Output path comes from BBSIM_FIDELITY_OUT.
import fs from "fs";
import { FactionName } from "@enums";
import { Player } from "@player";
import { AllGangs } from "../../../src/Gang/AllGangs";
import { Factions } from "../../../src/Faction/Factions";
import { joinFaction } from "../../../src/Faction/FactionHelpers";
import { GangConstants } from "../../../src/Gang/data/Constants";
import { currentNodeMults } from "../../../src/BitNode/BitNodeMultipliers";
import { getNS, initGameEnvironment, setupBasicTestingEnvironment } from "../Utilities";
// @ts-expect-error plain JS module shared with bitburner-sim
import { runScenario } from "./actions";

const out = process.env.BBSIM_FIDELITY_OUT;

test(
  "bitburner-sim fidelity scenario",
  () => {
    if (!out) throw new Error("BBSIM_FIDELITY_OUT not set");
    initGameEnvironment();
    setupBasicTestingEnvironment(); // enters BitNode 1
    Player.sourceFiles.set(2, 3);
    Player.karma = GangConstants.GangKarmaRequirement;
    const ns = getNS();

    const realRandom = Math.random;
    try {
      const result = runScenario({
        setRandom: (fn: () => number) => {
          Math.random = fn;
        },
        createGang(faction: FactionName) {
          joinFaction(Factions[faction]);
          if (!ns.gang.createGang(faction)) throw new Error("createGang failed");
        },
        ns,
        Player,
        Factions,
        getAllGangs: () => AllGangs,
        gangMoney: () => ({ income: Player.moneySourceA.gang, expenses: Player.moneySourceA.gang_expenses }),
        info: {
          bitNodeN: Player.bitNodeN,
          gangSoftcap: currentNodeMults.GangSoftcap,
          factionRepMult: Player.mults.faction_rep,
        },
      });
      fs.writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
    } finally {
      Math.random = realRandom;
    }
  },
  10 * 60 * 1000,
);
