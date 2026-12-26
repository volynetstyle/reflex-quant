// Contract layer (test/README.md): observable semantics through the public API.
import { describe, expect, it } from "vitest";
import { compute, batch, computed, dispose, effect as watch, read, peek, set, signal, untracked, type Computed, type Effect } from "../../src/index";
import { idle } from "../../src/kernel";
import { Flag, type Node } from "../../src/graph";
import { checkGraph } from "../support/graph";
import { dev } from "../support/mode";
import { foundRepeat, prefixRepeat } from "../support/p5";

/** An effect plus its disposer, the shape these tests were written in. */
const effect = (fn: () => void | (() => void)): (() => void) => {
  const e = watch(fn);
  return () => dispose(e);
};

it("a cleanup write before a failed body does not hot-retry the cold watcher (F3)", () => {
  const source = signal(0);
  let step = 0, runs = 0, cleanups = 0;
  const watcher = watch(() => {
    runs++;
    read(source);
    if (step === 1) { step = 2; throw new Error("body"); }
    return () => {
      cleanups++;
      if (step === 0) { step = 1; set(source, 2); }
    };
  });
  expect(() => set(source, 1)).toThrow("body");
  expect([runs, cleanups]).toEqual([2, 1]);
  set(source, 2);
  expect(runs).toBe(2);
  set(source, 3);
  expect([runs, cleanups]).toEqual([3, 1]);
  dispose(watcher);
  expect(cleanups).toBe(2);
});

describe("propagation", () => {
  it("diamond: one execution per node, no glitch", () => {
    const a = signal(1);
    let runs = { b: 0, c: 0, d: 0 };
    const b = computed(() => (runs.b++, read(a) * 2));
    const c = computed(() => (runs.c++, read(a) * 3));
    const d = computed(() => (runs.d++, `${compute(b)}+${compute(c)}`));
    const seen: string[] = [];
    effect(() => void seen.push(compute(d)));
    runs = { b: 0, c: 0, d: 0 };
    set(a, 2);
    expect(seen).toEqual(["2+3", "4+6"]);
    expect(runs).toEqual({ b: 1, c: 1, d: 1 });
  });

  it("cutoff: an unchanged computed stops propagation", () => {
    const a = signal(1);
    let below = 0;
    const parity = computed(() => read(a) % 2);
    const after = computed(() => (below++, compute(parity) * 10));
    compute(after);
    below = 0;
    set(a, 3);
    expect(compute(after)).toBe(10);
    expect(below).toBe(0);
  });

  it("fan-out: one write reaches every effect once", () => {
    const a = signal(0);
    const hits = new Array(100).fill(0);
    hits.forEach((_, i) => effect(() => void (read(a), hits[i]++)));
    set(a, 1);
    expect(hits.every((h) => h === 2)).toBe(true);
  });

  it("fan-in: a write to any of many sources updates the sink", () => {
    const ps = Array.from({ length: 100 }, (_, i) => signal(i));
    const sum = computed(() => ps.reduce((s, p) => s + read(p), 0));
    expect(compute(sum)).toBe(4950);
    set(ps[57]!, 0);
    expect(compute(sum)).toBe(4950 - 57);
  });

  it("direct ABA re-runs the effect (versions, not values)", () => {
    const a = signal(0);
    let runs = 0;
    effect(() => void (read(a), runs++));
    batch(() => {
      set(a, 1);
      set(a, 0);
    });
    expect(runs).toBe(2);
  });
});

describe("batching", () => {
  it("defers effects to the outermost batch end", () => {
    const a = signal(1);
    const b = signal(2);
    const seen: number[] = [];
    effect(() => void seen.push(read(a) + read(b)));
    batch(() => {
      set(a, 10);
      batch(() => set(b, 20));
      expect(seen).toEqual([3]);
    });
    expect(seen).toEqual([3, 30]);
  });

  it("reads inside a batch see committed values", () => {
    const a = signal(1);
    const d = computed(() => read(a) * 2);
    batch(() => {
      set(a, 5);
      expect(compute(d)).toBe(10);
    });
  });
});

