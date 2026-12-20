// T3: trace example apps of the Reflex monorepo and report, per interaction,
// the shape Quant would meet: d_n and k_n at demanded computeds, cone size,
// and the validation loads with and without the causal certificate.
//
//   node research/app-traces/run.mjs --app mini-app|task-board [--n <rows>] [--out <file.json>]
//
// One app and one data size per process, so the census holds one mount.
//
// Apps: mini-app (reflex + reflex-dom + reflex-store selectors, in jsdom),
// task-board (reflex-store). build-dashboard has no reactive graph (it
// re-renders plain mutable state every 100 ms), so it is not traced.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { bundle, monorepo } from "./build.mjs";
import { createTracer } from "./tracer.mjs";

const here = import.meta.dirname;
const out = path.resolve(here, "../../.cache/app-traces");
mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const which = arg("--app", "mini-app");
const n = Number(arg("--n", "0"));
const pkg = (p) => path.join(monorepo, "packages", p);

const tracer = createTracer();
globalThis.__topo = tracer.hooks;

// ---------------------------------------------------------------- jsdom
const { JSDOM } = createRequire(path.join(monorepo, "package.json"))("jsdom");
const dom = new JSDOM('<!doctype html><div id="app"></div>', { pretendToBeVisual: true });
for (const k of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "Text", "Comment", "DocumentFragment", "Event", "MouseEvent", "InputEvent", "HTMLInputElement", "SVGElement", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "CustomEvent"]) {
  if (!(k in globalThis) || k === "window" || k === "document") {
    try { globalThis[k] = k === "window" ? dom.window : dom.window[k]; } catch { /* read-only global */ }
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

async function app(name, entry, aliases, nodePaths, compileStore = false) {
  const file = await bundle(path.join(here, "entries", entry), path.join(out, `${name}.mjs`), { aliases, nodePaths, compileStore });
  return import(pathToFileURL(file).href);
}

// Mount, then forget mount-time state: only interactions are measured.
function measured() {
  tracer.close();
  tracer.windows.length = 0;
  tracer.reset();
}

// -------------------------------------------------------------- mini-app
if (which === "mini-app") {
  const mini = pkg("reflex/examples/mini-app");
  const m = await app("mini-app", "mini-app.tsx", [{ find: "MINI", replacement: path.join(mini, "src") }], [path.join(mini, "node_modules")]);
  const { model, ids } = m.mount(n);
  // One window per interaction: the action, then the flush the demo's
  // "flush" control performs (effects are queued until it, by design).
  const act = async (label, fn) => {
    tracer.open(label);
    await fn();
    model.flushScheduler();
    tracer.close();
  };
  await wait(50);
  measured();

  for (const id of ids.slice(0, 6)) await act("select row", () => model.selectTask(id));
  for (const mode of ["focus", "done", "all"]) await act("filter", () => model.setFilterMode(mode));
  for (const q of ["s", "sy", "syn", "sync", "syn", ""]) await act("search keystroke", () => model.setSearchQuery(q));
  for (const v of ["N", "Ne", "New", "New t", "New title"]) await act("editor keystroke", () => model.setEditorValue(v));
  for (let i = 0; i < 4; i++) await act("cycle status", () => model.cycleSelectedStatus());
  await act("batch scenario", () => model.runBatchScenario());
  for (let i = 0; i < 3; i++) await act("heartbeat ping", () => model.pingOwnership());
  await act("insight refetch", () => model.requestInsightRefresh());
  await wait(1300); // resources resolve: background windows
  tracer.close();
  await act("save title", () => model.saveSelectedTitle());
  await wait(300);
  tracer.close();
  results.push({ app: "mini-app", rows: ids.length, windows: tracer.windows.slice(), pending: tracer.pending() });
  model.destroy();
}

// ------------------------------------------------------------ task-board
if (which === "task-board") {
  const tb = pkg("reflex-store/examples/task-board");
  const m = await app("task-board", "task-board.ts", [{ find: "TASKBOARD", replacement: path.join(tb, "src") }], [path.join(pkg("reflex-store"), "node_modules"), path.join(monorepo, "node_modules")], true);
  const { actions, ids, stop } = m.mount(n);
  measured();
  const act = (label, fn) => {
    tracer.open(label);
    fn();
    actions.flush();
    tracer.close();
  };
  for (const id of ids.slice(0, 6)) act("select", () => actions.select(id));
  for (const q of ["d", "de", "des", ""]) act("search keystroke", () => actions.setFilter("all", q));
  for (const s of ["active", "done", "all"]) act("filter", () => actions.setFilter(s));
  for (const id of ids.slice(0, 4)) act("move", () => actions.move(id, "done"));
  results.push({ app: "task-board", rows: ids.length, windows: tracer.windows.slice(), pending: tracer.pending() });
  stop();
}

const census = tracer.census();
const file = arg("--out", path.join(out, `${which}-${n}.json`));
writeFileSync(file, JSON.stringify({ results, census }, null, 1));
console.log(`wrote ${file}: ${results.map((r) => `${r.app}@${r.rows}: ${r.windows.length} windows`).join(", ")}`);
process.exit(0);
