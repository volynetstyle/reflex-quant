// Code-shape guards: `read` and `set` have room in the function that calls them.
//
// V8 inlines a call only while there is room for the bytecode of the callee and
// for everything the callee's own optimized code has inlined, times 1.2, within
// --max-inlined-bytecode-size-cumulative (920 in V8 12-14). What the kernel's
// functions have inlined depends on what the application has done before, so if
// all of a read could be inlined into `read`, some pages would call it for as long
// as they live, at two to three times the price (research/LOG.md, "A read and a
// write leave room"). V8 never inlines a function above
// --max-inlined-bytecode-size (460). So what is rare in a read and in a write is
// one function each, and large on purpose.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { bundle as bundled } from "../scripts/bundle.mjs";
import { ROOM, candidates } from "./tools/fresh.mjs";

const root = path.resolve(import.meta.dirname, "..");
const FRESH = path.join(root, "bench/tools/fresh.mjs");
// QUANT_SRC=<dir> measures another source tree (as in vitest.config.ts).
const src = process.env.QUANT_SRC
  ? path.resolve(process.env.QUANT_SRC)
  : path.join(root, "src");

/** Bytes of bytecode above which V8 leaves a call, with a margin. */
const CALLED = 460 + 10;
/** What is rare in a read (`search`), in the demand of a stale computed (`pull`) and in a write (`push`). */
const CALLS = ["search", "pull", "push"];
/** What an application calls, by its name in the kernel: `set` is `write`. */
const ENTRIES = ["read", "track", "peek", "write"];

/**
 * Builds the kernel and hands `use` a small application on it (see
 * bench/tools/fresh.mjs), run with engine flags and a seed.
 */
async function application(use) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "quant-inlining-"));
  try {
    const bundle = path.join(dir, "quant.mjs");
    // The benchmark build, with names kept so V8 can be asked about them.
    await bundled({
      entryPoints: [path.join(src, "index.ts")],
      format: "esm",
      platform: "neutral",
      minifySyntax: true,
      minifyWhitespace: true,
      target: "es2022",
      define: { __STATS__: "false", __DEV__: "false" },
      outfile: bundle,
      logLevel: "warning",
    });
    use((flags, seed) => {
      const r = spawnSync(
        process.execPath,
        [...flags, FRESH, "--application", bundle, String(seed)],
        { encoding: "utf8", maxBuffer: 1 << 29 },
      );
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("what is rare in a read and in a write is too large to inline", (t) =>
  application((run) => {
    // Temporary: the sizes of the others.
    for (const name of ["read", "track", "miss", "attach", "Edge", "moveDep", "skipDep", "slot", "settle", "write", "written", "exec", "fail", "check", "deliver", "drain", "flush", "wake", "start", "shrink", "bump"]) {
      const text = run(["--print-bytecode", `--print-bytecode-filter=${name}`], 1);
      t.diagnostic(`size ${name} ${/Bytecode length: (\d+)/.exec(text)?.[1]}`);
    }
    for (const name of CALLS) {
      const bytecode = run(
        ["--print-bytecode", `--print-bytecode-filter=${name}`],
        1,
      );
      const size = Number(/Bytecode length: (\d+)/.exec(bytecode)?.[1]);
      t.diagnostic(`${name}: ${size}, at least ${CALLED}`);
      assert.ok(size >= CALLED, `${name} is ${size} bytes; V8 may inline it`);
    }
  }));

test("read and set fit into their caller, whatever ran before", (t) =>
  application((run) => {
    const most = new Map();
    for (let seed = 1; seed <= 8; seed++) {
      const found = candidates(run(["--trace-turbo-inlining"], seed), ENTRIES);
      for (const [name, { own, inlined }] of found)
        if (own + inlined > (most.get(name) ?? 0))
          most.set(name, own + inlined);
    }
    for (const name of ["read", "track", "write"])
      assert.ok(most.has(name), `${name} was never considered for inlining`);
    for (const [name, size] of most) {
      t.diagnostic(`${name} with what it has inlined: ${size} of ${ROOM}`);
      assert.ok(size <= ROOM, `${name}: ${size} bytes; an empty caller takes ${ROOM}`);
    }
  }));
