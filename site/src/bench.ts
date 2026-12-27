// Published benchmark figures. The CI data is src/bench.json, written by scripts/import-bench.mjs
// from a run's artifacts; every aggregate and every ratio quoted on a page is computed from it here.
import data from "./bench.json";

// Broader benchmark, pinned so its scores remain attributable if the leaderboard changes.
export const BROAD = {
  date: "2026-11-16",
  commit: "12f169b0f7d25de343433e3199c27d0472136185",
  snapshot: "https://github.com/volynetstyle/js-reactivity-benchmark/blob/12f169b0f7d25de343433e3199c27d0472136185/index.html",
  latest: "https://volynetstyle.github.io/js-reactivity-benchmark/",
  quantVersion: "1.2.0",
  alienVersion: "3.2.1",
  quant: "1.03",
  alien: "1.20",
  core: 34,
  excluded: 2,
  total: 51,
};

export const RUN = {
  id: data.run,
  url: `https://github.com/volynetstyle/reflex-quant/actions/runs/${data.run}`,
  commit: data.commit,
  version: data.version,
  date: "2026-12-27",
  machine: `Node ${data.node.slice(1)}, ${data.rounds} rounds; every ratio pairs the same round on one runner`,
  rivals: `Reflex ${data.reflex}, alien-signals ${data.alien}`,
  alien: data.alien,
  reflex: data.reflex,
};

/** Quant's time divided by a rival's: the paired median and its 95 % interval. */
export type Ratio = [median: number, lo: number, hi: number];
export interface Row { id: string; note: string; reflex: Ratio; alien: Ratio; /** Against the faster rival. */ best: Ratio }

export const ROWS: Row[] = data.scenarios.map((s) => {
  const reflex = s.reflex as Ratio, alien = s.alien as Ratio;
  return { id: s.id, note: s.note, reflex, alien, best: reflex[0] > alien[0] ? reflex : alien };
});

const geo = (f: (r: Row) => number) => Math.exp(ROWS.reduce((t, r) => t + Math.log(f(r)), 0) / ROWS.length);
const fmt = (x: number) => x.toFixed(2);

/** A ratio quoted in prose: x("reorder.rotate-256", "reflex") -> "0.47". */
export function x(id: string, rival: "reflex" | "alien" | "best") {
  const row = ROWS.find((r) => r.id === id);
  if (!row) throw new Error(`no scenario ${id} in bench.json`);
  return fmt(row[rival][0]);
}

/** The smallest and largest median over the scenarios that only reorder reads. */
const PURE = ["reorder.rotate-256", "reorder.reverse-8", "long-reorder.256", "value-sort.256x32"];
export const reorders = (rival: "reflex" | "alien") => {
  const v = ROWS.filter((r) => PURE.includes(r.id)).map((r) => r[rival][0]);
  return `${fmt(Math.min(...v))} to ${fmt(Math.max(...v))}`;
};

export const AGG = {
  n: ROWS.length,
  best: fmt(geo((r) => r.best[0])),
  reflex: fmt(geo((r) => r.reflex[0])),
  alien: fmt(geo((r) => r.alien[0])),
  /** The whole interval is below 1 against both rivals. */
  faster: ROWS.filter((r) => r.reflex[2] < 1 && r.alien[2] < 1).length,
  /** The whole interval is above 1 against at least one rival. */
  slower: ROWS.filter((r) => r.reflex[1] > 1 || r.alien[1] > 1).length,
  /** The whole interval is below 1 against alien-signals. */
  aheadOfAlien: ROWS.filter((r) => r.alien[2] < 1).length,
  worst: fmt(Math.max(...ROWS.map((r) => r.best[0]))),
};

/** Growth families: [N, quant, reflex, alien] in ns per step. */
export type Point = [n: number, quant: number, reflex: number, alien: number];
export const scaling = (family: string) => {
  const f = (data.scaling as Record<string, { note: string; points: number[][] }>)[family];
  if (!f) throw new Error(`no scaling family ${family} in bench.json`);
  return f.points as Point[];
};

/** Quant's time divided by a rival's at the largest size of a growth family. */
export const atLargest = (family: string, rival: "reflex" | "alien") => {
  const p = scaling(family).at(-1)!;
  return fmt(p[1] / p[rival === "reflex" ? 2 : 3]);
};
