import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { assertEquivalent, integer, median, option, pairedRatio, pool, randomOf, roundOrder, sha256, shuffle, summarize, verdict, verificationKey, verifyBundles, verifyScenario } from "./protocol.mjs";
import { families } from "./scaling.mjs";
import { suites } from "./suites.mjs";

const trace = (body) => verifyScenario({ id: "numeric", setup: () => body }, {});

test("verification sees fractional, signed-zero and post-64-step differences", () => {
  for (const [a, b] of [
    [() => 1.1, () => 1.9],
    [() => 0, () => -0],
    [(i) => i, (i) => i + (i > 300 ? 2 ** 32 : 0)],
  ]) {
    const left = trace(a), right = trace(b);
    assert.equal(left.checksum, right.checksum, "old integer checksum misses this difference");
    assert.notEqual(verificationKey(left), verificationKey(right));
    assert.throws(() => assertEquivalent("numeric", { quant: left, alien: right }), /verification mismatch/);
  }
});

test("constant results cannot hide skipped callback execution", () => {
  const scenario = {
    id: "constant-reorder",
    setup(api) {
      const c = api.computed(() => 3);
      return () => api.compute(c);
    },
  };
  const good = verifyScenario(scenario, { computed: (fn) => fn, compute: (fn) => fn() });
  const skipped = verifyScenario(scenario, { computed: (fn) => fn, compute: () => 3 });
  assert.equal(good.checksum, skipped.checksum);
  assert.notEqual(verificationKey(good), verificationKey(skipped));
  assert.equal(good.verification.work.computed, 512);
});

test("verification rejects non-numeric and non-finite answers", () => {
  for (const value of [NaN, Infinity, -Infinity, undefined, "3"]) assert.throws(() => trace(() => value), /result at step 1/);
  assert.throws(() => verificationKey({ checksum: 1 }), /valid verification trace/);
});

test("paired ratios preserve the round pairing rather than dividing medians", () => {
  const candidate = [10, 1, 100], reference = [1, 100, 10];
  const result = pairedRatio(candidate, reference);
  assert.equal(result.median, 10);
  assert.equal(median(candidate) / median(reference), 1);
  assert.deepEqual(result.rounds, [10, 0.01, 10]);
  assert.equal(result.ci95, null, "few rounds cannot support the reported interval");
  assert.throws(() => pairedRatio([1], []), /same nonzero length/);
});

test("round bootstrap is reproducible and a constant ratio has a constant interval", () => {
  assert.deepEqual(pairedRatio([2, 4, 6, 8, 10], [1, 2, 3, 4, 5]).ci95, [2, 2]);
  const candidate = [1, 2, 7, 4, 12, 9, 3, 5, 6], reference = candidate.map(() => 2);
  assert.deepEqual(pairedRatio(candidate, reference), pairedRatio(candidate, reference));
  for (const values of [[], [NaN], [Infinity], [0], [-1]]) assert.throws(() => summarize(values));
});

test("the verdict on a row follows the rounds, not its middle alone", () => {
  const rounds = (over, rest, by = 1.1) => [...Array(over).fill(by), ...Array(9 - over).fill(rest)];
  assert.equal(verdict(rounds(9, 1)), "regression");
  assert.equal(verdict(rounds(8, 0.9)), "likely regression", "one noisy round cannot clear a row");
  assert.equal(verdict(rounds(7, 1)), "likely regression");
  assert.equal(verdict(rounds(6, 1)), "unclear");
  assert.equal(verdict(rounds(4, 1)), "parity");
  assert.equal(verdict(rounds(9, 1, 1.02)), "slower", "small, but steady");
  assert.equal(verdict(rounds(8, 0.99, 1.02)), "parity");
  assert.equal(verdict(rounds(9, 1, 1.03)), "slower", "more than 3 %, not 3 %");
  assert.equal(verdict(Array(18).fill(1.1).fill(1, 14)), "likely regression", "14 of 18 are 7 of 9");
  assert.equal(verdict(Array(18).fill(1.1).fill(1, 13)), "unclear");
  assert.throws(() => verdict([1, 1, 1, 1]), /at least 5/);
});

test("exchanging the builds mirrors the verdict", () => {
  const mirror = { regression: "gain", "likely regression": "likely gain", unclear: "unclear", slower: "faster", parity: "parity" };
  for (const [name, other] of Object.entries(mirror)) mirror[other] = name;
  const random = randomOf(7);
  const seen = new Set();
  for (let i = 0; i < 4000; i++) {
    const middle = 0.92 + random() * 0.16, spread = random() * 0.08;
    const ratios = Array.from({ length: 9 }, () => middle + (random() - 0.5) * spread);
    const name = verdict(ratios);
    seen.add(name);
    assert.equal(verdict(ratios.map((r) => 1 / r)), mirror[name], ratios.join(" "));
  }
  assert.deepEqual([...seen].sort(), Object.keys(mirror).sort(), "every verdict was reached");
});

