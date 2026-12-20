// Application topologies against the causal certificate: structural work per
// interaction, counted by the kernel's research counters. Counting, not
// timing: it runs on any machine.
//
//   node research/app-topologies.mjs [--only <regex>] [--json <file>]
//
// Two kernels, both with __STATS__ on:
//   cert  this tree's src (1.4: causal certificate, PR #4)
//   base  25fbaa3, main just before PR #4 (no certificate)
// Per interaction (mean over STEPS after WARM warm-up steps): runs
// (executions), marks (edges visited by push), checks (validation loads:
// edges compared by verify/check/advance). `runs` must agree between the
// kernels: the certificate may change how a node is proved, never whether it
// runs (D1, P5).
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, ".cache/topo");
const require = createRequire(path.join(root, "package.json"));
const esbuild = require("esbuild");
const args = process.argv.slice(2);
const only = new RegExp(args.includes("--only") ? args[args.indexOf("--only") + 1] : ".");
const BASE = "25fbaa3";

// The cert build also counts, per first mark of a computed, whether it has
// one dependency (the certificate can never be consulted there: `advance`
// runs only past a settled source with more sources after it) or several,
// and how many marks arrive as a second cause (UNCERTIFIED, named AMBIGUOUS before).
const MARK = "n.flags = (f & ~Flag.Uncertified) | Flag.Stale;";
const SECOND = "n.flags = f | Flag.Uncertified;";
const probe = {
  name: "mark-probe",
  setup(b) {
    b.onLoad({ filter: /kernel.ts$/ }, (a) => {
      let t = readFileSync(a.path, "utf8");
      if (!t.includes(MARK) || !t.includes(SECOND)) throw new Error("mark-probe: anchor moved");
      t = t.replace(MARK, MARK + " if (n.firstDep === n.lastDep) stats.mark1 = (stats.mark1 | 0) + 1; else stats.markN = (stats.markN | 0) + 1;");
      t = t.replace(SECOND, SECOND + " stats.second = (stats.second | 0) + 1;");
      return { contents: t, loader: "ts" };
    });
  },
};

async function build(name, src, plugins = []) {
  const entry = path.join(out, `${name}.entry.mjs`);
  writeFileSync(
    entry,
    `export { signal, computed, effect, set, read, batch, dispose } from ${JSON.stringify(path.join(src, "index.ts"))};\n` +
      `export { stats } from ${JSON.stringify(path.join(src, "kernel.ts"))};\n`,
  );
  const file = path.join(out, `${name}.mjs`);
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    define: { __STATS__: "true", __DEV__: "false" },
    outfile: file,
    logLevel: "warning",
    plugins,
  });
  return import(pathToFileURL(file).href);
}

mkdirSync(out, { recursive: true });
const baseSrc = path.join(out, "base");
if (!existsSync(path.join(baseSrc, "src/kernel.ts"))) {
  rmSync(baseSrc, { recursive: true, force: true });
  mkdirSync(baseSrc, { recursive: true });
  execFileSync("sh", ["-c", `git archive ${BASE} src | tar -x -C "${baseSrc}"`], { cwd: root });
}
const kernels = {
  cert: await build("cert", path.join(root, "src"), [probe]),
  base: await build("base", path.join(baseSrc, "src")),
};

// ------------------------------------------------------------- scenarios
// Each scenario: setup(api) -> step(i), one user interaction per call.
// `meta` carries the shape facts the analysis needs (d, k, n ...).

const scenarios = [];
const add = (id, meta, setup) => scenarios.push({ id, meta, setup });
const range = (n) => Array.from({ length: n }, (_, i) => i);

// Spread k cause positions over d dependencies; "tail" puts them last.
function positions(d, k, where) {
  if (where === "tail") return range(k).map((j) => d - k + j);
  if (where === "head") return range(k);
  return range(k).map((j) => Math.floor(((j + 0.5) * d) / k));
}