describe("effects", () => {
  it("cleanup runs before the rerun and on dispose, untracked", () => {
    const a = signal(0);
    const b = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      const v = read(a);
      log.push(`run ${v}`);
      return () => log.push(`cleanup ${v} b=${read(b)}`);
    });
    set(a, 1);
    set(b, 1); // read only by the cleanup: not a dependency
    stop();
    expect(log).toEqual(["run 0", "cleanup 0 b=0", "run 1", "cleanup 1 b=1"]);
    set(a, 2);
    expect(log.length).toBe(4);
  });

  it("an effect writing a source it read converges", () => {
    const a = signal(0);
    const seen: number[] = [];
    effect(() => {
      const v = read(a);
      seen.push(v);
      if (v < 3) set(a, v + 1);
    });
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(read(a)).toBe(3);
  });

  it("a write to a not-yet-read source during the run adds no rerun", () => {
    const a = signal(0);
    const b = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      if (read(a) === 1) set(b, 5); // b is read after this write
      read(b);
    });
    set(a, 1);
    expect(runs).toBe(2);
  });

  it("failing effect does not stop the others; the error reaches the writer", () => {
    const a = signal(0);
    const log: string[] = [];
    effect(() => {
      if (read(a) === 1) throw new Error("bad");
      log.push("first");
    });
    effect(() => void (read(a), log.push("second")));
    expect(() => set(a, 1)).toThrow("bad");
    expect(log).toEqual(["first", "second", "second"]);
    set(a, 2);
    expect(log).toEqual(["first", "second", "second", "first", "second"]);
    expect(idle()).toBe(true);
  });

  it("after a failed validation the effect is re-delivered when its cause changes", () => {
    const gate = signal(false);
    const base = signal(1);
    const deep = computed(() => {
      if (read(gate)) throw new Error("deep");
      return read(base);
    });
    const mid = computed(() => compute(deep) + 1);
    const seen: number[] = [];
    effect(() => void seen.push(compute(mid)));
    expect(() => set(gate, true)).toThrow("deep");
    // Repair to the same value: validated again, not executed (exact cutoff).
    set(gate, false);
    expect(seen).toEqual([2]);
    expect(() => set(gate, true)).toThrow("deep");
    // Repair to a new value: the push passes the failed computeds (DIRTY,
    // not STALE) and reaches the effect, which now executes.
    batch(() => {
      set(base, 10);
      set(gate, false);
    });
    expect(seen).toEqual([2, 11]);
  });

  it("effects created inside a batch run after it", () => {
    const log: string[] = [];
    batch(() => {
      effect(() => void log.push("inner"));
      log.push("batch body");
    });
    expect(log).toEqual(["batch body", "inner"]);
  });

  it("an effect failing after its first run keeps the obligation (R2)", () => {
    const d = signal(0);
    const u = signal(0);
    const c = computed(() => read(u) > 5);
    let runs = 0;
    effect(() => {
      runs++;
      compute(c);
      if (read(d) > 0) throw new Error("w");
    });
    expect(() => set(d, 1)).toThrow("w");
    // c recomputes to the same value; the failed run still owes an execution.
    expect(() => set(u, 1)).toThrow("w");
    expect(runs).toBe(3);
  });

  it("dispose inside the callback: no relations, returned cleanup dropped", () => {
    const a = signal(0);
    const log: string[] = [];
    let stop: () => void = () => {};
    stop = effect(() => {
      const v = read(a);
      if (v === 1) stop();
      return () => log.push(`cleanup ${v}`);
    });
    set(a, 1);
    set(a, 2);
    expect(log).toEqual(["cleanup 0"]);
    expect(idle()).toBe(true);
  });

  it("dispose inside the callback, then more reads: no ghost relation", () => {
    const sources = Array.from({ length: 6 }, (_, i) => signal(i));
    const flip = signal(false);
    const fresh = signal(0);
    let stop: () => void = () => {};
    let runs = 0;
    stop = effect(() => {
      runs++;
      const order = read(flip) ? [5, 3, 1, 0, 2, 4] : [0, 1, 2, 3, 4, 5];
      for (const [k, i] of order.entries()) {
        read(sources[i]!);
        if (read(flip) && k === 1) stop(); // mid-pass, before reordered reads
      }
      if (read(flip)) read(fresh); // a source never read before
    });
    set(flip, true);
    for (const s of sources) set(s, 100);
    set(fresh, 1);
    expect(runs).toBe(2);
    expect(idle()).toBe(true);
    const nodes = [...sources, flip, fresh].map((s) => s as unknown as Node);
    checkGraph(nodes);
    expect(nodes.every((n) => n.firstSub === null)).toBe(true);
  });

  it("dispose inside the cleanup: the callback does not run again", () => {
    const a = signal(0);
    const other = signal(0);
    const log: string[] = [];
    let otherRuns = 0;
    effect(() => void (read(a), read(other), otherRuns++)); // unrelated subscriber
    let stop: () => void = () => {};
    stop = effect(() => {
      log.push(`run ${read(a)}`);
      return () => {
        log.push("cleanup");
        stop();
      };
    });
    set(a, 1);
    expect(log).toEqual(["run 0", "cleanup"]);
    set(a, 2);
    expect(log).toEqual(["run 0", "cleanup"]);
    set(other, 1);
    expect(otherRuns).toBe(4);
  });

  it("disposing a sibling sharing the sources during a run leaves the others intact", () => {
    const a = signal(0);
    const counts = [0, 0, 0];
    const stops: (() => void)[] = [];
    stops.push(effect(() => void (read(a), counts[0]++)));
    stops.push(effect(() => {
      read(a);
      counts[1]++;
      if (read(a) === 1) stops[0]!();
    }));
    stops.push(effect(() => void (read(a), counts[2]++)));
    set(a, 1);
    set(a, 2);
    expect(counts).toEqual([2, 3, 3]);
  });
});

describe("tracking boundaries", () => {
  it("untracked reads leave no dependency", () => {
    const a = signal(1);
    const b = signal(2);
    let runs = 0;
    const c = computed(() => (runs++, read(a) + untracked(() => read(b))));
    expect(compute(c)).toBe(3);
    set(b, 5);
    expect(compute(c)).toBe(3);
    expect(runs).toBe(1);
  });

  it("a computed that writes a source it already read converges on the next read (F1)", () => {
    const a = signal(0);
    const c = computed(() => {
      const v = read(a);
      if (v === 1) set(a, 2);
      return v;
    });
    expect(compute(c)).toBe(0);
    set(a, 1);
    expect(compute(c)).toBe(1); // computed before the write
    expect(compute(c)).toBe(2); // and not left stale
  });

  it.runIf(dev)("development diagnoses a computed demanding itself while running", () => {
    const flag = signal(false);
    const holder: { c?: Computed<number> } = {};
    const c = computed((): number => (read(flag) ? compute(holder.c!) : 0));
    holder.c = c;
    expect(compute(c)).toBe(0);
    set(flag, true);
    expect(() => compute(c)).toThrow("Cycle");
    expect(idle()).toBe(true);
  });

  it("disposing a computed detaches it and freezes its value", () => {
    const a = signal(1);
    const c = computed(() => read(a) * 2);
    expect(compute(c)).toBe(2);
    dispose(c);
    set(a, 5);
    expect(compute(c)).toBe(2);
  });
});

