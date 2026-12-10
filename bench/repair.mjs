// GRF-T6 repair cost (research, prototype branches): the same programs on the
// candidate and on its baseline (quant-main). Failing watchers lie outside
// the cross-runtime comparison, so this suite runs on Quant bundles only,
// and its programs avoid the F3 corners where the two kernels may disagree.
//
// Cost variables, per row:
//   d  committed relations of the watcher (|C|)
//   r  destructive moves in one run (tracking that loses C's order)
//   m  the failed run's own marks (writes during it to sources it read)
//
//   aligned.*  the run reads C in order: no journal, no marks
//   order.*    the run moves relations; it succeeds or fails
//   nested.*   computeds execute inside the watcher's run
//   marks.*    a failed run marks itself m times, then is delivered again
const D = 64;

const sources = (api, d) => Array.from({ length: d }, (_, k) => api.signal(k));

/** Sixteen fixed permutations of 0..d-1 (a seeded Fisher-Yates). */
function permutations(d) {
  let x = 0x9e3779b9;
  const next = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0), x);
  return Array.from({ length: 16 }, () => {
    const p = Array.from({ length: d }, (_, k) => k);
    for (let k = d - 1; k > 0; k--) {
      const j = next() % (k + 1);
      [p[k], p[j]] = [p[j], p[k]];
    }
    return p;
  });
}

/**
 * One watcher over t and `d` sources. `order(i)` gives the read order of the
 * run triggered at step i, `fails(i)` whether it throws after reading.
 */
function watcherOver(api, d, order, fails = () => false, extra = null) {
  const t = api.signal(0);
  const src = sources(api, d);
  const e = extra === null ? null : api.signal(1);
  let sum = 0;
  let runs = 0;
  let thrown = 0;
  api.effect(() => {
    runs++;
    const i = api.readSignal(t);
    let x = i;
    for (const k of order(i)) x += api.readSignal(src[k]);
    if (e !== null && extra(i)) x += api.readSignal(e);
    if (fails(i)) throw new Error("repair");
    sum = x;
  });
  return (i) => {
    try {
      api.set(t, i);
    } catch {
      thrown++;
    }
    return sum + runs + thrown;
  };
}

const inOrder = (d) => {
  const p = Array.from({ length: d }, (_, k) => k);
  return () => p;
};
const reversed = (d) => {
  const forward = Array.from({ length: d }, (_, k) => k);
  const back = [...forward].reverse();
  return (i) => (i & 1 ? back : forward);
};

export const scenarios = [
  {
    id: "aligned.hit-repeat",
    group: "aligned",
    note: `d=${D}, r=0: each source read twice in committed order (hit, then repeat)`,
    setup(api) {
      const t = api.signal(0);
      const src = sources(api, D);
      let sum = 0;
      let runs = 0;
      api.effect(() => {
        runs++;
        let x = api.readSignal(t);
        for (const s of src) x += api.readSignal(s) + api.readSignal(s);
        sum = x;
      });
      return (i) => (api.set(t, i), sum + runs);
    },
  },
  ...[D, 1024].map((d) => ({
    id: `aligned.miss-append@${d}`,
    group: "aligned",
    note: `d=${d}, r=0: every other run attaches one source after C (a miss, no move); the next cuts it`,
    setup: (api) => watcherOver(api, d, inOrder(d), () => false, (i) => (i & 1) === 1),
  })),
  {
    id: "order.tail-move",
    group: "order",
    note: `d=${D}, r=1: every other run reads the first source last`,
    setup(api) {
      const forward = Array.from({ length: D }, (_, k) => k);
      const rotated = [...forward.slice(1), 0];
      return watcherOver(api, D, (i) => (i & 1 ? rotated : forward));
    },
  },
  {
    id: "order.many-reorders",
    group: "order",
    note: `d=${D}, r≈d: each run reads a fixed random permutation (16 of them, cycled)`,
    setup(api) {
      const p = permutations(D);
      return watcherOver(api, D, (i) => p[i & 15]);
    },
  },
  {
    id: "order.success-reordered",
    group: "order",
    note: `d=${D}: runs alternate reversed and committed order, all succeed`,
    setup: (api) => watcherOver(api, D, reversed(D)),
  },
  {
    id: "order.failed-reordered",
    group: "order",
    note: `d=${D}: every other run reads in reverse and throws (restore), the next succeeds in order`,
    setup: (api) => watcherOver(api, D, reversed(D), (i) => (i & 1) === 1),
  },
  {
    id: "nested.reordering-computeds",
    group: "nested",
    note: "8 computeds over 8 signals each, read by one watcher; every run reverses both levels",
    setup(api) {
      const p = api.signal(0);
      const groups = Array.from({ length: 8 }, () => sources(api, 8));
      const order = reversed(8);
      const cs = groups.map((g) =>
        api.computed(() => {
          const i = api.readSignal(p);
          let x = i;
          for (const k of order(i)) x += api.readSignal(g[k]);
          return x;
        }),
      );
      let sum = 0;
      let runs = 0;
      api.effect(() => {
        runs++;
        const i = api.readSignal(p);
        let x = 0;
        for (const k of order(i)) x += api.compute(cs[k]);
        sum = x;
      });
      return (i) => (api.set(p, i), sum + runs);
    },
  },
  ...[1, 32].map((m) => ({
    id: `marks.failed@${m}`,
    group: "marks",
    note: `d=${D}, m=${m}: a run writes ${m} source${m === 1 ? "" : "s"} it read, throws, and is delivered again (owed)`,
    setup(api) {
      const t = api.signal(0);
      const src = sources(api, D);
      let fail = false;
      let sum = 0;
      let runs = 0;
      let thrown = 0;
      api.effect(() => {
        runs++;
        let x = api.readSignal(t);
        for (const s of src) x += api.readSignal(s);
        if (fail) {
          fail = false;
          for (let k = 0; k < m; k++) api.set(src[k], api.readSignal(src[k]) + 1);
          throw new Error("repair");
        }
        sum = x;
      });
      return (i) => {
        fail = true;
        try {
          api.set(t, i);
        } catch {
          thrown++;
        }
        return sum + runs + thrown;
      };
    },
  })),
];