// K×D: one wide computed W over d cut-off computeds c_j = (s_j >= 0); a
// batch writes k of the s_j. Every cause is cut off, so W never runs: the
// whole bill is proving it clean.
for (const d of [256, 4096]) {
  for (const k of [1, 2, 4, 16, 64, 256, 1024, 4096].filter((k) => k <= d)) {
    for (const where of k === d ? ["spread"] : ["spread", "tail"]) {
      add(`kd.cutoff d=${d} k=${k} ${where}`, { d, k, where }, (q) => {
        const s = range(d).map((j) => q.signal(j));
        const c = s.map((x) => q.computed(() => q.read(x) >= 0));
        const w = q.computed(() => {
          let a = 0;
          for (const x of c) if (q.read(x)) a++;
          return a;
        });
        q.effect(() => void q.read(w));
        const at = positions(d, k, where);
        return (i) => q.batch(() => { for (const j of at) q.set(s[j], d * i + j); });
      });
    }
  }
}
// The same with one real cause among k: W runs, and the run is Θ(d) reads in
// every runtime, so a certificate cannot change the order of the bill.
for (const k of [1, 2, 16]) {
  add(`kd.one-changes d=4096 k=${k}`, { d: 4096, k }, (q) => {
    const d = 4096;
    const s = range(d).map((j) => q.signal(j));
    const c = s.map((x) => q.computed(() => q.read(x) >= 0));
    const w = q.computed(() => {
      let a = 0;
      for (const x of c) if (q.read(x)) a++;
      return a;
    });
    q.effect(() => void q.read(w));
    const at = positions(d, k, "spread");
    return (i) =>
      q.batch(() => {
        q.set(s[at[0]], i % 2 ? -1 : 1); // flips c, so W runs
        for (const j of at.slice(1)) q.set(s[j], d * i + j);
      });
  });
}

// Repeated diamonds, join in-degree 2: S -> (A, B) -> J -> (A', B') -> J' ...
// below a cut-off head. Every join is ambiguous; the loss per join is O(2).
for (const h of [16, 256]) {
  add(`diamonds.narrow h=${h}`, { h }, (q) => {
    const s = q.signal(0);
    let top = q.computed(() => q.read(s) >= 0);
    for (let l = 0; l < h; l++) {
      const up = top;
      const a = q.computed(() => q.read(up));
      const b = q.computed(() => !q.read(up));
      top = q.computed(() => q.read(a) && !q.read(b));
    }
    const tail = top;
    q.effect(() => void q.read(tail));
    return (i) => q.set(s, i);
  });
}
// Wide join with settled ballast: S fans out to w cut-off branches that
// reconverge in J, which also reads m unrelated settled signals.
for (const [w, m] of [[2, 4096], [8, 4096], [64, 4096], [2, 16]]) {
  add(`join.wide w=${w} m=${m}`, { w, m }, (q) => {
    const s = q.signal(0);
    const ballast = range(m).map((j) => q.signal(j));
    const br = range(w).map((j) => q.computed(() => q.read(s) + j >= 0));
    const jn = q.computed(() => {
      let a = 0;
      for (const x of ballast) a += q.read(x);
      for (const x of br) if (q.read(x)) a++;
      return a;
    });
    q.effect(() => void q.read(jn));
    return (i) => q.set(s, i);
  });
}
// The same wave, but the branches merge into one cut-off node first: a
// single-edge reconvergence point restores the certificate below it.
add(`join.funnel w=64 m=4096`, { w: 64, m: 4096 }, (q) => {
  const s = q.signal(0);
  const ballast = range(4096).map((j) => q.signal(j));
  const br = range(64).map((j) => q.computed(() => q.read(s) + j >= 0));
  const all = q.computed(() => br.every((x) => q.read(x)));
  const jn = q.computed(() => {
    let a = 0;
    for (const x of ballast) a += q.read(x);
    return a + (q.read(all) ? 1 : 0);
  });
  q.effect(() => void q.read(jn));
  return (i) => q.set(s, i);
});