describe("P5 in-pass invalidation", () => {
  // Once a computation has observed a source in an execution, a later change
  // to that source leaves it owing another execution; rereading the source in
  // the same execution does not discharge the obligation.

  it("read, changing write, reread: the next demand executes again (3, 4, 4)", () => {
    const a = signal(1);
    let wrote = false;
    let runs = 0;
    const c = computed(() => {
      runs++;
      const x = read(a);
      if (!wrote) {
        wrote = true;
        set(a, 2);
      }
      return x + read(a);
    });
    expect([compute(c), compute(c), compute(c)]).toEqual([3, 4, 4]);
    expect(runs).toBe(2);
  });

  it("a same-value write is no change (P1): nothing is owed", () => {
    const a = signal(1);
    let runs = 0;
    const c = computed(() => {
      runs++;
      const x = read(a);
      set(a, 1);
      return x + read(a);
    });
    expect([compute(c), compute(c)]).toEqual([2, 2]);
    expect(runs).toBe(1);
  });

  it("a change before the pass's first observation owes nothing", () => {
    const a = signal(1);
    const t = signal(0);
    let runs = 0;
    const c = computed(() => {
      runs++;
      // peek is not an observation: the write lands before a is observed.
      if (read(t) === 1 && peek(a) === 1) set(a, 2);
      return read(a) + read(a);
    });
    expect(compute(c)).toBe(2);
    set(t, 1);
    expect([compute(c), compute(c)]).toEqual([4, 4]);
    expect(runs).toBe(2);
  });

  it("A→B→A after the first observation is a change (P1): the next demand executes again", () => {
    const a = signal(1);
    let wrote = false;
    let runs = 0;
    const c = computed(() => {
      runs++;
      const x = read(a);
      if (!wrote) {
        wrote = true;
        set(a, 2);
        set(a, 1);
      }
      return x + read(a);
    });
    expect([compute(c), compute(c)]).toEqual([2, 2]);
    expect(runs).toBe(2);
  });

  it("one rule on every path that recognises a repeated read", () => {
    // The same program owes the same execution whether its repeat is found
    // by the prefix scan, through the subscribers or through a slot
    // (test/support/p5.ts; structure.test.ts pins which path each reaches).
    const c = prefixRepeat();
    expect([compute(c), compute(c), compute(c)]).toEqual([13, 14, 14]);
    for (const indexed of [false, true]) {
      const w = foundRepeat(indexed);
      expect(compute(w.c)).toBe(66);
      set(w.tick, 1);
      expect([compute(w.c), compute(w.c), compute(w.c)]).toEqual([166, 255, 255]);
      expect(w.runs()).toBe(3);
    }
    expect(idle()).toBe(true);
  });
});

describe("W5 construction atomicity", () => {
  // A watcher is established when effect() returns its handle. A call that
  // throws returns none, so it must leave nothing live behind.
  const n = (x: object) => x as unknown as Node;

  it("a failed first run leaves no live watcher and no relation", () => {
    const source = signal(0);
    let runs = 0;
    expect(() =>
      watch(() => {
        runs++;
        read(source);
        throw new Error("setup");
      }),
    ).toThrow("setup");
    expect(n(source).firstSub).toBe(null);
    set(source, 1);
    expect(runs).toBe(1);
    expect(idle()).toBe(true);
  });

  it("a sibling's failure in the drain the call opened rolls the new watcher back", () => {
    const out = signal(0);
    const tick = signal(0);
    let runs = 0;
    let cleanups = 0;
    const failing = watch(() => {
      if (read(out) === 1) throw new Error("sibling");
    });
    expect(() =>
      watch(() => {
        runs++;
        read(tick);
        set(out, 1);
        return () => void cleanups++;
      }),
    ).toThrow("sibling");
    // Its own run succeeded: the write stays, the cleanup is consumed, and
    // the unreachable watcher never runs again.
    expect([read(out), runs, cleanups]).toEqual([1, 1, 1]);
    expect(n(tick).firstSub).toBe(null);
    set(tick, 1);
    expect([runs, cleanups]).toEqual([1, 1]);
    dispose(failing);
  });

  it("a first run deferred by a batch is established: its failure is F3", () => {
    const source = signal(0);
    let runs = 0;
    let handle: Effect | undefined;
    expect(() =>
      batch(() => {
        handle = watch(() => {
          runs++;
          read(source);
          throw new Error("deferred");
        });
      }),
    ).toThrow("deferred");
    expect(handle).toBeDefined();
    // Cold, and woken by what its failed run read.
    expect(() => set(source, 1)).toThrow("deferred");
    expect(runs).toBe(2);
    dispose(handle!);
    set(source, 2);
    expect(runs).toBe(2);
  });
});

