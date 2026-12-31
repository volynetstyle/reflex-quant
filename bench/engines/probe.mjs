// What a shell is, before its numbers are believed: its clock, its collector, and
// whether it compiles. Times one cell as it is and without a compiler.
//
//   node bench/engines/probe.mjs <engine>=<command> [...]
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(import.meta.dirname, "../../.cache/engines");
const { builds } = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
const file = path.join(dir, builds[0], "scenarios.stable.wide-8.mjs");
for (const arg of process.argv.slice(2)) {
  const at = arg.indexOf("=");
  const [engine, command] = [arg.slice(0, at), arg.slice(at + 1)];
  const node = engine === "node";
  const time = (flags, env) => {
    const { stdout, stderr, status } = spawnSync(command, [...(node ? ["--expose-gc"] : []), ...flags, ...(node ? [] : ["-m"]), file], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 120_000 });
    if (status !== 0) throw new Error(`${engine}: ${stderr || stdout}`);
    return JSON.parse(stdout.trim().split("\n").pop());
  };
  const usual = time([], {});
  const without = time(node ? ["--jitless"] : [], node ? {} : { JSC_useJIT: "0" });
  console.log(`${engine}: ${usual.ns.toFixed(1)} ns a step, ${without.ns.toFixed(1)} without a compiler; clock ${usual.clock}, collection ${usual.gc}`);
  console.log(`  first steps by groups, us: ${usual.groups.slice(0, 14).map((ms) => (ms * 1000).toFixed(1)).join(" ")}`);
  if (without.ns < usual.ns * 2) throw new Error(`${engine} does not compile here: its numbers would say nothing about a browser`);
  if (!node) {
    // The limits this engine inlines by, as it names them.
    const { stdout, stderr } = spawnSync(command, ["-e", "0"], { encoding: "utf8", env: { ...process.env, JSC_dumpOptions: "2" }, timeout: 60_000 });
    console.log((stdout + stderr).split("\n").filter((line) => /inlin|bytecodecost|threshold/i.test(line)).join("\n"));
  }
}
