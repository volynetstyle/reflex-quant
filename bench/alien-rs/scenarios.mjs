// The alien-rs suite: the main graph scenarios (bench/scenarios.mjs) plus the
// propagate grid of alien-signals-rs benches/propagate.rs, in the neutral
// scenario API. bench/alien-rs/rust/src/main.rs implements every id here
// with the same graph, step and returned value; run.mjs refuses to time a
// scenario whose result and callback-work traces differ between the two.
import { scenarios as graph } from "../scenarios.mjs";

// The uncommented cases of benches/propagate.rs: W chains of H computeds over
// one source, one effect at the end of each chain; the step is
// `src.set(src.get() + 1)`.
export const PROPAGATE = [
  [1, 1],
  [1, 10],
  [1, 100],
  [1, 1000],
  [10, 1],
  [10, 10],
  [10, 100],
  [10, 1000],
  [100, 1],
  [100, 10],
  [100, 100],
  [100, 1000],
  [1000, 1],
  [1000, 10],
  [1000, 100],
];

const propagate = PROPAGATE.map(([w, h]) => ({
  id: `propagate.${w}x${h}`,
  group: "propagate",
  note: `alien-signals-rs propagate: ${w} chains of ${h} computeds, one effect per chain`,
  setup(api) {
    const src = api.signal(1);
    const seen = new Array(w).fill(0);
    for (let k = 0; k < w; k++) {
      let last = api.computed(() => api.readSignal(src) + 1);
      for (let j = 1; j < h; j++) {
        const prev = last;
        last = api.computed(() => api.compute(prev) + 1);
      }
      const tail = last;
      api.effect(() => void (seen[k] = api.compute(tail)));
    }
    return () => (api.set(src, api.readSignal(src) + 1), seen[w - 1]);
  },
}));

export const scenarios = [...graph, ...propagate];
