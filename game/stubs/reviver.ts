// Save/load plumbing is not used by the simulator.
export function makeSerializable(): string[] {
  return [];
}
export function Reviver(_key: string, value: unknown): unknown {
  return value;
}
export function Generic_fromJSON<T>(ctor: new () => T, data: Record<string, unknown>): T {
  return Object.assign(new ctor() as object, data) as T;
}
export type IReviverValue = { ctor: string; data: unknown };
