// Correctness preflight: every suite and every cost cell, without timings.
// Node subprocesses and argument arrays work on Windows, macOS and Linux.
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const run = (file, args = []) => execFileSync(process.execPath, [path.join(root, file), ...args], { cwd: root, stdio: "inherit" });
const args = process.argv.slice(2);
const main = args.indexOf("--main");
run("bench/build.mjs", main < 0 ? [] : args.slice(main, main + 2));
run("bench/cost/build.mjs");
// Every suite that a report or a research note measures; --smoke keeps one cell each.
const smoke = {
  mechanisms: "^read\\.signal$",
  scenarios: "^static\\.read-clean$",
  scaling: "^shuffle@16$",
  topologies: "^topo\\.profile-chain$",
  tradeoffs: "^swaps@1$",
  repair: "^aligned\\.hit-repeat$",
};
for (const [suite, cell] of Object.entries(smoke)) {
  run("bench/run.mjs", ["--suite", suite, "--verify-only", ...(args.includes("--smoke") ? ["--only", cell] : [])]);
}
const probes = process.argv.includes("--smoke")
  ? ["leaf", "decompose"]
  : ["regime", "layout", "decompose", "leaf", "lower-bound", "surface", "reorder"];
for (const probe of probes) run("bench/cost/run.mjs", [probe, "--verify-only"]);
