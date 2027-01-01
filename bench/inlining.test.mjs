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
//
// A minifier shortens them, so the same is asked of the bundle after each tool
// applications are built with (tools/minified.mjs).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { bundle as bundled } from "../scripts/bundle.mjs";
import { pool } from "./protocol.mjs";
import { ROOM, candidates } from "./tools/fresh.mjs";
import { MINIFIERS } from "./tools/minified.mjs";

const root = path.resolve(import.meta.dirname, "..");
const FRESH = path.join(root, "bench/tools/fresh.mjs");
// QUANT_SRC=<dir> measures another source tree (as in vitest.config.ts).
const src = process.env.QUANT_SRC
  ? path.resolve(process.env.QUANT_SRC)
  : path.join(root, "src");

/** Bytes of bytecode above which V8 leaves a call, and a margin for our own build. */
const LIMIT = 460;
const MARGIN = 10;
/**
 * A read out of order, the demand of a computed that is not settled, the walk
 * below a written signal, the delivery to its watchers.
 */
const CALLS = ["miss", "pull", "mark", "drain"];
/**
 * What an application calls, by its name in the kernel, and how many of them one
 * function has room for.
 */
const ENTRIES = { read: 6, track: 6, peek: 6, set: 1, write: 1 };

const dir = mkdtempSync(path.join(os.tmpdir(), "quant-inlining-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** Name -> a bundle with the names kept, so that V8 can be asked about them. */
const builds = { "our build": path.join(dir, "quant.mjs") };

before(async () => {
  await bundled({
    entryPoints: [path.join(src, "index.ts")],
    format: "esm",
    platform: "neutral",
    minifySyntax: true,
    minifyWhitespace: true,
    target: "es2022",
    define: { __STATS__: "false", __DEV__: "false" },
    outfile: builds["our build"],
    logLevel: "warning",
  });
  for (const [tool, minify] of Object.entries(MINIFIERS)) {
    const file = path.join(dir, `${tool}.mjs`);
    writeFileSync(file, await minify(builds["our build"], false));
    builds[`after ${tool}`] = file;
  }
});

/** A small application on a build (see bench/tools/fresh.mjs), run with engine flags and a seed. */
const run = async (build, flags, seed) =>
  (
    await promisify(execFile)(
      process.execPath,
      [...flags, FRESH, "--application", builds[build], String(seed)],
      { encoding: "utf8", maxBuffer: 1 << 29 },
    )
  ).stdout;
const lanes = Math.min(4, os.availableParallelism());

test("what is rare in a read and in a write is too large to inline", async (t) => {
  const jobs = Object.keys(builds).flatMap((build) =>
    CALLS.map((name) => [build, name]),
  );
  const sizes = await pool(jobs, lanes, async ([build, name]) => {
    const bytecode = await run(
      build,
      ["--print-bytecode", `--print-bytecode-filter=${name}`],
      1,
    );
    return Number(/Bytecode length: (\d+)/.exec(bytecode)?.[1]);
  });
  const small = jobs.filter(([build, name], i) => {
    const least = LIMIT + (build === "our build" ? MARGIN : 0);
    t.diagnostic(`${name} ${build}: ${sizes[i]}, more than ${least}`);
    return !(sizes[i] > least);
  });
  assert.deepEqual(small, [], "V8 may inline these");
});

test("reads and a write fit into their caller, whatever ran before", async (t) => {
  const jobs = Object.keys(builds).flatMap((build) =>
    Array.from({ length: build === "our build" ? 8 : 4 }, (_, i) => [
      build,
      i + 1,
    ]),
  );
  const found = await pool(jobs, lanes, async ([build, seed]) =>
    candidates(
      await run(build, ["--trace-turbo-inlining"], seed),
      Object.keys(ENTRIES).flatMap((name) => [name, `${name}2`]),
    ),
  );
  const large = [];
  for (const build of Object.keys(builds)) {
    const most = new Map();
    found.forEach((of, i) => {
      if (jobs[i][0] !== build) return;
      // A name that is public as well: a tool may number it.
      for (const [as, { own, inlined }] of of) {
        const name = as.replace(/2$/, "");
        most.set(name, Math.max(most.get(name) ?? 0, own + inlined));
      }
    });
    for (const name of ["read", "set", "write"])
      assert.ok(most.has(name), `${name} ${build} was never considered for inlining`);
    for (const [name, size] of most) {
      const room = Math.floor(ROOM / ENTRIES[name]);
      t.diagnostic(`${name} ${build}, with what it has inlined: ${size} of ${room}`);
      if (size > room) large.push(`${name} ${build}: ${size} of ${room}`);
    }
  }
  assert.deepEqual(large, []);
});