describe("W6 construction outside batching", () => {
  // Without a batch, effect() attempts the first run before it returns, also
  // during another delivery. It orders execution and creates no ownership.
  const n = (x: object) => x as unknown as Node;

  it("a first run inside a delivery precedes the return of effect()", () => {
    const log: string[] = [];
    effect(() => {
      log.push("outer");
      effect(() => void log.push("child"));
      log.push("outer end");
    });
    expect(log).toEqual(["outer", "child", "outer end"]);
  });

  it("a nested first run that invalidates itself is delivered again after the active callback (W2)", () => {
    const source = signal(0);
    const log: string[] = [];
    effect(() => {
      log.push("outer");
      effect(() => {
        const v = read(source);
        log.push(`child ${v}`);
        if (v === 0) set(source, 1);
        log.push(`child ${v} end`);
      });
      log.push("outer end");
    });
    expect(log).toEqual(["outer", "child 0", "child 0 end", "outer end", "child 1", "child 1 end"]);
  });

  it("the rule holds in a cleanup and in a computed that a validation runs", () => {
    const source = signal(0);
    const log: string[] = [];
    const c = computed(() => {
      const v = read(source);
      if (v === 1) {
        effect(() => void log.push("from computed"));
        log.push("computed end");
      }
      return v;
    });
    effect(() => {
      log.push(`run ${compute(c)}`);
      return () => {
        effect(() => void log.push("from cleanup"));
        log.push("cleanup end");
      };
    });
    set(source, 1);
    expect(log).toEqual(["run 0", "from computed", "computed end", "from cleanup", "cleanup end", "run 1"]);
  });

  it("a child observes the state at its creation, then the creator's later write", () => {
    const x = signal(0);
    const seen: number[] = [];
    effect(() => {
      effect(() => void seen.push(read(x)));
      set(x, 1);
    });
    expect(seen).toEqual([0, 1]);
  });

  it("a batch defers the first run: the effect sees only the final write (W4)", () => {
    const x = signal(0);
    const seen: number[] = [];
    batch(() => {
      set(x, 1);
      effect(() => void seen.push(read(x)));
      set(x, 2);
    });
    expect(seen).toEqual([2]);
  });

  it("a batch inside a delivery defers the first run past the active callback (W4)", () => {
    const log: string[] = [];
    effect(() => {
      log.push("outer");
      batch(() => {
        effect(() => void log.push("child"));
        log.push("batch end");
      });
      log.push("outer end");
    });
    expect(log).toEqual(["outer", "batch end", "outer end", "child"]);
  });

  it("a failed nested first run is rolled back before its error leaves effect() (W5)", () => {
    const source = signal(0);
    const log: string[] = [];
    effect(() => {
      try {
        effect(() => {
          log.push(`child ${read(source)}`);
          // Establishes a redelivery, which the rollback cancels.
          set(source, 1);
          throw new Error("child");
        });
      } catch (error) {
        log.push(`caught ${(error as Error).message}`);
        expect(n(source).firstSub).toBe(null);
      }
      log.push("outer end");
    });
    set(source, 2);
    expect(log).toEqual(["child 0", "caught child", "outer end"]);
    expect(idle()).toBe(true);
  });

  it("an uncaught nested failure interrupts an established creator, which stays retriable (F3)", () => {
    const trigger = signal(0);
    const log: string[] = [];
    effect(() => {
      const v = read(trigger);
      log.push(`outer ${v}`);
      effect(() => {
        if (v === 1) throw new Error("child");
      });
      log.push(`outer ${v} end`);
    });
    expect(() => set(trigger, 1)).toThrow("child");
    set(trigger, 2);
    expect(log).toEqual(["outer 0", "outer 0 end", "outer 1", "outer 2", "outer 2 end"]);
  });

  it("a child whose first run returned is not owned by its creator", () => {
    const source = signal(0);
    const seen: number[] = [];
    let child: Effect | undefined;
    expect(() =>
      watch(() => {
        child = watch(() => void seen.push(read(source)));
        throw new Error("creator");
      }),
    ).toThrow("creator");
    set(source, 1);
    expect(seen).toEqual([0, 1]);
    dispose(child!);
    set(source, 2);
    expect(seen).toEqual([0, 1]);
  });

  it("a child's write to a source its creator has read owes the creator one run; a later read owes none (P5)", () => {
    for (const readFirst of [true, false]) {
      const source = signal(0);
      const log: string[] = [];
      effect(() => {
        if (readFirst) log.push(`before ${read(source)}`);
        if (peek(source) === 0) effect(() => set(source, 1));
        if (!readFirst) log.push(`after ${read(source)}`);
      });
      expect(log).toEqual(readFirst ? ["before 0", "before 1"] : ["after 1"]);
      expect(idle()).toBe(true);
    }
  });
});

