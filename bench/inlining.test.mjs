// Code-shape guards for the validation walk and the push.
//
// `verify` runs once per demand of a pending computed, and V8 considers it for
// inlining only while its bytecode stays under --max-inlined-bytecode-size
// (460 in V8 12-13). Research variants that left dead code in `verify` crossed
// that limit and were slower on chain-cutoff and frontier-narrow; removing the
// code made them faster. That lost inlining was the cause is a hypothesis. The
// budget keeps a margin; raising it is a decision with a CI run behind it.
//
// `write` and `mark` are inlined into the caller of `set`, and V8 stops
// inlining there after --max-inlined-bytecode-size-cumulative (920 in V8
// 12-14). A version of the pair 48 bytes larger pushed `pull` out of a step
// that writes and then demands.
//
// A read out of order shares that room with the loop that reads. Where its way
// passes 920 bytes, V8 leaves a call in every read, and near the limit the
// choice differs from process to process, so a row has two speeds.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = require("esbuild");
// QUANT_SRC=<dir> measures another source tree (as in vitest.config.ts).
const src = process.env.QUANT_SRC
  ? path.resolve(process.env.QUANT_SRC)
  : path.join(root, "src");

/** Bytecode bytes `verify` may use: 40 under V8's inlining limit. */
const BUDGET = 420;
/** Bytecode bytes `write` and `mark` may use together. */
const PUSH_BUDGET = 560;
/** Bytecode bytes of all a read out of order goes through. */
const READ_BUDGET = 880;
const READS = {
  "a source moved up": ["track", "miss", "skip", "accept", "born", "moveDep"],
  "a source skipped twice": [
    "track",
    "miss",
    "skip",
    "accept",
    "born",
    "skipDep",
    "moveDep",
  ],
  "a marked run": [
    "track",
    "miss",
    "settle",
    "pair",
    "take",
    "accept",
    "born",
    "moveDep",
  ],
  "an indexed run": [
    "track",
    "miss",
    "slot",
    "take",
    "accept",
    "born",
    "moveDep",
  ],
};

// Pending validations on a cut-off chain: every step runs `verify`.
const driver = (bundle) => `
import * as q from ${JSON.stringify(pathToFileURL(bundle).href)};
const s = q.signal(1);
let node = q.computed(() => (q.readSignal(s) > 0 ? 1 : 0));
for (let k = 0; k < 32; k++) {
  const prev = node;
  node = q.computed(() => q.compute(prev) + 1);
  q.compute(node);
}
for (let i = 0; i < 100000; i++) {
  q.set(s, i + 1);
  q.compute(node);
}
`;

// Readers whose reads come in order, rotated, reversed and scattered. The first
// marks its scattered runs; the second stands behind it and indexes them.
const orders = (bundle) => `
import * as q from ${JSON.stringify(pathToFileURL(bundle).href)};
const turn = q.signal(0);
const sources = Array.from({ length: 64 }, (_, i) => q.signal(i));
const ways = [(i) => i, (i) => (i + 1) % 64, (i) => 63 - i, (i) => (i * 37) % 64];
const sum = () => {
  const way = ways[q.readSignal(turn) % ways.length];
  let total = 0;
  for (let i = 0; i < 64; i++) total += q.readSignal(sources[way(i)]);
  return total;
};
const readers = [q.computed(sum), q.computed(sum)];
for (let i = 0; i < 100; i++) {
  q.set(turn, i);
  for (const reader of readers) q.compute(reader);
}
`;

/** Builds the kernel and hands `use` a runner of the driver under V8 flags. */
async function traced(use, program = driver) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "quant-inlining-"));
  try {
    const bundle = path.join(dir, "quant.mjs");
    // The benchmark build, with names kept so V8 can be asked about verify.
    await esbuild.build({
      entryPoints: [path.join(src, "index.ts")],
      bundle: true,
      format: "esm",
      platform: "neutral",
      minifySyntax: true,
      minifyWhitespace: true,
      target: "es2022",
      define: { __STATS__: "false", __DEV__: "false" },
      outfile: bundle,
      logLevel: "warning",
    });
    const main = path.join(dir, "driver.mjs");
    writeFileSync(main, program(bundle));
    const run = (flags) => {
      const r = spawnSync(process.execPath, [...flags, main], {
        encoding: "utf8",
        maxBuffer: 1 << 28,
      });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    };
    const size = (name) => {
      const bytecode = run([
        "--print-bytecode",
        `--print-bytecode-filter=${name}`,
      ]);
      const length = Number(/Bytecode length: (\d+)/.exec(bytecode)?.[1]);
      assert.ok(length > 0, `no bytecode printed for ${name}`);
      return length;
    };
    use(run, size);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("verify stays inside its bytecode budget and inlinable", () =>
  traced((run, size) => {
    const length = size("verify");
    assert.ok(
      length <= BUDGET,
      `verify is ${length} bytes of bytecode; budget ${BUDGET}`,
    );

    const trace = run(["--trace-turbo-inlining"]);
    assert.doesNotMatch(
      trace,
      /Cannot consider .*SharedFunctionInfo verify>.*exceeds bytecode limit/,
    );
    assert.match(
      trace,
      /Considering .*SharedFunctionInfo verify>/,
      "verify was never considered for inlining",
    );
  }));

test("a read out of order fits into the function that reads", (t) =>
  traced((_run, size) => {
    const sizes = new Map();
    for (const name of Object.values(READS).flat())
      if (!sizes.has(name)) sizes.set(name, size(name));
    for (const [way, names] of Object.entries(READS)) {
      const sum = names.reduce((total, name) => total + sizes.get(name), 0);
      const parts = names.map((name) => `${name} ${sizes.get(name)}`);
      const said = `${way}: ${parts.join(" + ")} = ${sum} of ${READ_BUDGET}`;
      t.diagnostic(said);
      assert.ok(sum <= READ_BUDGET, said);
    }
  }, orders));

test("write and mark leave room for a demand in the same step", () =>
  traced((_run, size) => {
    const write = size("write");
    const mark = size("mark");
    assert.ok(
      write + mark <= PUSH_BUDGET,
      `write ${write} + mark ${mark} bytes of bytecode; budget ${PUSH_BUDGET}`,
    );
  }));
