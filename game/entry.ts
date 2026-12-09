// Entry point for the generated game bundle. Everything under "bbsrc:" is real bitburner-src code,
// compiled unchanged; the stubs/ directory replaces the parts of the game the gang code reaches into.
export { Gang, GangPromise, RecruitmentResult } from "bbsrc:Gang/Gang";
export { GangMember } from "bbsrc:Gang/GangMember";
export { GangMemberTasks } from "bbsrc:Gang/GangMemberTasks";
export { GangMemberUpgrades } from "bbsrc:Gang/GangMemberUpgrades";
export { GangConstants } from "bbsrc:Gang/data/Constants";
export * as GangFormulas from "bbsrc:Gang/formulas/formulas";
export { NetscriptGang } from "bbsrc:NetscriptFunctions/Gang";
export { getBitNodeMultipliers } from "bbsrc:BitNode/BitNode";
export { replaceCurrentNodeMults, BitNodeMultipliers, currentNodeMults } from "bbsrc:BitNode/BitNodeMultipliers";
export { calculateSkill } from "bbsrc:PersonObjects/formulas/skill";
export { CONSTANTS } from "bbsrc:Constants";
export { FactionName, GangTaskNameEnum, GangMemberUpgradeNameEnum } from "bbsrc:Enums";
import * as AllGangsModule from "bbsrc:Gang/AllGangs";
export { getClashWinChance, resetGangs } from "bbsrc:Gang/AllGangs";

/** AllGangs is reassigned by resetGangs(), so read it through a live binding. */
export function getAllGangs(): Record<string, { power: number; territory: number }> {
  return AllGangsModule.AllGangs;
}

export { Player, resetPlayer } from "./stubs/player";
export { Factions, resetFactions } from "./stubs/factions";
export { setDialogListener } from "./stubs/dialog";
export { setGameRandom } from "./stubs/random";
export { NetscriptError } from "./stubs/nshelpers";