// C1 is a precondition: the development build diagnoses a demand that
// reaches a node whose execution or validation is in progress, so that
// node's committed value never stands in for it. The production build
// compiles the diagnosis away and gives such a program no defined result.
describe.runIf(dev)("C1 evaluation in progress (development build)", () => {
  it("a watcher created during an evaluation must not demand it, or an ancestor under validation (W6)", () => {
    for (const ancestor of [false, true]) {
      const source = signal(0);
      const h: { target?: Computed<number> } = {};
      const inner = computed(() => {
        const v = read(source);
        if (v === 1) effect(() => void compute(h.target!));
        return v;
      });
      const outer = computed(() => compute(inner) + 1);
      h.target = ancestor ? outer : inner;
      effect(() => void compute(outer));
      expect(() => set(source, 1)).toThrow("Cycle detected");
      expect(idle()).toBe(true);
    }
  });

  const nodes = (...xs: object[]) => xs as unknown as Node[];

  /** a = cyclic ? b + 1 : 0, b = poke + a + 1: a two-node cycle behind a gate. */
  const pair = () => {
    const cyclic = signal(false);
    const poke = signal(0);
    const h: { b?: Computed<number> } = {};
    const a = computed((): number => (read(cyclic) ? compute(h.b!) + 1 : 0));
    const b = (h.b = computed((): number => read(poke) + compute(a) + 1));
    expect(compute(b)).toBe(1);
    return { cyclic, poke, a, b };
  };

  it("a read of a node under validation is a cycle, not its previous value", () => {
    const { cyclic, a, b } = pair();
    set(cyclic, true);
    // verify(b) runs a; a reads b, whose validation is in progress.
    expect(() => compute(b)).toThrow("Cycle");
    checkGraph(nodes(a, b));
    set(cyclic, false);
    expect([compute(a), compute(b)]).toEqual([0, 1]);
    expect(idle()).toBe(true);
  });

  it("the answer does not depend on how the cycle's nodes were invalidated", () => {
    for (const direct of [false, true]) {
      const { cyclic, poke, a, b } = pair();
      set(cyclic, true);
      // b STALE through a, or DIRTY through its own signal.
      if (direct) set(poke, 0.5);
      expect(() => compute(b)).toThrow("Cycle");
      checkGraph(nodes(a, b));
    }
  });

  it("validation reaching an executing node is a cycle and leaves no clean node behind", () => {
    const { cyclic, a, b } = pair();
    set(cyclic, true);
    // a runs and reads b; b's validation reaches a, whose run is on the stack.
    // Taken as clean, b would keep 1 at rest while a holds 2.
    expect(() => compute(a)).toThrow("Cycle");
    checkGraph(nodes(a, b));
    set(cyclic, false);
    expect([compute(a), compute(b)]).toEqual([0, 1]);
  });

  it("every cycle up to length 4 fails whichever node is demanded, directly or from above", () => {
    // From above, the cycle closes on a node the walk descended into rather
    // than on the node it started from.
    for (let k = 1; k <= 4; k++)
      for (let gate = 0; gate < k; gate++)
        for (let demand = 0; demand < k; demand++)
          for (const above of [false, true]) {
            const cyclic = signal(false);
            const ring: Computed<number>[] = [];
            for (let i = 0; i < k; i++)
              ring.push(computed((): number => (i === gate && !read(cyclic) ? 0 : compute(ring[(i + 1) % k]!) + 1)));
            const top = computed(() => compute(ring[demand]!));
            const target = above ? top : ring[demand]!;
            const at = (i: number) => (gate - i + k) % k;
            expect([compute(top), ...ring.map((c) => compute(c))]).toEqual([at(demand), ...ring.map((_, i) => at(i))]);
            set(cyclic, true);
            const label = `k=${k} gate=${gate} demand=${demand} above=${above}`;
            expect(() => compute(target), label).toThrow("Cycle");
            checkGraph(nodes(top, ...ring), label);
            set(cyclic, false);
            expect([compute(top), ...ring.map((c) => compute(c))], label).toEqual([at(demand), ...ring.map((_, i) => at(i))]);
            checkGraph(nodes(top, ...ring), label);
            expect(idle(), label).toBe(true);
          }
  });

  it("a reentrant demand without a data cycle fails as a direct read does", () => {
    // No cycle in the graph: a writes x, and the drain that write opens runs
    // an effect that reads a's consumer b (or a itself) while a is running.
    for (const readsB of [true, false]) {
      const trig = signal(0);
      const x = signal(0);
      const a = computed(() => {
        const t = read(trig);
        if (t === 1) set(x, 1);
        return t * 10;
      });
      const b = computed(() => compute(a) + 1);
      const seen: number[] = [];
      const stop = effect(() => {
        if (read(x) === 1) seen.push(readsB ? compute(b) : compute(a));
      });
      // Read once, so the next demand validates b rather than running it.
      expect(compute(b)).toBe(1);
      set(trig, 1);
      expect(() => (readsB ? compute(b) : compute(a))).toThrow("Cycle");
      // Never the value b held before a's run.
      expect(seen).toEqual([]);
      checkGraph(nodes(a, b));
      expect(compute(b)).toBe(11);
      stop();
    }
  });

  it("a watcher's validation reaching a computed under validation fails before its cleanup (P4)", () => {
    const trig = signal(0);
    const s = signal(0);
    // Not reactive: repaired without a change, so nothing wakes the watcher.
    let broken = false;
    const g = computed(() => {
      read(s);
      if (broken) throw new Error("g");
      return 0;
    });
    const a = computed(() => {
      const t = read(trig);
      if (t === 1) set(s, 2);
      return t * 10;
    });
    const b = computed(() => compute(a) + 1);
    let runs = 0;
    let cleanups = 0;
    const stop = effect(() => {
      runs++;
      compute(g);
      compute(b);
      return () => void cleanups++;
    });
    // The watcher's validation fails at g, before it reaches b: b stays STALE.
    expect(() =>
      batch(() => {
        broken = true;
        set(s, 1);
        set(trig, 1);
      }),
    ).toThrow("g");
    broken = false;
    // b's validation runs a; a's write is news of g, on which the failure
    // rests (D7), so it delivers the watcher, whose validation reaches b.
    // Taken as clean, b would let the cleanup run first.
    expect(() => compute(b)).toThrow("Cycle");
    expect([runs, cleanups]).toEqual([1, 0]);
    // The next push re-delivers it.
    set(trig, 2);
    expect([runs, cleanups]).toEqual([2, 1]);
    stop();
  });
});

