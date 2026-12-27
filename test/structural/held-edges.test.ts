// Structural layer (test/README.md): the edges a run holds on the shared work
// stack after a failure (`hold`, `scatter`, `release` and `fail` in
// src/kernel.ts): in rows while it reads in the order of its list, one by one
// from the first read that does not. What waits there is a fact of one run, so
// four things have to be true whatever the end of the run: it retains nothing, a
// run nested in another one does not touch what that one holds, the walks that
// find the edges are paid for by the reads of failed runs, and the capacity goes
// back.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Flag, Limit, Seen } from "../../src/graph";
import type { Node } from "../../src/graph";
import { createNode, dispose, idle, read, stackHighWater, stackLength, stats, write } from "../../src/kernel";
import { checkGraph, deps, edgeCount, resetStats, tentative } from "../support/graph";

const KEEP: number = Limit.Keep;
const TRIM: number = Limit.Trim;
const signal = (value: unknown) => createNode(null, value, 0);
const computed = (fn: () => unknown) => createNode(fn, undefined, Flag.Dirty);
const range = (length: number) => Array.from({ length }, (_, i) => i);
const failed = (action: () => unknown) => {
  try {
    action();
  } catch (error) {
    if ((error as Error).message === "retry") return true;
    throw error;
  }
  return false;
};

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

/** How many of the objects are still there once the collector has had its chances. */
async function alive(refs: readonly WeakRef<object>[]): Promise<number> {
  let left = refs.length;
  for (let i = 0; i < 10 && left !== 0; i++) {
    // A WeakRef keeps its target to the end of the job that made or read it.
    await new Promise((resolve) => setImmediate(resolve));
    gc();
    left = refs.filter((ref) => ref.deref() !== undefined).length;
  }
  return left;
}

/** What the last run does with a computed whose failed run has read `width` new sources. */
const ENDS = {
  "a success that reads none of them": { reads: false, disposes: false, fails: false },
  "a failure that reads none of them": { reads: false, disposes: false, fails: true },
  "a success that disposes the node": { reads: true, disposes: true, fails: false },
  "a failure that disposes the node": { reads: true, disposes: true, fails: true },
  "a disposal between two runs": null,
};

function retry(width: number, end: keyof typeof ENDS, backwards = false) {
  let sources: Node[] = range(width).map(signal);
  const refs = sources.map((s) => new WeakRef(s));
  const at = signal(0);
  const last = ENDS[end];
  const c: Node = computed(() => {
    const t = read(at);
    if (t === 0) return 0;
    if (t === 1 || last!.reads) for (const s of backwards && t === 2 ? [...sources].reverse() : sources) read(s);
    if (t === 1) throw new Error("retry");
    if (last!.disposes) dispose(c);
    if (last!.fails) throw new Error("retry");
    return 1;
  });
  read(c);
  write(at, 1);
  return {
    c,
    refs,
    /** The first failure: from here on only the edges of `c` hold the sources. */
    fail: () => failed(() => read(c)),
    forget: () => void (sources = []),
    finish: () => {
      if (last === null) return void dispose(c);
      write(at, 2);
      expect(failed(() => read(c))).toBe(last.fails);
    },
  };
}

describe("held edges retain nothing", () => {
  it("a failed run's sources stay as long as it is the last one (control)", async () => {
    const r = retry(3, "a success that reads none of them");
    expect(r.fail()).toBe(true);
    r.forget();
    expect(await alive(r.refs)).toBe(3);
    r.finish();
    expect(await alive(r.refs)).toBe(0);
    expect(r.c.fn).not.toBe(null);
  });

  describe.each([
    [3, false],
    [3, true],
    [2 * TRIM, false],
    [2 * TRIM, true],
  ])("%i new sources (read backwards the next time: %s)", (width, backwards) => {
    it.each(Object.keys(ENDS) as (keyof typeof ENDS)[])("%s lets them go", async (end) => {
      const r = retry(width, end, backwards);
      expect(r.fail()).toBe(true);
      expect(idle()).toBe(true);
      r.finish();
      expect(idle()).toBe(true);
      r.forget();
      expect(await alive(r.refs)).toBe(0);
      // The reader is still in use here: it was not what let them go.
      expect(deps(r.c).length).toBeLessThanOrEqual(1);
    });

    it("a reader disposed after a failure goes, its sources stay", async () => {
      const sources = range(width).map(signal);
      const make = () => {
        let runs = 0;
        const c = computed(() => {
          for (const s of backwards && ++runs === 2 ? [...sources].reverse() : sources) read(s);
          throw new Error("retry");
        });
        // The second run holds what the first one has made.
        expect([failed(() => read(c)), failed(() => read(c))]).toEqual([true, true]);
        dispose(c);
        return new WeakRef(c);
      };
      const ref = make();
      expect(await alive([ref])).toBe(0);
      expect(sources.every((s) => s.firstSub === null)).toBe(true);
    });
  });
});

