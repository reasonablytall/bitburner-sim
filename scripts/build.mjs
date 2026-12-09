// Build the CLI and the simulation worker into dist/. The game bundle stays a separate file.
import * as esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gameExternal = {
  name: "game-external",
  setup(build) {
    build.onResolve({ filter: /game\/generated\/game\.js$/ }, () => ({ path: "../game/generated/game.js", external: true }));
  },
};
await esbuild.build({
  entryPoints: [path.join(root, "src/cli.ts"), path.join(root, "src/worker.ts")],
  outdir: path.join(root, "dist"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: ["esbuild"],
  plugins: [gameExternal],
  sourcemap: true,
  logLevel: "warning",
});
console.log("Built dist/cli.js and dist/worker.js");
