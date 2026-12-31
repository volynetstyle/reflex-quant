// In how many fresh processes does an application call `read` or `set` slowly for
// good? V8 inlines a function only if there is room for its bytecode and for all
// that its own optimized code has inlined already, so the way an application has
// used the kernel before decides what a loop pays from then on. A median of a few
// processes hides that: one process keeps what it got.
//
//   node bench/tools/fresh.mjs [--processes 100] [--seed <n>] [--flags "<engine flags>"]
//     [--wide] [--same-past] [--shell <path of jsc>] [--out <file.json>] <name>=<checkout or bundle> [...]
//   node bench/tools/fresh.mjs --sizes [--processes 20] <name>=<checkout> [...]
//
// Every process is a small application (application.mjs) with a past drawn from
// the seed; --wide gives it a harder one: runs that throw, a deep chain, graphs
// that outlive some collections. Then it times loops that nothing has called
// before. The builds take turns. A process is slow in a case if the median of its
// rounds is above 1.35 times the fast ones, the first tenth over all builds of
// this runner.
//
// The loops of an application run for a time, so a faster build gets further in its
// past. With --same-past the first build runs every seed once more, before the others,
// and all of them then go round each loop exactly as often as it did.
//
// A build is a checkout, bundled as its release is, or a module that somebody has
// bundled already. --shell runs the processes in another engine: the shell gets a
// module of a few lines for each seed (`<shell> -m <file>`).
//
// --sizes asks V8 instead (--trace-turbo-inlining): the most that `read`,
// `track`, `write` and `set` weigh as candidates, own bytecode and inlined, and in
// how many processes that is more than fits into an empty caller.
import { execFile } from "node:child_process";
import { copyFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { integer, median, option, pool, randomOf, shuffle } from "../protocol.mjs";
import { application, CASES } from "./application.mjs";
import { bundle, checkouts } from "./counted.mjs";

/** --max-inlined-bytecode-size-cumulative over --reserve-inline-budget-scale-factor. */
export const ROOM = Math.floor(920 / 1.2);
const SLOW = 1.35;
const root = path.resolve(import.meta.dirname, "../..");

const row = (cells) => `| ${cells.join(" | ")} |`;
const table = (head, body) => [row(head), row(head.map((_, i) => (i === 0 ? "---" : "---:"))), ...body.map(row)].join("\n");

/** The greatest candidate of every name in what V8 says of its inlining. */
export function candidates(trace, names) {
  const most = new Map();
  for (const [, name, own, inlined = "0"] of trace.matchAll(/target: .*?<(?:SharedFunctionInfo|JSFunction) ?([\w$]+).*?bytecode size: (\d+)(?:, existing opt code's inlined bytecode size: (\d+))?/g)) {
    if (!names.includes(name)) continue;
    const size = { own: Number(own), inlined: Number(inlined) };
    const before = most.get(name);
    if (before === undefined || size.own + size.inlined > before.own + before.inlined) most.set(name, size);
  }
  return most;
}

/**
 * What a shell runs: for every build and seed a module that hands the build to the
 * application. A shell resolves no package and takes no arguments the way Node does.
 */
async function cells(refs, files, wide) {
  const dir = path.join(root, ".cache/fresh");
  await createRequire(import.meta.url)("esbuild").build({
    entryPoints: [path.join(import.meta.dirname, "application.mjs")],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    outfile: path.join(dir, "application.mjs"),
    logLevel: "warning",
  });
  refs.forEach(([name], k) => {
    mkdirSync(path.join(dir, name), { recursive: true });
    copyFileSync(files[k], path.join(dir, name, "quant.mjs"));
  });
  return (k, seed, given) => {
    const file = path.join(dir, refs[k][0], `${seed}.mjs`);
    writeFileSync(file, `import * as api from "./quant.mjs";\nimport { application } from "../application.mjs";\napplication(api, ${seed}, ${wide}, ${given});\n`);
    return file;
  };
}

async function main(args) {
  const sizes = args.includes("--sizes");
  const processes = integer(option(args, "--processes", sizes ? 20 : 100), "--processes");
  const seed = integer(option(args, "--seed", 0x1ce4e5b9), "--seed", 0, 0xffffffff);
  const flags = args.includes("--flags") ? args[args.indexOf("--flags") + 1].split(" ") : [];
  const out = option(args, "--out", null);
  const refs = checkouts(args);
  const wide = args.includes("--wide");
  const shell = option(args, "--shell", null);
  if (shell !== null && sizes) throw new Error("--sizes asks V8");
  const files = [];
  // The names stay, so that the engine can be asked about them; the code is the same.
  for (const [name, from] of refs) files.push(statSync(from).isFile() ? from : await bundle(name, from, true));
  const execute = promisify(execFile);
  const written = shell === null ? null : await cells(refs, files, wide);
  const same = args.includes("--same-past");
  const start = async (k, n, extra = [], counts = "null") => {
    const of = (seed + n) >>> 0;
    const [command, given] = shell === null
      ? [process.execPath, [...flags, ...extra, import.meta.filename, "--application", files[k], String(of), wide ? "wide" : "usual", counts]]
      : [shell, [...flags, "-m", written(k, of, counts)]];
    return (await execute(command, given, { encoding: "utf8", maxBuffer: 1 << 29, timeout: 120_000 })).stdout;
  };
  const machine = `${shell === null ? `Node ${process.version}, V8 ${process.versions.v8}` : process.env.ENGINE ?? shell}, ${cpus()[0].model}${wide ? ", the harder past" : ""}`;
  const jobs = refs.flatMap((_, k) => Array.from({ length: processes }, (_, n) => [k, n]));

  if (sizes) {
    const NAMES = ["read", "track", "set", "write", "pull", "mark", "drain", "miss", "flush"];
    const found = await pool(jobs, availableParallelism(), async ([k, n]) => candidates(await start(k, n, ["--trace-turbo-inlining"]), NAMES));
    console.log(`### Bytecode of a candidate and what its optimized code has inlined\n\n${machine}; the most of ${processes} processes, and how many are over ${ROOM}\n`);
    const cell = (k, name) => {
      const of = found.filter((_, at) => jobs[at][0] === k).map((most) => most.get(name)).filter(Boolean);
      if (of.length === 0) return "";
      const sum = ({ own, inlined }) => own + inlined;
      const most = of.reduce((a, b) => (sum(a) >= sum(b) ? a : b));
      return `${most.own} + ${most.inlined}, over: ${of.filter((size) => sum(size) > ROOM).length}`;
    };
    console.log(table(["function", ...refs.map(([name]) => name)], NAMES.map((name) => [name, ...refs.map((_, k) => cell(k, name))])));
    return;
  }

  const results = refs.map(() => []);
  const random = randomOf(seed);
  const said = async (k, n, given) => JSON.parse((await start(k, n, [], given)).trim().split("\n").pop());
  for (let n = 0; n < processes; n++) {
    const given = same ? JSON.stringify((await said(0, n)).did) : "null";
    for (const k of shuffle(refs.map((_, i) => i), random)) {
      const { seen, times } = await said(k, n, given);
      if (!seen) throw new Error(`${refs[k][0]}: a sum is not a number`);
      results[k].push(times);
    }
  }
  console.log(`### Processes in which a call stays slow\n\n${machine}; ${processes} processes a build${flags.length === 0 ? "" : `, ${flags.join(" ")}`}\n`);
  const body = CASES.map((name, i) => {
    const sorted = results.flat().map((times) => times[i]).sort((a, b) => a - b);
    const fast = median(sorted.slice(0, Math.ceil(sorted.length / 10)));
    return [`${name} (${fast.toFixed(2)} ns)`, ...results.map((of) => {
      const slow = of.map((times) => times[i]).filter((t) => t > SLOW * fast);
      const middle = median(of.map((times) => times[i]));
      return `${slow.length} of ${of.length}${slow.length === 0 ? "" : ` at ${median(slow).toFixed(2)}`}; median ${middle.toFixed(2)}`;
    })];
  });
  console.log(table(["case", ...refs.map(([name]) => name)], body));
  if (out !== null) {
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    writeFileSync(out, JSON.stringify({ machine, processes, seed, flags, wide, shell, cases: CASES, builds: Object.fromEntries(refs.map(([name], k) => [name, results[k]])) }) + "\n");
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2);
  if (args[0] === "--application") application(await import(pathToFileURL(args[1]).href), Number(args[2]), args[3] === "wide", JSON.parse(args[4]));
  else await main(args);
}
