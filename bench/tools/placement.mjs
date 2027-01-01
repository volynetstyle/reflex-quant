// Why a row costs more in one build, asked of the timed process itself.
//
//   node bench/engines/build.mjs <name>=<checkout> [...]
//   node bench/tools/placement.mjs --factor <name> [--suite mechanisms] [--id track.stable-1]
//     [--repeat 5] [--levels 16] [--seed 1] --out <file.json>
//
// The cell is the one of bench/engines/run.mjs: same program, same number of steps
// in every build. A factor changes something that changes no answer, and the
// question is whether the difference between the builds stays:
//
//   flags   what the engine may do: compile beside the program or in it, its tiers,
//           its loops' alignment
//   order   the functions of the bundle stand in another order
//   code    machine code of other functions is made before, so all later code moves
//   heap    other objects are made before, so the program's objects move
//
// Builds and levels run in an order drawn from the seed, one process at a time. A
// process of `order`, `code` and `heap` prints its machine code as well: its size,
// its address, and a hash of its text without addresses go to the results.
// `--factor say` keeps all an engine says about one process a build.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { integer, median, option, randomOf, shuffle } from "../protocol.mjs";

const ts = createRequire(import.meta.url)("typescript");
const args = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, "../../.cache/engines");
const factor = option(args, "--factor", "flags");
const suite = option(args, "--suite", "mechanisms");
const id = option(args, "--id", "track.stable-1");
const repeat = integer(option(args, "--repeat", 5), "--repeat");
const count = integer(option(args, "--levels", 16), "--levels");
const seed = integer(option(args, "--seed", 1), "--seed");
const out = path.resolve(option(args, "--out", `.cache/placement/${factor}.json`));
const { builds } = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8"));
const execute = promisify(execFile);
mkdirSync(path.dirname(out), { recursive: true });

const PRINT = ["--print-opt-code"];
const FLAGS = {
  usual: [],
  "usual, printed": PRINT,
  "compiled in the program's thread": ["--no-concurrent-recompilation"],
  "one thread": ["--single-threaded"],
  "no replacement on the stack": ["--no-use-osr"],
  "no maglev": ["--no-maglev"],
  "no sparkplug": ["--no-sparkplug"],
  "no inlining": ["--no-turbo-inlining"],
  "jumps kept off 32-byte ends": ["--intel-jcc-erratum-mitigation"],
  "no speculation on the heap's age": ["--no-turbo-allocation-folding"],
};