test("each runtime occupies every position equally over a balanced cycle", () => {
  for (const base of [["quant", "reflex", "alien"], ["a", "b", "c", "d"]]) {
    const counts = Object.fromEntries(base.map((name) => [name, base.map(() => 0)]));
    for (let round = 0; round < base.length * 2; round++) {
      const order = roundOrder(base, round);
      assert.deepEqual([...order].sort(), [...base].sort());
      order.forEach((name, position) => counts[name][position]++);
    }
    for (const positions of Object.values(counts)) assert.deepEqual(positions, base.map(() => 2));
  }
  assert.deepEqual(shuffle([1, 2, 3, 4], randomOf(42)), shuffle([1, 2, 3, 4], randomOf(42)));
});

test("invalid CLI values cannot silently produce empty benchmark results", () => {
  for (const value of [0, -1, 1.5, NaN, Infinity, "oops"]) assert.throws(() => integer(value, "--rounds"), /--rounds/);
  assert.throws(() => option(["--rounds"], "--rounds", 9), /requires a value/);
  assert.throws(() => option(["--rounds", "--verify-only"], "--rounds", 9), /requires a value/);
});

test("CI matrices cover every public workload exactly once", () => {
  const workflow = readFileSync(path.resolve(import.meta.dirname, "../.github/workflows/benchmark.yml"), "utf8").replaceAll("\r\n", "\n");
  const scaling = workflow.match(/        family:\n((?:          - [\w-]+\n)+)/);
  assert.ok(scaling, "expected an explicit scaling family matrix");
  const matrix = [...scaling[1].matchAll(/- ([\w-]+)/g)].map((m) => m[1]);
  assert.deepEqual(matrix.sort(), Object.keys(families).sort(), "all scaling families must be timed in CI");
  const mechanisms = workflow.match(/mechanism: \[([^\]]+)\]/)[1].split(",").map((s) => s.trim());
  const shards = [...workflow.matchAll(/\{ name: [\w-]+, only: ("[^"]+") \}/g)].map((m) => new RegExp(JSON.parse(m[1])));
  for (const scenario of suites.mechanisms) assert.equal(mechanisms.filter((m) => scenario.id.startsWith(m + ".")).length, 1, scenario.id);
  for (const scenario of suites.scenarios) assert.equal(shards.filter((re) => re.test(scenario.id)).length, 1, scenario.id);
});

test("the verification pool keeps item order and bounds concurrency", async () => {
  let running = 0, peak = 0;
  const results = await pool([5, 1, 4, 2, 3], 2, async (x) => {
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, x));
    running--;
    return x * 10;
  });
  assert.deepEqual(results, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
  await assert.rejects(pool([1], 4, async () => { throw new Error("worker failed"); }), /worker failed/);
});

test("the preflight verifies every suite, and no suite repeats an id", () => {
  const script = readFileSync(path.resolve(import.meta.dirname, "../scripts/check-bench.mjs"), "utf8");
  const smoke = script.match(/const smoke = \{([^}]+)\}/);
  assert.ok(smoke, "expected the preflight's suite table");
  const verified = [...smoke[1].matchAll(/^\s*([\w-]+):/gm)].map((m) => m[1]);
  // cost is verified probe by probe (cost/run.mjs); alien-rs in its own workflow.
  assert.deepEqual(verified.sort(), Object.keys(suites).filter((s) => s !== "cost" && s !== "alien-rs").sort());
  for (const [name, list] of Object.entries(suites)) assert.equal(new Set(list.map((s) => s.id)).size, list.length, name);
});