describe("D1 sources decide in read order", () => {
  /**
   * `n` reads `bad`, catching its error, and then x, the signal itself or a
   * computed of it. bad throws while s = 1.
   */
  const program = ({ through = false, watched = false } = {}) => {
    const s = signal(0);
    const x = signal(0);
    const again = signal(0);
    const log: string[] = [];
    let inside: (() => void) | null = null;
    let broken = false;
    const bad = computed(() => {
      log.push("bad");
      if (read(s) === 1) throw new Error("bad");
      return 0;
    });
    const via = computed(() => read(x));
    const body = () => {
      log.push("n");
      read(again);
      let head: unknown;
      try {
        head = compute(bad);
      } catch {
        head = "caught";
      }
      const tail = through ? compute(via) : read(x);
      inside?.();
      if (broken) throw new Error("n");
      return `${head}:${tail}`;
    };
    let seen: string | null = null;
    const n = computed(body);
    if (watched) effect(() => void (seen = body()));
    else compute(n);
    log.length = 0;
    return {
      s,
      x,
      via,
      log,
      /** Reruns n's body with `act` at its end. */
      rerun(act: () => void) {
        inside = () => {
          inside = null;
          act();
        };
        set(again, read(again) + 1);
        if (!watched) compute(n);
      },
      breaks: (value: boolean) => void (broken = value),
      ask: () => (watched ? seen : compute(n)),
    };
  };

  // The ways x can have changed. They differ in what a kernel knows before it
  // walks: a push told it, a version shows it, or nobody has looked yet. The
  // contract has one answer.
  const ways: [string, boolean, (p: ReturnType<typeof program>) => void][] = [
    ["a signal written after n's run", false, ({ x }) => set(x, 1)],
    ["a signal written twice", false, ({ x }) => (set(x, 2), set(x, 1))],
    ["a signal written during n's run", false, ({ x, rerun }) => rerun(() => set(x, 1))],
    ["a computed another reader has resolved", true, ({ x, via }) => (set(x, 1), void compute(via))],
    ["a computed nobody has resolved", true, ({ x }) => set(x, 1)],
  ];

  it.each(ways)("an earlier source that throws is the answer: x is %s", (way, through, change) => {
    for (const first of ["x", "bad"]) {
      // A run of n while bad throws would catch the error and drop bad (F2).
      if (first === "bad" && way.includes("during")) continue;
      const p = program({ through });
      if (first === "x") change(p);
      set(p.s, 1);
      if (first === "bad") change(p);
      p.log.length = 0;
      // Asked twice: what one demand leaves behind does not change the next.
      expect(p.ask).toThrow("bad");
      expect(p.ask).toThrow("bad");
      expect(p.log).toEqual(["bad", "bad"]);
      set(p.s, 0);
      expect(p.ask()).toBe("0:1");
    }
  });

  it("a watcher answers alike (P4, D7)", () => {
    for (const through of [false, true]) {
      const p = program({ through, watched: true });
      expect(() =>
        batch(() => {
          set(p.x, 1);
          set(p.s, 1);
        }),
      ).toThrow("bad");
      expect(p.log).toEqual(["bad"]);
      set(p.s, 0);
      expect(p.ask()).toBe("0:1");
    }
  });

  it("an earlier source that resolves unchanged runs before n, not inside it", () => {
    const p = program();
    set(p.x, 1);
    set(p.s, 2);
    expect(p.ask()).toBe("0:1");
    expect(p.log).toEqual(["bad", "n"]);
  });

  it("of two written signals the first decides, whatever order the writes came in", () => {
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const sources = [signal(0), signal(0), signal(0)] as const;
      const [x, s, y] = sources;
      const bad = computed(() => {
        if (read(s) === 1) throw new Error("bad");
        return 0;
      });
      let runs = 0;
      const n = computed(() => {
        runs++;
        return read(x) === 1 ? "x" : `${compute(bad)}:${read(y)}`;
      });
      expect(compute(n)).toBe("0:0");
      for (const i of order) set(sources[i]!, 1);
      // `bad` stands between the two, and is not asked.
      expect(compute(n)).toBe("x");
      expect(runs).toBe(2);
    }
  });

  it("a run a failure owes needs no validation, whatever was written since (F1, D2)", () => {
    const p = program();
    // n runs because of a write, and that run fails.
    set(p.x, 1);
    p.breaks(true);
    expect(p.ask).toThrow("n");
    p.breaks(false);
    set(p.x, 2);
    set(p.s, 1);
    p.log.length = 0;
    expect(p.ask()).toBe("caught:2");
    expect(p.log).toEqual(["n", "bad"]);
  });

  it("a write during an interrupted validation does not owe a run (D8)", () => {
    const s = signal(0);
    const x = signal(0);
    let next = 0;
    const bad = computed(() => {
      if (read(s) === 0) return 0;
      // Not `read(x) + 1`: that would mark n through bad as well.
      set(x, ++next);
      throw new Error("bad");
    });
    let runs = 0;
    const n = computed(() => {
      runs++;
      try {
        compute(bad);
      } catch {
        return -1;
      }
      return read(x);
    });
    expect(compute(n)).toBe(0);
    set(s, 1);
    for (let i = 0; i < 3; i++) expect(() => compute(n)).toThrow("bad");
    expect(runs).toBe(1);
  });

  it("a write after an interrupted validation does not decide either (D8)", () => {
    const p = program();
    set(p.s, 1);
    expect(p.ask).toThrow("bad");
    set(p.x, 1);
    expect(p.ask).toThrow("bad");
    expect(p.log).toEqual(["bad", "bad"]);
    set(p.s, 0);
    expect(p.ask()).toBe("0:1");
  });
});

describe("F2 a failed read is not an observation", () => {
  // Existing behaviour, not a goal: research/OPEN.md, "Failure as an outcome".
  it("a reader that caught a source's error is not told that the source recovered", () => {
    const s = signal(1);
    const other = signal(0);
    const bad = computed(() => {
      if (read(s) === 1) throw new Error("bad");
      return "fine";
    });
    const body = () => {
      read(other);
      try {
        return compute(bad);
      } catch {
        return "caught";
      }
    };
    const n = computed(body);
    const seen: string[] = [];
    effect(() => void seen.push(body()));
    expect(compute(n)).toBe("caught");
    set(s, 0);
    expect(compute(bad)).toBe("fine");
    expect(compute(n)).toBe("caught");
    expect(seen).toEqual(["caught"]);
    // A source it did read makes it run, and then it reads bad again.
    set(other, 1);
    expect(compute(n)).toBe("fine");
    expect(seen).toEqual(["caught", "fine"]);
  });
});

