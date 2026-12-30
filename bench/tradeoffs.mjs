// Trade-off suite: the costs LOG 47-49 accepted, each along the axis where
// it could grow. Every family has its own sizes; ids are `<family>@<n>`, as
// in scaling.mjs, and the step result is checksummed.
//
//   link-fanout       an absent source with more subscribers than the source
//                     check covers (LOG 49): N readers relink each pass
//   link-subs         the source check's boundary: one reader with a long
//                     list relinks to a source with S other readers
//   replace-all-k1/k3 absent sources with 1 (proven by the source) or 3
//                     (proven by the scans) other readers, N per pass
//   swaps             k adjacent swaps per pass: two misses each (LOG 47)
//   swaps-nested      k skipped edges read back oldest first: past TAIL they
//                     are not at the very end, so the pass marks
//   move-earlier      one source moved d places earlier: two misses (LOG 47)
//   move-later        one source moved d places later: two misses, was d
//   burst-waves       one wave of W effects, then four of one effect: the
//                     ring's give-back policy (LOG 48)
//   retry-*           runs that throw: which edges only failed runs have read
//                     has to be known when the next one fails (F3, S5)
import { range, SMI } from "./scaling.mjs";

const L = 1024;

/** A computed that reads `ps` in the order `orders[tick & 1]`. */
function alternating(api, ps, orders) {
  const tick = api.signal(0);
  const c = api.computed(() => {
    const order = orders[api.readSignal(tick) & 1];
    let t = 0;
    for (let k = 0; k < order.length; k++) t = (t + api.readSignal(ps[order[k]])) & SMI;
    return t;
  });
  api.compute(c);
  return (i) => (api.set(tick, i), api.compute(c));
}

const swapped = (order, at) => {
  const o = [...order];
  for (const i of at) [o[i], o[i + 1]] = [o[i + 1], o[i]];
  return o;
};
const moved = (order, from, to) => {
  const o = [...order];
  const [x] = o.splice(from, 1);
  o.splice(to, 0, x);
  return o;
};

export const families = {
  "link-fanout": {
    sizes: [16, 64, 256, 1024, 4096],
    note: "N readers switch between sources a and b: N relations per pass to a source with up to N subscribers",
    build(api, n) {
      const cond = api.signal(true);
      const a = api.signal(1);
      const b = api.signal(2);
      const cs = range(n).map(() => api.computed(() => (api.readSignal(cond) ? api.readSignal(a) : api.readSignal(b))));
      for (const c of cs) api.compute(c);
      return (i) => {
        api.set(cond, (i & 1) === 0);
        let t = 0;
        for (const c of cs) t = (t + api.compute(c)) & SMI;
        return t;
      };
    },
  },
  "link-subs": {
    sizes: [0, 1, 2, 3, 8, 64, 512],
    note: "one reader of 33 sources switches its middle one between a and b, each with N other readers",
    build(api, n) {
      const cond = api.signal(true);
      const a = api.signal(1);
      const b = api.signal(2);
      for (let k = 0; k < n; k++) for (const s of [a, b]) api.compute(api.computed(() => api.readSignal(s)));
      const ts = range(32).map((k) => api.signal(k));
      const c = api.computed(() => {
        let t = 0;
        for (let k = 0; k < 16; k++) t += api.readSignal(ts[k]);
        t += api.readSignal(cond) ? api.readSignal(a) : api.readSignal(b);
        for (let k = 16; k < 32; k++) t += api.readSignal(ts[k]);
        return t & SMI;
      });
      api.compute(c);
      return (i) => (api.set(cond, (i & 1) === 0), api.compute(c));
    },
  },
  "replace-all-k1": {
    sizes: [16, 64, 256, 1024],
    note: "one reader switches between two disjoint sets of N sources, each with 1 other reader",
    build: (api, n) => replaceAll(api, n, 1),
  },
  "replace-all-k3": {
    sizes: [16, 64, 256, 1024],
    note: "one reader switches between two disjoint sets of N sources, each with 3 other readers",
    build: (api, n) => replaceAll(api, n, 3),
  },
  swaps: {
    sizes: [1, 4, 16, 64, 256],
    note: `${L} sources; every other pass swaps N disjoint adjacent pairs, spread over the list`,
    build(api, n) {
      const ps = range(L).map((k) => api.signal(k));
      const plain = range(L);
      const step = Math.floor(L / n);
      return alternating(api, ps, [plain, swapped(plain, range(n).map((k) => k * step))]);
    },
  },
  "swaps-nested": {
    sizes: [1, 2, 3, 4, 8, 32, 128],
    note: `${L} sources; from position 256, a window of 2N is read odd positions first, then even ones`,
    build(api, n) {
      const ps = range(L).map((k) => api.signal(k));
      const plain = range(L);
      const window = range(2 * n).map((k) => 256 + k);
      const odd = window.filter((k) => k & 1), even = window.filter((k) => !(k & 1));
      const nested = [...plain.slice(0, 256), ...odd, ...even, ...plain.slice(256 + 2 * n)];
      return alternating(api, ps, [plain, nested]);
    },
  },
  "move-earlier": {
    sizes: [1, 2, 4, 8, 16, 64, 256],
    note: `${L} sources; every other pass the source at position 512 + N is read at 512`,
    build(api, n) {
      const ps = range(L).map((k) => api.signal(k));
      const plain = range(L);
      return alternating(api, ps, [plain, moved(plain, 512 + n, 512)]);
    },
  },
  "move-later": {
    sizes: [1, 2, 4, 8, 16, 64, 256],
    note: `${L} sources; every other pass the source at position 512 is read N places later`,
    build(api, n) {
      const ps = range(L).map((k) => api.signal(k));
      const plain = range(L);
      return alternating(api, ps, [plain, moved(plain, 512, 512 + n)]);
    },
  },
  "burst-waves": {
    sizes: [256, 1024, 4096, 16384],
    note: "one write reaching N effects, then four writes reaching one effect, per step",
    build(api, n) {
      const big = api.signal(0);
      const small = api.signal(0);
      let out = 0;
      for (let k = 0; k < n; k++) api.effect(() => void (out = (out + api.readSignal(big)) & SMI));
      api.effect(() => void (out = (out + api.readSignal(small)) & SMI));
      return (i) => {
        api.set(big, i);
        for (let k = 1; k <= 4; k++) api.set(small, i * 4 + k);
        return out;
      };
    },
  },
};

