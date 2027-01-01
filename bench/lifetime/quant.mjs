// Quant with one thing changed (variants.mjs), in one process.
//
//   node --expose-gc quant.mjs <bundle> disposed|standing|served:<how>
//
//   disposed   the whole graph dies and the collector is called, 300 times
//   standing   one graph that stays: what the change costs or gains there
//   served:*   a graph for every request, nobody calls the collector:
//     alone      every graph is gone before the next request
//     overlap    two requests are open at any time
//     lasting    the application has one small graph of its own
//   each with a cache that fills the old space, as a server has.
import { PerformanceObserver, constants } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
const [file, mode] = process.argv.slice(2);
const { signal, computed, effect, set, batch, dispose, readSignal, compute } = await import(pathToFileURL(file));

function grid(layers) {
  const owned = [];
  const start = [1, 2, 3, 4].map((v) => { const s = signal(v); return { s, read: () => readSignal(s) }; });
  let m = start;
  for (let i = 0; i < layers; i++) {
    const [a, b, c, d] = m;
    m = [() => b.read(), () => a.read() - c.read(), () => b.read() + d.read(), () => c.read()].map((fn) => { const node = computed(fn); owned.push(node); return { read: () => compute(node) }; });
    for (const x of m) owned.push(effect(() => void x.read()));
  }
  return { write: (k) => batch(() => start.forEach(({ s }, i) => set(s, i + k))), end: () => { for (const node of owned.reverse()) dispose(node); } };
}
const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
const out = {};
if (mode === "disposed") {
  const times = [];
  for (let r = 0; r < 300; r++) {
    const g = grid(30);
    const from = performance.now();
    g.write(r + 2);
    times.push(performance.now() - from);
    g.end();
    globalThis.gc();
  }
  out.us = median(times.slice(100)) * 1000;
} else if (mode === "standing") {
  const g = grid(30);
  const times = [];
  for (let r = 0; r < 300; r++) {
    const from = performance.now();
    for (let i = 0; i < 20; i++) g.write(r * 20 + i);
    times.push((performance.now() - from) / 20);
  }
  out.us = median(times.slice(100)) * 1000;
} else {
  let major = 0;
  new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR) major++; }).observe({ entryTypes: ["gc"] });
  const how = mode.slice(7);
  const lasting = how === "lasting" ? grid(1) : null;
  const cache = new Array(300_000).fill(null);
  const open = [];
  const times = [];
  let at = 0;
  const until = performance.now() + 6000;
  let requests = 0;
  while (performance.now() < until) {
    const from = performance.now();
    const g = grid(30);
    g.write(requests + 2);
    g.write(requests + 3);
    open.push(g);
    if (open.length > (how === "overlap" ? 1 : 0)) open.shift().end();
    times.push(performance.now() - from);
    for (let i = 0; i < 1500; i++) cache[(at = (at + 1) % cache.length)] = { key: at, text: `row ${at}`, list: [at] };
    requests++;
    if (requests % 50 === 0) await new Promise((done) => setImmediate(done));
  }
  out.us = median(times.slice(times.length >> 1)) * 1000;
  out.mean = (times.slice(times.length >> 1).reduce((a, b) => a + b, 0) / (times.length - (times.length >> 1))) * 1000;
  Object.assign(out, { requests, major, lasting: lasting !== null });
}
console.log(JSON.stringify(out));
