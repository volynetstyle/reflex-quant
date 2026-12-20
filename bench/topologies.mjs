// Topologies suite: the catalogue of research/APP-TOPOLOGIES.md (synthetic
// causal axes and application shapes) as timed workloads, plus the hub
// shape traced in the mini-app example (research/APP-TRACES.md). Same
// contract as scenarios.mjs: setup outside the measured region, every step
// returns a checksum folded from what effects observed, and callback work
// must agree across runtimes before timing.
//
// Run against a baseline before the certificate (25fbaa3) to turn the
// structural counts into time:
//   node bench/build.mjs --main <checkout of 25fbaa3>
//   node bench/run.mjs --suite topologies
import { range, SMI } from "./scaling.mjs";

const scenarios = [];
const add = (id, note, setup) => scenarios.push({ id: `topo.${id}`, note, setup });
const len = (x) => (typeof x === "string" ? x.length : x ? 1 : 0);

function spread(d, k) {
  return range(k).map((j) => Math.floor(((j + 0.5) * d) / k));
}

// One wide computed W over d cut-off gates; a batch writes k sources.
function wide(api, d) {
  const s = range(d).map((j) => api.signal(j));
  const c = s.map((x) => api.computed(() => api.readSignal(x) >= 0));
  const w = api.computed(() => {
    let a = 0;
    for (let j = 0; j < d; j++) if (api.compute(c[j])) a++;
    return a;
  });
  let acc = 0;
  api.effect(() => void (acc = (acc + api.compute(w)) & SMI));
  return { s, get acc() { return acc; } };
}
for (const k of [1, 2, 16, 256, 4096]) {
  add(`kd.cutoff-k${k}`, `d = 4096 cut-off gates, ${k} written in one batch: no run of W, only its proof`, (api) => {
    const g = wide(api, 4096);
    const at = spread(4096, k);
    return (i) => {
      api.batch(() => { for (const j of at) api.set(g.s[j], 4096 * i + j); });
      return g.acc;
    };
  });
}
for (const k of [1, 2]) {
  add(`kd.one-changes-k${k}`, `d = 4096, ${k} causes, the first flips its gate: W runs (Θ(d) reads)`, (api) => {
    const g = wide(api, 4096);
    const at = spread(4096, k);
    return (i) => {
      api.batch(() => {
        api.set(g.s[at[0]], i % 2 ? -1 : 1);
        for (const j of at.slice(1)) api.set(g.s[j], 4096 * i + j);
      });
      return g.acc;
    };
  });
}

add("diamonds-256", "256 chained diamonds (joins of in-degree 2) below a cut-off head", (api) => {
  const s = api.signal(0);
  let top = api.computed(() => api.readSignal(s) >= 0);
  for (let l = 0; l < 256; l++) {
    const up = top;
    const a = api.computed(() => api.compute(up));
    const b = api.computed(() => !api.compute(up));
    top = api.computed(() => api.compute(a) && !api.compute(b));
  }
  const tail = top;
  let acc = 0;
  api.effect(() => void (acc = (acc + (api.compute(tail) ? 1 : 0)) & SMI));
  return (i) => (api.set(s, i), acc);
});

function join(api, w, m, funnel) {
  const s = api.signal(0);
  const ballast = range(m).map((j) => api.signal(j));
  const br = range(w).map((j) => api.computed(() => api.readSignal(s) + j >= 0));
  const all = funnel ? api.computed(() => { for (const x of br) if (!api.compute(x)) return false; return true; }) : null;
  const jn = api.computed(() => {
    let a = 0;
    for (let j = 0; j < m; j++) a = (a + api.readSignal(ballast[j])) & SMI;
    if (all !== null) return a + (api.compute(all) ? 1 : 0);
    for (const x of br) if (api.compute(x)) a++;
    return a;
  });
  let acc = 0;
  api.effect(() => void (acc = (acc + api.compute(jn)) & SMI));
  return (i) => (api.set(s, i), acc);
}
add("join-w2", "a write fans into 2 cut-off branches that rejoin beside 4096 settled sources", (api) => join(api, 2, 4096, false));
add("join-w64", "the same with 64 branches", (api) => join(api, 64, 4096, false));
add("funnel-w64", "64 branches merged into one cut-off node first, then the wide join", (api) => join(api, 64, 4096, true));

// ---------------------------------------------------------- application

function form(api, F) {
  const v = range(F).map(() => api.signal("x"));
  const valid = v.map((x) => api.computed(() => api.readSignal(x).length > 0));
  const formValid = api.computed(() => { for (const x of valid) if (!api.compute(x)) return false; return true; });
  let acc = 0;
  api.effect(() => void (acc = (acc + (api.compute(formValid) ? 1 : 0)) & SMI));
  return { v, get acc() { return acc; } };
}
add("form-typing", "500 fields, formValid = all(valid_i); a keystroke keeps the field valid", (api) => {
  const f = form(api, 500);
  return (i) => (api.set(f.v[i % 500], "x".repeat(1 + (i % 7))), f.acc);
});
add("form-autofill", "the same form; autofill writes 4 fields in one batch (k = 4)", (api) => {
  const f = form(api, 500);
  return (i) => {
    api.batch(() => { for (let j = 0; j < 4; j++) api.set(f.v[(i * 4 + j) % 500], "y".repeat(1 + (i % 7))); });
    return f.acc;
  };
});

