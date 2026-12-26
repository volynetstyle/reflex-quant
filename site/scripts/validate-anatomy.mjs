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
import { describes } from "./kernel.mjs";
import { fan } from "../src/scripts/cause.ts";
import { alienPass } from "../src/scripts/reorder.ts";
import { alienBoard, climb, quantBoard, rebuilt } from "../src/scripts/standings.ts";
import { listenerCart, quantCart, unit } from "../src/scripts/flicker-model.ts";
import { alienLib, form, quantLib } from "../src/scripts/typo-model.ts";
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
for (const size of describes(Q, "certificate lab") ? [2, 3, 8, 64, 256] : []) {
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
for (const file of ["tracking-lab.ts", "xray.ts", "cause-lab.ts", "booth.ts", "chat.ts", "standings-lab.ts"]) assert.match(readFileSync(path.join(scripts, file), "utf8"), /from "reflex-quant\/inspect"/, file);
console.log(`${demands} validations match the kernel's counter (at most ${most} checks for one cause of 256); x-ray and labs run on the shipped build`);

// The leaderboard of the tracking page: both libraries agree, Quant rebuilds nothing, and
// alien-signals rebuilds what the model of the reorder stand says.
const alien = await import(pathToFileURL(path.join(site, "node_modules/alien-signals/esm/index.mjs")).href);
const start = Array.from({ length: 10 }, (_, i) => 900 - i * 10);
const qb = quantBoard(dev, start), ab = alienBoard(alien, start);
qb.total(); ab.total();
let seed = 5, order = start.map((_, i) => i), list = ["order", ...order.map(String)], relinked = 0;
const int = (n) => (seed = (seed * 16807) % 2147483647) % n;
for (let k = 0; k < 2000; k++) {
  const next = k % 10 ? climb(order, int(10), int(10)) : [...order].sort(() => int(3) - 1);
  const who = int(10), pts = int(1000), count = (b) => rebuilt(b, () => b.play(who, pts, next)).filter(Boolean).length;
  assert.equal(count(qb), 0, `quant rebuilt an edge for ${next}`);
  const model = alienPass(list, ["order", ...next.map(String)]);
  const n = count(ab);
  assert.equal(n, model.created, `alien-signals, ${order} -> ${next}`);
  assert.equal(qb.total(), ab.total());
  list = model.list; order = next; relinked += n;
}
console.log(`2000 leaderboard changes: quant rebuilt 0 connections, alien-signals ${relinked}; same results`);

// The flickering cart: both carts end on the right total, only the listeners show wrong ones.
const hand = listenerCart(3), cart = quantCart(dev, 3);
const wrong = { hand: 0, quant: 0 };
for (let k = 0; k < 2000; k++) {
  const n = 1 + int(6);
  for (const [name, c] of [["hand", hand], ["quant", cart]]) {
    const from = c.painted.length;
    c.set(n);
    wrong[name] += c.painted.slice(from).filter((v) => v !== n * unit(n)).length;
    assert.equal(c.painted.at(-1), n * unit(n), `${name} must settle on the right total`);
  }
}
assert.equal(wrong.quant, 0);
assert.ok(wrong.hand > 0);

// The typo: quant comes back after every fix. alien-signals 3.2.1 does not; if a new version does,
// this fails and the page's text has to change.
const typed = ["4", "4x", "46", "x", "47", "48"];
const q1 = form(quantLib(dev), "45"), a1 = form(alienLib(alien), "45");
for (const t of typed) { q1.type(t); a1.type(t); if (!Number.isNaN(Number(t))) assert.equal(q1.shown(), `€${t * 3}`); }
assert.equal(a1.shown(), "€12", "alien-signals recovered after an error: update the typo example");
console.log(`cart: ${wrong.hand} wrong totals shown by listeners, 0 by quant; typo: quant recovers, alien-signals stays on ${a1.shown()}`);
