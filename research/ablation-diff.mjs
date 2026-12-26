// Monotone check of an ablation against one or more earlier results.
//
//   node research/ablation-diff.mjs <now.json> <base.json> [<base.json> ...]
//
// Give every parent of a merge as a base. Fails when a mutant that a base
// killed survives or is gone, or when any base mutant is gone without an
// entry in SUPERSEDED. New mutants are allowed and listed: a longer list is
// progress, not a regression.
import { readFileSync } from "node:fs";

/** Retired mutant id -> why its obligation is gone or which mutant has it now. */
const SUPERSEDED = {
  "places-collide": "an edge between two others takes the place of the one before it, so no list runs out of room there; places-tie",
  "no-far": "the unread edges get places of their own when a read asks its source, and not before; places-tie",
  "decider-loses-name": "decider-stays-shut and decider-loses-news",
  "no-trim-validation": "the way back up of a validation is in the nodes, and takes nothing from the stack; way-keeps-slot",
  "no-trim-failed-validation": "also of one that fails; failed-way-keeps-slot",
  "reopened-due": "a computed whose reader hears again passes news on whatever its causes are, and the news takes Due away; reopened-unsaid",
};

const [nowFile, ...baseFiles] = process.argv.slice(2);
if (baseFiles.length === 0) throw new Error("usage: ablation-diff.mjs <now.json> <base.json> [<base.json> ...]");
const load = (file) => new Map(JSON.parse(readFileSync(file, "utf8")).map((m) => [m.id, m]));
const now = load(nowFile);
const known = new Set();
let bad = 0;

for (const file of baseFiles) {
  const base = load(file);
  const lost = [], gone = [], retired = [], gained = [];
  for (const [id, before] of base) {
    known.add(id);
    const after = now.get(id);
    if (after === undefined) (id in SUPERSEDED ? retired : gone).push(id);
    else if (before.killed && !after.killed) lost.push(id);
    else if (!before.killed && after.killed) gained.push(id);
  }
  bad += lost.length + gone.length;
  console.log(`against ${file}: ${base.size} mutants, ${[...base.values()].filter((m) => m.killed).length} killed`);
  for (const id of lost) console.log(`  SURVIVES    ${id} (killed before)`);
  for (const id of gone) console.log(`  MISSING     ${id} (no SUPERSEDED entry)`);
  for (const id of retired) console.log(`  SUPERSEDED  ${id}: ${SUPERSEDED[id]}`);
  for (const id of gained) console.log(`  NOW KILLED  ${id} (survived before)`);
}
for (const [id, m] of now) if (!known.has(id)) console.log(`NEW ${m.killed ? "killed  " : "SURVIVES"} ${id}`);
const survivors = [...now.values()].filter((m) => !m.killed).map((m) => m.id);
console.log(`${now.size - survivors.length}/${now.size} killed, ${bad} regressions; survivors: ${survivors.join(", ") || "none"}`);
if (bad !== 0) process.exitCode = 1;
