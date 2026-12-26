// An edge keeps the parity of the run it was born in, and the node turns its
// own over with every run that goes well; the first read after that takes the
// mark off. An edge whose mark agrees with its node has been read by failed
// runs only: it is bare. It wakes a watcher, and is not asked for. There is no
// counter that could wrap, but two runs later the parity is the same again, so
// each witness starts after an even and after an odd number of runs.
import { describe, expect, it } from "vitest";
import { compute, batch, computed, dispose, effect, read, set, signal } from "../../src/index";
import { Bit, Flag } from "../../src/graph";
import type { Node } from "../../src/graph";
import { checkGraph, deps } from "../support/graph";

const n = (x: object) => x as unknown as Node;
/** Which edges of `x` are bare, in read order. */
const bare = (x: object) => {
  const mark = (n(x).flags & Flag.Odd) === 0 ? Bit.Even : Bit.Odd;
  const out: boolean[] = [];
  for (let e = n(x).firstDep; e !== null; e = e.nextDep) out.push((e.pos & mark) !== 0);
  return out;
};

describe.each([1, 2, 3, 4])("bare edges after %i runs", (before) => {
  it("a watcher validates its committed computed (no failure)", () => {
    const s = signal(1);
    const c = computed(() => read(s) * 2);
    const seen: number[] = [];
    const e = effect(() => void seen.push(compute(c)));
    for (let i = 1; i < before; i++) set(s, i + 1);
    expect(bare(e)).toEqual([false]);
    // Taken as bare, c would not be pulled, and the watcher would never run again.
    set(s, 50);
    set(s, 51);
    expect(seen.slice(-2)).toEqual([100, 102]);
    expect(seen.length).toBe(before + 2);
    dispose(e);
  });

  it("a failed watcher keeps a committed edge its failed run did not read (P4)", () => {
    const mode = signal(0);
    const stable = signal(0);
    const tick = signal(0);
    const seen: number[] = [];
    const e = effect(() => {
      read(tick);
      if (read(mode) === 1) throw new Error("w");
      seen.push(read(stable));
    });
    for (let i = 1; i < before; i++) set(tick, i);
    expect(() => set(mode, 1)).toThrow("w");
    expect(deps(n(e))).toEqual([n(tick), n(mode), n(stable)]);
    // Behind the place where the run failed: no reason to try again (D7).
    set(stable, 1);
    expect(seen.length).toBe(before);
    set(mode, 0);
    expect(seen.at(-1)).toBe(1);
    dispose(e);
  });

  it("only what failed runs alone have read is bare", () => {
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
      expect(bare(c)).toEqual([false, false, true, false]);
      set(tick, 100 + i);
    }
    set(fail, false);
    expect(compute(c)).toBe(1);
    expect(deps(n(c))).toEqual([n(tick), n(fail), n(stable)]);
    expect(bare(c)).toEqual([false, false, false]);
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
    expect([runs, cleanups]).toEqual([before, before - 1]);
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
