// A row with two modes: how often a build is in the slow one, and what decides it.
//
//   node bench/engines/build.mjs <name>=<checkout> [...]
//   node bench/engines/modes.mjs --jsc <shell> --ask builds|options|say|shift|where|data|heap
//     [--suite scaling] [--id diamonds@1024] [--processes 24] [--seed 1] --out <directory>
//
//   builds    every build as it is
//   options   the same builds with one thing of the engine changed
//   say       the engine reports every compilation; kept whole for every process
//   shift     code of other functions is made before, more of it at every level, so
//             all later code stands elsewhere; with the addresses of the FTL's code
//   data      where the nodes and edges of the graph lie (the shell's describe)
//   heap      what may move them: other objects before, no collector, a larger nursery
//   where     a clock looks where the process is (perf); with the same addresses
//
// Every process takes the same steps, one process at a time, in an order drawn from
// the seed. A process is slow above 1.06 times the fastest tenth of its option.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { integer, median, option, randomOf, shuffle } from "../protocol.mjs";

const args = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, "../../.cache/engines");
const jsc = option(args, "--jsc", null);
const ask = option(args, "--ask", "builds");
const suite = option(args, "--suite", "scaling");
const id = option(args, "--id", "diamonds@1024");
const processes = integer(option(args, "--processes", 24), "--processes");
const seed = integer(option(args, "--seed", 1), "--seed");
const out = path.resolve(option(args, "--out", "artifacts"));
mkdirSync(out, { recursive: true });
const { builds: all } = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8"));
const builds = all.filter((name) => !name.endsWith("-again"));

