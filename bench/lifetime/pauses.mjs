//   node bench/lifetime/pauses.mjs <directory> work|idle      after run.mjs --build
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? "artifacts");
mkdirSync(out, { recursive: true });
const bundle = (name) => path.join(here, "../../.cache/lifetime", `${name.replace(/\W+/g, "-")}.mjs`);
const run = async (variant, mode, flags = []) => (await promisify(execFile)(process.execPath, [...flags, path.join(here, "pause.mjs"), bundle(variant), mode], { encoding: "utf8", maxBuffer: 1 << 29 })).stdout;
const last = (said) => JSON.parse(said.trimEnd().split("\n").findLast((line) => line.startsWith("{")));
const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
// What was thrown away for a dead map, in a pause and while requests ran.
function weak(said) {
  let paused = true, inPause = 0, inBurst = 0;
  for (const line of said.slice(said.indexOf("after pause 0") - 1).split("\n")) {
    if (line.startsWith("after pause")) paused = false;
    else if (line.startsWith("before pause")) paused = true;
    else if (/marking dependent code.*weak/.test(line)) paused ? inPause++ : inBurst++;
  }
  const start = (said.slice(0, said.indexOf("after pause 0")).match(/marking dependent code.*weak/g) ?? []).length;
  return `${start + inPause} + ${inBurst}`;
}
const variants = ["as it is", "1 edge, two nodes", "3 literal"];
const lines = [`## ${process.version}, V8 ${process.versions.v8}, ${cpus()[0].model}`, "", "| pause | variant | first 300 requests, ms | later 300, ms | full collections in a pause | thrown away, in a pause + in requests |", "| --- | --- | ---: | ---: | ---: | ---: |"];
const all = {};
const idle = process.argv[3] === "idle";
for (const mode of idle ? ["idle:12", "idle:30"] : ["work:1", "work:2", "work:3", "work:4", "work:8"]) {
  const got = Object.fromEntries(variants.map((v) => [v, []]));
  // Waiting costs no processor: three idle processes stand side by side on four cores.
  if (idle) await Promise.all(variants.map(async (v) => got[v].push(last(await run(v, mode)))));
  else for (let r = 0; r < 3; r++) for (const v of variants) got[v].push(last(await run(v, mode)));
  const traced = await Promise.all(variants.map((v) => run(v, mode, ["--trace-deopt"])));
  for (const [i, v] of variants.entries()) {
    const thrown = weak(traced[i]);
    all[`${mode}, ${v}`] = { got: got[v], thrown };
    lines.push(`| ${mode} | ${v} | ${median(got[v].map((x) => x.first)).toFixed(1)} | ${median(got[v].map((x) => x.late)).toFixed(1)} | ${got[v][0].seen.join(" ")} | ${thrown} |`);
  }
}
writeFileSync(path.join(out, "pauses.json"), JSON.stringify(all, null, 1));
writeFileSync(path.join(out, "pauses.md"), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
