// What a pause without objects costs, and where the time goes. Nobody calls the collector.
//
//   node recover.mjs ast|ast-kept|<Quant bundle>|<job.cjs> <collections>
//
//   ast       no library: a parser makes a tree of four classes, it is evaluated and dropped
//   ast-kept  the same, one object of every class stays alive
//
// A cycle: the application does something else until V8 has collected n times, then
// 300 requests ("first"), 2000 more, and 300 again ("late").
import { PerformanceObserver, constants } from "node:perf_hooks";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import v8 from "node:v8";
const [load, amount] = [process.argv[2], Number(process.argv[3])];
const BIN = 25;

const gcs = [];
let major = 0;
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) {
    gcs.push([e.startTime, e.duration]);
    if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR) major++;
  }
}).observe({ entryTypes: ["gc"] });
const turn = () => new Promise((done) => setTimeout(done, 0));

const request = load.endsWith(".cjs") ? createRequire(import.meta.url)(load) : load.startsWith("ast") ? parser(load === "ast-kept") : await quant(load);

function parser(keep) {
  class Num { constructor(value) { this.value = value; } eval() { return this.value; } }
  class Name { constructor(name) { this.name = name; } eval(env) { return env[this.name]; } }
  class Neg { constructor(arg) { this.arg = arg; } eval(env) { return -this.arg.eval(env); } }
  class Bin {
    constructor(op, left, right) { this.op = op; this.left = left; this.right = right; }
    eval(env) {
      const a = this.left.eval(env), b = this.right.eval(env);
      return this.op === 43 ? a + b : this.op === 45 ? a - b : a * b;
    }
  }
  const text = Array.from({ length: 60 }, (_, i) => `(a+${i}*-(b-${i + 1}))*c`).join("-");
  const env = { a: 1, b: 2, c: 3 };
  let at = 0;
  function sum() {
    let left = product();
    for (let c = text.charCodeAt(at); c === 43 || c === 45; c = text.charCodeAt(at)) { at++; left = new Bin(c, left, product()); }
    return left;
  }
  function product() {
    let left = unary();
    while (text.charCodeAt(at) === 42) { at++; left = new Bin(42, left, unary()); }
    return left;
  }
  function unary() {
    const c = text.charCodeAt(at);
    if (c === 45) { at++; return new Neg(unary()); }
    if (c === 40) { at++; const inner = sum(); at++; return inner; }
    if (c >= 97) { at++; return new Name(text[at - 1]); }
    let value = 0;
    for (let d = c; d >= 48 && d <= 57; d = text.charCodeAt(at)) { value = value * 10 + d - 48; at++; }
    return new Num(value);
  }
  if (keep) globalThis.kept = [new Num(1), new Name("a"), new Neg(new Num(1)), new Bin(43, new Num(1), new Num(1))];
  return () => {
    at = 0;
    const tree = sum();
    let out = 0;
    for (let i = 0; i < 4; i++) { env.a = i; out += tree.eval(env); }
    return out;
  };
}
async function quant(file) {
  const { signal, computed, effect, set, batch, dispose, readSignal, compute } = await import(pathToFileURL(file));
  return (k) => {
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
  };
}
function some(n) {
  for (let i = 0; i < n; i++) globalThis.last = request(i + 2);
}
function burst(n) {
  const bins = [];
  const start = performance.now();
  for (let done = 0; done < n; done += BIN) {
    const from = performance.now();
    some(BIN);
    bins.push(performance.now() - from);
  }
  return { start, ms: performance.now() - start, bins };
}
const cache = new Array(300_000).fill(null);
let slot = 0;
function other(n) {
  for (let i = 0; i < n; i++) cache[(slot = (slot + 1) % cache.length)] = { key: slot, text: `row ${slot}`, list: [slot] };
}
function memory() {
  const spaces = Object.fromEntries(v8.getHeapSpaceStatistics().map((s) => [s.space_name, s.space_used_size]));
  const code = v8.getHeapCodeStatistics();
  return { code: spaces.code_space, trusted: spaces.trusted_space ?? 0, old: spaces.old_space, machine: code.code_and_metadata_size, bytecode: code.bytecode_and_metadata_size };
}
const gcIn = ({ start, ms }) => gcs.reduce((sum, [at, d]) => sum + (at >= start && at < start + ms ? d : 0), 0);

other(600_000);
burst(4000);
const cycles = [];
for (let i = 0; i < 9; i++) {
  await turn();
  const before = memory();
  const from = major;
  while (major - from < amount) { other(20_000); await turn(); }
  const after = memory();
  console.log("window first");
  const first = burst(300);
  console.log("window end");
  const between = burst(2000).ms;
  console.log("window late");
  const late = burst(300);
  console.log("window end");
  await turn();
  await turn();
  cycles.push({ before, after, between, first: { ms: first.ms, bins: first.bins, gc: gcIn(first) }, late: { ms: late.ms, bins: late.bins, gc: gcIn(late) } });
}
console.log(JSON.stringify(cycles));