/** The bundle with its functions in another order: declarations are hoisted, so nothing else changes. */
function reordered(text, random) {
  const tree = ts.createSourceFile("quant.mjs", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const made = tree.statements.filter(ts.isFunctionDeclaration).map((node) => [node.getStart(tree), node.end]);
  const order = shuffle(made, random);
  let result = "";
  let from = 0;
  made.forEach(([start, end], i) => {
    result += text.slice(from, start) + text.slice(...order[i]);
    from = end;
  });
  return result + text.slice(from);
}
/** Optimized functions of about 64 bytes times `level`, kept alive. */
const code = (level) => `globalThis.kept = [];
for (let i = 0; i < ${level % 4}; i++) {
  const f = new Function("a", "b", "return a + b * " + (i + 3));
  %PrepareFunctionForOptimization(f); f(1, 2); f(3, 4); %OptimizeFunctionOnNextCall(f); f(5, 6);
  kept.push(f);
}
{
  const f = new Function("a", "let t = a | 0;" + "t = (t * 3 + a) | 0;".repeat(${4 * (level >> 2)}) + "return t");
  %PrepareFunctionForOptimization(f); f(1); f(3); %OptimizeFunctionOnNextCall(f); f(5);
  kept.push(f);
}
`;
const heap = (level) => `globalThis.kept = Array.from({ length: ${level * 5} }, (_, i) => ({ a: i }));\n`;

const levels = factor === "flags" ? Object.keys(FLAGS) : factor === "say" ? ["usual"] : Array.from({ length: count }, (_, i) => i);

/** A cell of its own for a build and a level; `plan` as in run.mjs. */
function cell(build, level, plan) {
  const dir = path.join(root, build);
  const tag = `${factor}.${levels.indexOf(level)}`;
  let quant = "./quant.mjs";
  if (factor === "order" && level !== 0) {
    quant = `./quant.${tag}.mjs`;
    writeFileSync(path.join(dir, quant), reordered(readFileSync(path.join(dir, "quant.mjs"), "utf8"), randomOf(seed * 1000 + level)));
  }
  const before = factor === "code" ? code(level) : factor === "heap" ? heap(level) : "";
  const file = path.join(dir, `placement.${tag}.mjs`);
  writeFileSync(file, `import * as api from ${JSON.stringify(quant)};\nimport { run } from "../harness.mjs";\n${before}run(api, ${JSON.stringify(suite)}, ${JSON.stringify(id)}, false, ${JSON.stringify(plan)});\n`);
  return file;
}

/** The last machine code of every function: where it is, how long, and what it says. */
function pieces(text) {
  const last = new Map();
  for (const part of text.split("--- Optimized code ---").slice(1)) {
    const name = /^name = (.+)$/m.exec(part)?.[1] ?? "(callback)";
    const kind = /^kind = (.+)$/m.exec(part)?.[1] ?? "?";
    const osr = /osr|OSR/.test(part.slice(0, part.indexOf("Instructions (size"))) ? " osr" : "";
    const at = part.indexOf("Instructions (size = ");
    if (at < 0) continue;
    const lines = [];
    for (const line of part.slice(at).split("\n").slice(1)) {
      if (line.trim() === "") break;
      lines.push(line);
    }
    const first = /^(0x[0-9a-f]+)/.exec(lines[0])?.[1];
    const said = lines.map((line) => line.replace(/^0x[0-9a-f]+ +[0-9a-f]+ +[0-9a-f]+ +/, "").replace(/ *;;.*$/, "").replaceAll(/0x[0-9a-f]{5,}/g, "@")).join("\n");
    const id = `${name} ${kind.toLowerCase()}${osr}`;
    last.delete(id);
    last.set(id, { id, at: Number(first), size: Number(/size = (\d+)/.exec(part.slice(at))[1]), hash: createHash("sha256").update(said).digest("hex").slice(0, 8) });
  }
  return [...last.values()];
}

async function timed(file, flags) {
  const { stdout } = await execute(process.execPath, ["--expose-gc", "--allow-natives-syntax", ...flags, file], { encoding: "utf8", maxBuffer: 1 << 29, timeout: 120_000 });
  const { ns, groups, batch } = JSON.parse(stdout.trimEnd().split("\n").pop());
  return { ns, groups, batch, stdout };
}

const usual = await timed(path.join(root, builds[0], `${suite}.${id}.mjs`), []);
const plan = { groups: usual.groups.length, batch: usual.batch };
const files = new Map(builds.flatMap((build) => levels.map((level) => [`${build}|${level}`, cell(build, level, plan)])));
const info = { cpu: cpus()[0].model, arch: process.arch, v8: process.versions.v8, factor, suite, id, plan, builds, levels };

if (factor === "say") {
  const dir = path.dirname(out);
  for (const build of builds) {
    for (let i = 0; i < 2; i++) {
      const { ns, stdout } = await timed(files.get(`${build}|usual`), [...PRINT, "--trace-opt", "--trace-deopt", "--trace-turbo-inlining"]);
      writeFileSync(path.join(dir, `${build}.${i}.said.txt`), `${info.cpu}, ${ns} ns\n${stdout}`);
      console.log(build, i, ns.toFixed(2), pieces(stdout).map((p) => `${p.id} ${p.size} ${p.hash} @${(p.at % 4096).toString(16)}`).join("; "));
    }
  }
  writeFileSync(out, JSON.stringify(info));
  process.exit(0);
}

const random = randomOf(seed);
const samples = [];
for (let round = 0; round < repeat; round++) {
  const from = Date.now();
  for (const level of shuffle(levels, random)) {
    for (const build of shuffle(builds, random)) {
      const flags = factor === "flags" ? FLAGS[level] : PRINT;
      try {
        const { ns, stdout } = await timed(files.get(`${build}|${level}`), flags);
        samples.push({ build, level, round, ns, code: pieces(stdout) });
      } catch (error) {
        // An engine without this flag.
        if (round === 0) console.error(`${level}, ${build}: ${String(error.message).slice(0, 200)}`);
      }
    }
  }
  console.error(`round ${round + 1} of ${repeat}, ${Math.round((Date.now() - from) / 1000)} s`);
}
writeFileSync(out, JSON.stringify({ ...info, samples }) + "\n");

const row = (cells) => `| ${cells.join(" | ")} |`;
const of = (build, level) => samples.filter((s) => s.build === build && s.level === level).map((s) => s.ns);
console.log(`## ${id}, ${factor}: ${info.cpu}, V8 ${info.v8}, ${repeat} processes a cell, median ns\n`);
console.log([row([factor, ...builds]), row(["---", ...builds.map(() => "---:")]), ...levels.filter((level) => of(builds[0], level).length !== 0).map((level) => row([level, ...builds.map((build) => median(of(build, level)).toFixed(2))]))].join("\n"));
console.log("");
if (factor !== "flags") {
  for (const build of builds) {
    const middles = levels.map((level) => median(of(build, level))).sort((a, b) => a - b);
    console.log(`- ${build}: ${middles[0].toFixed(2)} to ${middles.at(-1).toFixed(2)}, median ${median(middles).toFixed(2)}`);
  }
}
