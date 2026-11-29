// Cost of each callable-handle surface (research/CALLABLE.md): memory per node,
// creation, and hot paths, one fresh process per variant x cell x round.
//
//   node research/callable/build.mjs && node --expose-gc research/callable/run.mjs [rounds=7]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "../..");
const variants = ["plain", "fnnode", "bound", "split", "closure", "selfprop", "selfsplit", "plain-pad", "bound-late"];
const fold = (a, v) => (Math.imul(a, 31) + (Number(v) | 0)) | 0;

function perm(n, seed) {
  const a = Array.from({ length: n }, (_, i) => i);
  let s = seed >>> 0;
  for (let i = n - 1; i > 0; i--) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const reader = (q, n, dup) => {
  const tick = q.sig(0);
  const hs = Array.from({ length: n }, (_, i) => q.sig(i).h);
  const { rs, rc } = q;
  const c = q.comp(() => {
    let s = rs(tick.h);
    for (let i = 0; i < hs.length; i++) { s += rs(hs[i]); if (dup) s += rs(hs[i]); }
    return s;
  });
  return (i) => (q.set(tick.n, i), rc(c.h));
};
// Steps: each returns a number; same answer on every variant.
const cells = {
  "read.stable-1": (q) => reader(q, 1, false),
  "read.stable-64": (q) => reader(q, 64, false),
  "read.duplicate-64": (q) => reader(q, 64, true),
  "read.wide-256": (q) => reader(q, 256, false),
  // H2 path: one write, then verify walks 4096 unchanged signal edges in a
  // shuffled read order, and a cut-off gate.
  "validate.random@4096": (q) => {
    const n = 4096, order = perm(n, 1777);
    const srcs = q.sigs(n, (i) => i).map((s) => s.h);
    const x = q.sig(0);
    const { rs, rc } = q;
    const gate = q.comp(() => rs(x.h) & 0);
    const c = q.comp(() => { let s = 0; for (const k of order) s += rs(srcs[k]); return s + rc(gate.h); });
    rc(c.h);
    return (i) => (q.set(x.n, i), rc(c.h));
  },
  // Created handles escape into a ring, so escape analysis cannot remove the allocation.
  "create.signal": (q) => { const ring = new Array(4096).fill(null); let at = 0;
    return (i) => { let s = 0; for (let k = 0; k < 64; k++) { const h = q.sig(i + k).h; ring[at = (at + 1) & 4095] = h; s += q.rs(h); } return s; }; },
  "create.computed": (q) => (i) => {
    let s = 0;
    for (let k = 0; k < 16; k++) { const a = q.sig(i + k); const c = q.comp(() => q.rs(a.h) + 1); s += q.rc(c.h); }
    return s;
  },
};

async function child(variant, cell) {
  const q = await import(pathToFileURL(path.join(root, ".cache/callable", variant, "index.mjs")).href);
  if (cell.startsWith("mem.")) {
    const N = 100_000, keep = [];
    const heap = () => { for (let i = 0; i < 4; i++) globalThis.gc(); return process.memoryUsage().heapUsed; };
    const h0 = heap();
    if (cell === "mem.signal") for (let i = 0; i < N; i++) keep.push(q.sig(i).h);
    else for (let i = 0; i < N; i++) { const a = q.sig(i); const c = q.comp(() => q.rs(a.h) + 1); q.rc(c.h); keep.push(c.h); }
    const h1 = heap();
    return { bytesPerNode: (h1 - h0) / N, checksum: keep.length };
  }
  const step = cells[cell](q);
  let checksum = 7;
  for (let i = 1; i <= 64; i++) checksum = fold(checksum, step(i));
  const now = () => process.hrtime.bigint();
  let sink = 0, i = 65;
  for (const t0 = now(); now() - t0 < 300_000_000n || i < 2065;) sink = fold(sink, step(i++));
  let batch = 1;
  for (;;) { const t = now(); for (let k = 0; k < batch; k++) sink = fold(sink, step(i++)); if (now() - t > 10_000_000n || batch > 1 << 24) break; batch *= 2; }
  globalThis.gc();
  const samples = [];
  for (let s = 0; s < 21; s++) { const t = now(); for (let k = 0; k < batch; k++) sink = fold(sink, step(i++)); samples.push(Number(now() - t) / batch); }
  samples.sort((a, b) => a - b);
  return { nsPerStep: samples[10], checksum, sink: sink & 1 };
}

if (process.argv[2] === "--child") {
  console.log(JSON.stringify(await child(process.argv[3], process.argv[4])));
} else {
  const rounds = Number(process.argv[2] ?? 7);
  const names = [...Object.keys(cells), "mem.signal", "mem.computed"];
  const units = variants.flatMap((v) => names.map((c) => [v, c]));
  const res = {};
  for (let r = 0; r < rounds; r++) {
    for (const k of perm(units.length, 4099 + r * 7919 + Number(process.env.REPETITION ?? 0) * 31)) {
      const [v, c] = units[k];
      const m = JSON.parse(execFileSync(process.execPath, ["--expose-gc", import.meta.filename, "--child", v, c], { encoding: "utf8" }));
      ((res[c] ??= {})[v] ??= []).push(m);
    }
    console.error(`round ${r + 1}/${rounds}`);
  }
  const med = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const summary = {};
  for (const c of names) {
    const base = res[c].plain;
    const checks = new Set(variants.map((v) => res[c][v][0].checksum));
    if (!c.startsWith("mem.") && checks.size !== 1) throw new Error(`${c}: checksums differ`);
    summary[c] = {};
    for (const v of variants) {
      const key = c.startsWith("mem.") ? "bytesPerNode" : "nsPerStep";
      const vals = res[c][v].map((m) => m[key]);
      const ratio = med(vals.map((x, i) => x / base[i][key]));
      summary[c][v] = { value: med(vals), ratio };
    }
    console.log(c.padEnd(22) + variants.map((v) => `${v} ${summary[c][v].value.toFixed(1)} (${summary[c][v].ratio.toFixed(3)})`).join("  "));
  }
  const dir = path.join(root, ".cache/callable-results");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "callable.json"), JSON.stringify({ cpu: cpus()[0].model, node: process.version, v8: process.versions.v8, rounds, summary, raw: res }, null, 2) + "\n");
}
