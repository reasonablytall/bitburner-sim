// Bundles a player's script (JS or TS) and its imports into one CommonJS blob with esbuild,
// resolving imports the way the game does, so it can run inside a node:vm context.
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface LoadedScript {
  code: string;
  entry: string;
  root: string;
  files: string[];
  hash: string;
}

const EXTS = ["", ".js", ".ts", ".jsx", ".tsx", ".mjs"];

function tryFile(p: string): string | null {
  for (const ext of EXTS) {
    const f = p + ext;
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  return null;
}

export async function loadScript(entryPath: string, rootDir?: string): Promise<LoadedScript> {
  const entry = path.resolve(entryPath);
  if (!fs.existsSync(entry)) throw new Error(`Script not found: ${entryPath}`);
  const root = path.resolve(rootDir ?? path.dirname(entry));
  const files = new Set<string>();

  const plugin: esbuild.Plugin = {
    name: "bitburner-imports",
    setup(build) {
      // Type-only / game-provided modules.
      build.onResolve({ filter: /^@ns$|^NetscriptDefinitions/ }, () => ({ path: "ns", namespace: "empty" }));
      build.onResolve({ filter: /^(react|react-dom)$/ }, (a) => ({ path: a.path, namespace: "global-react" }));
      build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "export {}", loader: "js" }));
      build.onLoad({ filter: /.*/, namespace: "global-react" }, (a) => ({
        contents: `module.exports = globalThis.${a.path === "react" ? "React" : "ReactDOM"};`,
        loader: "js",
      }));
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return { path: entry };
        let base: string;
        if (args.path.startsWith("./") || args.path.startsWith("../")) {
          base = path.resolve(path.dirname(args.importer), args.path);
        } else {
          // The game treats "/lib/x.js" and "lib/x.js" as relative to the home root.
          base = path.join(root, args.path.replace(/^\/+/, ""));
        }
        const found = tryFile(base) ?? tryFile(base.replace(/\.js$/, ""));
        if (!found) return { errors: [{ text: `Cannot resolve import "${args.path}" (looked in ${base})` }] };
        return { path: found };
      });
      build.onLoad({ filter: /.*/ }, (args) => {
        files.add(args.path);
        return undefined;
      });
    },
  };

  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "neutral",
    target: "es2022",
    plugins: [plugin],
    sourcemap: "inline",
    sourcesContent: false,
    logLevel: "silent",
    jsx: "transform",
  });
  const code = result.outputFiles[0].text;
  const hash = crypto.createHash("sha256");
  for (const f of [...files].sort()) hash.update(fs.readFileSync(f));
  return {
    code,
    entry,
    root,
    files: [...files].map((f) => path.relative(root, f)),
    hash: hash.digest("hex").slice(0, 7),
  };
}
