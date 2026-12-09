import type { NS } from "@ns";
import { label } from "/lib/helper";

export async function main(ns: NS): Promise<void> {
  ns.gang.recruitMember(label(1));
  ns.tprint(`recruited ${ns.gang.getMemberNames().join(",")} rand=${Math.random() < 1} t=${Date.now()}`);
  await ns.sleep(5000);
  ns.tprint(`after sleep t=${Date.now()}`);
}
