// Stand-in for the game's Factions registry: only reputation and favor are tracked.
export interface FactionLike {
  name: string;
  playerReputation: number;
  favor: number;
}
export const Factions: Record<string, FactionLike> = {};

export function resetFactions(names: readonly string[]): void {
  for (const k of Object.keys(Factions)) delete Factions[k];
  for (const name of names) Factions[name] = { name, playerReputation: 0, favor: 0 };
}
