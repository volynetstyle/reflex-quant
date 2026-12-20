// node research/callable-lowering-ab.mjs <dist> [rounds], with <dist> a feat/callable-handles build
// (needs dist/core.js and dist/index.js). Variants core / main / lowered, each in a fresh process, order rotated per round.
// "lowered" is what a binding-level transform can emit:
// standalone bindings (_S, RS) on core, array-held instances (_C, RC) callable.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const here = import.meta.dirname;
const [, , dist, ROUNDS = "10"] = process.argv;
const tpl = readFileSync(path.join(here, "callable-lowering-models.tpl.mjs"), "utf8")
  .replace("__CORE__", pathToFileURL(path.join(dist, "core.js")).href)
  .replace("__MAIN__", pathToFileURL(path.join(dist, "index.js")).href);
const core = { SIG: "cSignal", COMP: "cComputed", SET: "cSet", UPD: "cUpdate", R: "cRead($1)" };
const main = { SIG: "mSignal", COMP: "mComputed", SET: "mSet", UPD: "mUpdate", R: "$1()" };
const variants = { core: [core, core], main: [main, main], lowered: [core, main] };
const files = {};
for (const [name, [s, c]] of Object.entries(variants)) {
  let src = tpl.replace(/RS\(([^()]*)\)/g, s.R).replace(/RC\(([^()]*)\)/g, c.R);
  for (const k of ["SIG", "COMP", "SET", "UPD"]) src = src.replaceAll(`${k}_S(`, `${s[k]}(`).replaceAll(`${k}_C(`, `${c[k]}(`);
  files[name] = path.join(tmpdir(), `callable-lowering.${name}.mjs`);
  writeFileSync(files[name], src);
}
const cfg = { life: ["3000", "600"], fireflies: ["40000", "8000"] };
const med = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const names = Object.keys(variants);

for (const model of Object.keys(cfg)) {
  const res = Object.fromEntries(names.map((v) => [v, []]));
  const ratio = { main: [], lowered: [] };
  for (let k = 0; k < +ROUNDS; k++) {
    const order = names.map((_, i) => names[(i + k) % names.length]);
    const got = {};
    for (const v of order) {
      got[v] = JSON.parse(execFileSync(process.execPath, ["--expose-gc", files[v], model, ...cfg[model]], { encoding: "utf8" }));
      res[v].push(got[v]);
    }
    for (const v of names) if (got[v].sink !== got.core.sink) throw new Error(`${model}: ${v} diverges`);
    for (const v of ["main", "lowered"]) ratio[v].push(got[v].per / got.core.per);
  }
  const f = (v, key) => med(res[v].map((r) => r[key]));
  const rr = (v) => `${med(ratio[v]).toFixed(3)} [${Math.min(...ratio[v]).toFixed(3)}..${Math.max(...ratio[v]).toFixed(3)}]`;
  console.log(`${model}: step ms core ${f("core", "per").toFixed(4)} main ${f("main", "per").toFixed(4)} lowered ${f("lowered", "per").toFixed(4)}`);
  console.log(`  vs core: main ${rr("main")}, lowered ${rr("lowered")}`);
  console.log(`  build ms ${names.map((v) => `${v} ${f(v, "build").toFixed(1)}`).join(", ")}; heap KiB ${names.map((v) => `${v} ${(f(v, "heap") / 1024).toFixed(0)}`).join(", ")}`);
}