add("status-dashboard", "1000 metrics -> status gate -> alert count; a metric moves, its status holds", (api) => {
  const m = range(1000).map((j) => api.signal(j % 50));
  const status = m.map((x) => api.computed(() => (api.readSignal(x) > 90 ? 1 : 0)));
  const alerts = api.computed(() => { let a = 0; for (const x of status) a += api.compute(x); return a; });
  let acc = 0;
  api.effect(() => void (acc = (acc + api.compute(alerts)) & SMI));
  return (i) => (api.set(m[i % 1000], 10 + ((i * 13) % 70)), acc);
});
add("sum-dashboard", "1000 metrics -> sum -> label; a metric changes the sum (the run is Θ(n))", (api) => {
  const m = range(1000).map((j) => api.signal(j));
  const total = api.computed(() => { let a = 0; for (const x of m) a = (a + api.readSignal(x)) & SMI; return a; });
  let acc = 0;
  api.effect(() => void (acc = (acc + api.compute(total)) & SMI));
  return (i) => (api.set(m[i % 1000], -i), acc);
});

function sheet(api, R, zeroB) {
  const A = range(R).map((j) => api.signal(j + 1));
  const B = range(R).map((j) => api.signal(zeroB && j % 2 ? 0 : 1));
  const C = range(R).map((j) => api.computed(() => api.readSignal(A[j]) * api.readSignal(B[j])));
  const SUM = api.computed(() => { let a = 0; for (const x of C) a += api.compute(x); return a; });
  const D = C.map((x) => api.computed(() => api.compute(x) / api.compute(SUM)));
  const run = [];
  for (let j = 0; j < R; j++) {
    const prev = run[j - 1];
    run.push(api.computed(() => ((prev ? api.compute(prev) : 0) + api.compute(C[j])) & SMI));
    // Built bottom-up: the first read must not nest R user callbacks. With
    // interpreter frames (before tier-up, e.g. on a loaded runner) a lazy
    // R = 2000 chain exceeds Node's default stack.
    api.compute(run[j]);
  }
  let acc = 0;
  for (const x of D) api.effect(() => void (acc = (acc + Math.floor(api.compute(x) * 1e6)) & SMI));
  const last = run[R - 1];
  api.effect(() => void (acc = (acc + api.compute(last)) & SMI));
  return { A, get acc() { return acc; } };
}
add("sheet-edit", "spreadsheet R = 2000: C = A*B (RR), SUM (wide), D = C/SUM (FF), running total; edit a row", (api) => {
  const s = sheet(api, 2000, false);
  return (i) => (api.set(s.A[(i * 37) % 2000], i + 1), s.acc);
});
add("sheet-absorbed", "the same sheet; the edited row is multiplied by zero (C cuts off)", (api) => {
  const s = sheet(api, 2000, true);
  return (i) => (api.set(s.A[((i * 37) % 1000) * 2 + 1], i + 1), s.acc);
});

add("store-selectors", "one store signal, 200 field selectors, 200 views reading 5 each; one field changes", (api) => {
  const S = 200;
  const store = api.signal(Object.fromEntries(range(S).map((j) => [`f${j}`, 0])));
  const sel = range(S).map((j) => api.computed(() => api.readSignal(store)[`f${j}`]));
  let acc = 0;
  for (let c = 0; c < 200; c++) {
    const mine = range(5).map((j) => sel[(c * 7 + j * 13) % S]);
    const view = api.computed(() => { let a = 0; for (const x of mine) a = (a * 31 + api.compute(x)) & SMI; return a; });
    api.effect(() => void (acc = (acc + api.compute(view)) & SMI));
  }
  let cur = Object.fromEntries(range(S).map((j) => [`f${j}`, 0]));
  return (i) => {
    cur = { ...cur, [`f${i % S}`]: i };
    api.set(store, cur);
    return acc;
  };
});
add("fine-store", "the same app with one signal per field", (api) => {
  const S = 200;
  const field = range(S).map(() => api.signal(0));
  let acc = 0;
  for (let c = 0; c < 200; c++) {
    const mine = range(5).map((j) => field[(c * 7 + j * 13) % S]);
    const view = api.computed(() => { let a = 0; for (const x of mine) a = (a * 31 + api.readSignal(x)) & SMI; return a; });
    api.effect(() => void (acc = (acc + api.compute(view)) & SMI));
  }
  return (i) => (api.set(field[i % S], i), acc);
});