const ADDRESSES = ["--reportCompileTimes=1", "--dumpFTLDisassembly=1"];
const SHIFTS = 16;
const OPTIONS = {
  data: { usual: [] },
  heap: {
    usual: [],
    "no collector": ["--useGC=0"],
    "only full collections": ["--useGenerationalGC=0"],
    "swept at once": ["--sweepSynchronously=1"],
    "no collector, addresses not random": ["--useGC=0", "setarch"],
    "no collector, one processor": ["--useGC=0", "taskset"],
    "no collector, compiled in the program's thread": ["--useGC=0", "--useConcurrentJIT=0"],
    "100 nodes before": ["before100"],
    "1000 nodes before": ["before1000"],
  },
  shift: Object.fromEntries(Array.from({ length: SHIFTS }, (_, i) => [`shift ${i}`, [...ADDRESSES, `shift${i}`]])),
  where: { usual: [...ADDRESSES, "perf"] },
  builds: { usual: [] },
  say: { said: ["--reportCompileTimes=1", "--verboseOSR=0"] },
  options: {
    usual: [],
    "compiled in the program's thread": ["--useConcurrentJIT=0"],
    "collected in the program's thread": ["--useConcurrentGC=0"],
    "no FTL": ["--useFTLJIT=0"],
    "no entry into FTL from a loop": ["--useOSREntryToFTL=0"],
    "FTL ten times later": ["--thresholdForFTLOptimizeAfterWarmUp=1000000"],
    "no inlining of closures": ["--useClosureCallInlining=0"],
    "nothing large inlined": ["--maximumFunctionForCallInlineCandidateBytecodeCostForFTL=60"],
    "addresses not random": ["setarch"],
    "one processor": ["taskset"],
  },
}[ask];
/** The FTL's code for every function, the last one made: where it starts and how long it is. */
function addresses(text) {
  const found = {};
  for (const part of text.split(/^Generated FTL JIT code for /m).slice(1)) {
    const head = /^([^#\s]*)#\S*?.*?, (\d+)[ \]].*?instructions size = (\d+)/.exec(part.slice(0, 400));
    const at = /0x([0-9a-f]{9,}): /.exec(part)?.[1];
    if (at !== undefined) found[head === null ? part.slice(0, 40) : head[1] || `(${head[2]})`] = [parseInt(at, 16), Number(head?.[3] ?? 0)];
  }
  return found;
}
/** Code for functions of other sizes: `level` times about half a kilobyte, kept alive. */
const filler = (level) => (level === 0 ? "" : `globalThis.kept = [];
for (let k = 0; k < ${level}; k++) {
  const f = new Function("a", "let t = a | 0;" + "t = (t * 3 + a) | 0;".repeat(2 + (k % 3)) + "return t + " + k);
  for (let i = 0; i < 400; i++) f(i);
  kept.push(f);
}
`);
const execute = promisify(execFile);
const cells = new Map();
async function timed(build, flags) {
  const given = flags.filter((flag) => flag.startsWith("--"));
  const shift = flags.find((flag) => /^(?:shift|before)/.test(flag));
  const before = flags.includes("perf") ? ["perf", "record", "-q", "-e", "cpu-clock", "-F", "15000", "-o", path.join(out, "perf.data")] : flags.includes("setarch") ? ["setarch", "-R"] : flags.includes("taskset") ? ["taskset", "-c", "1"] : [];
  const [command, ...rest] = [...before, jsc, ...given, "-m", cells.get(shift === undefined ? build : `${build}.${shift}`)];
  const { stdout, stderr } = await execute(command, rest, { encoding: "utf8", maxBuffer: 1 << 29, timeout: 120_000 });
  return { ...JSON.parse(stdout.trimEnd().split("\n").findLast((line) => line.startsWith("{"))), said: stderr + stdout };
}

cells.set(builds[0], path.join(root, builds[0], `${suite}.${id}.mjs`));
const usual = await timed(builds[0], []);
const plan = { groups: usual.groups.length, batch: usual.batch };
for (const build of builds) {
  const file = path.join(root, build, `modes.${suite}.mjs`);
  writeFileSync(file, `import * as api from "./quant.mjs";\nimport { run } from "../harness.mjs";\nrun(api, ${JSON.stringify(suite)}, ${JSON.stringify(id)}, false, ${JSON.stringify(plan)});\n`);
  cells.set(build, file);
  for (let i = 0; i < (ask === "shift" ? SHIFTS : 0); i++) {
    const shifted = path.join(root, build, `modes.${suite}.${i}.mjs`);
    writeFileSync(shifted, readFileSync(file, "utf8").replace("run(api,", () => `${filler(i)}run(api,`));
    cells.set(`${build}.shift${i}`, shifted);
  }
}
if (ask === "heap") {
  for (const build of builds) {
    for (const n of [100, 1000]) {
      const file = path.join(root, build, `modes.${suite}.before${n}.mjs`);
      writeFileSync(file, readFileSync(cells.get(build), "utf8").replace("run(api,", () => `globalThis.kept = Array.from({ length: ${n} }, (_, i) => api.signal(i));\nrun(api,`));
      cells.set(`${build}.before${n}`, file);
    }
  }
}
// The same program; the nodes are written down as they are made, and described at the end.
if (ask === "data") {
  for (const build of builds) {
    writeFileSync(cells.get(build), readFileSync(cells.get(build), "utf8").replace("run(api,", () => `const made = [];
const keep = (kind) => (...given) => { const node = api[kind](...given); made.push(node); return node; };
const at = (x) => (/0x[0-9a-f]+/.exec(describe(x)) ?? ["0"])[0];
const kept = { ...api, signal: keep("signal"), computed: keep("computed"), effect: keep("effect") };
print("DATA-BEFORE " + made.length);
run(kept,`) + `{
  const edges = [];
  for (const node of made) for (let e = node.firstDep; e !== null && e !== undefined; e = e.nextDep) edges.push(e);
  print("NODE " + describe(made[5]));
  print("NODES " + made.map(at).join(" "));
  print("EDGES " + edges.map(at).join(" "));
  print("FNS " + made.map((node) => at(node.fn)).join(" "));
}
`);
  }
}
try {
  writeFileSync(path.join(out, "options.txt"), execFileSync(jsc, ["--dumpOptions=3", "-e", "0"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
} catch (error) {
  writeFileSync(path.join(out, "options.txt"), `${error.stdout ?? ""}${error.stderr ?? ""}`);
}

const random = randomOf(seed);
const samples = [];
const broken = new Set();
for (let round = 0; round < processes; round++) {
  for (const level of shuffle(Object.keys(OPTIONS), random)) {
    if (broken.has(level)) continue;
    for (const build of shuffle(builds, random)) {
      try {
        const { ns, groups, said } = await timed(build, OPTIONS[level]);
        samples.push({ build, level, round, ns, groups, at: addresses(said) });
        const name = `${build}.${String(round).padStart(2, "0")}.${Math.round(ns)}`;
        if (ask === "shift" && round === 0 && level === "shift 0") writeFileSync(path.join(out, `${name}.txt`), said);
        if (ask === "where") {
          writeFileSync(path.join(out, `${name}.txt`), said);
          const ips = execFileSync("sh", ["-c", `perf script -i ${path.join(out, "perf.data")} -F ip,sym 2> /dev/null | sed 's/^ *//' | sort | uniq -c | sort -rn | head -4000`], { encoding: "utf8", maxBuffer: 1 << 28 });
          writeFileSync(path.join(out, `${name}.ips.txt`), ips);
        }
        if (ask === "say" || ask === "data") writeFileSync(path.join(out, `${build}.${String(round).padStart(2, "0")}.${Math.round(ns)}.txt`), said);
      } catch (error) {
        broken.add(level);
        console.log(`${level}: ${String(error.stderr || error.message).slice(0, 300)}`);
        break;
      }
    }
  }
}
writeFileSync(path.join(out, "modes.json"), JSON.stringify({ cpu: cpus()[0].model, suite, id, plan, builds, samples }) + "\n");
const row = (cells) => `| ${cells.join(" | ")} |`;
console.log(`## ${id}, ${ask}: ${cpus()[0].model}, ${processes} processes a cell\n\nslow processes, median us of all\n`);
console.log([row(["", ...builds]), row(["---", ...builds.map(() => "---:")])].join("\n"));
for (const level of Object.keys(OPTIONS)) {
  const of = samples.filter((s) => s.level === level);
  if (of.length === 0 || broken.has(level)) continue;
  const fast = of.map((s) => s.ns).sort((a, b) => a - b)[Math.floor(of.length / 10)];
  console.log(row([level, ...builds.map((build) => {
    const list = of.filter((s) => s.build === build).map((s) => s.ns);
    return `${list.filter((ns) => ns > 1.06 * fast).length}, ${(median(list) / 1000).toFixed(1)}`;
  })]));
}
