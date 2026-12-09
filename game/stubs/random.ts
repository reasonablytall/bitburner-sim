// Injected into the game bundle: every Math.random() in game code is rewritten to __bbsimGameRandom().
// (The rewrite applies to this file too, so there is no Math.random fallback here.)
let source: (() => number) | null = null;
export function setGameRandom(fn: () => number): void {
  source = fn;
}
export function __bbsimGameRandom(): number {
  if (!source) throw new Error("bitburner-sim: game RNG not seeded (call setGameRandom first)");
  return source();
}
