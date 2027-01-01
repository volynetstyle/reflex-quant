// A row with two modes: how often a build is in the slow one, and what decides it.
//
//   node bench/engines/build.mjs <name>=<checkout> [...]
//   node bench/engines/modes.mjs --jsc <shell> --ask builds|options|say
//     [--suite scaling] [--id diamonds@1024] [--processes 24] [--seed 1] --out <directory>
//
//   builds    every build as it is
//   options   the same builds with one thing of the engine changed
//   say       the engine reports every compilation; kept whole for every process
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

const OPTIONS = {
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
const execute = promisify(execFile);
const cells = new Map();
async function timed(build, flags) {
  const given = flags.filter((flag) => flag.startsWith("--"));
  const before = flags.includes("setarch") ? ["setarch", "-R"] : flags.includes("taskset") ? ["taskset", "-c", "1"] : [];
  const [command, ...rest] = [...before, jsc, ...given, "-m", cells.get(build)];
  const { stdout, stderr } = await execute(command, rest, { encoding: "utf8", maxBuffer: 1 << 29, timeout: 120_000 });
  return { ...JSON.parse(stdout.trimEnd().split("\n").pop()), said: stderr + stdout };
}

cells.set(builds[0], path.join(root, builds[0], `${suite}.${id}.mjs`));
const usual = await timed(builds[0], []);
const plan = { groups: usual.groups.length, batch: usual.batch };
for (const build of builds) {
  const file = path.join(root, build, `modes.${suite}.mjs`);
  writeFileSync(file, `import * as api from "./quant.mjs";\nimport { run } from "../harness.mjs";\nrun(api, ${JSON.stringify(suite)}, ${JSON.stringify(id)}, false, ${JSON.stringify(plan)});\n`);
  cells.set(build, file);
}
try {
  writeFileSync(path.join(out, "options.txt"), execFileSync(jsc, ["--options"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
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
        samples.push({ build, level, round, ns, groups });
        if (ask === "say") writeFileSync(path.join(out, `${build}.${String(round).padStart(2, "0")}.${Math.round(ns)}.txt`), said);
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