describe("held edges belong to one run", () => {
  // One attempt of a reader: what it reads, where in between it demands the
  // reader below, and how it ends. `wide` adds more sources than TRIM.
  const FEW = 12;
  const WIDE = TRIM + 9;
  const attempt = fc.record({
    order: fc.array(fc.nat(FEW - 1), { maxLength: 10 }),
    wide: fc.boolean(),
    at: fc.nat(FEW),
    fails: fc.boolean(),
  });

  it("nested retries agree with a model of every reader's relations", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 4 }).chain((depth) =>
          fc.record({
            shared: fc.boolean(),
            steps: fc.array(fc.array(attempt, { minLength: depth, maxLength: depth }), { minLength: 2, maxLength: 8 }),
          }),
        ),
        ({ shared, steps }) => {
          const depth = steps[0]!.length;
          const tick = signal(0);
          const sources = range(FEW + WIDE).map(signal);
          // An older reader of each: runs out of order index instead of marking.
          if (shared) read(computed(() => sources.forEach(read)));
          const wide = sources.slice(FEW);
          const models = range(depth).map(() => ({ committed: new Set<Node>(), tentative: new Set<Node>(), last: [] as Node[], runs: 0 }));
          const readers: Node[] = [];
          for (let level = 0; level < depth; level++) {
            const model = models[level]!;
            const below = readers[level - 1];
            readers.push(
              computed(() => {
                const { order, wide: all, at, fails } = steps[read(tick) as number]![level]!;
                const seen = new Set<Node>([tick]);
                const see = (s: Node) => {
                  read(s);
                  seen.add(s);
                };
                const nested = () => {
                  // A demand that throws leaves no relation behind.
                  if (below !== undefined && !failed(() => read(below))) seen.add(below);
                };
                if (all) wide.forEach(see);
                order.forEach((i, k) => {
                  if (k === at) nested();
                  see(sources[i]!);
                });
                if (at >= order.length) nested();
                model.runs++;
                model.last = [...seen];
                if (fails) {
                  model.tentative = new Set(model.last.filter((s) => !model.committed.has(s)));
                  throw new Error("retry");
                }
                model.committed = seen;
                model.tentative = new Set();
                return model.runs;
              }),
            );
          }
          resetStats();
          steps.forEach((step, t) => {
            write(tick, t);
            expect(failed(() => read(readers[depth - 1]!))).toBe(step[depth - 1]!.fails);
            // Every slot is empty, and no run in between has cut or kept too much.
            expect(idle()).toBe(true);
            expect(stackLength()).toBeLessThanOrEqual(TRIM);
            models.forEach((model, level) => {
              expect(model.runs).toBe(t + 1);
              const now = deps(readers[level]!);
              const isTentative = tentative(readers[level]!);
              // By count, because a failed comparison of nodes would print the graph.
              expect(now.length).toBe(new Set([...model.committed, ...model.tentative]).size);
              expect(now.filter((s, i) => isTentative[i] !== model.tentative.has(s)).length).toBe(0);
              expect(model.last.filter((s, i) => now[i] !== s).length).toBe(0);
            });
          });
          checkGraph(readers);
          // What the failure before has read is looked at when the rows are made,
          // when they end, and when a held edge leaves; its own reads once.
          expect(stats.pruned).toBeLessThanOrEqual(4 * stats.reads);
        },
      ),
      { numRuns: Number(process.env.QUANT_HELD_RUNS ?? 150), seed: Number(process.env.QUANT_SEED ?? 11) },
    );
  });

  it("the end of a wide run inside another one does not cut what that one holds", () => {
    const wide = 3 * TRIM;
    const [ours, theirs] = [range(wide).map(signal), range(wide).map(signal)];
    const tick = signal(0);
    const end = signal("fails");
    // Every run in the other direction, so that edges are held one by one.
    const way = (sources: Node[]) => ((read(tick) as number) % 2 === 1 ? sources : [...sources].reverse());
    const inner = computed(() => {
      if (read(tick) === 0) return 0;
      for (const s of way(theirs)) read(s);
      if (read(end) === "fails") throw new Error("retry");
      return 1;
    });
    const lengths: number[] = [];
    const outer = computed(() => {
      if (read(tick) === 0) return 0;
      for (const s of way(ours)) read(s);
      lengths.push(stackLength());
      failed(() => read(inner));
      lengths.push(stackLength());
      throw new Error("retry");
    });
    read(inner);
    read(outer);
    for (const [t, how] of ["fails", "fails", "succeeds", "fails"].entries()) {
      write(end, how);
      write(tick, t + 1);
      expect(failed(() => read(outer))).toBe(true);
      expect(tentative(outer).filter(Boolean).length).toBe(wide + (how === "succeeds" ? 1 : 0));
      expect(stackLength()).toBe(KEEP);
      checkGraph([outer, inner]);
    }
    // From the second failure on the outer run holds its edges all the time.
    expect(Math.min(...lengths.slice(2))).toBeGreaterThanOrEqual(wide);
  });
});

