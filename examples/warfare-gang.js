import { runGang } from "/lib/strategy.js";

/** Same as basic-gang.js, but fights for territory once it is likely to win clashes. */
export async function main(ns) {
  await runGang(ns, { warfare: true });
}