// ---------------------------------------------------------- app patterns

// Form: F fields, valid_i = rule(value_i), formValid = all(valid_i), a
// submit button and an error counter. Typing keeps the field valid.
for (const F of [20, 500]) {
  add(`app.form typing F=${F}`, { F }, (q) => {
    const v = range(F).map(() => q.signal("x"));
    const valid = v.map((x) => q.computed(() => q.read(x).length > 0));
    const formValid = q.computed(() => valid.every((x) => q.read(x)));
    const errors = q.computed(() => valid.reduce((a, x) => a + (q.read(x) ? 0 : 1), 0));
    q.effect(() => void q.read(formValid));
    q.effect(() => void q.read(errors));
    v.forEach((x) => q.effect(() => void q.read(x))); // each input renders its own text
    return (i) => q.set(v[i % F], "x".repeat(1 + (i % 7)));
  });
  // Autofill: several fields change in one batch (k causes at formValid).
  add(`app.form autofill-4 F=${F}`, { F }, (q) => {
    const v = range(F).map(() => q.signal("x"));
    const valid = v.map((x) => q.computed(() => q.read(x).length > 0));
    const formValid = q.computed(() => valid.every((x) => q.read(x)));
    q.effect(() => void q.read(formValid));
    return (i) => q.batch(() => { for (let j = 0; j < 4; j++) q.set(v[(i * 4 + j) % F], "y".repeat(1 + (i % 7))); });
  });
}

// Coarse store with selectors (Redux/Zustand shape): one store signal, S
// field selectors, C components that each read r selectors. One field changes.
for (const [S, C, r] of [[50, 50, 3], [200, 200, 5]]) {
  add(`app.store-selectors S=${S} C=${C} r=${r}`, { S, C, r }, (q) => {
    const store = q.signal(Object.fromEntries(range(S).map((j) => [`f${j}`, 0])));
    const sel = range(S).map((j) => q.computed(() => q.read(store)[`f${j}`]));
    for (let c = 0; c < C; c++) {
      const mine = range(r).map((j) => sel[(c * 7 + j * 13) % S]);
      const view = q.computed(() => mine.map((x) => q.read(x)).join());
      q.effect(() => void q.read(view));
    }
    return (i) => q.set(store, { ...q.read(store), [`f${i % S}`]: i });
  });
  // The same app on fine-grained state (a signal per field).
  add(`app.fine-store S=${S} C=${C} r=${r}`, { S, C, r }, (q) => {
    const field = range(S).map(() => q.signal(0));
    for (let c = 0; c < C; c++) {
      const mine = range(r).map((j) => field[(c * 7 + j * 13) % S]);
      const view = q.computed(() => mine.map((x) => q.read(x)).join());
      q.effect(() => void q.read(view));
    }
    return (i) => q.set(field[i % S], i);
  });
}

// List selection: n rows, isSelected_i = selected === id_i, a row effect
// each. Naive (broadcast) and the userland keyed selector.
for (const n of [100, 1000]) {
  add(`app.select-row naive n=${n}`, { n }, (q) => {
    const selected = q.signal(-1);
    for (let id = 0; id < n; id++) {
      const is = q.computed(() => q.read(selected) === id);
      q.effect(() => void q.read(is));
    }
    return (i) => q.set(selected, i % n);
  });
  add(`app.select-row keyed n=${n}`, { n }, (q) => {
    const flag = range(n).map(() => q.signal(false));
    let cur = -1;
    for (let id = 0; id < n; id++) q.effect(() => void q.read(flag[id]));
    return (i) =>
      q.batch(() => {
        if (cur >= 0) q.set(flag[cur], false);
        cur = i % n;
        q.set(flag[cur], true);
      });
  });
}

