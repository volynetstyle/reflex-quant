// How long V8's knowledge of a class lives, and its code with it.
//   node bench/lifetime/run.mjs <directory>
// Builds Quant with one thing changed each, runs everything in fresh processes, and
// counts the functions V8 threw away with a second run under --trace-deopt.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
const here = import.meta.dirname;
const root = path.resolve(here, "../..");
const out = path.resolve(process.argv[2] ?? "artifacts");
const cache = path.join(root, ".cache/lifetime");
if (process.argv[2] !== "--build") mkdirSync(out, { recursive: true });
mkdirSync(cache, { recursive: true });
const { outputFiles } = await build({ entryPoints: [path.join(root, "src/index.ts")], bundle: true, write: false, format: "esm", target: "es2022", define: { __DEV__: "false", __STATS__: "false" }, minifySyntax: true });
const text = outputFiles[0].text;
const cls = /(?:var|let|const) (\w+) = class(?: \w+)? \{\s*constructor\(([^)]*)\) \{([^}]*)\}\s*\};?|class (\w+) \{\s*constructor\(([^)]*)\) \{([^}]*)\}\s*\}/.exec(text);
if (cls === null) throw new Error("no class Edge in the bundle");
const [name, params, body] = cls[1] ? cls.slice(1, 4) : cls.slice(4, 7);
const fields = [...body.matchAll(/this\.(\w+) = (\w+)/g)].map((m) => [m[1], m[2]]);
if (fields.length !== 7) throw new Error(`fields: ${body}`);
const keep = (what) => `${text}\nglobalThis.kept = (() => { ${what} })();\n`;
const two = "const a = createNode(null, 1, 0), b = createNode(() => 1, 1, 0);";
const edge = `new ${name}(a, 0, null, b, null, null)`;
const swap = (made, call = "") => text.replace(cls[0], () => made).replaceAll(`new ${name}(`, `${call || `new ${name}`}(`);
const literal = `{ ${fields.map(([k, v]) => `${k}: ${v}`).join(", ")} }`;
const variants = {
  "as it is": text,
  "1 edge, ends null": keep(`return new ${name}(null, 0, null, null, null, null);`),
  "1 edge, ends {}": keep(`return new ${name}({}, 0, null, {}, null, null);`),
  "1 edge, one node at both ends": keep(`const a = createNode(null, 1, 0); return new ${name}(a, 0, null, a, null, null);`),
  "1 edge, two nodes": keep(`${two} return ${edge};`),
  "nodes only": keep(`${two} return [a, b];`),
  "live graph": keep("const s = signal(1), c = computed(() => readSignal(s)); effect(() => void compute(c)); return [s, c];".replace(/\b(signal|computed|readSignal|effect|compute)\(/g, (_, n) => `${local(n)}(`)),
  "2 an edge with one more field": keep(`${two} return Object.assign(${edge}, { more: 1 });`),
  "2 same form, not by the constructor": keep(`${two} const e = Object.create(${name}.prototype); ${fields.map(([k]) => `e.${k} = ${{ from: "a", to: "b", ver: "0" }[k] ?? "null"};`).join(" ")} return e;`),
  "3 literal": swap(`function ${name}(${params}) { return ${literal}; }`, name),
  "3 class that returns a literal": swap(`var ${name} = class { constructor(${params}) { return ${literal}; } };`),
  "3 class with declared fields": swap(`var ${name} = class { ${fields.map(([k]) => `${k};`).join(" ")} constructor(${params}) { ${body} } };`),
};
function local(exported) {
  const list = /export \{([\s\S]*?)\}/.exec(text)[1].split(",").map((x) => x.trim().split(/\s+as\s+/));
  return list.find((x) => x.at(-1) === exported)[0];
}
const files = {};
for (const [variant, source] of Object.entries(variants)) writeFileSync((files[variant] = path.join(cache, `${variant.replace(/\W+/g, "-")}.mjs`)), source);
if (process.argv[2] === "--build") process.exit();

const run = (script, args, flags = []) => execFileSync(process.execPath, ["--expose-gc", ...flags, path.join(here, script), ...args], { encoding: "utf8", maxBuffer: 1 << 29 });
const last = (said) => JSON.parse(said.trimEnd().split("\n").findLast((line) => line.startsWith("{")));
const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
function thrown(said) {
  const by = {};
  for (const m of said.matchAll(/marking dependent code .*?<Code (\w+)>.*?<SharedFunctionInfo ?([^>]*)>.*?reason: ([^\]]*)\]/g)) { const k = `${m[2] || "(anonymous)"}, ${m[1]}, ${m[3]}`; by[k] = (by[k] ?? 0) + 1; }
  return by;
}
const weak = (by) => Object.entries(by).reduce((sum, [k, n]) => sum + (k.includes("weak") ? n : 0), 0);
const result = { cpu: cpus()[0].model, node: process.version, v8: process.versions.v8, minimal: {}, quant: {}, served: {} };
const lines = [`## ${process.version}, V8 ${process.versions.v8}, ${result.cpu}`, ""];
const cells = (jobs, rounds) => { const got = jobs.map(() => []); for (let r = 0; r < rounds; r++) for (let k = 0; k < jobs.length; k++) { const i = (k + r) % jobs.length; got[i].push(last(run(...jobs[i]))); } return got; };

