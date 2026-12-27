// Scaling suite: the same scenario families at growing size N, so the report
// shows how each runtime's cost per step grows with load, not just its level.
//
// Every family is a function of N; ids are `<family>@<N>`. Same contract as
// scenarios.mjs (setup outside the measured region, step result checksummed).
// bench/scaling-report.mjs fits the log-log slope of ns/step against N:
// ~0 constant, ~1 linear, ~2 quadratic in N.

export const SIZES = [16, 64, 256, 1024, 4096];

export const range = (n) => Array.from({ length: n }, (_, i) => i);
export const SMI = 0x3fffffff;

export function permutation(n, seed) {
  const order = range(n);
  let s = seed >>> 0 || 1;
  for (let i = n - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

const sumOf = (nodes, order, read) => {
  let t = 0;
  for (let i = 0; i < order.length; i++) t = (t + read(nodes[order[i]])) & SMI;
  return t;
};

function frontier(name, width, cutoff, demanded, note) {
  return {
    [name]: {
      note: `B with N subscribers of frontier width ${width}: ${note}`,
      build(api, n) {
        const s = api.signal(0);
        const b = api.computed(() => (cutoff ? api.readSignal(s) & 0 : api.readSignal(s)));
        const pads = range(width - 1).map((k) => api.signal(k));
        const children = range(n).map(() =>
          api.computed(() => {
            let t = 0;
            for (let k = 0; k < pads.length; k++) t += api.readSignal(pads[k]);
            return (t + api.compute(b)) & SMI;
          }),
        );
        for (const child of children) api.compute(child);
        const count = demanded(n);
        return (i) => {
          api.set(s, (i + 1) & 0xffff);
          let t = 0;
          for (let k = 0; k < count; k++) t = (t + api.compute(children[k])) & SMI;
          return t;
        };
      },
    },
  };
}

function suffix(name, causes, settle, note) {
  return {
    [name]: {
      note: `one demand over cut-off causes and N settled signals: ${note}`,
      build(api, n) {
        const s = api.signal(0);
        const heads = range(causes).map(() => api.computed(() => api.readSignal(s) & 0));
        const pads = range(n).map((k) => api.signal(k));
        const c = api.computed(() => {
          let t = 0;
          for (let k = 0; k < heads.length; k++) t += api.compute(heads[k]);
          for (let k = 0; k < pads.length; k++) t = (t + api.readSignal(pads[k])) & SMI;
          return t;
        });
        api.compute(c);
        return (i) => {
          api.set(s, (i + 1) & 0xffff);
          return ((settle ? api.compute(heads[0]) : 0) + api.compute(c)) & SMI;
        };
      },
    },
  };
}

/** family -> { note, mechanism, build(api, n) -> step } */
export const families = {
  chain: {
    note: "write -> N-deep computed chain -> effect (push + pull depth)",
    build(api, n) {
      const s = api.signal(0);
      let node = api.computed(() => api.readSignal(s) + 1);
      api.compute(node);
      for (let k = 1; k < n; k++) {
        const prev = node;
        node = api.computed(() => api.compute(prev) + 1);
        // Built bottom-up: the first read must not nest N user callbacks.
        api.compute(node);
      }
      let out = 0;
      const leaf = node;
      api.effect(() => void (out = api.compute(leaf)));
      return (i) => (api.set(s, i), out);
    },
  },
  "chain-cutoff": {
    note: "write marks an N-deep chain; the head cuts off (push + validation, no recompute)",
    build(api, n) {
      const s = api.signal(1);
      let node = api.computed(() => (api.readSignal(s) > 0 ? 1 : 0));
      for (let k = 0; k < n; k++) {
        const prev = node;
        node = api.computed(() => api.compute(prev) + 1);
        // Built bottom-up: the first read must not nest N user callbacks.
        api.compute(node);
      }
      let runs = 0;
      const leaf = node;
      api.effect(() => void (api.compute(leaf), runs++));
      return (i) => (api.set(s, i + 1), runs);
    },
  },
  // Downstream frontier: one write reaches B, whose N subscribers each read
  // `width - 1` settled signals, then B (last: the worst position for D1
  // validation). `cutoff`: B keeps its value. Each step demands
  // `demanded(n)` of the N subscribers. Controls for validation that knows
  // its cause: frontier (positive: d settled edges per subscriber),
  // frontier-narrow (negative: one edge, nothing to skip), diamonds
  // (ambiguity: two causes per join).
  ...frontier("frontier", 16, true, (n) => n, "all N demanded; B cuts off"),
  ...frontier("frontier-one", 16, true, () => 1, "one of N demanded; B cuts off"),
  ...frontier("frontier-changed", 16, false, (n) => n, "all N demanded; B changes (the cause is real)"),
  ...frontier("frontier-narrow", 1, true, (n) => n, "all N demanded, B their only source; B cuts off"),
  // One demand with N settled signals after its causes. settled-cause: the
  // one cause was already validated by another demand. two-causes: negative
  // control, no certificate, so all N are compared.
  ...suffix("settled-cause", 1, true, "its only cause was settled by another demand"),
  ...suffix("two-causes", 2, false, "two causes, so no certificate"),
  diamonds: {
    note: "N chained diamonds below a cut-off head; the effect validates the tail (two causes per join)",
    build(api, n) {
      const s = api.signal(1);
      let node = api.computed(() => (api.readSignal(s) > 0 ? 1 : 0));
      for (let k = 0; k < n; k++) {
        const prev = node;
        const left = api.computed(() => api.compute(prev) + 1);
        const right = api.computed(() => api.compute(prev) + 2);
        node = api.computed(() => (api.compute(left) + api.compute(right)) & SMI);
        // Built bottom-up: the first read must not nest N user callbacks.
        api.compute(node);
      }
      let runs = 0;
      const leaf = node;
      api.effect(() => void (api.compute(leaf), runs++));
      return (i) => (api.set(s, i + 1), runs);
    },
  },
  "fan-out-effects": {
    note: "one write reaches N effects (push width, scheduling)",
    build(api, n) {
      const s = api.signal(0);
      let out = 0;
      for (let k = 0; k < n; k++) api.effect(() => void (out = (out + api.readSignal(s)) & SMI));
      return (i) => (api.set(s, i), out);
    },
  },
  "fan-in": {
    note: "one effect sums N signals; one write per step (re-tracking N stable edges)",
    build(api, n) {
      const ps = range(n).map((k) => api.signal(k));
      const order = range(n);
      let out = 0;
      api.effect(() => void (out = sumOf(ps, order, api.readSignal)));
      return (i) => (api.set(ps[(i * 7) % n], -i), out);
    },
  },
  diamond: {
    note: "one source -> N computeds -> one sink computed; write + read sink",
    build(api, n) {
      const s = api.signal(0);
      const cs = range(n).map((k) => api.computed(() => api.readSignal(s) + k));
      const order = range(n);
      const sink = api.computed(() => sumOf(cs, order, api.compute));
      api.compute(sink);
      return (i) => (api.set(s, i & 0xffff), api.compute(sink));
    },
  },
  "validate-wide": {
    note: "N cut-off gates under one sink; one source changes; the sink validates N edges",
    build(api, n) {
      const ps = range(n).map((k) => api.signal(k + 1));
      const gates = ps.map((p) => api.computed(() => (api.readSignal(p) > 0 ? 1 : 0)));
      const order = range(n);
      const sink = api.computed(() => sumOf(gates, order, api.compute));
      api.compute(sink);
      return (i) => (api.set(ps[i % n], i + 1), api.compute(sink));
    },
  },
  "branch-switch": {
    note: "N computeds cond ? a_k : b_k under one effect; toggle cond (N edge swaps)",
    build(api, n) {
      const cond = api.signal(true);
      const a = range(n).map((k) => api.signal(k));
      const b = range(n).map((k) => api.signal(-k));
      const cs = range(n).map((k) => api.computed(() => (api.readSignal(cond) ? api.readSignal(a[k]) : api.readSignal(b[k]))));
      const order = range(n);
      let out = 0;
      api.effect(() => void (out = sumOf(cs, order, api.compute)));
      return (i) => (api.set(cond, (i & 1) === 0), out);
    },
  },
  "insert-one": {
    note: "N sources; every other pass inserts one extra source in the middle (local edit)",
    build(api, n) {
      const ps = range(n + 1).map((k) => api.signal(k));
      const half = n >> 1;
      const orders = [range(n), [...range(half), n, ...range(n - half).map((k) => k + half)]];
      const tick = api.signal(0);
      const c = api.computed(() => sumOf(ps, orders[api.readSignal(tick) & 1], api.readSignal));
      api.compute(c);
      return (i) => (api.set(tick, i), api.compute(c));
    },
  },
  reverse: {
    note: "N sources read forward, then reversed, alternately (reorder)",
    build(api, n) {
      const ps = range(n).map((k) => api.signal(k));
      const orders = [range(n), range(n).reverse()];
      const tick = api.signal(0);
      const c = api.computed(() => sumOf(ps, orders[api.readSignal(tick) & 1], api.readSignal));
      api.compute(c);
      return (i) => (api.set(tick, i), api.compute(c));
    },
  },
  shuffle: {
    note: "N sources read in one of 4 fixed random permutations per pass (chaotic reorder)",
    build(api, n) {
      const ps = range(n).map((k) => api.signal(k));
      const orders = range(4).map((k) => permutation(n, 0x9e3779b9 + k));
      const tick = api.signal(0);
      const c = api.computed(() => sumOf(ps, orders[api.readSignal(tick) & 3], api.readSignal));
      api.compute(c);
      return (i) => (api.set(tick, i), api.compute(c));
    },
  },
  "replace-all": {
    note: "N sources, then N other sources, alternately (every relation replaced; the pair of shuffle)",
    build(api, n) {
      const sets = [range(n).map((k) => api.signal(k)), range(n).map((k) => api.signal(n + k))];
      const order = range(n);
      const tick = api.signal(0);
      const c = api.computed(() => sumOf(sets[api.readSignal(tick) & 1], order, api.readSignal));
      api.compute(c);
      return (i) => (api.set(tick, i), api.compute(c));
    },
  },
  "replace-all-shared": {
    note: "replace-all, but another computed also reads every source (no new relation is proven absent for free)",
    build(api, n) {
      const sets = [range(n).map((k) => api.signal(k)), range(n).map((k) => api.signal(n + k))];
      const order = range(n);
      const other = api.computed(() => (sumOf(sets[0], order, api.readSignal) + sumOf(sets[1], order, api.readSignal)) & SMI);
      api.compute(other);
      const tick = api.signal(0);
      const c = api.computed(() => sumOf(sets[api.readSignal(tick) & 1], order, api.readSignal));
      api.compute(c);
      return (i) => (api.set(tick, i), api.compute(c));
    },
  },
  "mount-dispose": {
    note: "mount and dispose N effects over one signal (lifecycle)",
    build(api, n) {
      const s = api.signal(1);
      let out = 0;
      return (i) => {
        const stops = [];
        for (let k = 0; k < n; k++) stops.push(api.effect(() => void (out += api.readSignal(s))));
        for (let k = 0; k < n; k++) api.dispose(stops[k]);
        return (out + i) & SMI;
      };
    },
  },
};

// The neighbours of frontier-one@4096: is a slow row growth or a place in the heap?
const NEAR = [2048, 3072, 3584, 4096, 4608, 5120, 6144, 8192, 12288, 16384];
for (const width of [12, 14, 15, 17, 18, 20, 24]) Object.assign(families, frontier(`near-w${width}`, width, true, () => 1, "one of N demanded; B cuts off"));

export const scenarios = Object.entries(families).flatMap(([family, f]) =>
  (family === "frontier-one" ? NEAR : family.startsWith("near-w") ? [4096] : SIZES).map((n) => ({
    id: `${family}@${n}`,
    group: family,
    family,
    n,
    verifySteps: family === "fan-in" || family === "validate-wide" ? Math.max(512, n * 2) : 512,
    note: f.note.replaceAll("N", String(n)),
    setup: (api) => f.build(api, n),
  })),
);
