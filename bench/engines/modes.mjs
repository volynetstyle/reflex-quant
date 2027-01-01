// A row with two modes: how often a build is in the slow one, and what decides it.
//
//   node bench/engines/build.mjs <name>=<checkout> [...]
//   node bench/engines/modes.mjs --jsc <shell> --ask builds|options|say|shift|where|data|heap|store|moved|frames|shaken|halves|pads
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
//   store     the processor's loads wait for every earlier store (frames.c)
//   moved     in one process, again and again: its code or its data gets other
//             physical frames under the same addresses (frames.c)
//   frames    the same with data only; the frames of all its pages are kept, and where
//             the nodes, the edges and the code lie
//   shaken    other frames, or the same frames after something else: the TLB emptied,
//             the caches filled with other data, other branches taken
//   halves    other frames for a random half of the data, many times: the pages that
//             are in every half that changed the mode are the ones that decide it
//   pads      the same bundle with 0 to 9 more variables in the module, never used: the
//             kernel's own variables then lie elsewhere. The code of the first round is kept
//
// Every process takes the same steps, one process at a time, in an order drawn from
// the seed. A process is slow above 1.06 times the fastest tenth of its option.
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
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
  store: { usual: [], "loads wait for stores": ["waiting"] },
  moved: { moved: ADDRESSES },
  frames: { moved: ADDRESSES },
  shaken: { shaken: [] },
  halves: { halves: ADDRESSES },
  pads: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`${i} more`, [...ADDRESSES, `pad${i}`]])),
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
const frames = path.join(root, "frames");
if (["store", "moved", "frames", "shaken", "halves"].includes(ask)) execFileSync("cc", ["-O1", "-o", frames, path.join(import.meta.dirname, "frames.c")], { stdio: "inherit" });
/** What is done to the process after each phase. `none` stops it as well. */
const HALVES = 48;
const listed = ask === "frames" || ask === "halves";
const MOVES = ask === "halves" ? Array.from({ length: HALVES }, (_, i) => `half ${i + 1}`) : ask === "frames" ? Array(14).fill("data") : ["none", "code", "code", "data", "code", "none", "data", "code", "code", "none", "data", "code", "data", "none", "code", "code", "none", "code", "data", "code"];
const SHAKEN = ["none", "data", "back", "caches", "branches"];
const alive = ["moved", "frames", "shaken", "halves"].includes(ask);
/** The process that runs the engine: a shell script may have started it. */
function leaf(pid) {
  for (;;) {
    const child = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(" ")[0];
    if (!child) return pid;
    pid = Number(child);
  }
}
/** One process that waits after every phase until its pages were moved. */
function movedProcess(build, flags) {
  return new Promise((resolve, reject) => {
    const child = spawn(jsc, [...flags, "-m", path.join(root, build, "moved.mjs")], { stdio: ["pipe", "pipe", "pipe"] });
    const phases = [];
    const moves = ask === "shaken" ? shuffle(SHAKEN.flatMap((move) => [move, move, move, move]), random) : MOVES;
    let said = "";
    let errors = "";
    let rest = "";
    const limit = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.stderr.setEncoding("utf8").on("data", (text) => (errors += text));
    child.stdout.setEncoding("utf8").on("data", (text) => {
      said += text;
      rest += text;
      for (let end; (end = rest.indexOf("\n")) >= 0; rest = rest.slice(end + 1)) {
        const ns = /^PHASE ([\d.]+)$/.exec(rest.slice(0, end))?.[1];
        if (ns === undefined) continue;
        const move = moves[phases.length] ?? null;
        const phase = { ns: Number(ns), then: move, did: "" };
        phases.push(phase);
        if (move === null) { child.stdin.end("\n"); continue; }
        try {
          phase.did = execFileSync("sudo", [frames, "move", String(leaf(child.pid)), ...({ back: ["data", "back"], caches: ["none"], branches: ["none"] }[move] ?? (ask === "halves" ? ["data", ...move.split(" ")] : [move])), ...(ask === "frames" ? ["list"] : [])], { encoding: "utf8", maxBuffer: 1 << 26 }).trim();
          child.stdin.write(`${move}\n`);
        } catch (error) {
          child.kill("SIGKILL");
          reject(error);
        }
      }
    });
    child.on("close", (code) => {
      clearTimeout(limit);
      if (code !== 0 || phases.length !== moves.length + 1) reject(new Error(`ended with ${code} after ${phases.length} phases: ${errors.slice(-300)}`));
      else resolve({ ns: phases[0].ns, groups: [], phases, said: errors + said });
    });
  });
}
const cells = new Map();
async function timed(build, flags) {
  const given = flags.filter((flag) => flag.startsWith("--"));
  const shift = flags.find((flag) => /^(?:shift|before|pad)/.test(flag));
  const before = flags.includes("perf") ? ["perf", "record", "-q", "-e", "cpu-clock", "-F", "15000", "-o", path.join(out, "perf.data")] : flags.includes("setarch") ? ["setarch", "-R"] : flags.includes("waiting") ? [frames, "waiting"] : flags.includes("taskset") ? ["taskset", "-c", "1"] : [];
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
if (ask === "pads") {
  for (const build of builds) {
    for (let i = 0; i < 10; i++) {
      const names = Array.from({ length: i }, (_, k) => `pad${k}`);
      writeFileSync(path.join(root, build, `pad${i}.mjs`), `${names.map((name) => `let ${name} = 0;\n`).join("")}${i === 0 ? "" : `globalThis.pads = () => [${names.map((name) => `++${name}`).join(", ")}];\n`}${readFileSync(path.join(root, build, "quant.mjs"), "utf8")}`);
      const file = path.join(root, build, `modes.${suite}.pad${i}.mjs`);
      writeFileSync(file, readFileSync(cells.get(build), "utf8").replace("./quant.mjs", `./pad${i}.mjs`));
      cells.set(`${build}.pad${i}`, file);
    }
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
if (alive) {
  await createRequire(import.meta.url)("esbuild").build({
    stdin: {
      contents: `import { suites } from "../suites.mjs";
import { clock, median } from "../sample.mjs";
export function run(api, suite, id, plan, phases) {
  const [, now] = clock();
  const step = suites[suite].find((scenario) => scenario.id === id).setup(api);
  const other = new Int32Array(1 << 24);
  let sink = 0;
  let i = 1;
  for (let size = 1, k = 0; k < plan.groups; k++, size *= 2) for (let j = 0; j < size; j++) sink = (sink + step(i++)) | 0;
  globalThis.gc();
  for (let phase = 0; phase < phases; phase++) {
    const samples = [];
    for (let s = 0; s < 14; s++) {
      const t = now();
      for (let k = 0; k < plan.batch; k++) sink = (sink + step(i++)) | 0;
      if (s >= 5) samples.push(((now() - t) * 1e6) / plan.batch);
    }
    print("PHASE " + median(samples));
    const then = readline();
    if (then === "caches") for (let k = 0; k < other.length; k += 8) sink = (sink + ++other[k]) | 0;
    if (then === "branches") for (let k = 0; k < 20; k++) {
      let x = k + 1;
      const list = Array.from({ length: 10000 }, () => (x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff));
      sink = (sink + list.sort((a, b) => (a & 4095) - (b & 4095) || a - b)[0]) | 0;
    }
  }
  print("SINK " + sink);
}
export function kept(api) {
  const made = [];
  const keep = (kind) => (...given) => { const node = api[kind](...given); made.push(node); return node; };
  const at = (x) => (/0x[0-9a-f]+/.exec(describe(x)) ?? ["0"])[0];
  const where = () => {
    const edges = [];
    for (const node of made) for (let e = node.firstDep; e !== null && e !== undefined; e = e.nextDep) edges.push(e);
    print("NODES " + made.map(at).join(" "));
    print("EDGES " + edges.map(at).join(" "));
    print("FNS " + made.map((node) => at(node.fn)).join(" "));
  };
  return [{ ...api, signal: keep("signal"), computed: keep("computed"), effect: keep("effect") }, where];
}
`,
      resolveDir: import.meta.dirname,
      loader: "js",
    },
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    outfile: path.join(root, "moved.mjs"),
    logLevel: "warning",
  });
  for (const build of builds) writeFileSync(path.join(root, build, "moved.mjs"), `import * as api from "./quant.mjs";\nimport { kept, run } from "../moved.mjs";\nconst [noted, where] = kept(api);\nrun(${listed ? "noted" : "api"}, ${JSON.stringify(suite)}, ${JSON.stringify(id)}, ${JSON.stringify(plan)}, ${ask === "shaken" ? 4 * SHAKEN.length + 1 : MOVES.length + 1});\n${listed ? "where();\n" : ""}`);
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
        const { ns, groups, phases, said } = await (alive ? movedProcess : timed)(build, OPTIONS[level]);
        samples.push({ build, level, round, ns, groups, phases, at: addresses(said) });
        const name = `${build}.${String(round).padStart(2, "0")}.${Math.round(ns)}`;
        if (ask === "shift" && round === 0 && level === "shift 0") writeFileSync(path.join(out, `${name}.txt`), said);
        if (ask === "pads" && round === 0) writeFileSync(path.join(out, `${build}-${level.split(" ")[0]}.${Math.round(ns)}.txt`), said);
        if (ask === "where") {
          writeFileSync(path.join(out, `${name}.txt`), said);
          const ips = execFileSync("sh", ["-c", `perf script -i ${path.join(out, "perf.data")} -F ip,sym 2> /dev/null | sed 's/^ *//' | sort | uniq -c | sort -rn | head -4000`], { encoding: "utf8", maxBuffer: 1 << 28 });
          writeFileSync(path.join(out, `${name}.ips.txt`), ips);
        }
        if (ask === "say" || ask === "data" || ask === "moved" || listed) writeFileSync(path.join(out, `${build}.${String(round).padStart(2, "0")}.${Math.round(ns)}.txt`), said);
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
if (alive && ask !== "halves") {
  // From one phase to the next: a mode that stays, and a mode drawn again.
  const all = samples.flatMap((s) => s.phases.map((phase) => phase.ns)).sort((a, b) => a - b);
  const limit = 1.06 * all[Math.floor(all.length / 10)];
  console.log(`\n${row(["", "what was done", "fast, then fast", "fast, then slow", "slow, then fast", "slow, then slow"])}\n${row(["---", "---", "---:", "---:", "---:", "---:"])}`);
  for (const build of builds) {
    for (const move of ask === "shaken" ? SHAKEN : ["none", "data", "code"]) {
      const seen = [0, 0, 0, 0];
      for (const { phases } of samples.filter((s) => s.build === build)) {
        for (let i = 0; i + 1 < phases.length; i++) if (phases[i].then === move) seen[2 * (phases[i].ns > limit) + (phases[i + 1].ns > limit)]++;
      }
      console.log(row([build, move, ...seen]));
    }
  }
  const did = samples.flatMap((s) => s.phases).filter((phase) => phase.did);
  for (const move of ["data", "code", "back"]) console.log(`\n${move}: ${did.find((phase) => phase.then === move)?.did.split(" code")[0]}`);
}
