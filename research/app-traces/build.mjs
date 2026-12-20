// Bundle an example app of the Reflex monorepo from source, in development
// mode, with reflex-runtime's dev hooks forwarded to `globalThis.__topo`.
// The monorepo is not modified: the hooks are added to the bundle only.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const here = import.meta.dirname;
const quant = path.resolve(here, "../..");
export const monorepo = path.resolve(process.env.REFLEX_ROOT ?? path.join(quant, "../../../../.."));
const esbuild = createRequire(path.join(quant, "package.json"))("esbuild");

const { sourceAliases } = await import(pathToFileURL(path.join(monorepo, "tooling/configs/source-aliases.ts")).href);
const { runtimeFlags } = await import(pathToFileURL(path.join(monorepo, "tooling/configs/runtime-flags.ts")).href);

// Vite alias semantics: a string matches exactly or as a `find/` prefix.
function aliasPlugin(list) {
  return {
    name: "source-aliases",
    setup(b) {
      b.onResolve({ filter: /^[^./]/ }, async (a) => {
        for (const { find, replacement } of list) {
          let target = null;
          if (typeof find === "string") {
            if (a.path === find) target = replacement;
            else if (a.path.startsWith(find + "/")) target = replacement + a.path.slice(find.length);
          } else if (find.test(a.path)) target = a.path.replace(find, replacement);
          if (target === null) continue;
          const r = await b.resolve(target, { kind: a.kind, resolveDir: a.resolveDir });
          if (r.errors.length === 0) return { path: r.path };
          // A directory alias: try its index.
          const r2 = await b.resolve(path.join(target, "index.ts"), { kind: a.kind, resolveDir: a.resolveDir });
          if (r2.errors.length === 0) return { path: r2.path };
        }
        return undefined;
      });
    },
  };
}

const HOOKS = {
  devRecordWriteProducer: "write(node, changed)",
  devRecordRecompute: "recompute(node, changed)",
  devRecordReadConsumer: "read(node)",
};
const hookPlugin = {
  name: "topo-hooks",
  setup(b) {
    b.onLoad({ filter: /reflex-runtime[\\/]src[\\/]kernel[\\/]dev\.ts$/ }, (a) => {
      let t = readFileSync(a.path, "utf8");
      for (const [fn, call] of Object.entries(HOOKS)) {
        const re = new RegExp(`(export function ${fn}\\([^)]*\\)[^{]*\\{)`);
        if (!re.test(t)) throw new Error(`topo-hooks: ${fn} not found`);
        t = t.replace(re, `$1\n  globalThis.__topo?.${call};`);
      }
      return { contents: t, loader: "ts" };
    });
  },
};

// reflex-store from source, and its compile-time createStore transform (the
// Vite plugin the example uses), bundled once and applied in onLoad.
const storeSrc = path.join(monorepo, "packages/reflex-store/src");
const storeAliases = [
  { find: /^@volynets\/reflex-store\/selectors$/, replacement: path.join(storeSrc, "selectors/index.ts") },
  { find: /^@volynets\/reflex-store\/runtime$/, replacement: path.join(storeSrc, "runtime.ts") },
  { find: /^@volynets\/reflex-store\/runtime\/internal$/, replacement: path.join(storeSrc, "runtime/internal.ts") },
  { find: /^@volynets\/reflex-store$/, replacement: path.join(storeSrc, "index.ts") },
];
async function storeTransform(outDir) {
  // The package's own build of the plugin: its dependencies (@swc/wasm)
  // resolve from the package. Only the transform comes from dist; the store
  // runtime the app executes is bundled from source.
  const mod = await import(pathToFileURL(path.join(storeSrc, "../dist/vite.js")).href);
  const plugin = (mod.default ?? mod.reflexStoreVitePlugin)();
  return {
    name: "reflex-store-compile",
    setup(b) {
      b.onLoad({ filter: /examples[\\/]task-board[\\/]src[\\/].*\.ts$/ }, (a) => {
        const code = readFileSync(a.path, "utf8");
        const ctx = { warn: (w) => console.warn(w), error: (e) => { throw new Error(e); } };
        const r = plugin.transform.call(ctx, code, a.path.replaceAll("\\", "/"));
        return { contents: r === null ? code : r.code, loader: "ts" };
      });
    },
  };
}

export async function bundle(entry, outfile, { jsxImportSource = "@volynets/reflex-dom", aliases = [], nodePaths = [], compileStore = false } = {}) {
  const flags = runtimeFlags("development");
  const extra = compileStore ? [await storeTransform(path.dirname(outfile))] : [];
  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2022",
    conditions: ["source"],
    jsx: "automatic",
    jsxImportSource,
    loader: { ".css": "empty" },
    define: Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, String(v)])),
    nodePaths,
    plugins: [aliasPlugin([...aliases, ...storeAliases, ...sourceAliases("application"), ...sourceAliases("store")]), hookPlugin, ...extra],
    logLevel: "warning",
  });
  return outfile;
}
