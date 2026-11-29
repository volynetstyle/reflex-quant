// One measurement inside a JavaScript shell (SpiderMonkey `sm`, JavaScriptCore
// `jsc`) or Node: the protocol of bench/worker.mjs without Node APIs.
// Bundled per runtime by bench/engines/build.mjs; one cell per process.
//
// Protocol (as bench/worker.mjs): the checksum of steps 1..64, then a warm-up
// of at least 300 ms and 2,000 steps, a batch calibrated to ~10 ms, a full GC
// where the shell offers one, and 21 timed batches; ns/step is their median.

const g = globalThis;

/** The best clock the shell offers, in milliseconds, and its name. */
function clock() {
  if (typeof g.performance?.now === "function") return ["performance.now", () => g.performance.now()];
  if (typeof g.preciseTime === "function") return ["preciseTime", () => g.preciseTime() * 1000];
  if (typeof g.dateNow === "function") return ["dateNow", () => g.dateNow()];
  return ["Date.now", () => Date.now()];
}

const print = typeof g.print === "function" && typeof g.process === "undefined" ? g.print : (s) => console.log(s);
const fold = (acc, value) => (Math.imul(acc, 31) + (Number(value) | 0)) | 0;

export function measure(api, suite, scenario, verify) {
  const step = scenario.setup(api);
  let checksum = 7;
  for (let i = 1; i <= 64; i++) {
    const value = step(i);
    if (!Number.isFinite(Number(value))) throw new Error(`${scenario.id}: non-finite result at step ${i}: ${value}`);
    checksum = fold(checksum, value);
  }
  const head = { suite, id: scenario.id, runtime: api.name, checksum };
  if (verify) return print(JSON.stringify(head));

  const [clockName, now] = clock();
  let sink = 0;
  let i = 65;
  for (const start = now(); now() - start < 300 || i < 2_065; ) sink = fold(sink, step(i++));
  let batch = 1;
  for (;;) {
    const t = now();
    for (let k = 0; k < batch; k++) sink = fold(sink, step(i++));
    if (now() - t > 10 || batch > 1 << 24) break;
    batch *= 2;
  }
  const collected = typeof g.gc === "function";
  if (collected) g.gc();
  const samples = [];
  for (let s = 0; s < 21; s++) {
    const t = now();
    for (let k = 0; k < batch; k++) sink = fold(sink, step(i++));
    samples.push(((now() - t) * 1e6) / batch);
  }
  samples.sort((a, b) => a - b);
  print(JSON.stringify({
    ...head, nsPerStep: samples[10], q1: samples[5], q3: samples[15], batch,
    clock: clockName, gc: collected, sink: sink & 1,
  }));
}