/** Runs that throw, again and again: `way(i)` is what run i reads, and whether it throws. */
function retries(api, way) {
  const error = new Error("retry");
  const tick = api.signal(0);
  const c = api.computed(() => {
    const { sources, fails } = way(api.readSignal(tick));
    let t = 0;
    for (let k = 0; k < sources.length; k++) t = (t + api.readSignal(sources[k])) & SMI;
    if (fails) throw error;
    return t;
  });
  api.compute(c);
  let failures = 0;
  return (i) => {
    api.set(tick, i + 1);
    try {
      return (api.compute(c) + failures) & SMI;
    } catch (thrown) {
      if (thrown !== error) throw thrown;
      return (failures = (failures + 1) & 0xffff);
    }
  };
}

const RETRIES = [1, 16, 256, 4096];
// One edge among tens of thousands: the case where a list would find it sooner.
const RARE = [...RETRIES, 32768];
const signals = (api, n, from = 0) => range(n).map((k) => api.signal(from + k));

Object.assign(families, {
  "retry-known": {
    sizes: RETRIES,
    note: "every run reads the N sources the last success has read, then throws",
    build(api, n) {
      const sources = signals(api, n);
      const ways = [{ sources, fails: false }, { sources, fails: true }];
      return retries(api, (i) => ways[i === 0 ? 0 : 1]);
    },
  },
  "retry-new": {
    sizes: RETRIES,
    note: "every run reads the same N sources no success has read, then throws",
    build(api, n) {
      const ways = [{ sources: [], fails: false }, { sources: signals(api, n), fails: true }];
      return retries(api, (i) => ways[i === 0 ? 0 : 1]);
    },
  },
  "retry-one-new": {
    sizes: RARE,
    note: "every run reads the N sources of the last success and one more, then throws",
    build(api, n) {
      const sources = signals(api, n);
      const ways = [{ sources, fails: false }, { sources: [...sources, api.signal(1)], fails: true }];
      return retries(api, (i) => ways[i === 0 ? 0 : 1]);
    },
  },
  "retry-early": {
    sizes: RARE,
    note: "the last success has read N sources; every run reads one other and throws",
    build(api, n) {
      const ways = [{ sources: signals(api, n), fails: false }, { sources: [api.signal(1)], fails: true }];
      return retries(api, (i) => ways[i === 0 ? 0 : 1]);
    },
  },
  "retry-other": {
    sizes: RETRIES,
    note: "runs read two disjoint sets of N sources in turn and throw: N relations made, N dropped",
    build(api, n) {
      const [a, b] = [signals(api, n), signals(api, n, n)];
      const ways = [{ sources: a, fails: true }, { sources: b, fails: true }];
      const first = { sources: [], fails: false };
      return retries(api, (i) => (i === 0 ? first : ways[i & 1]));
    },
  },
  "retry-recover": {
    sizes: RETRIES,
    note: "a run reads N new sources and throws, the next one reads none of them and succeeds",
    build(api, n) {
      const ways = [{ sources: [], fails: false }, { sources: signals(api, n), fails: true }];
      return retries(api, (i) => ways[i & 1]);
    },
  },
});

function replaceAll(api, n, others) {
  const cond = api.signal(true);
  const pools = range(2).map((side) => range(n).map((k) => api.signal(side * n + k)));
  for (const pool of pools) for (const s of pool) for (let j = 0; j < others; j++) api.compute(api.computed(() => api.readSignal(s)));
  const c = api.computed(() => {
    const set = pools[api.readSignal(cond) ? 0 : 1];
    let t = 0;
    for (let k = 0; k < n; k++) t = (t + api.readSignal(set[k])) & SMI;
    return t;
  });
  api.compute(c);
  return (i) => (api.set(cond, (i & 1) === 0), api.compute(c));
}

export const scenarios = Object.entries(families).flatMap(([family, f]) =>
  f.sizes.map((n) => ({
    id: `${family}@${n}`,
    group: family,
    family,
    n,
    note: f.note.replaceAll(/\bN\b/g, String(n)),
    setup: (api) => f.build(api, n),
  })),
);
