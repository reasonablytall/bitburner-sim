import { runGang } from "./lib/strategy.js";

/** Recruit, train, earn and ascend. Never fights for territory. */
export async function main(ns) {
  await runGang(ns, { warfare: false });
}
