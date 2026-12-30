// Shared measurement policy. Verification instrumentation never enters timing.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

export const PROTOCOL = "isolated-blocks-v2";
export const TIMING = { warmupMs: 300, warmupSteps: 2000, targetBatchMs: 10, batches: 21, gcBeforeSampling: true };
export const VERIFY_STEPS = 512;

export function option(args, name, fallback) {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  const value = args[at + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${name} requires a value`);
  return value;
}

export function integer(value, name, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer in [${min}, ${max}]`);
  return n;
}

export function randomOf(seed) {
  return () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

export function shuffle(values, random) {
  const list = [...values];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Each runtime occupies each position once per cycle. Reversing the next
// cycle also balances which runtime immediately precedes another.
export function roundOrder(base, round) {
  const offset = round % base.length;
  const order = [...base.slice(offset), ...base.slice(0, offset)];
  return Math.floor(round / base.length) % 2 ? order.reverse() : order;
}

export function quantile(values, p) {
  if (values.length === 0) throw new Error("cannot summarize an empty sample");
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.ceil(at)] - sorted[lo]) * (at - lo);
}

export const median = (values) => quantile(values, 0.5);

export function summarize(values) {
  if (values.some((x) => !Number.isFinite(x) || x <= 0)) throw new Error("timings must be finite and positive");
  return { median: median(values), min: Math.min(...values), max: Math.max(...values), q1: quantile(values, 0.25), q3: quantile(values, 0.75), rounds: values };
}

export function pairedRatio(candidate, reference) {
  if (candidate.length !== reference.length || candidate.length === 0) throw new Error("paired samples must have the same nonzero length");
  const ratios = candidate.map((ns, i) => ns / reference[i]);
  const summary = summarize(ratios);
  // Resample whole process rounds, never the correlated batches within one
  // process. This describes this runner's variability, not other machines.
  let ci95 = null;
  if (ratios.length >= 5) {
    const random = randomOf(0x6a09e667);
    const boot = Array.from({ length: 4000 }, () => median(ratios.map(() => ratios[Math.floor(random() * ratios.length)])));
    ci95 = [quantile(boot, 0.025), quantile(boot, 0.975)];
  }
  return { ...summary, ci95 };
}

/** What a step of an A/B series may cost a row before it counts: 3 %. */
export const LIMIT = 1.03;

/**
 * Rows without a threshold: runs that throw, again and again. No program lives
 * there, so what counts is that the cost is bounded, in time and in memory. The
 * verdict shows them with their absolute cost and does not judge them.
 */
export const DIAGNOSTIC = /^retry-/;

/**
 * The verdict on one row: candidate / baseline, one ratio for each paired round
 * (bench/README.md, "A step of an A/B series").
 *
 *   regression         more than 3 % slower in every round: the step is not accepted
 *   likely regression  in 7 or 8 rounds of 9: the row is measured again
 *   unclear            the median is off by more than 3 %, too few rounds agree
 *   slower, faster     within 3 %, but every round on the same side
 *   parity             within 3 %, and no steady side
 *
 * Gains mirror regressions, so exchanging the two builds exchanges the verdict.
 */
export function verdict(ratios) {
  if (ratios.length < 5) throw new Error("a verdict needs at least 5 paired rounds");
  const { median: middle } = summarize(ratios);
  const most = Math.ceil((ratios.length * 7) / 9);
  const over = ratios.filter((r) => r > LIMIT).length;
  const under = ratios.filter((r) => 1 / r > LIMIT).length;
  if (over === ratios.length) return "regression";
  if (under === ratios.length) return "gain";
  if (over >= most) return "likely regression";
  if (under >= most) return "likely gain";
  if (middle > LIMIT || 1 / middle > LIMIT) return "unclear";
  if (ratios.every((r) => r > 1)) return "slower";
  if (ratios.every((r) => r < 1)) return "faster";
  return "parity";
}

/**
 * Runs `task` over `items`, at most `jobs` at a time, and returns the results
 * in item order. For verification only: it is deterministic, so concurrent
 * fresh processes give the same answers. Timing never runs concurrently.
 */
export async function pool(items, jobs, task) {
  const results = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await task(items[at], at);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, lane));
  return results;
}

export const fold = (acc, value) => (Math.imul(acc, 31) + (value | 0)) | 0;

export function verifyScenario(scenario, api) {
  const steps = integer(scenario.verifySteps ?? VERIFY_STEPS, "verifySteps", VERIFY_STEPS);
  const work = { computed: 0, effect: 0 };
  const checked = { ...api };
  for (const kind of Object.keys(work)) {
    if (typeof api[kind] !== "function") continue;
    checked[kind] = (fn, ...rest) => api[kind]((...args) => {
      work[kind]++;
      return fn(...args);
    }, ...rest);
  }
  const step = scenario.setup(checked);
  const hash = createHash("sha256");
  const bytes = Buffer.allocUnsafe(24);
  let checksum = 7;
  let computed = work.computed, effect = work.effect;
  for (let i = 1; i <= steps; i++) {
    const value = step(i);
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${scenario.id}: non-finite or non-numeric result at step ${i}: ${value}`);
    // Full IEEE-754 results, including fractions and signed zero. Count
    // callback executions as well: a constant sum cannot hide skipped work.
    bytes.writeDoubleLE(value, 0);
    bytes.writeDoubleLE(work.computed - computed, 8);
    bytes.writeDoubleLE(work.effect - effect, 16);
    hash.update(bytes);
    computed = work.computed;
    effect = work.effect;
    // Kept only for historical adapter A/B tooling. New comparisons use digest.
    if (i <= 64) checksum = fold(checksum, value);
  }
  return { checksum, verification: { steps, digest: hash.digest("hex"), work } };
}

export function verificationKey(result) {
  const v = result.verification;
  if (!v || !Number.isSafeInteger(v.steps) || v.steps < VERIFY_STEPS || !/^[a-f0-9]{64}$/.test(v.digest)) throw new Error("worker did not return a valid verification trace");
  return `${v.steps}:${v.digest}`;
}

export function assertEquivalent(id, results) {
  const entries = Object.entries(results);
  if (new Set(entries.map(([, result]) => verificationKey(result))).size !== 1) {
    throw new Error(`${id}: verification mismatch (result or callback work): ${entries.map(([name, r]) => `${name}=${verificationKey(r)}`).join(" ")}`);
  }
}

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function verifyBundles(directory, manifest, runtimes) {
  for (const name of runtimes) {
    const files = manifest[name]?.files;
    if (!files || Object.keys(files).length === 0) throw new Error(`${name}: missing bundle hashes; run node bench/build.mjs`);
    for (const [file, expected] of Object.entries(files)) {
      if (sha256(readFileSync(path.join(directory, name, file))) !== expected) throw new Error(`${name}/${file}: bundle hash mismatch; rebuild before comparing`);
    }
  }
}
