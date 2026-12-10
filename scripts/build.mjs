// Build the CLI and the simulation worker into dist/. The game bundle stays a separate file.
// With --watch, rebuild whenever a source file changes.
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
      watchFiles: [args.path],
    }));
  },
};
const watch = process.argv.includes("--watch");
const report = {
  name: "report",
  setup(build) {
    build.onEnd((r) => {
      if (r.errors.length) return;
      const time = watch ? `[${new Date().toLocaleTimeString()}] ` : "";
      console.log(`${time}Built dist/cli.js and dist/worker.js`);
    });
  },
};
const ctx = await esbuild.context({
  entryPoints: [path.join(root, "src/cli.ts"), path.join(root, "src/worker.ts")],
  outdir: path.join(root, "dist"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: ["esbuild"],
  plugins: [gameExternal, textImports, report],
  sourcemap: true,
  logLevel: "warning",
});
if (watch) {
  await ctx.watch();
  console.log("Watching src/ for changes (Ctrl-C to stop)");
} else {
  await ctx.rebuild().finally(() => ctx.dispose());
}
