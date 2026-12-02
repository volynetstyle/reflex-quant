// H7 bundles: Quant, alien-signals `next` (held attached) and its force-run
// control, each timed build plus a counting build. research/OPEN.md, H7.
//
//   node bench/h7/build.mjs
//
// alien-signals `next` is not published. Its source is downloaded at a pinned
// commit, checked by SHA-256, and patched here at anchors that must occur
// exactly once. Nothing of it is committed to this repository.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const ALIEN_COMMIT = "d5e55416566b9fcd6b7a029d1fd2b2160ee8cdff";
const ALIEN_URL = `https://raw.githubusercontent.com/stackblitz/alien-signals/${ALIEN_COMMIT}/next/index.ts`;
const ALIEN_SHA256 = "1487a833096fb64e478d2c00cf45434c249de4a536dfe9e25c4ef5f514cacaa9";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".cache/h7");
mkdirSync(out, { recursive: true });
const require = createRequire(path.join(root, "package.json"));
const esbuild = require("esbuild");

const sourceFile = path.join(out, `alien-next-${ALIEN_COMMIT.slice(0, 7)}.ts`);
if (!existsSync(sourceFile)) {
  const res = await fetch(ALIEN_URL);
  if (!res.ok) throw new Error(`${ALIEN_URL}: ${res.status}`);
  writeFileSync(sourceFile, await res.text());
}
const original = readFileSync(sourceFile, "utf8");
const sha256 = createHash("sha256").update(original).digest("hex");
assert.equal(sha256, ALIEN_SHA256, "alien-next source changed");

function patch(text, anchor, replacement) {
  const n = text.split(anchor).length - 1;
  assert.equal(n, 1, `anchor must occur once (found ${n}): ${anchor.slice(0, 60)}`);
  return text.replace(anchor, replacement);
}

// hold(c): attach a computed through one inert subscriber, as an effect would,
// without an effect: a subscriber with no flags is marked Pending by
// propagation and has no subscribers of its own, so no queue is involved.
function held(text) {
  text = patch(text, "\treturn computedOper.bind({\n\t\tvalue: undefined,", "\treturn __register({\n\t\tvalue: undefined,");
  return text + `
const __nodes = new WeakMap<Function, ComputedNode>();
function __register(node: ComputedNode): () => any {
	const fn = computedOper.bind(node);
	__nodes.set(fn, node);
	return fn;
}
export function hold(fn: () => unknown): void {
	const node = __nodes.get(fn)!;
	const sub: ReactiveNode = { flags: ReactiveFlags.None, subs: undefined, subsTail: undefined, deps: undefined, depsTail: undefined };
	link(node, sub, node.value);
}
`;
}

// Force-run: a pending (not dirty) computed runs its getter without checkDirty.
// Valid only as a control for direct-signal frontiers.
const force = (text) =>
  patch(text, "if ((deps !== undefined && checkDirty(deps, c)) || epoch !== startEpoch) {", "if (true) {");

// Force-run only for computeds registered with forceRun (phase 2): the parent
// runs without checkDirty, its children keep their real semantics.
const forceSet = (text) =>
  patch(text, "if ((deps !== undefined && checkDirty(deps, c)) || epoch !== startEpoch) {", "if (__forced.has(c) || (deps !== undefined && checkDirty(deps, c)) || epoch !== startEpoch) {") +
  `
const __forced = new WeakSet<object>();
export function forceRun(fn: () => unknown): void {
	__forced.add(__nodes.get(fn)!);
}
`;

// Counting: every dependency comparison in checkDirty and in an effect's run.
function counting(text) {
  text = patch(text, "\t\tconst dep = link.dep;\n\t\tconst flags = dep.flags;\n\n\t\tcompare: {", "\t\tconst dep = link.dep;\n\t\tconst flags = dep.flags;\n\t\t++stats.edges;\n\n\t\tcompare: {");
  return text + "\nexport const stats = { edges: 0 };\n";
}

const variants = {
  "alien-next": held(original),
  "alien-force": force(held(original)),
  "alien-next-stats": counting(held(original)),
  "alien-force-stats": counting(force(held(original))),
  "alien-force-parent": forceSet(held(original)),
  "alien-force-parent-stats": counting(forceSet(held(original))),
};

const alienAdapter = (name, stats, forced) => `
import { computed as c, effect as e, signal as s, hold as h, startBatch, endBatch${stats ? ", stats as st" : ""}${forced ? ", forceRun" : ""} } from "./alien.ts";
export const name = ${JSON.stringify(name)};
export const signal = s;
export const computed = c;
export const readSignal = (x) => x();
export const compute = (x) => x();
export const set = (x, v) => x(v);
export const hold = h;${forced ? "\nexport const force = forceRun;" : ""}
export const effect = e;
export function batch(fn) {
  startBatch();
  try {
    return fn();
  } finally {
    endBatch();
  }
}
export const counters = () => ({ edges: ${stats ? "st.edges" : "0"} });
`;

const quantAdapter = (stats) => `
import * as q from ${JSON.stringify(path.join(root, "src/index.ts"))};
${stats ? `import { stats as st } from ${JSON.stringify(path.join(root, "src/kernel.ts"))};` : ""}
export const name = "quant";
export const signal = q.signal;
export const computed = q.computed;
export const readSignal = q.readSignal;
export const compute = q.compute;
export const set = q.set;
export const hold = () => {};
export const effect = q.effect;
export const batch = q.batch;
export const counters = () => ({ edges: ${stats ? "st.checks" : "0"} });
`;

async function bundle(name, files, stats) {
  const dir = path.join(out, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text);
  await esbuild.build({
    entryPoints: [path.join(dir, "adapter.mjs")],
    bundle: true,
    format: "esm",
    platform: "neutral",
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: true,
    target: "es2022",
    define: { __STATS__: String(stats), __DEV__: "false" },
    outfile: path.join(dir, "index.mjs"),
    logLevel: "warning",
  });
  return createHash("sha256").update(readFileSync(path.join(dir, "index.mjs"))).digest("hex");
}

const manifest = { alien: { commit: ALIEN_COMMIT, url: ALIEN_URL, sha256 }, esbuild: esbuild.version, bundles: {} };
for (const [name, text] of Object.entries(variants)) {
  const stats = name.endsWith("-stats");
  manifest.bundles[name] = await bundle(name, { "alien.ts": text, "adapter.mjs": alienAdapter(name.replace(/-stats$/, ""), stats, name.startsWith("alien-force-parent")) }, false);
}
manifest.bundles.quant = await bundle("quant", { "adapter.mjs": quantAdapter(false) }, false);
manifest.bundles["quant-stats"] = await bundle("quant-stats", { "adapter.mjs": quantAdapter(true) }, true);
writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`h7 bundles in ${out}; alien-next ${ALIEN_COMMIT.slice(0, 7)} sha256 ${sha256}`);