describe("W3 disposal during validation", () => {
  /** `a` disposes `b` when s = 1, returning `change ? s : 0`; `b` reads `a` directly or through `m`, then `t`. */
  const program = (through: boolean, change: boolean) => {
    const s = signal(0);
    const fault = signal(false);
    const h: { b?: Computed<number> } = {};
    const a = computed(() => {
      const v = read(s);
      if (v === 1) dispose(h.b!);
      return change ? v : 0;
    });
    const m = computed(() => compute(a));
    const t = computed(() => {
      if (read(fault)) throw new Error("t");
      return 0;
    });
    const b = (h.b = computed(() => (through ? compute(m) : compute(a)) + compute(t) + 1));
    expect(compute(b)).toBe(1);
    return { s, fault, a, m, t, b };
  };

  it("a computed disposed while it is validated is not run again; its value freezes", () => {
    // Directly: b's own source changed. Through m: m runs, then the climb
    // reaches b.
    for (const through of [false, true]) {
      const { s, a, m, t, b } = program(through, true);
      set(s, 1);
      expect(compute(b)).toBe(1);
      set(s, 2);
      expect(compute(b)).toBe(1);
      checkGraph(nodes(a, m, t, b));
      expect(n(b).firstDep).toBe(null);
      expect(idle()).toBe(true);
    }
  });

  it("a later source failing in the same walk does not reopen a disposed computed (W3)", () => {
    // a disposes b and comes out unchanged, so the walk goes on to t, which
    // throws into the demand in progress; b is terminal from then on.
    const { s, fault, b } = program(false, false);
    batch(() => {
      set(fault, true);
      set(s, 1);
    });
    expect(() => compute(b)).toThrow("t");
    expect(n(b).flags & Flag.Pending).toBe(0);
    expect(compute(b)).toBe(1);
    set(fault, false);
    expect(compute(b)).toBe(1);
    expect(idle()).toBe(true);
  });

  const n = (x: object) => x as unknown as Node;
  const nodes = (...xs: object[]) => xs as unknown as Node[];
});

describe("W3 self-disposal in a computed's own execution", () => {
  // Success and lifetime are separate: a run that returns commits its value
  // (F1 decides a run that throws), and the self-disposal ends the node.
  const n = (x: object) => x as unknown as Node;

  /** `c` = s * 10 disposes itself when s = `at`; `outer` = c + 1 demands it. */
  const program = (at: number, fault = false) => {
    const s = signal(0);
    let runs = 0;
    const c: Computed<number> = computed(() => {
      runs++;
      const v = read(s);
      if (v === at) {
        dispose(c);
        if (fault) throw new Error("c");
      }
      return v * 10;
    }, -1);
    const outer = computed(() => compute(c) + 1);
    return { s, c, outer, runs: () => runs };
  };

  it("commits the value of a first run that disposes itself", () => {
    const { s, c, outer, runs } = program(0);
    expect(compute(outer)).toBe(1);
    expect(compute(c)).toBe(0);
    set(s, 1);
    expect(compute(c)).toBe(0);
    expect(compute(outer)).toBe(1);
    expect(runs()).toBe(1);
    expect(n(c).firstDep).toBe(null);
    expect(idle()).toBe(true);
  });

  it("the demand that ran the disposing execution observes its value", () => {
    // outer validates c, c runs, disposes itself and returns 10: the new
    // version reaches outer in the same demand.
    const { s, c, outer, runs } = program(1);
    expect(compute(outer)).toBe(1);
    set(s, 1);
    expect(compute(outer)).toBe(11);
    expect(compute(c)).toBe(10);
    expect(runs()).toBe(2);
    // Terminal: no relation from c's last run stays subscribed.
    set(s, 2);
    expect(compute(outer)).toBe(11);
    expect(compute(c)).toBe(10);
    expect(runs()).toBe(2);
    expect(n(s).firstSub).toBe(null);
    checkGraph([n(s), n(c), n(outer)]);
    expect(idle()).toBe(true);
  });

  /** `d` disposes `c` when s = 1. `c` reads s and d, in the given order, and `outer` demands it. */
  const disposedByItsSource = (order: "s first" | "d first") => {
    const s = signal(0);
    const log: string[] = [];
    const h: { c?: Computed<number> } = {};
    const d = computed(() => {
      log.push("d");
      if (read(s) === 1) dispose(h.c!);
      return 0;
    });
    const c = (h.c = computed(() => {
      log.push("c");
      return order === "s first" ? read(s) * 10 + compute(d) : compute(d) + read(s) * 10;
    }));
    const outer = computed(() => compute(c) + 1);
    expect(compute(outer)).toBe(1);
    log.length = 0;
    set(s, 1);
    return { s, c, outer, log };
  };

  it("commits the same way when a callback the execution calls disposes it", () => {
    // s decides that c runs (D1), so d runs, and disposes c, inside c's execution.
    const { s, c, outer, log } = disposedByItsSource("s first");
    expect(compute(outer)).toBe(11);
    expect(log).toEqual(["c", "d"]);
    set(s, 2);
    expect(compute(outer)).toBe(11);
    expect(compute(c)).toBe(10);
    expect(n(c).firstDep).toBe(null);
  });

  it("never executes again when a source its validation resolves first disposes it", () => {
    // d comes first in read order, so it is resolved before s can decide
    // (D1): c is disposed while it is validated, and keeps what it committed.
    const { s, c, outer, log } = disposedByItsSource("d first");
    expect(compute(outer)).toBe(1);
    expect(log).toEqual(["d"]);
    set(s, 2);
    expect(compute(outer)).toBe(1);
    expect(compute(c)).toBe(0);
    expect(log).toEqual(["d"]);
    expect(n(c).firstDep).toBe(null);
    expect(idle()).toBe(true);
  });

  it("a watcher reading the computed sees the disposing execution's value", () => {
    const { s, c } = program(1);
    const seen: number[] = [];
    const stop = effect(() => {
      seen.push(compute(c));
    });
    set(s, 1);
    set(s, 2);
    expect(seen).toEqual([0, 10]);
    stop();
    expect(idle()).toBe(true);
  });

  it("an unchanged value from the disposing execution keeps the cutoff (P2)", () => {
    const s = signal(0);
    let outerRuns = 0;
    const c: Computed<number> = computed(() => {
      if (read(s) === 1) dispose(c);
      return 7;
    });
    const outer = computed(() => {
      outerRuns++;
      return compute(c);
    });
    expect(compute(outer)).toBe(7);
    set(s, 1);
    expect(compute(outer)).toBe(7);
    expect(outerRuns).toBe(1);
    expect(n(c).firstDep).toBe(null);
  });

  it("a disposing execution that throws commits nothing and still detaches (F1)", () => {
    for (const first of [true, false]) {
      const { s, c, outer, runs } = program(first ? 0 : 1, true);
      if (first) {
        expect(() => compute(outer)).toThrow("c");
        expect(compute(c)).toBe(-1);
      } else {
        expect(compute(outer)).toBe(1);
        set(s, 1);
        expect(() => compute(outer)).toThrow("c");
        expect(compute(c)).toBe(0);
      }
      const at = runs();
      set(s, 3);
      expect(compute(c)).toBe(first ? -1 : 0);
      expect(runs()).toBe(at);
      expect(n(c).firstDep).toBe(null);
      expect(n(s).firstSub).toBe(null);
      expect(idle()).toBe(true);
    }
  });

  it("a watcher disposing itself keeps no cleanup from that run", () => {
    // Contrast: only a computed commits. A watcher's returned cleanup would
    // never run, and keeping it would retain whatever it closes over.
    const s = signal(0);
    const w: Effect = watch(() => {
      if (read(s) === 1) dispose(w);
      return () => {};
    });
    set(s, 1);
    expect(n(w).value).toBe(undefined);
    expect(n(w).firstDep).toBe(null);
    expect(idle()).toBe(true);
  });
});

