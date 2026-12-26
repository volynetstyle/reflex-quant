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
// that writes and then demands (research/LOG.md, "D1: a write waits its turn").
// The kernel without versions keeps the readers' shut edges in the push, and has
// that in functions of their own: each of the two stays under the limit for one,
// and the rest of the 920 still holds `pull` and `due`.
//
// The function that reads gets `track` or `read`, if there is room: V8 counts
// what it has put into them already, and the first runs of a reader, which make
// its edges, decide about that. With the search for an edge in it `track` came to
// 945 bytes: a loop of a thousand reads made a thousand calls, 1.44 of the
// instructions of 1.5.1 (topo.sum-dashboard, CI run 51999014840). So what a first
// run needs is one function (`search`), longer than the limit for one, and there is
// a call to it at most. What it needs in turn goes into it while the sum stays
// under the 920.
//
// A run whose reads are out of order comes through `miss` for every read, and all
// of that has to fit into the reader. With a call to it reverse-8 was 1.18 and
// shared-chaotic 1.16 of the kernel that had no such call (CI run 52003123780).
// With 1015 bytes V8 chose anew in every process what to leave out: long-reorder
// was 1.2 in two processes of three and 0.97 in the third, and 0.94 in all of them
// with a larger limit (CI run 51985382498).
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
const PUSH_BUDGET = 720;
/** What a usual read may bring along, and the bytecode bytes of all of it. */
const READ = ["track", "accept", "unsettled", "born", "miss"];
const READ_BUDGET = 500;
/** What a read out of order goes through. */
const REORDER = ["track", "miss", "resolve", "locate", "take", "moveDep", "accept", "unsettled", "born"];
const REORDER_BUDGET = 880;
/** V8's limit for one function: `search` stays above. */
const LIMIT = 460;
/** What `search` needs for an edge it finds, and for one it makes. */
const FOUND = ["locate", "moveDep", "accept", "unsettled", "born"];
const MADE = ["attach", "link", "unsettled", "born"];
const SEARCH_BUDGET = 700;
/** What a demand of a computed goes through, down to the run. */
const DEMAND = ["demand", "pull", "verify", "ask", "after", "answer", "unsettled", "open", "decided", "exec"];

// Pending validations on a cut-off chain: every step runs `verify`, and one in 256 runs the whole chain.
const driver = (bundle) => `
import * as q from ${JSON.stringify(pathToFileURL(bundle).href)};
const s = q.signal(1);
let node = q.computed(() => q.readSignal(s) >> 8);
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

// Two readers of the same sources, in another order in every second run: neither
// the next edges nor the last ones answer, and nothing proves the edge absent, so
// the run goes to the sources.
const strides = (bundle) => `
import * as q from ${JSON.stringify(pathToFileURL(bundle).href)};
const turn = q.signal(0);
const sources = Array.from({ length: 64 }, (_, i) => q.signal(i));
const sum = () => {
  const stride = q.readSignal(turn) % 2 === 0 ? 1 : 37;
  let total = 0;
  for (let i = 0; i < 64; i++) total += q.readSignal(sources[(i * stride) % 64]);
  return total;
};
const readers = [q.computed(sum), q.computed(sum)];
for (let i = 0; i < 100; i++) {
  q.set(turn, i);
  for (const reader of readers) q.compute(reader);
}
`;

/** Builds the kernel and hands `use` a runner of `program` under V8 flags. */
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

test("verify stays inside its bytecode budget and inlinable", (t) =>
  traced((run, size) => {
    const length = size("verify");
    t.diagnostic(`verify ${length} of ${BUDGET}`);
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

test("the way of a demand down to the run", (t) =>
  traced((_run, size) => {
    const sizes = DEMAND.map(size);
    t.diagnostic(`${DEMAND.map((name, i) => `${name} ${sizes[i]}`).join(" + ")} = ${sizes.reduce((a, b) => a + b, 0)}`);
  }));

test("a read fits into the function that reads, the search for its edge does not", (t) =>
  traced((run, size) => {
    const within = (names, budget) => {
      const sizes = names.map(size);
      const sum = sizes.reduce((a, b) => a + b, 0);
      const said = `${names.map((name, i) => `${name} ${sizes[i]}`).join(" + ")} = ${sum} of ${budget}`;
      t.diagnostic(said);
      assert.ok(sum <= budget, `bytes of bytecode: ${said}`);
    };
    within(READ, READ_BUDGET);
    within(REORDER, REORDER_BUDGET);
    within(FOUND, SEARCH_BUDGET);
    within(MADE, SEARCH_BUDGET);

    const search = size("search");
    t.diagnostic(`search ${search}, more than ${LIMIT}`);
    assert.ok(search > LIMIT, `search is ${search} bytes of bytecode: V8 may put it into the reader`);
    assert.doesNotMatch(run(["--trace-turbo-inlining"]), /Inlining [^<]*<SharedFunctionInfo search>\} into/);
  }, strides));

test("write and mark leave room for a demand in the same step", (t) =>
  traced((_run, size) => {
    const write = size("write");
    const mark = size("mark");
    t.diagnostic(`write ${write} + mark ${mark} of ${PUSH_BUDGET}`);
    assert.ok(
      write + mark <= PUSH_BUDGET,
      `write ${write} + mark ${mark} bytes of bytecode; budget ${PUSH_BUDGET}`,
    );
  }));
