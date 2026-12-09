export async function main(ns) {
  await ns.gang.nextUpdate();
  while (true) {}
}