const minimal = ["class", "literal", "literal with a prototype", "an instance is kept", "an instance with one more field is kept", "an object of the same form is kept", "an instance with half of the fields is kept"];
let jobs = minimal.flatMap((v) => ["gc", "none"].map((c) => ["minimal.mjs", [v, c]]));
let got = cells(jobs, 7);
lines.push("| without Quant | us, collected | us, not | code thrown away |", "| --- | ---: | ---: | ---: |");
minimal.forEach((v, i) => {
  const by = thrown(run("minimal.mjs", [v, "gc"], ["--trace-deopt"]));
  const [a, b] = [0, 1].map((c) => median(got[2 * i + c].map((x) => x.us)));
  result.minimal[v] = { gc: a, none: b, by };
  lines.push(`| ${v} | ${a.toFixed(1)} | ${b.toFixed(1)} | ${weak(by)} |`);
});
const names = Object.keys(variants);
jobs = names.flatMap((v) => ["disposed", "standing"].map((m) => ["quant.mjs", [files[v], m]]));
got = cells(jobs, 9);
lines.push("", "| Quant | us a write, all disposed and collected | us a write, standing graph | code thrown away |", "| --- | ---: | ---: | ---: |");
names.forEach((v, i) => {
  const by = thrown(run("quant.mjs", [files[v], "disposed"], ["--trace-deopt"]));
  const [a, b] = [0, 1].map((c) => median(got[2 * i + c].map((x) => x.us)));
  result.quant[v] = { disposed: a, standing: b, by, all: got.slice(2 * i, 2 * i + 2).map((l) => l.map((x) => x.us)) };
  lines.push(`| ${v} | ${a.toFixed(1)} | ${b.toFixed(1)} | ${weak(by)} |`);
});
lines.push("", "Thrown away as it is:", "", ...Object.entries(result.quant["as it is"].by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `- ${n} x ${k}`));
lines.push("", "| requests, nobody calls the collector | us a request, median | mean | requests | full collections | code thrown away |", "| --- | ---: | ---: | ---: | ---: | ---: |");
for (const how of ["alone", "overlap", "lasting"]) for (const v of ["as it is", "1 edge, two nodes"]) {
  const list = Array.from({ length: 3 }, () => last(run("quant.mjs", [files[v], `served:${how}`])));
  const said = run("quant.mjs", [files[v], `served:${how}`], ["--trace-deopt"]);
  const by = thrown(said);
  result.served[`${how}, ${v}`] = { list, by };
  lines.push(`| ${how}, ${v} | ${median(list.map((x) => x.us)).toFixed(0)} | ${median(list.map((x) => x.mean)).toFixed(0)} | ${median(list.map((x) => x.requests))} | ${median(list.map((x) => x.major))} | ${weak(by)} |`);
}
writeFileSync(path.join(out, "lifetime.json"), JSON.stringify(result, null, 1));
writeFileSync(path.join(out, "lifetime.md"), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