// Dashboard: n metric signals -> one aggregate per widget. A metric update
// changes the sum: the cause is real, so the aggregate reruns (Θ(n) reads).
add(`app.dashboard sum n=1000`, { n: 1000 }, (q) => {
  const m = range(1000).map((j) => q.signal(j));
  const total = q.computed(() => m.reduce((a, x) => a + q.read(x), 0));
  const label = q.computed(() => `total ${q.read(total)}`);
  q.effect(() => void q.read(label));
  return (i) => q.set(m[i % 1000], -i);
});
// Dashboard of thresholds: the aggregate reads per-metric status computeds
// (ok / warn), which rarely flip: the certificate's home ground.
add(`app.dashboard status n=1000`, { n: 1000 }, (q) => {
  const m = range(1000).map((j) => q.signal(j % 50));
  const status = m.map((x) => q.computed(() => (q.read(x) > 90 ? 1 : 0)));
  const alerts = q.computed(() => status.reduce((a, x) => a + q.read(x), 0));
  q.effect(() => void q.read(alerts));
  return (i) => q.set(m[i % 1000], 10 + ((i * 13) % 70));
});

// Spreadsheet (TACO's patterns): R rows, C_i = A_i * B_i (RR), SUM = ΣC
// (wide fan-in), D_i = C_i / SUM (FF: a fixed cell read by every row),
// R_i = R_{i-1} + C_i (RR-chain, depth R). Each row's D and R rendered.
for (const R of [200, 2000]) {
  const sheet = (q, zeroB) => {
    const A = range(R).map((j) => q.signal(j + 1));
    const B = range(R).map((j) => q.signal(zeroB && j % 2 ? 0 : 1));
    const C = range(R).map((j) => q.computed(() => q.read(A[j]) * q.read(B[j])));
    const SUM = q.computed(() => C.reduce((a, x) => a + q.read(x), 0));
    const D = C.map((x) => q.computed(() => q.read(x) / q.read(SUM)));
    const run = [];
    for (let j = 0; j < R; j++) {
      const prev = run[j - 1];
      run.push(q.computed(() => (prev ? q.read(prev) : 0) + q.read(C[j])));
    }
    D.forEach((x) => q.effect(() => void q.read(x)));
    q.effect(() => void q.read(run[R - 1]));
    return A;
  };
  add(`app.sheet edit R=${R}`, { R }, (q) => {
    const A = sheet(q, false);
    return (i) => q.set(A[(i * 37) % R], i + 1);
  });
  // An edit that a zero multiplier absorbs: C_i cuts off.
  add(`app.sheet absorbed-edit R=${R}`, { R }, (q) => {
    const A = sheet(q, true);
    return (i) => q.set(A[((i * 37) % (R >> 1)) * 2 + 1], i + 1);
  });
}

// Filtered list pipeline: items -> filtered -> sorted -> page -> view, and
// a query signal. A keystroke that does not change the result cuts off at
// `filtered` only if it returns the same array (it does not: new array).
add(`app.list-pipeline query n=1000`, { n: 1000 }, (q) => {
  const items = q.signal(range(1000).map((j) => ({ id: j, name: `item ${j}` })));
  const query = q.signal("");
  const filtered = q.computed(() => q.read(items).filter((x) => x.name.includes(q.read(query))));
  const sorted = q.computed(() => [...q.read(filtered)].sort((a, b) => b.id - a.id));
  const page = q.computed(() => q.read(sorted).slice(0, 20));
  const count = q.computed(() => q.read(filtered).length);
  q.effect(() => void q.read(page));
  q.effect(() => void q.read(count));
  return (i) => q.set(query, i % 2 ? "item" : "");
});