describe("audit boundaries Q2 and Q3", () => {
  it("a failed effect() call may run again in its own drain, then rolls back (W5, F5)", () => {
    // Self: the failed first run writes its own source. Sibling: it makes a
    // sibling write that source. Either delivery is established in the drain
    // the call opened, so it runs before the rollback at the drain's end.
    for (const sibling of [false, true]) {
      const s = signal(0);
      const t = signal(0);
      if (sibling) watch(() => void (read(t) === 1 && set(s, 1)));
      const runs: number[] = [];
      let cleanups = 0;
      expect(() =>
        watch(() => {
          const v = read(s);
          runs.push(v);
          if (v === 0) {
            if (sibling) set(t, 1);
            else set(s, 1);
            throw new Error("init");
          }
          return () => void cleanups++;
        }),
      ).toThrow("init");
      expect(runs).toEqual([0, 1]);
      // The successful second run's cleanup is consumed by the rollback.
      expect(cleanups).toBe(1);
      set(s, 2);
      set(s, 3);
      expect(runs).toEqual([0, 1]);
      expect(n(s).firstSub === null || sibling).toBe(true);
    }
  });

  it("a write during validation is a new change: the walk does not reopen a source it has passed (P3, D6)", () => {
    // A's run, inside P's validation, writes x after P already checked x.
    const x = signal(0);
    const t = signal(0);
    const a = computed(() => {
      if (read(t) === 1) set(x, 1);
      return 0;
    });
    const p = computed(() => read(x) + compute(a));
    const q = computed(() => [compute(p), read(x)]);
    expect(compute(p)).toBe(0);
    set(t, 1);
    // P's walk has already passed x, so the write does not reopen it; q reads
    // x afterwards and sees the new value.
    expect(compute(q)).toEqual([0, 1]);
    // The write made work owed: the next demand observes it.
    expect(compute(p)).toBe(1);
    expect(compute(q)).toEqual([1, 1]);
    const seen: number[] = [];
    const stop = effect(() => void seen.push(compute(p)));
    set(x, 5);
    expect(seen).toEqual([1, 5]);
    stop();
    expect(idle()).toBe(true);
  });

  const n = (x: object) => x as unknown as Node;
});

describe("F5 first error", () => {
  // An operation that fails rethrows the first error it caught. Obligations
  // it still finishes afterwards (deferred watchers, rollback) run, but their
  // errors do not replace it.

  it("a batch body's error survives a deferred watcher's error", () => {
    const source = signal(0);
    let runs = 0;
    const stop = effect(() => {
      if (read(source) === 1) {
        runs++;
        throw new Error("watcher");
      }
    });
    expect(() =>
      batch(() => {
        set(source, 1);
        throw new Error("body");
      }),
    ).toThrow("body");
    // The deferred watcher still ran at the batch end, and failed cold (F3).
    expect(runs).toBe(1);
    expect(idle()).toBe(true);
    stop();
  });

  it("an inner batch's error passes through the outer batch end unchanged", () => {
    const source = signal(0);
    const stop = effect(() => {
      if (read(source) === 1) throw new Error("watcher");
    });
    expect(() =>
      batch(() => {
        set(source, 1);
        batch(() => {
          throw new Error("body");
        });
      }),
    ).toThrow("body");
    stop();
  });

  it("a failed effect() call reports its run's error, not its rollback's", () => {
    const out = signal(0);
    const failing = watch(() => {
      if (read(out) === 1) throw new Error("sibling");
    });
    let cleanups = 0;
    expect(() =>
      watch(() => {
        set(out, 1);
        return () => {
          cleanups++;
          throw new Error("cleanup");
        };
      }),
    ).toThrow("sibling");
    // W5 still holds: the rollback consumed the cleanup.
    expect(cleanups).toBe(1);
    expect(idle()).toBe(true);
    dispose(failing);
  });
});
