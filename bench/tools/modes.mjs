// Temporary: does a second speed of `set` come from other machine code, or from where the same code lies?
//   node bench/tools/modes.mjs <name>=<checkout>
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { pool } from "../protocol.mjs";
import { bundle, checkouts } from "./counted.mjs";

const here = import.meta.dirname;
const source = readFileSync(path.join(here, "fresh.mjs"), "utf8");
const named = source
  .replace("() => { for (let i = 0; i < 1000; i++) set(alone, ++turn); }", "function zzlone() { for (let i = 0; i < 1000; i++) set(alone, ++turn); }")
  .replace("() => { for (let i = 0; i < 1000; i++) set(alone, read(alone) + 1); }", "function zzboth() { for (let i = 0; i < 1000; i++) set(alone, read(alone) + 1); }");
if (named.split("function zzlone()").length !== 2 || named.split("function zzboth()").length !== 2) throw new Error("the loops have changed");
const app = path.join(here, "fresh-named.mjs");
writeFileSync(app, named);

const cpu = cpus()[0].model;
const processes = /8573C/.test(cpu) ? 160 : 50;
console.log(`## ${process.version} ${cpu}, ${processes} processes`);

function codes(text, name) {
  const all = [];
  for (const part of text.split("--- Optimized code ---").slice(1)) {
    if (!new RegExp(`^name = ${name}$`, "m").test(part)) continue;
    const size = Number(/Instructions \(size = (\d+)\)/.exec(part)?.[1]);
    const body = [];
    let address = null;
    for (const line of part.slice(part.indexOf("Instructions (size")).split("\n").slice(1)) {
      const m = /^0x([0-9a-f]+)\s+[0-9a-f]+\s+(?:[0-9a-f]+\s+)?(.*)$/.exec(line.trim());
      if (m === null) { if (body.length !== 0) break; continue; }
      address ??= BigInt(`0x${m[1]}`);
      body.push(m[2].replace(/0x[0-9a-f]{6,}/g, "A").replace(/\s+/g, " "));
    }
    const text = body.join("\n");
    all.push({ size, at: address === null ? -1 : Number(address % 4096n), hash: createHash("sha1").update(text).digest("hex").slice(0, 6), text, osr: /osr_offset|OSR/i.test(part.slice(0, 600)) });
  }
  return all;
}

for (const [name, checkout] of checkouts(process.argv.slice(2))) {
  const file = await bundle(name, checkout, true);
  const rows = [];
  await pool(Array.from({ length: processes }, (_, n) => n), Math.max(1, availableParallelism() >> 1), async (n) => {
    const { stdout } = await promisify(execFile)(process.execPath, ["--print-opt-code", "--print-opt-code-filter=zz*", app, "--application", file, String(17 + n)], { encoding: "utf8", maxBuffer: 1 << 30 });
    const { times } = JSON.parse(stdout.trimEnd().split("\n").at(-1));
    rows.push({ times: [times[3], times[4]], lone: codes(stdout, "zzlone"), both: codes(stdout, "zzboth") });
  });
  for (const [k, loop] of ["lone", "both"].entries()) {
    console.log(`\n### ${name} ${loop}`);
    const kinds = new Map();
    for (const row of rows) {
      const last = row[loop].at(-1);
      const key = last === undefined ? "none" : `${last.hash} size ${last.size} versions ${row[loop].length}`;
      if (!kinds.has(key)) kinds.set(key, []);
      kinds.get(key).push([row.times[k], last]);
    }
    for (const [key, list] of kinds) {
      list.sort((a, b) => a[0] - b[0]);
      console.log(`${key}: ${list.length} | ${list.map(([t, last]) => `${t.toFixed(2)}@${last === undefined ? "" : last.at % 64}`).join(" ")}`);
    }
    if (/8573C/.test(cpu)) for (const [key, list] of [...kinds].sort((a, b) => b[1].length - a[1].length).slice(0, 2)) console.log(`\n--- ${key}\n${list[0][1]?.text}`);
  }
}
