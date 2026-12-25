// Witnesses of the causal frontier (research/CAUSAL-FRONTIER.md): the several
// edges that marked a node in one wave, ordered by their places. The second
// long walk since the last run gives a node its places, so every fixture is
// wide and `chart` makes two waves of two causes first. Mutants:
// research/mutants.mjs (frontier-arrival-order, run-keeps-chart,
// running-node-joins).
import { expect, it } from "vitest";
import {
  batch,
  compute,
  computed,
  read,
  set,
  signal,
  type Computed,
  type Signal,
} from "../../src/index";
import { stats } from "../../src/kernel";

const WIDTH = 128;

/** Cut-off computeds: 0 for 0..9, the value from 10 on, an error below 0. */
function pool() {
  const sources = Array.from({ length: WIDTH }, () => signal(0));
  const gates = sources.map((s, i) =>
    computed(() => {
      const value = read(s);
      if (value < 0) throw new Error(`gate ${i}`);
      return value < 10 ? 0 : value;
    }),
  );
  return { sources, gates };
}

function chart(c: Computed<number>, sources: Signal<number>[]): void {
  const before = stats.charts;
  for (const value of [1, 2]) {
    batch(() => {
      set(sources[0]!, value);
      set(sources[WIDTH - 1]!, value);
    });
    compute(c);
  }
  expect(stats.charts).toBe(before + 1);
}

it.each([
  ["3 first", [3, 100]],
  ["100 first", [100, 3]],
])(
  "several causes are resolved in read order, whatever the order of their marks (D1, %s)",
  (_, arrival) => {
    const { sources, gates } = pool();
    const c = computed(() => gates.findIndex((g) => compute(g) !== 0));
    expect(compute(c)).toBe(-1);
    chart(c, sources);
    const cells = stats.cells;
    batch(() => {
      for (const i of arrival) set(sources[i]!, i === 3 ? 10 : -1);
    });
    expect(stats.cells).toBe(cells + 2);
    // 3 changed, so c runs, stops there and never asks 100, which would throw.
    expect(compute(c)).toBe(3);
  },
);

it("places do not outlive a run, which can change the order (D1)", () => {
  const { sources, gates } = pool();
  const start = signal(0);
  const c = computed(() => {
    const first = read(start);
    for (let i = 0; i < WIDTH; i++) {
      const at = (first + i) % WIDTH;
      if (compute(gates[at]!) !== 0) return at;
    }
    return -1;
  });
  expect(compute(c)).toBe(-1);
  chart(c, sources);
  // The run moves 100 before 3.
  set(start, 64);
  expect(compute(c)).toBe(-1);
  for (const charted of [false, true]) {
    if (charted) chart(c, sources);
    batch(() => {
      set(sources[3]!, -1);
      set(sources[100]!, 10);
    });
    expect(compute(c)).toBe(100);
    batch(() => {
      set(sources[3]!, 0);
      set(sources[100]!, 0);
    });
    expect(compute(c)).toBe(-1);
  }
});

it("a node that runs joins no causes: its places are the last run's (D1)", () => {
  const { sources, gates } = pool();
  const start = signal(0);
  let writes = false;
  const c = computed(() => {
    const first = read(start);
    let found = -1;
    for (let i = 0; i < WIDTH && found < 0; i++) {
      const at = (first + i) % WIDTH;
      if (compute(gates[at]!) !== 0) found = at;
    }
    if (writes) {
      // 100 was read before 3 in this run, and after it in the charted one.
      writes = false;
      set(sources[3]!, -1);
      set(sources[100]!, 10);
    }
    return found;
  });
  expect(compute(c)).toBe(-1);
  chart(c, sources);
  writes = true;
  set(start, 64);
  expect(compute(c)).toBe(-1);
  // Still owed: the marks came while c ran.
  expect(compute(c)).toBe(100);
});
