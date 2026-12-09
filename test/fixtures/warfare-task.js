export async function main(ns) {
  for (let i = 0; i < 3; i++) ns.gang.recruitMember(`w${i}`);
  for (const m of ns.gang.getMemberNames()) ns.gang.setMemberTask(m, "Territory Warfare");
  while (true) await ns.gang.nextUpdate();
}
