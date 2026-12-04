// Checks the anatomy page's live figures.
//   1. The certificate lab's `visits` predicts exactly what the kernel's `checks` counter adds.
//   2. The x-ray's narrative (who runs, who does not) holds on the build the site ships.
//   3. Every widget that reads graph fields imports a build that still has them: the production
//      build mangles the names, and a widget bundled with it fails only in the browser.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fan } from "../src/scripts/cause.ts";
import { record } from "../src/scripts/tracking.ts";
import { SCENARIOS } from "../src/scripts/tracking-scenarios.ts";
import { trace } from "../src/scripts/xray-trace.ts";

const root = path.resolve(import.meta.dirname, "../.."), site = path.join(root, "site");
const out = path.join(root, ".cache/site-anatomy");
mkdirSync(out, { recursive: true });
const posix = (p) => p.split(path.sep).join("/");
const entry = path.join(out, "entry.mjs");
writeFileSync(entry, `export * from "${posix(path.join(root, "src/index.ts"))}";\nexport { stats } from "${posix(path.join(root, "src/instrumentation.ts"))}";\n`);
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");
await esbuild.build({
  entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", target: "es2022",
  define: { __STATS__: "true", __DEV__: "false" }, outfile: path.join(out, "quant-stats.mjs"), logLevel: "error",
});
const Q = await import(pathToFileURL(path.join(out, "quant-stats.mjs")).href);

let demands = 0, most = 0;
for (const size of [2, 3, 8, 64, 256]) {
  // The first peek of `move` reads signals; the demand on the alarm is its last call.
  let last = 0;
  const lab = fan({ ...Q, peek(x) { const b = Q.stats.checks; const v = Q.peek(x); last = Q.stats.checks - b; return v; } }, size);
  const sets = [...Array(size).keys()].map((i) => [i]);
  for (let k = 0; k < 200; k++) sets.push([...new Set([0, 1, 2].slice(0, 1 + (k % 3)).map((j) => (k * 31 + j * 17) % size))]);
  for (const ids of sets) {
    const { seen, ran } = lab.move(ids);
    assert.equal(seen.length, last, `${size} sources, changed ${ids}: predicted ${seen.length} checks, counted ${last}`);
    assert.equal(ran, 0, "no sensor crosses the limit, so the alarm must not run");
    if (ids.length === 1 && size === 256) most = Math.max(most, last);
    demands++;
  }
}
assert.ok(most <= 4, `one cause of 256 took ${most} checks`);

const dev = await import(pathToFileURL(path.join(site, "node_modules/reflex-quant/dist/index.development.js")).href);
const frames = trace(dev);
const ran = (act) => [...new Set(frames.filter((f) => f.act === act).flatMap((f) => f.running))].sort().join();
assert.equal(ran(0), "label,price,total");
assert.equal(ran(1), "label,page,pay,price,total");
assert.deepEqual(frames.at(-1).log, ["Pay €225"]);
for (const sc of SCENARIOS) assert.ok(record(dev, { lists: sc.lists, sources: sc.sources }, sc.build).frames.length > 0, sc.id);

const scripts = path.join(site, "src/scripts");
for (const file of readdirSync(scripts)) {
  const text = readFileSync(path.join(scripts, file), "utf8");
  if (/\b(firstDep|witness|firstSub)\b/.test(text.replace(/^\s*\/\/.*$/gm, ""))) assert.doesNotMatch(text, /from "reflex-quant";/, `${file} reads graph fields from the mangled build`);
}
for (const file of ["tracking-lab.ts", "xray.ts", "cause-lab.ts", "booth.ts"]) assert.match(readFileSync(path.join(scripts, file), "utf8"), /from "reflex-quant\/inspect"/, file);
console.log(`${demands} validations match the kernel's counter (at most ${most} checks for one cause of 256); x-ray and labs run on the shipped build`);
