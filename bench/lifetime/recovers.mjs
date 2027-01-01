//   node recovers.mjs <directory> <name>=<node> <name>=<node> ...      after run.mjs --build
//   THREAD=optimized_code.js node recovers.mjs ...   the example of the v8-dev thread of
//   2023 (github.com/kwasimensah/gc_removes_optimized_code) in place of ours: first as its
//   author wrote it, with gc() after each job, then its job with natural pauses.
// Every binary takes its turn in every round. Then one traced process each for the compiler.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
const here = import.meta.dirname;
const out = path.resolve(process.argv[2]);
mkdirSync(out, { recursive: true });
const nodes = process.argv.slice(3).map((a) => a.split("="));
const bundle = (name) => path.join(here, "../../.cache/lifetime", `${name}.mjs`);
let loads = { "no library": "ast", "no library, kept": "ast-kept", Quant: bundle("as-it-is"), "Quant, an edge kept": bundle("1-edge-two-nodes") };
const ROUNDS = 5;
const sh = (file, args) => execFileSync(file, args, { encoding: "utf8", maxBuffer: 1 << 29 });
const last = (said) => JSON.parse(said.trimEnd().split("\n").at(-1));
const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const f = (x, d = 1) => x.toFixed(d);

const forced = {};
if (process.env.THREAD) {
  const source = readFileSync(process.env.THREAD, "utf8").replaceAll("\r\n", "\n");
  const change = (text, from, to) => { if (text.split(from).length !== 2) throw new Error(`not once: ${from}`); return text.replace(from, () => to); };
  // Its author's own remedy is a line that is commented out.
  const sources = { "2023 example": source, "2023 example, its line uncommented": change(source, "\n//const forceReference", "\nconst forceReference") };
  const file = (name, text) => { const to = path.join(out, `${name.replace(/\W+/g, "-")}.cjs`); writeFileSync(to, text); return to; };
  loads = {};
  for (const [name, text] of Object.entries(sources)) {
    loads[name] = file(name, change(text, "\nmain();", "\nmodule.exports = runJob;\n// main() no longer stands in this frame, so the frame does not keep it.\nif (typeof forceReference !== \"undefined\") globalThis.kept = forceReference;"));
    const timed = change(change(text, "        runJob();\n", "        const from = performance.now();\n        runJob();\n        times.push(performance.now() - from);\n"), "\nmain();", "\nconst times = [];\nmain();\nconsole.log(JSON.stringify(times.slice(500).sort((a, b) => a - b)[250] * 1000));");
    forced[name] = { plain: file(`${name} as written`, text), timed: file(`${name} timed`, timed) };
  }
}
const pauses = process.env.THREAD ? [1, 2, 3, 4, 8] : [1, 3];
const jobs = [];
for (const [name, file] of nodes) for (const [load, arg] of Object.entries(loads)) for (const n of pauses) jobs.push({ name, file, load, arg, n, got: [] });
for (let r = 0; r < ROUNDS; r++) for (let k = 0; k < jobs.length; k++) { const j = jobs[(k * 7 + r) % jobs.length]; j.got.push(last(sh(j.file, [path.join(here, "recover.mjs"), j.arg, String(j.n)]))); }

