// H7 phase 2 analysis: research/h7/computed-{1..4}.json (CI run 46913721662).
//
//   node bench/h7/analyze-computed.mjs
//
// λ   = alien-next / Quant end to end on cutoff and revert, where neither runs
//       the parent (checked by counts): the price of a value proof against a
//       version proof over the same d computed sources.
// κ_c = alien-force-parent / Quant on a change: both run the parent once, so
//       this is the runtime cost outside the evidence.
import { readFileSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(import.meta.dirname, "../../research/h7");
const R = [1, 2, 3, 4].map((i) => JSON.parse(readFileSync(path.join(dir, `computed-${i}.json`), "utf8")));
const ds = [1, 8, 64, 1024, 4096];
const get = (r, d, k, q) => r.summary.find((s) => s.d === d && s.kase === k && s.q === q);
const f = (x) => x.toFixed(2);
const span = (xs, g = f) => `${g(Math.min(...xs))}–${g(Math.max(...xs))}`;
const ns = (x) => x.toFixed(0);
const row = (cells) => `| ${cells.join(" | ")} |`;

console.log(`runners: ${R.map((r) => r.cpu.replace(/ \d+-Core Processor/, "")).join(", ")}; ${R[0].rounds} rounds; verified ${R.map((r) => r.verified.length).join("/")} cells\n`);

console.log("λ: next/Quant, q = 0 (range over runners; q = 64 and 1024 within the same range)\n");
console.log(row(["d", "cutoff", "revert", "cutoff excess ns", "revert excess ns"]));
console.log(row(["---:", "---:", "---:", "---:", "---:"]));
for (const d of ds) {
  const c = R.map((r) => get(r, d, "cutoff", 0));
  const v = R.map((r) => get(r, d, "revert", 0));
  const ex = (s) => s.e2e["alien-next"] - s.e2e.quant;
  console.log(row([d, span(c.map((s) => s.nextOverQuant)), span(v.map((s) => s.nextOverQuant)), span(c.map(ex), ns), span(v.map(ex), ns)]));
}
console.log("");
for (const lim of [64, 4096]) {
  let qmax = 0;
  for (const r of R) for (const d of ds.filter((x) => x <= lim)) for (const k of ["cutoff", "revert"]) for (const q of [64, 1024])
    qmax = Math.max(qmax, Math.abs(get(r, d, k, q).nextOverQuant / get(r, d, k, 0).nextOverQuant - 1));
  console.log(`largest change of λ from q = 0 to q > 0 in one runner, d ≤ ${lim}: ${(100 * qmax).toFixed(1)}%`);
}
console.log("");

console.log("change, q = 0: κ_c = force-parent/Quant, next/force, next/Quant (range over runners)\n");
console.log(row(["d", "case", "κ_c", "next/force", "next/Quant"]));
console.log(row(["---:", "---", "---:", "---:", "---:"]));
for (const k of ["change-first", "change-middle", "change-last"])
  for (const d of ds) {
    if (d === 1 && k !== "change-first") continue;
    const s = R.map((r) => get(r, d, k, 0));
    console.log(row([d, k, span(s.map((x) => x.forceOverQuant)), span(s.map((x) => x.nextOverForce)), span(s.map((x) => x.nextOverQuant))]));
  }

console.log("\nrevert inside Alien: next/force-parent by q (range over runners)\n");
console.log(row(["d", "q = 0", "q = 64", "q = 1024"]));
console.log(row(["---:", "---:", "---:", "---:"]));
for (const d of ds) console.log(row([d, ...[0, 64, 1024].map((q) => span(R.map((r) => get(r, d, "revert", q).nextOverForce)))]));

let wins = 0;
for (const r of R) for (const s of r.summary) if (s.nextOverQuant < 1) wins++;
console.log(`\ncells (of ${R.length * R[0].summary.length}) where alien-next is faster than Quant: ${wins}`);

// ----------------------------------------------- child-cost probe (CI 46919206809)
// research/h7/child-{1..4}.json: revert only, parent payload 0, child payload
// qc. G* is the child cost (measured payload ns per call) at which alien-next
// and Quant are equal end to end, interpolated linearly between the two
// grid points where the excess (next − Quant) changes sign.
const C = [1, 2, 3, 4].map((i) => JSON.parse(readFileSync(path.join(dir, `child-${i}.json`), "utf8")));
const qcs = [0, 64, 128, 256, 1024, 4096];
console.log(`\nchild-cost probe: ${C.map((r) => r.cpu.replace(/ \d+-Core Processor/, "")).join(", ")}; verified ${C.map((r) => r.verified.length).join("/")} cells\n`);
console.log(row(["d", ...qcs.map((qc) => `qc = ${qc}`), "G* (ns of child per lane)"]));
console.log(row(["---:", ...qcs.map(() => "---:"), "---:"]));
for (const d of [8, 64, 1024]) {
  const gs = C.map((r) => {
    const pts = qcs.map((qc) => {
      const s = r.summary.find((x) => x.d === d && x.qc === qc);
      return [s.payloadChildNs, s.e2e["alien-next"] - s.e2e.quant];
    });
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      if (y0 > 0 && y1 <= 0) return x0 + (y0 * (x1 - x0)) / (y0 - y1);
    }
    return NaN;
  });
  const ratios = qcs.map((qc) => span(C.map((r) => r.summary.find((x) => x.d === d && x.qc === qc).nextOverQuant)));
  console.log(row([d, ...ratios, `${gs.map((g) => g.toFixed(0)).join(" / ")}`]));
}
console.log("\n(cells: next/Quant end to end, range over runners; G* per runner in runner order)");