// Shell: theme + locale + auth broadcast to n components (rare writes).
add(`app.theme-toggle n=500`, { n: 500 }, (q) => {
  const theme = q.signal("light");
  const locale = q.signal("en");
  for (let c = 0; c < 500; c++) {
    const cls = q.computed(() => `${q.read(theme)}-${c % 4}`);
    const text = q.computed(() => `${q.read(locale)}:${c}`);
    q.effect(() => void (q.read(cls) + q.read(text)));
  }
  return (i) => q.set(theme, i % 2 ? "dark" : "light");
});

// Absorbed above a broad cone: a high-frequency input whose first derived
// value almost never changes. width -> isMobile -> n component layouts;
// now -> minute -> n "x minutes ago" labels.
add(`app.viewport resize n=500`, { n: 500 }, (q) => {
  const width = q.signal(1200);
  const isMobile = q.computed(() => q.read(width) < 640);
  for (let c = 0; c < 500; c++) {
    const layout = q.computed(() => (q.read(isMobile) ? `stack-${c}` : `grid-${c}`));
    q.effect(() => void q.read(layout));
  }
  return (i) => q.set(width, 1200 + (i % 300));
});
add(`app.clock tick n=500`, { n: 500 }, (q) => {
  const now = q.signal(0);
  const minute = q.computed(() => Math.floor(q.read(now) / 60000));
  for (let c = 0; c < 500; c++) {
    const label = q.computed(() => `${q.read(minute) - (c % 30)} min ago`);
    q.effect(() => void q.read(label));
  }
  return (i) => q.set(now, i * 16); // a frame; minute flips every 3750 frames
});

// Profile chain: user -> fullName -> header -> render (the pasted example).
add(`app.profile-chain`, {}, (q) => {
  const first = q.signal("Ada");
  const last = q.signal("L");
  const fullName = q.computed(() => `${q.read(first)} ${q.read(last)}`);
  const initials = q.computed(() => q.read(first)[0] + q.read(last)[0]);
  const header = q.computed(() => `<h1>${q.read(fullName)}</h1>`);
  q.effect(() => void q.read(header));
  q.effect(() => void q.read(initials));
  return (i) => q.set(first, i % 2 ? "Ada" : "Ann"); // initials cut off
});

// --------------------------------------------------------------- measure

const WARM = 8;
const STEPS = 64;
const KEYS = ["runs", "marks", "checks", "reads", "mark1", "markN", "second"];

function measure(q, s) {
  const step = s.setup(q);
  for (let i = 1; i <= WARM; i++) step(i);
  const before = Object.fromEntries(KEYS.map((k) => [k, q.stats[k]]));
  for (let i = WARM + 1; i <= WARM + STEPS; i++) step(i);
  return Object.fromEntries(KEYS.map((k) => [k, ((q.stats[k] ?? 0) - (before[k] ?? 0)) / STEPS]));
}

const rows = [];
for (const s of scenarios.filter((x) => only.test(x.id))) {
  const cert = measure(kernels.cert, s);
  const base = measure(kernels.base, s);
  rows.push({ id: s.id, meta: s.meta, cert, base });
}

const f = (x) => (x === 0 ? "0" : x < 10 ? x.toFixed(2) : String(Math.round(x)));
const ratio = (a, b) => (b === 0 ? (a === 0 ? "—" : "∞") : (a / b).toFixed(3));
console.log("| scenario | runs | marks | reads | checks base | checks cert | cert/base | first marks d=1 / d≥2 | second causes | runs equal |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |");
for (const { id, cert, base } of rows)
  console.log(
    `| ${id} | ${f(cert.runs)} | ${f(cert.marks)} | ${f(cert.reads)} | ${f(base.checks)} | ${f(cert.checks)} | ${ratio(cert.checks, base.checks)} | ${f(cert.mark1)} / ${f(cert.markN)} | ${f(cert.second)} | ${cert.runs === base.runs ? "yes" : `NO (${f(base.runs)})`} |`,
  );
if (args.includes("--json")) writeFileSync(args[args.indexOf("--json") + 1], JSON.stringify(rows, null, 2) + "\n");
