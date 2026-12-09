export async function main(ns) {
  const seen = [];
  for (let i = 0; i < 5; i++) seen.push(await ns.gang.nextUpdate());
  ns.tprint(seen.join(","));
}