function fixture(t) {
  const fixtures = path.resolve(import.meta.dirname, "../.cache/protocol-tests");
  mkdirSync(fixtures, { recursive: true });
  const dir = mkdtempSync(path.join(fixtures, "run-"));
  t.after(() => {
    // Recursive removal is restricted to this test's verified workspace path.
    assert.ok(dir.startsWith(fixtures + path.sep));
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(path.join(dir, "bench"));
  for (const file of ["run.mjs", "protocol.mjs", "sample.mjs"]) copyFileSync(path.join(import.meta.dirname, file), path.join(dir, "bench", file));
  writeFileSync(path.join(dir, "bench/suites.mjs"), 'export const suiteOf = () => ({ name: "fixture", scenarios: [{ id: "one", group: "fixture", note: "test" }] });');
  writeFileSync(path.join(dir, "bench/worker.mjs"), `
    import { appendFileSync } from "node:fs";
    import path from "node:path";
    const name = path.basename(process.argv[2]);
    if (process.argv.includes("--verify")) {
      const mismatch = process.env.BENCH_TEST_CASE === "mismatch" && name === "alien";
      console.log(JSON.stringify({ checksum: 1, verification: { steps: 512, digest: (mismatch ? "b" : "a").repeat(64) } }));
    } else {
      appendFileSync(path.resolve(import.meta.dirname, "../timed"), name + "\\n");
      const ns = process.env.BENCH_TEST_CASE === "invalid-timing" ? 0 : { quant: 2, reflex: 4, alien: 1, "quant-main": 1 }[name];
      console.log(JSON.stringify({ checksum: 1, nsPerStep: ns, samples: [ns], batch: 1 }));
    }
  `);
  const manifest = { quant: { version: "test", commit: "test" }, reflex: { commit: "baseline" }, alien: { version: "test" } };
  for (const name of ["quant", "reflex", "alien"]) {
    mkdirSync(path.join(dir, ".cache/bench", name), { recursive: true });
    writeFileSync(path.join(dir, ".cache/bench", name, "index.mjs"), name);
    manifest[name].files = { "index.mjs": sha256(name) };
  }
  writeFileSync(path.join(dir, ".cache/bench/manifest.json"), JSON.stringify(manifest));
  const run = (mode, ...args) => spawnSync(process.execPath, [path.join(dir, "bench/run.mjs"), ...args], {
    cwd: dir, encoding: "utf8", env: { ...process.env, BENCH_TEST_CASE: mode }, timeout: 30_000,
  });
  return { dir, manifest, run };
}

test("runner aborts on a mismatch before timing or writing a report", (t) => {
  const { dir, run } = fixture(t);
  const result = run("mismatch", "--rounds", "1");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /verification mismatch/);
  assert.equal(existsSync(path.join(dir, "timed")), false);
  assert.equal(existsSync(path.join(dir, ".cache/bench/results.json")), false);
});

test("bundle mutation is rejected before executing any worker", (t) => {
  const { dir, manifest, run } = fixture(t);
  verifyBundles(path.join(dir, ".cache/bench"), manifest, ["quant", "reflex", "alien"]);
  writeFileSync(path.join(dir, ".cache/bench/alien/index.mjs"), "changed");
  const result = run("valid", "--verify-only");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /bundle hash mismatch/);
  assert.equal(existsSync(path.join(dir, "timed")), false);
});

test("runner saves raw samples, the execution schedule and paired results", (t) => {
  const { dir, run } = fixture(t);
  const result = run("valid", "--rounds", "3", "--out", "nested/results.json");
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(readFileSync(path.join(dir, "nested/results.json"), "utf8"));
  assert.equal(output.env.protocol, "isolated-blocks-v2");
  assert.equal(output.schedule.length, 3);
  assert.deepEqual(output.rows[0].quant.rounds, [2, 2, 2]);
  assert.equal(output.rows[0].quant.samples.length, 3);
  assert.equal(output.rows[0].comparisons.reflex.median, 0.5);
  assert.equal(output.rows[0].comparisons.alien.median, 2);
  assert.ok(existsSync(path.join(dir, "nested/results.md")));
});

