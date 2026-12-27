// What the tools that count instead of timing have in common (instructions.mjs,
// machine.mjs): builds of any number of checkouts behind the adapter of this
// one, and a process that takes the steps of one row. Run as a program, it is
// that process:
//
//   node bench/tools/counted.mjs <bundle> <suite> <row> <warm> <steps>
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { fold } from "../protocol.mjs";
import { suites } from "../suites.mjs";

const root = path.resolve(import.meta.dirname, "../..");

/** One thread and fixed seeds: two processes that take the same steps do the same. */
export const ENGINE = ["--expose-gc", "--predictable", "--single-threaded", "--v8-pool-size=0", "--hash-seed=1", "--random-seed=1"];
export const run = promisify(execFile);

/** `<name>=<checkout>` arguments, in order: the first is the reference. */
export function checkouts(args) {
  const refs = args.filter((arg) => /^[^-][^=]*=./.test(arg)).map((arg) => [arg.slice(0, arg.indexOf("=")), path.resolve(arg.slice(arg.indexOf("=") + 1))]);
  if (refs.length === 0) throw new Error("name at least one build: <name>=<checkout>");
  return refs;
}

/** The kernel of a checkout behind this adapter, minified as in the timed bundles; `readable`: with its own names. */
export async function bundle(name, checkout, readable = false) {
  const adapter = path.join(root, "bench/adapters/quant.mjs");
  const outfile = path.join(root, ".cache/counted", readable ? `${name}-readable` : name, "index.mjs");
  await createRequire(path.join(root, "package.json"))("esbuild").build({
    entryPoints: [adapter],
    bundle: true,
    format: "esm",
    platform: "neutral",
    minifySyntax: true,
    minifyWhitespace: !readable,
    minifyIdentifiers: !readable,
    target: "es2022",
    define: { __STATS__: "false", __DEV__: "false" },
    plugins: [{
      name: "sources",
      setup(builder) {
        builder.onResolve({ filter: /^\.\.\/\.\.\/src\/index\.ts$/ }, () => ({ path: path.join(checkout, "src/index.ts") }));
      },
    }],
    outfile,
    logLevel: "warning",
  });
  return outfile;
}

/** Arguments of the process that takes `warm` steps and then `steps` more. */
export const child = (file, suite, id, warm, steps, flags = []) => [...ENGINE, ...flags, import.meta.filename, file, suite, id, String(warm), String(steps)];

/** The number of steps, from runs at full speed: enough work for the optimizing compiler. */
export async function warmth(file, suite, id) {
  let warm = 2000;
  for (; warm < 128_000; warm *= 4) {
    const { stdout } = await run(process.execPath, child(file, suite, id, warm, 0));
    if (JSON.parse(stdout).elapsed > 60) break;
  }
  return warm;
}

/** Runs jobs, one for each processor at a time. */
export async function each(jobs) {
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) await job();
  }));
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  const [file, suite, id, warm, steps] = process.argv.slice(2);
  const api = await import(pathToFileURL(file).href);
  const step = suites[suite].find((scenario) => scenario.id === id).setup(api);
  let sink = 0;
  const go = (from, to) => {
    for (let i = from; i < to; i++) sink = fold(sink, step(i));
  };
  const started = performance.now();
  // In blocks, so that the loop itself is optimized before it is counted.
  for (let i = 1; i <= Number(warm); i += 100) go(i, i + 100);
  const elapsed = performance.now() - started;
  globalThis.gc?.();
  for (let i = Number(warm) + 1; i <= Number(warm) + Number(steps); i += 100) go(i, i + 100);
  // On a line of its own, after whatever the engine has printed.
  process.stdout.write(`\n${JSON.stringify({ sink, elapsed })}\n`);
}
