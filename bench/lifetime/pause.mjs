// Requests, then a time without a graph, then requests again; nobody calls the collector.
//
//   node pause.mjs <bundle> work:<n>|idle:<seconds>
//
//   work:n   the application does something else until V8 has collected n times
//   idle:s   the process waits; V8 collects by itself when it sees a quiet process
//
// "first" is the time of the first 300 requests after the pause, "late" the time of
// 300 requests later on. Every pause prints a line, so that --trace-deopt can be read by pause.
import { PerformanceObserver, constants } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
const [file, mode] = process.argv.slice(2);
const { signal, computed, effect, set, batch, dispose, readSignal, compute } = await import(pathToFileURL(file));
const [kind, amount] = [mode.split(":")[0], Number(mode.split(":")[1])];

let major = 0;
new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR) major++; }).observe({ entryTypes: ["gc"] });
const turn = (ms = 0) => new Promise((done) => setTimeout(done, ms));

function request(k) {
  const owned = [];
  const start = [1, 2, 3, 4].map((v) => { const s = signal(v); return { s, read: () => readSignal(s) }; });
  let m = start;
  for (let i = 0; i < 30; i++) {
    const [a, b, c, d] = m;
    m = [() => b.read(), () => a.read() - c.read(), () => b.read() + d.read(), () => c.read()].map((fn) => { const node = computed(fn); owned.push(node); return { read: () => compute(node) }; });
    for (const x of m) owned.push(effect(() => void x.read()));
  }
  for (const n of [k, k + 1]) batch(() => start.forEach(({ s }, i) => set(s, i + n)));
  for (const node of owned.reverse()) dispose(node);
}
function burst(n) {
  const from = performance.now();
  for (let i = 0; i < n; i++) request(i + 2);
  return performance.now() - from;
}
const cache = new Array(300_000).fill(null);
let at = 0;
function other(n) {
  for (let i = 0; i < n; i++) cache[(at = (at + 1) % cache.length)] = { key: at, text: `row ${at}`, list: [at] };
}
other(600_000);
burst(4000);
const first = [], late = [], seen = [];
for (let cycle = 0; cycle < (kind === "idle" ? 3 : 9); cycle++) {
  await turn();
  const before = major;
  if (kind === "idle") await turn(amount * 1000);
  else while (major - before < amount) { other(20_000); await turn(); }
  seen.push(major - before);
  console.log(`after pause ${cycle}`);
  first.push(burst(300));
  burst(2000);
  late.push(burst(300));
  console.log(`before pause ${cycle + 1}`);
}
const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
console.log(JSON.stringify({ first: median(first), late: median(late), seen }));
