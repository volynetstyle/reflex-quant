// Witness layer (test/README.md): news during a question. While a computed or a
// watcher is asked, news of its sources is only recorded, and the end of the
// question looks at what is left (src/kernel.ts, `rest`, `answer`, `accept`).
// In each history a source writes above itself on the way.
import { describe, expect, it } from "vitest";
import { batch, compute, computed, dispose, effect, read, set, signal } from "../../src/index";

/** Reads `s`; at 1 it writes 2 above itself, so what it answers is out of date (P5). */
function writer(s: ReturnType<typeof signal<number>>, answer: (v: number) => number) {
  return computed(() => {
    const v = read(s);
    if (v === 1) set(s, 2);
    return answer(v);
  });
}

describe("a source that writes above itself while it is asked", () => {
  it("settles unchanged and stays a cause for the next demand (D6)", () => {
    const s = signal(0);
    const c = writer(s, (v) => (v === 2 ? 5 : 0));
    let runs = 0;
    const top = computed(() => (runs++, compute(c) + 1));
    expect(compute(top)).toBe(1);
    set(s, 1);
    expect(compute(top)).toBe(1);
    expect(runs).toBe(1);
    expect(compute(top)).toBe(6);
  });

  it("answers a read, and the reader owes another run (P5)", () => {
    const a = signal(0);
    const s = signal(0);
    const c = writer(s, (v) => v);
    const top = computed(() => read(a) * 10 + compute(c));
    expect(compute(top)).toBe(0);
    // `a` decides, so the run asks c.
    batch(() => {
      set(a, 1);
      set(s, 1);
    });
    expect(compute(top)).toBe(11);
    expect(compute(top)).toBe(12);
  });

  it("answers the first read of a new source, and the reader owes another run (P5)", () => {
    const s = signal(1);
    const c = writer(s, (v) => v);
    const top = computed(() => compute(c));
    expect(compute(top)).toBe(1);
    expect(compute(top)).toBe(2);
  });

  it("is asked again by a watcher that has no other source, until it has no news left (P4)", () => {
    const s = signal(0);
    const c = writer(s, (v) => (v === 2 ? 5 : 0));
    const seen: number[] = [];
    const stop = effect(() => void seen.push(compute(c)));
    set(s, 1);
    expect(seen).toEqual([0, 5]);
    dispose(stop);
  });

  it("also where the source has so many readers that a line stands before those that have heard (P4)", () => {
    const s = signal(0);
    const c = writer(s, (v) => (v === 2 ? 5 : 0));
    const seen: number[][] = Array.from({ length: 12 }, () => []);
    const stops = seen.map((mine) => effect(() => void mine.push(compute(c))));
    batch(() => {
      set(s, 3);
      // It settles, and its readers have not been asked yet: the next news finds all of them shut.
      compute(c);
      set(s, 1);
    });
    expect(seen).toEqual(seen.map(() => [0, 5]));
    for (const stop of stops) dispose(stop);
  });
});

it("a source that has changed and has news again is asked before its change decides (D1)", () => {
  const s = signal(0);
  const c = computed(() => {
    if (read(s) === 2) throw new Error("c");
    return read(s);
  });
  let runs = 0;
  const top = computed(() => (runs++, compute(c)));
  expect(compute(top)).toBe(0);
  set(s, 1);
  // Another demand settles it: it has changed for `top`.
  expect(compute(c)).toBe(1);
  set(s, 2);
  expect(() => compute(top)).toThrow("c");
  expect(runs).toBe(1);
});

it("it is asked before its change decides also where it is the first of several causes (D1)", () => {
  const s = signal(0);
  const t = signal(0);
  const c = computed(() => {
    if (read(s) === 2) throw new Error("c");
    return read(s);
  });
  const d = computed(() => read(t));
  let runs = 0;
  const top = computed(() => (runs++, compute(c) + compute(d)));
  expect(compute(top)).toBe(0);
  set(s, 1);
  set(t, 1);
  expect(compute(c)).toBe(1);
  set(s, 2);
  expect(() => compute(top)).toThrow("c");
  expect(runs).toBe(1);
});
