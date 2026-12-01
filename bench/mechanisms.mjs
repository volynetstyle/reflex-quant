// Mechanism-by-mechanism scenarios: each step exercises one mechanism of the
// runtime as directly as the neutral API allows, so quant, Reflex and
// alien-signals are compared operation by operation, not graph by graph.
//
// Same contract as scenarios.mjs: `setup(api)` builds outside the measured
// region and returns `step(i)`; its result feeds the cross-runtime checksum.
// The id prefix names the mechanism (`--only '^push\.'` selects one).
//
//   read.*       reads outside tracking (no edge work)
//   write.*      source writes with no or cut-off propagation
//   track.*      dependency tracking inside an evaluation: edge reuse,
//                duplicate reads, edge replacement
//   push.*       invalidation propagation; consumers are trivial
//   pull.*       lazy validation and recomputation on read
//   effect.*     effect scheduling and re-run
//   batch.*      write coalescing
//   lifecycle.*  node creation and disposal
//
// A public API cannot run push without pull or vice versa; where both occur,
// the scenario is shaped so that the named mechanism dominates the step.

const range = (n) => Array.from({ length: n }, (_, i) => i);
const N = 1000;

export const scenarios = [
  // --------------------------------------------------------------- read
  {
    id: "read.signal",
    group: "read",
    note: `${N} untracked reads of one signal`,
    setup(api) {
      const s = api.signal(3);
      return () => {
        let t = 0;
        for (let k = 0; k < N; k++) t += api.readSignal(s);
        return t;
      };
    },
  },
  {
    id: "read.computed-clean",
    group: "read",
    note: `${N} untracked reads of one clean computed`,
    setup(api) {
      const s = api.signal(3);
      const c = api.computed(() => api.readSignal(s) * 2);
      api.compute(c);
      return () => {
        let t = 0;
        for (let k = 0; k < N; k++) t += api.compute(c);
        return t;
      };
    },
  },
  // -------------------------------------------------------------- write
  {
    id: "write.no-subscribers",
    group: "write",
    note: `${N} writes of new values to a signal nobody reads`,
    setup(api) {
      const s = api.signal(0);
      return (i) => {
        for (let k = 0; k < N; k++) api.set(s, (i & 0xffff) * N + k);
        return api.readSignal(s);
      };
    },
  },
  {
    id: "write.same-value",
    group: "write",
    note: `${N} writes of the current value to a signal under an effect (source cut-off)`,
    setup(api) {
      const s = api.signal(7);
      let runs = 0;
      api.effect(() => void (api.readSignal(s), runs++));
      return () => {
        for (let k = 0; k < N; k++) api.set(s, 7);
        return runs;
      };
    },
  },
  // -------------------------------------------------------------- track
  {
    id: "track.stable-1",
    group: "track",
    note: "computed re-reads its one source; write + read",
    setup(api) {
      const s = api.signal(0);
      const c = api.computed(() => api.readSignal(s));
      api.compute(c);
      return (i) => (api.set(s, i), api.compute(c));
    },
  },
  {
    id: "track.stable-64",
    group: "track",
    note: "computed re-reads the same 64 sources in order (edge reuse); write + read",
    setup(api) {
      const ps = range(64).map((k) => api.signal(k));
      const c = api.computed(() => {
        let t = 0;
        for (let k = 0; k < 64; k++) t += api.readSignal(ps[k]);
        return t;
      });
      api.compute(c);
      return (i) => (api.set(ps[i & 63], -i), api.compute(c));
    },
  },
  {
    id: "track.duplicate-64",
    group: "track",
    note: "computed reads one source 64 times per evaluation (duplicate-read dedup)",
    setup(api) {
      const s = api.signal(0);
      const c = api.computed(() => {
        let t = 0;
        for (let k = 0; k < 64; k++) t += api.readSignal(s);
        return t;
      });
      api.compute(c);
      return (i) => (api.set(s, i & 0xffff), api.compute(c));
    },
  },
  {
    id: "track.swap-1",
    group: "track",
    note: "computed alternates between source a and b: one edge removed, one added",
    setup(api) {
      const cond = api.signal(true);
      const a = api.signal(1);
      const b = api.signal(2);
      const c = api.computed(() => (api.readSignal(cond) ? api.readSignal(a) : api.readSignal(b)));
      api.compute(c);
      return (i) => (api.set(cond, (i & 1) === 0), api.compute(c));
    },
  },
  {
    id: "track.swap-32",
    group: "track",
    note: "computed alternates between two disjoint sets of 32 sources",
    setup(api) {
      const cond = api.signal(true);
      const a = range(32).map((k) => api.signal(k));
      const b = range(32).map((k) => api.signal(-k));
      const c = api.computed(() => {
        const set = api.readSignal(cond) ? a : b;
        let t = 0;
        for (let k = 0; k < 32; k++) t += api.readSignal(set[k]);
        return t;
      });
      api.compute(c);
      return (i) => (api.set(cond, (i & 1) === 0), api.compute(c));
    },
  },
  {
    id: "track.fresh-after-reorder-64",
    group: "track",
    note: "reverse 64 retained sources, insert 64 newly subscribed sources after the first read, drop the previous set",
    setup(api) {
      const width = 64;
      const tick = api.signal(0);
      const retained = range(width).map((i) => api.signal(i));
      const pools = range(2).map((side) => range(width).map((i) => api.signal(side * width + i)));
      const c = api.computed(() => {
        const reverse = api.readSignal(tick) & 1;
        const fresh = pools[reverse];
        let sum = 0;
        for (let i = 0; i < width; i++) {
          sum += api.readSignal(retained[reverse ? width - i - 1 : i]);
          if (i === 0) for (const source of fresh) sum += api.readSignal(source);
        }
        return sum;
      });
      api.compute(c);
      return (i) => (api.set(tick, i), api.compute(c));
    },
  },
  // Relation creation and removal where the source already has subscribers:
  // link appends after the last one (LOG 47: found as the first subscriber's
  // prevSub, one load more than a lastSub field), unlink takes it out again.
  {
    id: "track.link-shared-1",
    group: "track",
    note: "computed alternates between a and b, each also read by 64 other computeds: one relation added after 64 subscribers, one removed",
    setup(api) {
      const cond = api.signal(true);
      const a = api.signal(1);
      const b = api.signal(2);
      for (let k = 0; k < 64; k++) for (const s of [a, b]) api.compute(api.computed(() => api.readSignal(s)));
      const c = api.computed(() => (api.readSignal(cond) ? api.readSignal(a) : api.readSignal(b)));
      api.compute(c);
      return (i) => (api.set(cond, (i & 1) === 0), api.compute(c));
    },
  },
  {
    id: "track.link-fanout-256",
    group: "track",
    note: "256 computeds alternate between a and b: each pass appends 256 subscribers to one source and removes them from the other",
    setup(api) {
      const cond = api.signal(true);
      const a = api.signal(1);
      const b = api.signal(2);
      const cs = range(256).map(() => api.computed(() => (api.readSignal(cond) ? api.readSignal(a) : api.readSignal(b))));
      for (const c of cs) api.compute(c);
      return (i) => {
        api.set(cond, (i & 1) === 0);
        let t = 0;
        for (const c of cs) t += api.compute(c);
        return t;
      };
    },
  },
  {
    id: "track.replace-all-256",
    group: "track",
    note: "computed alternates between two disjoint sets of 256 sources, each also read by one other computed",
    setup(api) {
      const cond = api.signal(true);
      const pools = range(2).map((side) => range(256).map((k) => api.signal(side * 256 + k)));
      for (const pool of pools) for (const s of pool) api.compute(api.computed(() => api.readSignal(s)));
      const c = api.computed(() => {
        const set = pools[api.readSignal(cond) ? 0 : 1];
        let t = 0;
        for (let k = 0; k < 256; k++) t += api.readSignal(set[k]);
        return t;
      });
      api.compute(c);
      return (i) => (api.set(cond, (i & 1) === 0), api.compute(c));
    },
  },
  {
    id: "track.new-sources-64",
    group: "track",
    note: "every pass reads 64 signals created for it: 64 relations to sources nobody reads, the previous 64 removed",
    setup(api) {
      const tick = api.signal(0);
      let fresh = range(64).map((k) => api.signal(k));
      const c = api.computed(() => {
        api.readSignal(tick);
        let t = 0;
        for (const s of fresh) t += api.readSignal(s);
        return t;
      });
      api.compute(c);
      return (i) => {
        fresh = range(64).map((k) => api.signal(i + k));
        api.set(tick, i);
        return api.compute(c);
      };
    },
  },
  // --------------------------------------------------------------- push
  {
    id: "push.chain-cutoff-100",
    group: "push",
    note: "write marks a 100-deep chain; the head computed cuts off, nothing below recomputes",
    setup(api) {
      const s = api.signal(1);
      const head = api.computed(() => (api.readSignal(s) > 0 ? 1 : 0));
      let node = head;
      for (let k = 0; k < 100; k++) {
        const prev = node;
        node = api.computed(() => api.compute(prev) + 1);
      }
      let runs = 0;
      const leaf = node;
      api.effect(() => void (api.compute(leaf), runs++));
      return (i) => (api.set(s, i + 1), runs);
    },
  },
  {
    id: "push.effects-1000",
    group: "push",
    note: "one write reaches 1000 effects directly",
    setup(api) {
      const s = api.signal(0);
      let out = 0;
      for (let k = 0; k < N; k++) api.effect(() => void (out = (out + api.readSignal(s)) & 0x3fffffff));
      return (i) => (api.set(s, i), out);
    },
  },
  // --------------------------------------------------------------- pull
  {
    id: "pull.recompute-chain-100",
    group: "pull",
    note: "write, then a lazy read recomputes a 100-deep chain (no effects)",
    setup(api) {
      const s = api.signal(0);
      let node = api.computed(() => api.readSignal(s) + 1);
      for (let k = 1; k < 100; k++) {
        const prev = node;
        node = api.computed(() => api.compute(prev) + 1);
      }
      const leaf = node;
      api.compute(leaf);
      return (i) => (api.set(s, i), api.compute(leaf));
    },
  },
  {
    id: "pull.validate-wide-256",
    group: "pull",
    note: "256 sources behind cut-off computeds; one changes; the sink validates, does not recompute",
    setup(api) {
      const ps = range(256).map((k) => api.signal(k + 1));
      const gates = ps.map((p) => api.computed(() => (api.readSignal(p) > 0 ? 1 : 0)));
      let runs = 0;
      const sink = api.computed(() => {
        runs++;
        let t = 0;
        for (let k = 0; k < 256; k++) t += api.compute(gates[k]);
        return t;
      });
      api.compute(sink);
      return (i) => (api.set(ps[i & 255], i + 1), api.compute(sink) + runs);
    },
  },
  {
    id: "pull.diamond-1000",
    group: "pull",
    note: "one source, 1000 computeds, one sink computed summing them; write + read sink",
    setup(api) {
      const s = api.signal(0);
      const cs = range(N).map((k) => api.computed(() => api.readSignal(s) + k));
      const sink = api.computed(() => {
        let t = 0;
        for (let k = 0; k < N; k++) t += api.compute(cs[k]);
        return t;
      });
      api.compute(sink);
      return (i) => (api.set(s, i & 0xffff), api.compute(sink));
    },
  },
  // ------------------------------------------------------------- effect
  {
    id: "effect.rerun-1",
    group: "effect",
    note: "one write re-runs one effect reading one signal (schedule + run)",
    setup(api) {
      const s = api.signal(0);
      let out = 0;
      api.effect(() => void (out = api.readSignal(s)));
      return (i) => (api.set(s, i), out);
    },
  },
  {
    id: "effect.through-computed",
    group: "effect",
    note: "signal -> computed -> effect; one write",
    setup(api) {
      const s = api.signal(0);
      const c = api.computed(() => api.readSignal(s) * 2);
      let out = 0;
      api.effect(() => void (out = api.compute(c)));
      return (i) => (api.set(s, i), out);
    },
  },
  ...["cutoff", "dirty"].map((mode) => ({
    id: `effect.frontier-256-${mode}`,
    group: "effect",
    note: `one watcher over 256 computeds, changing the first source: ${mode}`,
    setup(api) {
      const input = api.signal(0);
      const first = api.computed(() => {
        const value = api.readSignal(input);
        return mode === "cutoff" ? Number(value < 0) : value;
      });
      const rest = range(255).map((i) => api.computed(() => i));
      let result = 0;
      api.effect(() => {
        let sum = api.compute(first);
        for (const source of rest) sum += api.compute(source);
        result = sum;
      });
      return (i) => (api.set(input, i), result);
    },
  })),
  // -------------------------------------------------------------- batch
  {
    id: "batch.coalesce-64",
    group: "batch",
    note: "64 writes to distinct signals in one batch; one effect over all of them runs once",
    setup(api) {
      const ps = range(64).map((k) => api.signal(k));
      let out = 0;
      let runs = 0;
      api.effect(() => {
        runs++;
        let t = 0;
        for (let k = 0; k < 64; k++) t += api.readSignal(ps[k]);
        out = t;
      });
      return (i) => {
        api.batch(() => {
          for (let k = 0; k < 64; k++) api.set(ps[k], i + k);
        });
        return out + runs;
      };
    },
  },
  {
    id: "batch.empty",
    group: "batch",
    note: `${N} empty batches`,
    setup(api) {
      let t = 0;
      const body = () => void t++;
      return () => {
        for (let k = 0; k < N; k++) api.batch(body);
        return t & 0x3fffffff;
      };
    },
  },
  // ---------------------------------------------------------- lifecycle
  {
    id: "lifecycle.signal-create",
    group: "lifecycle",
    note: "create 100 signals and read each once",
    setup(api) {
      return (i) => {
        let t = 0;
        for (let k = 0; k < 100; k++) t += api.readSignal(api.signal(i + k));
        return t;
      };
    },
  },
  {
    id: "lifecycle.computed-create",
    group: "lifecycle",
    note: "create 100 computeds over a fresh signal and read each once",
    setup(api) {
      // A fresh source per step: the step's graph is garbage after it. Over a
      // shared source, its subscriber list grew without bound (computeds are
      // never disposed here) and the step timed the collector, bimodally
      // (4.5..52 µs round medians on every runtime).
      return (i) => {
        const s = api.signal(1);
        let t = 0;
        for (let k = 0; k < 100; k++) t += api.compute(api.computed(() => api.readSignal(s) + k));
        return t + i;
      };
    },
  },
  {
    id: "lifecycle.effect-mount-dispose",
    group: "lifecycle",
    note: "mount and dispose 100 effects over one signal",
    setup(api) {
      const s = api.signal(1);
      let out = 0;
      return (i) => {
        const stops = [];
        for (let k = 0; k < 100; k++) stops.push(api.effect(() => void (out += api.readSignal(s))));
        for (let k = 0; k < 100; k++) api.dispose(stops[k]);
        return (out + i) & 0x3fffffff;
      };
    },
  },
];