add("select-naive", "1000 rows, isSelected_i = selected === i, a row effect each; select a row", (api) => {
  const selected = api.signal(-1);
  let acc = 0;
  for (let id = 0; id < 1000; id++) {
    const is = api.computed(() => api.readSignal(selected) === id);
    api.effect(() => void (acc = (acc + (api.compute(is) ? id : 0)) & SMI));
  }
  return (i) => (api.set(selected, (i * 7) % 1000), acc);
});
add("select-keyed", "the same rows with a keyed selector (two flag writes)", (api) => {
  const flag = range(1000).map(() => api.signal(false));
  let acc = 0;
  for (let id = 0; id < 1000; id++) api.effect(() => void (acc = (acc + (api.readSignal(flag[id]) ? id : 0)) & SMI));
  let cur = -1;
  return (i) => {
    api.batch(() => {
      if (cur >= 0) api.set(flag[cur], false);
      cur = (i * 7) % 1000;
      api.set(flag[cur], true);
    });
    return acc;
  };
});
// The shape traced in mini-app: createKeyedProjection keeps a hub over the
// source and one computed per key that compares the key; a row reads its
// key. A selection change reruns every key computed (APP-TRACES.md).
add("keyed-projection-hub", "200 rows; hub over the selected task, per-key computed key === id ? title : ''", (api) => {
  const selectedId = api.signal(0);
  const tasks = range(200).map((j) => ({ id: j, title: `task ${j}` }));
  const hub = api.computed(() => tasks[api.readSignal(selectedId)]);
  let acc = 0;
  for (let id = 0; id < 200; id++) {
    const perKey = api.computed(() => { const t = api.compute(hub); return t.id === id ? t.title : ""; });
    api.effect(() => void (acc = (acc + len(api.compute(perKey))) & SMI));
  }
  return (i) => (api.set(selectedId, (i * 7) % 200), acc);
});

function cone(api, input, gate, n, label) {
  let acc = 0;
  for (let c = 0; c < n; c++) {
    const x = api.computed(() => label(api.compute(gate), c));
    api.effect(() => void (acc = (acc + api.compute(x).length) & SMI));
  }
  return () => acc;
}
add("viewport-resize", "width -> isMobile -> 500 layouts; a resize that keeps isMobile", (api) => {
  const width = api.signal(1200);
  const isMobile = api.computed(() => api.readSignal(width) < 640);
  const acc = cone(api, width, isMobile, 500, (m, c) => (m ? `stack-${c}` : `grid-${c}`));
  return (i) => (api.set(width, 1200 + (i % 300)), acc());
});
add("clock-frame", "now -> minute -> 500 labels; a 16 ms frame", (api) => {
  const now = api.signal(0);
  const minute = api.computed(() => Math.floor(api.readSignal(now) / 60000));
  const acc = cone(api, now, minute, 500, (m, c) => `${m - (c % 30)} min ago`);
  return (i) => (api.set(now, i * 16), acc());
});
add("theme-toggle", "theme read by 500 class computeds; toggle", (api) => {
  const theme = api.signal("light");
  let acc = 0;
  for (let c = 0; c < 500; c++) {
    const cls = api.computed(() => `${api.readSignal(theme)}-${c % 4}`);
    api.effect(() => void (acc = (acc + api.compute(cls).length) & SMI));
  }
  return (i) => (api.set(theme, i % 2 ? "dark" : "light"), acc);
});
add("list-pipeline", "items -> filtered -> sorted -> page and count; a query keystroke", (api) => {
  const items = api.signal(range(1000).map((j) => ({ id: j, name: `item ${j}` })));
  const query = api.signal("");
  const filtered = api.computed(() => { const q = api.readSignal(query); return api.readSignal(items).filter((x) => x.name.includes(q)); });
  const sorted = api.computed(() => [...api.compute(filtered)].sort((a, b) => b.id - a.id));
  const page = api.computed(() => api.compute(sorted).slice(0, 20));
  const count = api.computed(() => api.compute(filtered).length);
  let acc = 0;
  api.effect(() => void (acc = (acc + api.compute(page)[0].id) & SMI));
  api.effect(() => void (acc = (acc + api.compute(count)) & SMI));
  return (i) => (api.set(query, i % 2 ? "item" : ""), acc);
});
add("profile-chain", "first -> fullName -> header, initials; an edit that keeps initials", (api) => {
  const first = api.signal("Ada");
  const last = api.signal("L");
  const fullName = api.computed(() => `${api.readSignal(first)} ${api.readSignal(last)}`);
  const initials = api.computed(() => api.readSignal(first)[0] + api.readSignal(last)[0]);
  const header = api.computed(() => `<h1>${api.compute(fullName)}</h1>`);
  let acc = 0;
  api.effect(() => void (acc = (acc + api.compute(header).length) & SMI));
  api.effect(() => void (acc = (acc + api.compute(initials).length) & SMI));
  return (i) => (api.set(first, i % 2 ? "Ada" : "Ann"), acc);
});

export { scenarios };
