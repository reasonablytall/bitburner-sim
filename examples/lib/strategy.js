// A deliberately simple gang strategy used by the bitburner-sim examples. It is not tuned;
// it exists to show the harness running a real script and to make comparisons interesting.

/** @param {NS} ns */
export async function runGang(ns, { warfare = false } = {}) {
  ns.disableLog("ALL");
  let recruited = ns.gang.getMemberNames().length;

  while (true) {
    while (ns.gang.canRecruitMember()) ns.gang.recruitMember(`member-${++recruited}`);

    const info = ns.gang.getGangInformation();
    const names = ns.gang.getMemberNames();
    const others = Object.keys(ns.gang.getAllGangInformation()).filter((g) => g !== info.faction);
    const minWin = Math.min(...others.map((g) => ns.gang.getChanceToWinClash(g)));

    for (const [i, name] of names.entries()) {
      const m = ns.gang.getMemberInformation(name);
      let task;
      if (m.str < 150) task = "Train Combat";
      else if (info.wantedPenalty < 0.95 && info.wantedLevel > 2) task = "Vigilante Justice";
      else if (warfare && names.length >= 12 && info.territory < 1 && i % 3 === 0) task = "Territory Warfare";
      else if (names.length < 12) task = "Terrorism";
      else task = "Human Trafficking";
      if (m.task !== task) ns.gang.setMemberTask(name, task);

      for (const eq of ns.gang.getEquipmentNames()) {
        if (m.upgrades.includes(eq) || m.augmentations.includes(eq)) continue;
        if (ns.gang.getEquipmentCost(eq) < ns.getPlayer().money * 0.02) ns.gang.purchaseEquipment(name, eq);
      }

      const asc = ns.gang.getAscensionResult(name);
      if (asc && asc.str >= 1.6) {
        ns.gang.ascendMember(name);
        ns.print(`Ascended ${name}`);
      }
    }

    if (warfare) {
      const engage = minWin > 0.55 && info.territory < 1;
      if (engage !== info.territoryWarfareEngaged) {
        ns.gang.setTerritoryWarfare(engage);
        ns.tprint(`Territory warfare ${engage ? "on" : "off"} (min win chance ${(minWin * 100).toFixed(1)}%)`);
      }
    }

    await ns.gang.nextUpdate();
  }
}