describe("the walk that holds edges is paid for by reads of failed runs", () => {
  const N = 32_768;

  it("one new source of a reader with 32768 committed ones: what a retry reads decides", () => {
    const committed = range(N).map(signal);
    const extra = signal(0);
    const tick = signal(0);
    const c = computed(() => {
      const t = read(tick) as number;
      // 0: success. Odd: the new source alone. 2: everything, the new one last.
      if (t === 0 || t === 2) for (const s of committed) read(s);
      if (t !== 0) read(extra);
      if (t !== 0) throw new Error("retry");
      return t;
    });
    read(c);
    const attempt = (t: number) => {
      write(tick, t);
      resetStats();
      expect(failed(() => read(c))).toBe(true);
      return [stats.reads, stats.pruned];
    };
    expect(attempt(1)).toEqual([2, 2]);
    // The rows: tick and the new edge; their end: it; its own reads: two.
    for (const t of [3, 5, 7, 9]) expect(attempt(t)).toEqual([2, 5]);
    // The new edge moves behind the committed ones: held by itself, and popped.
    expect(attempt(2)).toEqual([N + 2, 2 + 1 + 1 + N + 2]);
    // The next one crosses them twice, on the account of the run before,
    expect(attempt(11)).toEqual([2, N + 2 + N + 1 + 1 + 2]);
    // and never again.
    for (const t of [13, 15]) expect(attempt(t)).toEqual([2, 5]);
    expect(edgeCount([c])).toBe(N + 2);
    write(tick, 0);
    resetStats();
    expect(read(c)).toBe(0);
    expect(stats.links).toBe(0);
    expect(edgeCount([c])).toBe(N + 1);
  });

  it("no walk where no failed run has made an edge", () => {
    const committed = range(N).map(signal);
    let broken = false;
    const tick = signal(0);
    const c = computed(() => {
      const t = read(tick);
      if (broken) throw new Error("retry");
      for (const s of committed) read(s);
      return t;
    });
    read(c);
    broken = true;
    resetStats();
    for (let t = 1; t <= 10; t++) {
      write(tick, t);
      expect(failed(() => read(c))).toBe(true);
    }
    expect([stats.reads, stats.pruned]).toEqual([10, 10]);
  });
});

describe("the capacity goes back", () => {
  it("after every one of a series of wide failures, whatever comes between them", () => {
    const tick = signal(0);
    const pool = range(20_000).map(signal);
    let width = 0;
    let fails = true;
    const c = computed(() => {
      // Every run in the other direction, so that edges are held one by one.
      const forwards = (read(tick) as number) % 2 === 1;
      for (let i = 0; i < width; i++) read(pool[forwards ? i : width - 1 - i]!);
      if (fails) throw new Error("retry");
      return width;
    });
    let t = 0;
    let longest = 0;
    const run = (w: number, f: boolean) => {
      width = w;
      fails = f;
      write(tick, ++t);
      expect(failed(() => read(c))).toBe(f);
      expect(stackLength()).toBeLessThanOrEqual(TRIM);
      expect(idle()).toBe(true);
      longest = Math.max(longest, stackHighWater());
    };
    for (let k = 0; k < 12; k++) {
      const wide = [600, 20_000, 5_000, 513][k % 4]!;
      run(wide, true);
      run(wide, true);
      expect(stackLength()).toBe(KEEP);
      if (k % 3 === 0) run(0, false);
      if (k % 3 === 1) run(wide, false);
      if (k % 3 !== 2) expect(stackLength()).toBe(KEEP);
    }
    expect(longest).toBeGreaterThanOrEqual(20_000);
  });

  it("a retry in the order of its list takes none", () => {
    const tick = signal(0);
    const sources = range(20_000).map(signal);
    let during = 0;
    const c = computed(() => {
      read(tick);
      for (const s of sources) read(s);
      during = stackLength();
      throw new Error("retry");
    });
    for (let t = 1; t <= 4; t++) {
      write(tick, t);
      expect(failed(() => read(c))).toBe(true);
      expect(during).toBeLessThanOrEqual(TRIM);
    }
    expect(tentative(c).every(Boolean)).toBe(true);
  });

  it("also what a run took inside one that holds a single edge", () => {
    const tick = signal(0);
    const one = signal(1);
    const wide = range(4 * TRIM).map(signal);
    const inner = computed(() => {
      const forwards = (read(tick) as number) % 2 === 1;
      for (const s of forwards ? wide : [...wide].reverse()) read(s);
      throw new Error("retry");
    });
    let during = 0;
    const outer = computed(() => {
      read(tick);
      read(one);
      failed(() => read(inner));
      during = stackLength();
      throw new Error("retry");
    });
    for (let t = 1; t <= 6; t++) {
      write(tick, t);
      expect(failed(() => read(outer))).toBe(true);
      // The stack is not empty when the inner run ends, so the outer one cuts it.
      if (t > 1) expect(during).toBeGreaterThanOrEqual(wide.length);
      expect(stackLength()).toBe(KEEP);
      expect(idle()).toBe(true);
    }
    expect(tentative(inner).length).toBe(wide.length + 1);
    expect(inner.lastDep!.ver).toBe(Seen.LastTentative);
  });
});