test("a step of an A/B series times two builds, verifies all, and is judged by its rounds", (t) => {
  const { dir, manifest, run } = fixture(t);
  assert.match(run("valid", "--pair", "--rounds", "9").stderr, /--pair needs bundles built with --main/);
  mkdirSync(path.join(dir, ".cache/bench/quant-main"), { recursive: true });
  writeFileSync(path.join(dir, ".cache/bench/quant-main/index.mjs"), "quant-main");
  manifest["quant-main"] = { commit: "base", version: "test", files: { "index.mjs": sha256("quant-main") } };
  writeFileSync(path.join(dir, ".cache/bench/manifest.json"), JSON.stringify(manifest));
  const broken = run("mismatch", "--pair", "--rounds", "9");
  assert.match(broken.stderr, /verification mismatch/, "a runtime that is not timed is verified");
  const result = run("valid", "--pair", "--rounds", "9", "--out", "pair.json");
  assert.equal(result.status, 0, result.stderr);
  const timed = readFileSync(path.join(dir, "timed"), "utf8").trim().split("\n");
  assert.deepEqual([...new Set(timed)].sort(), ["quant", "quant-main"]);
  // Next to each other, and each of them first in turn.
  assert.deepEqual(timed.slice(0, 4), ["quant", "quant-main", "quant-main", "quant"]);
  const judged = spawnSync(process.execPath, [path.join(import.meta.dirname, "tools/verdict.mjs"), path.join(dir, "pair.json"), "--out", path.join(dir, "verdict.md")], { encoding: "utf8", timeout: 10_000 });
  assert.equal(judged.status, 0, judged.stderr);
  assert.match(judged.stdout, /\*\*Not accepted:\*\* 1 rows/);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, "verdict.json"), "utf8")).rows[0].ratios, Array(9).fill(2));

  // A row of repeated failures is shown with its cost, and never judged.
  const pair = JSON.parse(readFileSync(path.join(dir, "pair.json"), "utf8"));
  const verdictOf = (rows) => {
    writeFileSync(path.join(dir, "rows.json"), JSON.stringify({ ...pair, rows }));
    const run = spawnSync(process.execPath, [path.join(import.meta.dirname, "tools/verdict.mjs"), path.join(dir, "rows.json")], { encoding: "utf8", timeout: 10_000 });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  const retry = { ...pair.rows[0], id: "retry-new@16" };
  const both = verdictOf([pair.rows[0], retry]);
  assert.match(both, /\*\*Not accepted:\*\* 1 rows/);
  assert.match(both, /\*\*Diagnostic rows\*\*[^]*\| retry-new@16 \|.* 2\.000 .* ns \|.* ns \|/);
  const alone = verdictOf([retry]);
  assert.match(alone, /\*\*No row to judge\.\*\*/);
  assert.doesNotMatch(alone, /Not accepted|Measure again|regression/);
});

test("a suite without a selected row is an error unless that is allowed", (t) => {
  const { run } = fixture(t);
  assert.match(run("valid", "--only", "^none$").stderr, /no workloads selected/);
  assert.equal(run("valid", "--only", "^none$", "--allow-empty").status, 0);
});

test("zero timing is a failure, not an infinite speedup", (t) => {
  const { dir, run } = fixture(t);
  const result = run("invalid-timing", "--rounds", "1");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /invalid timing/);
  assert.equal(existsSync(path.join(dir, ".cache/bench/results.json")), false);
});

function scalingInput(family, cpu = "runner-a") {
  return {
    env: { suite: "scaling", node: "test", v8: "test", protocol: "isolated-blocks-v2", rounds: 9, cpu, cores: 2, os: "test", manifest: {}, invalid: [] },
    rows: [16, 64].map((n) => ({ id: `${family}@${n}`, quant: { median: n }, reflex: { median: 2 * n }, alien: { median: 3 * n } })),
  };
}

function scaling(t, inputs, ...args) {
  const { dir } = fixture(t);
  const files = inputs.map((input, i) => {
    const file = path.join(dir, `scaling-${i}.json`);
    writeFileSync(file, JSON.stringify(input));
    return file;
  });
  return spawnSync(process.execPath, [path.join(import.meta.dirname, "scaling-report.mjs"), ...files, ...args], { encoding: "utf8", timeout: 10_000 });
}

test("scaling merge preserves separate runner provenance for separate families", (t) => {
  const result = scaling(t, [scalingInput("shuffle", "runner-a"), scalingInput("reverse", "runner-b")]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /runner-a/);
  assert.match(result.stdout, /runner-b/);
  assert.match(result.stdout, /shuffle.*1\.00.*1\.00.*1\.00/);
});

test("scaling cannot fit one family across runners or duplicate sizes", (t) => {
  const split = scaling(t, [scalingInput("shuffle"), scalingInput("shuffle", "runner-b")]);
  assert.notEqual(split.status, 0);
  assert.match(split.stderr, /different runners\/files/);
  const duplicate = scalingInput("shuffle");
  duplicate.rows.push(duplicate.rows[0]);
  const result = scaling(t, [duplicate]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /duplicate size/);
});

test("scaling rejects failed verification, incompatible protocols and incomplete CI shards", (t) => {
  const failed = scalingInput("shuffle");
  failed.env.invalid = ["mismatch"];
  assert.match(scaling(t, [failed]).stderr, /failed verification/);
  const different = scalingInput("reverse");
  different.env.protocol = "historical";
  assert.match(scaling(t, [scalingInput("shuffle"), different]).stderr, /incompatible/);
  assert.match(scaling(t, [scalingInput("shuffle")], "--require-complete").stderr, /incomplete scaling shard/);
});
