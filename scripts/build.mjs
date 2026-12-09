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
const textImports = {
  name: "text-imports",
  setup(build) {
    build.onResolve({ filter: /\?text$/ }, (args) => ({
      path: path.resolve(args.resolveDir, args.path.replace(/\?text$/, "")),
      namespace: "text",
    }));
    build.onLoad({ filter: /.*/, namespace: "text" }, async (args) => ({
      contents: (await import("node:fs")).readFileSync(args.path, "utf8"),
      loader: "text",
    }));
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
  plugins: [gameExternal, textImports],
  sourcemap: true,
  logLevel: "warning",
});
console.log("Built dist/cli.js and dist/worker.js");
