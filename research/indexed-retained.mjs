// Retained memory of admitted consumers (research/INDEXED-REPEAT.md).
//
//   node --expose-gc research/indexed-retained.mjs [repeats=5]
//
// Per bundle and size, in a fresh process each time: n shared sources under
// eight wide readers (the deep-shuffle sharing), then k effects that read all
// sources in a shuffled order chosen by one tick. Heap after a full GC is
// taken before the effects exist (h0), after eight shuffled passes (h1: each
// effect enrolled at its second run and armed from its sixth, so a witness
// bundle holds one vector per effect) and after disposing all k and dropping their handles (h2).
// Reported per consumer against the same-process baseline h0; the variant's
// extra retention is its median minus Quant's. Requires bundles from
// `node bench/build.mjs` and `node research/reorder-learning-build.mjs witness indexed-only`.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { permutation, range } from "../bench/scaling.mjs";

const root = path.resolve(import.meta.dirname, "..");
const bundles = {
  quant: ".cache/bench/quant/index.mjs",
  witness: ".cache/reorder-learning/witness/api/index.mjs",
  "indexed-only": ".cache/reorder-learning/indexed-only/api/index.mjs",
};
const sizes = [[1024, 16], [1024, 64], [4096, 16]];

function heap() {
  for (let i = 0; i < 4; i++) globalThis.gc();
  return process.memoryUsage().heapUsed;
}

async function child(bundle, n, k) {
  const api = await import(pathToFileURL(path.join(root, bundle)).href);
  const sources = range(n).map((id) => api.signal(id));
  const readers = range(8).map(() => api.computed(() => {
    let sum = 0;
    for (const s of sources) sum += s.get();
    return sum;
  }));
  for (const r of readers) r.get();
  const orders = range(4).map((i) => permutation(n, 0x3865efaf + i));
  const tick = api.signal(0);
  let check = 0;
  const h0 = heap();
  const stops = range(k).map(() => api.effect(() => {
    const order = orders[tick.get() & 3];
    let hash = 0;
    for (const id of order) hash = (Math.imul(hash, 31) + sources[id].get()) | 0;
    check = (check + hash) | 0;
  }));
  for (let pass = 1; pass <= 8; pass++) tick.set(pass);
  const h1 = heap();
  for (const stop of stops) stop();
  stops.length = 0; // drop the disposers, and with them the disposed nodes
  const h2 = heap();
  // Keep the graph reachable until the last measurement.
  return { check: check + readers.length + sources.length, h0, h1, h2 };
}

if (process.argv[2] === "--child") {
  const [, , , bundle, n, k] = process.argv;
  console.log(JSON.stringify(await child(bundle, Number(n), Number(k))));
} else {
  const repeats = Number(process.argv[2] ?? 5);
  const median = (a) => {
    const s = [...a].sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const rows = [];
  for (const [n, k] of sizes) {
    const runs = {};
    for (let r = 0; r < repeats; r++) {
      for (const [label, bundle] of Object.entries(bundles)) {
        const out = execFileSync(process.execPath, ["--expose-gc", import.meta.filename, "--child", bundle, n, k], { encoding: "utf8" });
        (runs[label] ??= []).push(JSON.parse(out));
      }
    }
    const checks = new Set(Object.values(runs).flat().map((x) => x.check));
    if (checks.size !== 1) throw new Error(`checksums differ at n=${n}: ${[...checks]}`);
    for (const [label, list] of Object.entries(runs)) {
      const trained = median(list.map((x) => (x.h1 - x.h0) / k));
      const residual = median(list.map((x) => (x.h2 - x.h0) / k));
      rows.push({ n, k, label, trainedBytesPerConsumer: trained, residualBytesPerConsumer: residual, raw: list });
    }
  }
  const base = Object.fromEntries(rows.filter((r) => r.label === "quant").map((r) => [`${r.n}x${r.k}`, r]));
  for (const r of rows) {
    r.extraTrainedPerConsumer = r.trainedBytesPerConsumer - base[`${r.n}x${r.k}`].trainedBytesPerConsumer;
    r.extraResidualPerConsumer = r.residualBytesPerConsumer - base[`${r.n}x${r.k}`].residualBytesPerConsumer;
    console.log(`n=${r.n} k=${r.k} ${r.label.padEnd(12)} trained ${Math.round(r.trainedBytesPerConsumer)} B/consumer (extra ${Math.round(r.extraTrainedPerConsumer)}), after dispose ${Math.round(r.residualBytesPerConsumer)} (extra ${Math.round(r.extraResidualPerConsumer)}, total extra ${Math.round(r.extraResidualPerConsumer * r.k)})`);
  }
  const outDir = path.join(root, ".cache/locality-results");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "indexed-retained.json"), JSON.stringify({
    cpu: cpus()[0].model, node: process.version, v8: process.versions.v8,
    sha: process.env.GITHUB_SHA ?? null, repeats, bundles, rows,
  }, null, 2) + "\n");
}
