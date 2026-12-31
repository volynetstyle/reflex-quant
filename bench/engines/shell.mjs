// One measurement in one fresh process of any engine: Node, or the shell of
// JavaScriptCore or SpiderMonkey. Bundled by build.mjs, one module for each cell.
//
// It keeps what bench/worker.mjs throws away: the time of the setup and of the
// steps from the very first one, by doubling groups (1, 2-3, 4-7, ...), for at
// least 300 ms. Then it is the protocol of worker.mjs: a batch of about 10 ms, a
// full collection, 21 timed batches.
import { clock, median, say } from "../sample.mjs";

const g = globalThis;
const fold = (acc, value) => (Math.imul(acc, 31) + (value | 0)) | 0;
const STEPS = 512;

/** Every step's full result and the callbacks it ran, in one number. */
function verified(api, scenario) {
  const bits = new Float64Array(1);
  const words = new Int32Array(bits.buffer);
  let ran = 0;
  const counted = { ...api };
  for (const kind of ["computed", "effect"]) {
    counted[kind] = (fn, ...rest) => api[kind]((...given) => {
      ran++;
      return fn(...given);
    }, ...rest);
  }
  const step = scenario.setup(counted);
  let sum = 7;
  for (let i = 1; i <= (scenario.verifySteps ?? STEPS); i++) {
    const value = step(i);
    if (!Number.isFinite(value)) throw new Error(`${scenario.id}: no finite result at step ${i}: ${value}`);
    bits[0] = value;
    sum = fold(fold(fold(sum, words[0]), words[1]), ran);
  }
  return { sum, ran };
}

/** With `plan`, `{ groups, batch }` of another build's run, it takes exactly those steps: builds of one row then have the same past. */
export function measure(api, scenario, verify, plan = null) {
  if (verify) return say(JSON.stringify(verified(api, scenario)));

  const [clockName, now] = clock();
  const from = now();
  const step = scenario.setup(api);
  const setup = now() - from;

  let sink = 0;
  let i = 1;
  const groups = [];
  for (let size = 1, spent = 0; plan === null ? spent < 300 || (i <= 2000 && spent < 1500) : groups.length < plan.groups; size *= 2) {
    const t = now();
    for (let k = 0; k < size; k++) sink = fold(sink, step(i++));
    const ms = now() - t;
    groups.push(ms);
    spent += ms;
  }

  let batch = 1;
  for (;;) {
    const t = now();
    for (let k = 0; k < batch; k++) sink = fold(sink, step(i++));
    if (plan === null ? now() - t > 10 || batch >= 1 << 24 : batch >= plan.batch) break;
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
  say(JSON.stringify({ ns: median(samples), setup, groups, batch, clock: clockName, gc: collected, sink: sink & 1 }));
}