// Line buffering, or V8's lines and ours would not come in order.
function compiler(job) {
  const said = sh("stdbuf", ["-oL", job.file, "--trace-opt", "--trace-deopt", path.join(here, "recover.mjs"), job.arg, String(job.n)]);
  writeFileSync(path.join(out, `trace ${job.name} ${job.load} ${job.n}.txt`), said.replace(/^\[\{.*$/m, ""));
  const sum = { first: { main: 0, background: 0, jobs: 0 }, late: { main: 0, background: 0, jobs: 0 } };
  let window = null, lost = 0;
  for (const line of said.split("\n")) {
    const w = /^window (\w+)/.exec(line);
    if (w) window = w[1] === "end" ? null : w[1];
    if (/marking dependent code.*weak/.test(line)) lost++;
    const took = /(?:completed compiling|completed optimizing).*took ([\d., ]+) ms/.exec(line);
    if (took === null || window === null) continue;
    const t = took[1].split(",").map(Number);
    const s = sum[window];
    // Prepare and finalize stop the program; execute runs on another thread. Baseline code has one number.
    if (t.length === 3) { s.main += t[0] + t[2]; s.background += t[1]; } else s.main += t[0];
    s.jobs++;
  }
  for (const s of Object.values(sum)) for (const k in s) s[k] /= 9;
  return { ...sum, lost };
}
const lines = [`## ${cpus()[0].model}`, "", ...nodes.map(([name, file]) => `- ${name}: ${sh(file, ["-p", "process.version + ', V8 ' + process.versions.v8"]).trim()}`), "",
  "Per pause; ms, medians of the processes' medians. Compiler: one traced process, mean of 9 pauses.", "",
  "| | full collections | first 300 | next 2000 | late 300 | extra in the first 300 | of it: collector | compiler, main thread | compiler, other thread | compiled | the rest | lost in 9 pauses | machine code freed in the pause, KB |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"];
for (const j of jobs) {
  const of = (pick) => median(j.got.map((cycles) => median(cycles.slice(1).map(pick))));
  const c = (j.compiler = compiler(j));
  const [first, late] = [of((x) => x.first.ms), of((x) => x.late.ms)];
  const extra = of((x) => x.first.ms - x.late.ms), gc = of((x) => x.first.gc - x.late.gc), main = c.first.main - c.late.main;
  const freed = of((x) => x.before.machine - x.after.machine) / 1024;
  j.extra = extra;
  lines.push(`| ${j.name}, ${j.load} | ${j.n} | ${f(first)} | ${f(of((x) => x.between))} | ${f(late)} | ${f(extra)} | ${f(gc)} | ${f(main)} | ${f(c.first.background - c.late.background)} | ${f(c.first.jobs - c.late.jobs)} | ${f(extra - gc - main)} | ${c.lost} | ${f(freed, 0)} |`);
}
if (process.env.THREAD) {
  lines.push("", "With gc() after each job, as its author wrote it", "", "| | us a job | functions optimized | code lost |", "| --- | ---: | ---: | ---: |");
  for (const [load, { plain, timed }] of Object.entries(forced)) for (const [name, file] of nodes) {
    const us = median(Array.from({ length: 5 }, () => last(sh(file, ["--expose-gc", timed]))));
    const said = sh(file, ["--expose-gc", "--trace-opt", "--trace-deopt", plain]);
    const [made, lost] = [/completed (?:compiling|optimizing)/g, /marking dependent code.*weak/g].map((r) => (said.match(r) ?? []).length);
    lines.push(`| ${name}, ${load} | ${f(us)} | ${made} | ${lost} |`);
  }
}
lines.push("", "How it comes back: ms for 25 requests, one after another", "");
for (const j of jobs.filter((x) => x.n === 3)) lines.push(`- ${j.name}, ${j.load}: ${Array.from({ length: 12 }, (_, b) => f(median(j.got.map((cs) => median(cs.slice(1).map((x) => x.first.bins[b])))), 2)).join(" ")}`);
if (!process.env.THREAD) {
lines.push("", "60 dropped objects with an accessor that holds 2 MB, each read by optimized code: heap in MB after each natural full collection", "");
var leak = {};
for (const [name, file] of nodes) { leak[name] = [1, 2, 3].map(() => last(sh(file, [path.join(here, "leak.mjs")]))); lines.push(`- ${name}: ${leak[name].map((l) => l.join(" ")).join(" / ")}`); }
}
writeFileSync(path.join(out, "recover.json"), JSON.stringify({ jobs, leak }));
writeFileSync(path.join(out, "recover.md"), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
