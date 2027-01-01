// The bytes that each operation allocates, as one line of JSON:
//
//   node <FLAGS> bench/tools/allocated.mjs <bundle>
//
// Counted in the interpreter: what an optimizing compiler does not allocate
// after all depends on what it has inlined, and that on the past of the process.
// A new space larger than all of it keeps a collection out of the count.
import path from "node:path";
import { pathToFileURL } from "node:url";

export const FLAGS = ["--expose-gc", "--no-opt", "--no-maglev", "--no-sparkplug", "--single-threaded", "--min-semi-space-size=64", "--max-semi-space-size=64"];

const STEPS = 20_000;

/** name -> what it needs, and one step. A step that lacks a function is left out. */
const cases = {
  "set without readers": ({ signal, set }) => {
    const s = signal(0);
    return (i) => set(s, i);
  },
  "set runs an effect": ({ signal, effect, read, set }) => {
    const s = signal(0);
    effect(() => void read(s));
    return (i) => set(s, i);
  },
  "set runs an effect behind a computed": ({ signal, computed, effect, read, set }) => {
    const s = signal(0);
    const c = computed(() => read(s) + 1);
    effect(() => void read(c));
    return (i) => set(s, i);
  },
  update: ({ signal, update }) => {
    const s = signal(0);
    const next = (value) => value + 1;
    return update && (() => update(s, next));
  },
  read: ({ signal, read }) => {
    const s = signal(1);
    return () => read(s);
  },
  "reads in the same order": ({ signal, computed, read, set }) => ordered(signal, computed, read, set, () => 0),
  "reads in another order": ({ signal, computed, read, set }) => ordered(signal, computed, read, set, (i) => i),
  "a computed made and read": ({ signal, computed, read }) => {
    const s = signal(1);
    const body = () => read(s);
    return () => read(computed(body));
  },
  "an effect made and disposed": ({ signal, effect, read, dispose }) => {
    const s = signal(1);
    const body = () => void read(s);
    return () => dispose(effect(body));
  },
  "a batch of two writes": ({ signal, effect, read, set, batch }) => {
    const a = signal(0);
    const b = signal(0);
    effect(() => void (read(a) + read(b)));
    let at = 0;
    const body = () => {
      set(a, at);
      set(b, at);
    };
    return (i) => {
      at = i;
      batch(body);
    };
  },
};

/** Twelve signals read from `first(i)` on, so that a rotation skips and moves edges. */
function ordered(signal, computed, read, set, first) {
  const tick = signal(0);
  const all = Array.from({ length: 12 }, (_, i) => signal(i));
  const c = computed(() => {
    const from = first(read(tick));
    let sum = 0;
    for (let i = 0; i < 12; i++) sum = (sum + read(all[(from + i) % 12])) | 0;
    return sum;
  });
  return (i) => {
    set(tick, i);
    read(c);
  };
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  const api = await import(pathToFileURL(path.resolve(process.argv[2])).href);
  const bytes = {};
  for (const [name, of] of Object.entries(cases)) {
    const step = of(api);
    if (step === undefined) continue;
    for (let i = 1; i <= 100; i++) step(i);
    globalThis.gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 101; i <= 100 + STEPS; i++) step(i);
    bytes[name] = (process.memoryUsage().heapUsed - before) / STEPS;
  }
  console.log(JSON.stringify(bytes));
}
