// Stand-in for the game's global Player object. Only the fields the gang code touches.
import type { Gang } from "bbsrc:Gang/Gang";

export interface MoneyLedger {
  gangIncome: number;
  gangExpenses: number;
  otherIncome: number;
}

export const Player = {
  money: 0,
  karma: 0,
  gang: null as Gang | null,
  mults: { faction_rep: 1 } as { faction_rep: number },
  ledger: { gangIncome: 0, gangExpenses: 0, otherIncome: 0 } as MoneyLedger,
  bitNodeN: 1,
  sourceFiles: new Map<number, number>(),

  gainMoney(amount: number, source: string): void {
    this.money += amount;
    if (source === "gang") this.ledger.gangIncome += amount;
    else this.ledger.otherIncome += amount;
  },
  loseMoney(amount: number, source: string): void {
    this.money -= amount;
    if (source === "gang_expenses") this.ledger.gangExpenses += amount;
  },
  canAfford(cost: number): boolean {
    return this.money >= cost;
  },
};

export function resetPlayer(): void {
  Player.money = 0;
  Player.karma = 0;
  Player.gang = null;
  Player.mults = { faction_rep: 1 };
  Player.ledger = { gangIncome: 0, gangExpenses: 0, otherIncome: 0 };
  Player.bitNodeN = 1;
  Player.sourceFiles = new Map();
}
