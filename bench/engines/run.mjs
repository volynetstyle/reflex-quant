// Times every cell of build.mjs in every engine, one fresh process each.
//
//   node bench/engines/run.mjs [--rounds 9] [--seed <n>] [--shard <k>/<n>]
//     [--only <regex>] [--same-past] [--out <file.json>] <engine>=<command> [...]
//
// An engine is `node`, or a shell that runs a module with -m. Verification comes
// first: every engine and build gives the same results and runs the same callbacks,
// or nothing is timed. In a round the builds of a row run one after the other in
// one engine, in an order drawn from the seed, so a ratio is between neighbours.
// --rounds 0 only verifies.
//
// A process warms up for a time, so a faster build takes more steps before it is
// timed. With --same-past the first build says once for each row and engine how many
// steps those are, and every process of the row takes exactly as many.
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { integer, option, pool, randomOf, shuffle } from "../protocol.mjs";

const args = process.argv.slice(2);
const dir = path.resolve(import.meta.dirname, "../../.cache/engines");
const rounds = integer(option(args, "--rounds", 9), "--rounds", 0);
const seed = integer(option(args, "--seed", 625341585), "--seed", 0, 0xffffffff);
const [shard, shards] = option(args, "--shard", "0/1").split("/").map(Number);
const only = new RegExp(option(args, "--only", "."));
const out = option(args, "--out", null);
const same = args.includes("--same-past");
const engines = args.filter((arg) => /^\w+=./.test(arg)).map((arg) => [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]);
const { builds, rows: all } = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
const rows = all.filter(([, id], i) => i % shards === shard && only.test(id));
if (engines.length === 0 || rows.length === 0) throw new Error("name an engine, <engine>=<command>, and leave a row");

const execute = promisify(execFile);
async function run([engine, command], build, [suite, id], kind = "") {
  const file = path.join(dir, build, `${suite}.${id}${kind}.mjs`);
  const { stdout } = await execute(command, [engine === "node" ? "--expose-gc" : "-m", file], { encoding: "utf8", timeout: 120_000 });
  const line = stdout.trim().split("\n").pop();
  if (!line.startsWith("{")) throw new Error(`${engine}, ${build}, ${id}: ${stdout}`);
  return JSON.parse(line);
}

const checks = rows.flatMap((row) => engines.flatMap((engine) => builds.filter((name) => !name.endsWith("-again")).map((build) => [engine, build, row])));
const found = await pool(checks, availableParallelism(), async ([engine, build, row]) => JSON.stringify(await run(engine, build, row, ".verify")));
const expected = new Map();
const different = [];
checks.forEach(([[engine], build, [suite, id]], i) => {
  const key = `${suite}/${id}`;
  if (!expected.has(key)) expected.set(key, found[i]);
  else if (expected.get(key) !== found[i]) different.push(`${key}: ${engine}, ${build}: ${found[i]}, and not ${expected.get(key)}`);
});
if (different.length !== 0) throw new Error(different.join("\n"));
console.log(`${rows.length} rows verified: ${builds.length - 1} builds, ${engines.map(([name]) => name).join(" and ")}`);

if (same) {
  for (const row of rows) {
    for (const engine of engines) {
      const { groups, batch } = await run(engine, builds[0], row);
      const [suite, id] = row;
      for (const build of builds) writeFileSync(path.join(dir, build, `${suite}.${id}.${engine[0]}.mjs`), `import * as api from "./quant.mjs";\nimport { run } from "../harness.mjs";\nrun(api, ${JSON.stringify(suite)}, ${JSON.stringify(id)}, false, ${JSON.stringify({ groups: groups.length, batch })});\n`);
    }
  }
}
const random = randomOf(seed);
const samples = [];
for (let round = 0; round < rounds; round++) {
  const from = Date.now();
  for (const row of shuffle(rows, random)) {
    for (const engine of shuffle(engines, random)) {
      for (const build of shuffle(builds, random)) samples.push({ engine: engine[0], build, suite: row[0], id: row[1], round, ...(await run(engine, build, row, same ? `.${engine[0]}` : "")) });
    }
  }
  console.log(`round ${round + 1} of ${rounds}, ${Math.round((Date.now() - from) / 1000)} s`);
}
if (out !== null) {
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify({ cpu: cpus()[0].model, platform: `${process.platform}-${process.arch}`, engines: { node: `V8 ${process.versions.v8}`, other: process.env.ENGINE ?? null }, builds, rounds, seed, samples }) + "\n");
}
