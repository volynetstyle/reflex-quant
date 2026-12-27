// Witness layer (test/README.md): births. An edge is born with the mark of its
// reader's phase (`born`), and a successful run turns the phase over; the first
// read after that takes the mark off. An edge whose mark agrees with the phase
// has been read by failed runs only: it is tentative. It wakes, it is not
// validated, and a later failure that does not read it drops it. There is no
// counter that could wrap, but two successes later the phase is the same again,
// so each witness starts after an even and after an odd number of runs.
import { describe, expect, it } from "vitest";
import { compute, batch, computed, dispose, effect, read, set, signal, type Signal } from "../../src/index";
import { CounterLimit } from "../../src/graph";
import type { Node } from "../../src/graph";
import { checkGraph, deps, resetStats, tentative } from "../support/graph";
import { stats } from "../../src/kernel";

const n = (x: object) => x as unknown as Node;

describe.each([1, 2, 3, 4])("after %i successful runs", (before) => {
  it("a watcher validates its committed computed (no failure)", () => {
    const s = signal(1);
    const c = computed(() => read(s) * 2);
    const seen: number[] = [];
    const e = effect(() => void seen.push(compute(c)));
    for (let i = 1; i < before; i++) set(s, i + 1);
    expect(tentative(n(e))).toEqual([false]);
    set(s, 50);
    set(s, 51);
    expect(seen.slice(-2)).toEqual([100, 102]);
    expect(seen.length).toBe(before + 2);
    dispose(e);
  });

  it("a failed watcher keeps a committed edge its failed runs did not read (F3)", () => {
    const mode = signal(0);
    const stable = signal(0);
    const tick = signal(0);
    let runs = 0;
    const e = effect(() => {
      runs++;
      read(tick);
      if (read(mode) !== 0) throw new Error("w");
      read(stable);
    });
    for (let i = 1; i < before; i++) set(tick, i);
    // Only a second failure looks for tentative edges.
    expect(() => set(mode, 1)).toThrow("w");
    expect(() => set(mode, 2)).toThrow("w");
    expect(deps(n(e))).toEqual([n(tick), n(mode), n(stable)]);
    expect(() => set(stable, 1)).toThrow("w");
    expect(runs).toBe(before + 3);
    dispose(e);
  });

  it("only what failed runs alone have read is tentative (F1, F3)", () => {
    const fail = signal(false);
    const stable = signal(1);
    const extra = signal(0);
    const tick = signal(0);
    const c = computed(() => {
      read(tick);
      if (read(fail)) {
        read(extra);
        throw new Error("boom");
      }
      return read(stable);
    });
    expect(compute(c)).toBe(1);
    for (let i = 1; i < before; i++) {
      set(tick, i);
      compute(c);
    }
    set(fail, true);
    for (let i = 0; i < 3; i++) {
      expect(() => compute(c)).toThrow("boom");
      expect(deps(n(c))).toEqual([n(tick), n(fail), n(extra), n(stable)]);
      expect(tentative(n(c))).toEqual([false, false, true, false]);
      set(tick, 100 + i);
    }
    set(fail, false);
    expect(compute(c)).toBe(1);
    expect(deps(n(c))).toEqual([n(tick), n(fail), n(stable)]);
    expect(tentative(n(c))).toEqual([false, false, false]);
    checkGraph([n(c), n(fail), n(stable), n(tick), n(extra)]);
  });

  it("an owed watcher validates every committed source before its cleanup (P4)", () => {
    const direct = signal(0);
    const gate = signal(false);
    const deep = computed(() => {
      if (read(gate)) throw new Error("deep");
      return 1;
    });
    let runs = 0;
    let cleanups = 0;
    const e = effect(() => {
      runs++;
      read(direct);
      compute(deep);
      return () => void cleanups++;
    });
    for (let i = 1; i < before; i++) set(direct, i);
    expect(() =>
      batch(() => {
        set(direct, 100);
        set(gate, true);
      }),
    ).toThrow("deep");
    expect([runs, cleanups]).toEqual([before, before - 1]);
    dispose(e);
  });
});

/**
 * A computed that has committed `tick` and `stable`. Each attempt reads `tick`
 * and then the sources with the given numbers, and throws.
 */
function attempts(sources: readonly Signal<number>[]) {
  const tick = signal(0);
  const stable = signal(0);
  let order: readonly number[] | null = null;
  const c = computed(() => {
    read(tick);
    if (order === null) return read(stable);
    for (const i of order) read(sources[i]!);
    throw new Error("attempt");
  });
  compute(c);
  let t = 0;
  return (next: readonly number[]) => {
    order = next;
    set(tick, ++t);
    expect(() => compute(c)).toThrow("attempt");
    // The sources left, by number; the two committed ones have to be there.
    const now = deps(n(c));
    expect([now.includes(n(tick)), now.includes(n(stable))]).toEqual([true, true]);
    return now.flatMap((s) => {
      const i = sources.findIndex((source) => n(source) === s);
      return i < 0 ? [] : [i];
    });
  };
}

const range = (length: number) => Array.from({ length }, (_, i) => i);

describe("a failure drops the edges only earlier failures have read (S5)", () => {
  it("also one that this run has skipped", () => {
    const attempt = attempts(range(2).map((i) => signal(i)));
    expect(attempt([0, 1])).toEqual([0, 1]);
    expect(attempt([1])).toEqual([1]);
  });

  it("also those of a suffix this run has marked", () => {
    const attempt = attempts(range(64).map((i) => signal(i)));
    attempt(range(64));
    resetStats();
    expect(attempt([32])).toEqual([32]);
    expect([stats.sweeps, stats.indexes]).toEqual([1, 0]);
  });

  it("also those of a suffix this run has indexed", () => {
    const sources = range(64).map((i) => signal(i));
    // An older reader of each: the pair is not the source's first subscriber.
    compute(computed(() => sources.reduce((sum, s) => sum + read(s), 0)));
    const attempt = attempts(sources);
    attempt(range(64));
    resetStats();
    expect(attempt([32])).toEqual([32]);
    expect([stats.sweeps, stats.indexes]).toEqual([0, 1]);
  });

  it("also one whose source's version has wrapped since (RQ5)", () => {
    const sources = range(2).map((i) => signal(i));
    const attempt = attempts(sources);
    expect(attempt([0, 1])).toEqual([0, 1]);
    n(sources[1]!).ver = CounterLimit.Mask;
    set(sources[1]!, 100);
    expect(n(sources[1]!).ver).toBe(0);
    expect(attempt([0])).toEqual([0]);
  });
});
