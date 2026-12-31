// Surface API: operations that expose existing kernel and host semantics
// (SPEC, change class "surface API"). Each test states which existing fact
// the operation exposes; none of them relies on new state.
import { describe, expect, it } from "vitest";
import { compute, batch, computed, dispose, effect, get, read, readSignal, peek, set, signal, typeOf, untracked, update, type Computed } from "../../src/index";
import { idle } from "../../src/kernel";
import type { Node } from "../../src/graph";
import { checkGraph } from "../support/graph";
import { dev } from "../support/mode";

const asNode = (handle: unknown): Node => handle as Node;
const sources = (handle: unknown): Node[] => {
  const out: Node[] = [];
  for (let e = asNode(handle).firstDep; e !== null; e = e.nextDep) out.push(e.from);
  return out;
};

describe("typeOf: identify a live handle", () => {
  it("uses the node's existing kind evidence without executing a computed", () => {
    const source = signal(() => 1);
    let runs = 0;
    const derived = computed(() => (runs++, read(source)()));
    const watcher = effect(() => () => {});

    expect([typeOf(source), typeOf(derived), typeOf(watcher)]).toEqual([
      "signal", "computed", "effect",
    ]);
    expect(runs).toBe(0);
    expect(compute(derived)).toBe(1);
    set(source, () => 2);
    expect([typeOf(source), typeOf(derived), typeOf(watcher)]).toEqual([
      "signal", "computed", "effect",
    ]);
    expect(runs).toBe(1);
  });
});

describe("seeded computed: prev is the last committed value", () => {
  it("prev is `initial` before the first commit, then the last committed value", () => {
    const a = signal(1);
    const seen: number[] = [];
    const total = computed((prev) => (seen.push(prev), prev + read(a)), 10);
    expect(compute(total)).toBe(11);
    set(a, 2);
    expect(compute(total)).toBe(13);
    expect(seen).toEqual([10, 11]);
  });

  it("without `initial`, prev is undefined before the first commit", () => {
    const seen: unknown[] = [];
    const c = computed((prev: number | undefined) => (seen.push(prev), 1));
    expect(compute(c)).toBe(1);
    expect(seen).toEqual([undefined]);
  });

  it("a failed run commits nothing (F1): the next run sees the same prev", () => {
    const a = signal(1);
    const seen: number[] = [];
    const c = computed((prev) => {
      seen.push(prev);
      const v = read(a);
      if (v < 0) throw new Error("negative");
      return prev + v;
    }, 0);
    expect(compute(c)).toBe(1);
    set(a, -1);
    expect(() => compute(c)).toThrow("negative");
    set(a, 2);
    expect(compute(c)).toBe(3);
    expect(seen).toEqual([0, 1, 1]);
    expect(idle()).toBe(true);
  });

  it("returning prev is a cutoff (P2): equality without a comparator", () => {
    const items = signal([1, 2]);
    const sorted = computed<number[]>((prev) => {
      const next = [...read(items)].sort((x, y) => x - y);
      return next.length === prev.length && next.every((v, i) => v === prev[i]) ? prev : next;
    }, []);
    let runs = 0;
    effect(() => void (compute(sorted), runs++));
    expect(runs).toBe(1);
    set(items, [2, 1]); // same content once sorted: the old array is kept
    expect(runs).toBe(1);
    set(items, [3, 1]);
    expect(runs).toBe(2);
    expect(compute(sorted)).toEqual([1, 3]);
  });

  it("the seed is a value like any other: a run that returns it is no change", () => {
    const a = signal(0);
    let runs = 0;
    const c = computed(() => read(a) & 0, 0);
    effect(() => void (compute(c), runs++));
    set(a, 1);
    set(a, 2);
    expect(runs).toBe(1);
  });
});

describe("peek: read without observation", () => {
  it("brings a stale computed up to date without recording a relation", () => {
    const a = signal(1);
    const b = signal(1);
    let doubledRuns = 0;
    const doubled = computed(() => (doubledRuns++, read(a) * 2));
    let runs = 0;
    const c = computed(() => (runs++, read(b) + peek(doubled)));
    expect(compute(c)).toBe(3);
    expect(sources(c)).toEqual([asNode(b)]);
    set(a, 5);
    expect(peek(doubled)).toBe(10); // refreshed on demand
    expect(compute(c)).toBe(3); // c does not depend on doubled
    expect(runs).toBe(1);
    set(b, 2);
    expect(compute(c)).toBe(12);
    expect(runs).toBe(2);
    expect(doubledRuns).toBe(2);
    checkGraph([asNode(a), asNode(b), asNode(doubled), asNode(c)]);
  });

  it("answers exactly what untracked(() => read(x)) answers", () => {
    const a = signal(1);
    const c = computed(() => read(a) + 1);
    expect(peek(a)).toBe(untracked(() => read(a)));
    set(a, 7);
    expect(peek(c)).toBe(8);
    expect(untracked(() => compute(c))).toBe(8);
  });

  it("an effect that peeks a source is not woken by it", () => {
    const a = signal(1);
    const b = signal(1);
    const seen: number[] = [];
    effect(() => void seen.push(read(a) * 10 + peek(b)));
    set(b, 2);
    expect(seen).toEqual([11]);
    set(a, 2);
    expect(seen).toEqual([11, 22]);
  });

  it.runIf(dev)("development diagnoses peeking a computed inside its own run", () => {
    const flag = signal(false);
    const holder: { c?: Computed<number> } = {};
    const c = computed((): number => (read(flag) ? peek(holder.c!) : 0));
    holder.c = c;
    expect(compute(c)).toBe(0);
    set(flag, true);
    expect(() => compute(c)).toThrow("Cycle");
    expect(idle()).toBe(true);
  });
});

describe("untracked with an argument", () => {
  it("answers what untracked(() => fn(arg)) answers and records nothing", () => {
    const a = signal(2);
    const tracked = signal(0);
    const times = (by: number) => read(a) * by;
    const e = effect(() => {
      read(tracked);
      expect(untracked(times, 10)).toBe(untracked(() => times(10)));
    });

    expect(sources(e)).toEqual([asNode(tracked)]);
  });

  it("passes an explicit undefined, and nothing to a callback alone", () => {
    const count = (...args: unknown[]) => args.length;

    expect(untracked(count)).toBe(0);
    expect(untracked(count, undefined)).toBe(1);
  });

  it("restores tracking when fn throws", () => {
    const a = signal(1);
    const e = effect(() => {
      expect(() =>
        untracked((message: string) => {
          throw new Error(message);
        }, "no"),
      ).toThrow("no");
      read(a);
    });

    expect(sources(e)).toEqual([asNode(a)]);
  });
});

describe("effect with a context", () => {
  it("does what effect(() => fn(context)) does, on every run", () => {
    const a = signal(1);
    const log: unknown[] = [];
    const context = { name: "x" };
    const body = (c: { name: string }) => {
      const v = read(a);
      log.push([c === context, c.name, v]);
      return () => log.push(-v);
    };
    const e = effect(body, context);
    expect(sources(e)).toEqual([asNode(a)]);
    expect(typeOf(e)).toBe("effect");
    set(a, 2);
    context.name = "y"; // no observation: nothing runs
    set(a, 3);
    dispose(e);
    set(a, 4);
    expect(log).toEqual([[true, "x", 1], -1, [true, "x", 2], -2, [true, "y", 3], -3]);
    checkGraph([asNode(a), asNode(e)]);
    expect(idle()).toBe(true);
  });

  it("passes any value, and undefined to a callback alone, whatever a run returned", () => {
    const a = signal(0);
    const seen: unknown[] = [];
    const see = (c?: unknown): void => {
      read(a);
      seen.push(c);
      return 7 as never;
    };
    const all = [effect(see), ...[0, "", null, undefined, false, a].map((c) => effect(see, c))];
    set(a, 1);
    const once = [undefined, 0, "", null, undefined, false, a];
    expect(seen).toEqual([...once, ...once]);
    checkGraph([asNode(a), ...all.map(asNode)]);
    all.forEach(dispose);
  });

  it("is given its own context when created inside another, and in a batch", () => {
    const a = signal(1);
    const log: string[] = [];
    const inner = (c: string) => void log.push(c + read(a));
    const outer = effect((c: string) => {
      const e = effect(inner, c + "/inner ");
      log.push(c);
      return () => dispose(e);
    }, "outer");
    let late!: ReturnType<typeof effect>;
    batch(() => {
      late = effect(inner, "late ");
      expect(log).toEqual(["outer/inner 1", "outer"]);
    });
    set(a, 2);
    expect(log).toEqual(["outer/inner 1", "outer", "late 1", "outer/inner 2", "late 2"]);
    dispose(outer);
    dispose(late);
  });

  it("keeps its context after a run that throws (F3)", () => {
    const a = signal(0);
    const seen: string[] = [];
    const e = effect((c: string) => {
      const v = read(a);
      if (v === 1) throw new Error(c);
      seen.push(c + v);
    }, "c");
    expect(() => set(a, 1)).toThrow("c");
    set(a, 2);
    expect(seen).toEqual(["c0", "c2"]);
    dispose(e);
  });
});

describe("update: a write computed from the current value", () => {
  it("writes fn(current) and propagates like set", () => {
    const count = signal(1);
    const seen: number[] = [];
    effect(() => void seen.push(read(count)));
    update(count, (v) => v + 1);
    update(count, (v) => v * 10);
    expect(seen).toEqual([1, 2, 20]);
  });

  it("is a write, not an observation: neither the source nor fn's reads become dependencies", () => {
    const count = signal(1);
    const step = signal(10);
    const trigger = signal(0);
    let runs = 0;
    const e = effect(() => {
      read(trigger);
      runs++;
      update(count, (v) => v + read(step));
    });
    expect(peek(count)).toBe(11);
    expect(sources(e)).toEqual([asNode(trigger)]);
    set(step, 20);
    set(count, 0);
    expect(runs).toBe(1);
    set(trigger, 1);
    expect(runs).toBe(2);
    expect(peek(count)).toBe(20);
  });

  it("writes nothing when fn throws, and leaves the context intact", () => {
    const s = signal(1);
    let runs = 0;
    effect(() => void (read(s), runs++));
    expect(() =>
      update(s, () => {
        throw new Error("no");
      }),
    ).toThrow("no");
    expect(peek(s)).toBe(1);
    expect(runs).toBe(1);
    expect(idle()).toBe(true);
  });

  it("when fn throws inside a consumer, the consumer keeps tracking after the catch", () => {
    const s = signal(1);
    const after = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      try {
        update(s, () => {
          throw new Error("no");
        });
      } catch {
        // the update failed; the effect goes on
      }
      read(after);
    });
    set(after, 1);
    expect(runs).toBe(2);
    expect(peek(s)).toBe(1);
  });

  it("an update to the current value is no change (P1, Object.is)", () => {
    const s = signal({ n: 1 });
    let runs = 0;
    effect(() => void (read(s), runs++));
    update(s, (v) => v);
    expect(runs).toBe(1);
  });

  it("inside a batch, each update sees the previous one; the effect runs once (W4)", () => {
    const s = signal(0);
    const seen: number[] = [];
    effect(() => void seen.push(read(s)));
    batch(() => {
      update(s, (v) => v + 1);
      update(s, (v) => v + 1);
      update(s, (v) => v + 1);
    });
    expect(seen).toEqual([0, 3]);
  });
});

describe("read entries: read (get), readSignal, compute", () => {
  it("read serves both kinds and get is the same function (1.x)", () => {
    const s = signal(1);
    const c = computed(() => read(s) * 10);
    let seen = 0;
    const e = effect(() => void (seen = read(s) + read(c)));
    expect(get).toBe(read);
    expect(compute).toBe(read);
    set(s, 2);
    expect(seen).toBe(22);
    expect(get(c)).toBe(20);
    dispose(e);
  });

  it("readSignal reads and tracks a signal", () => {
    const s = signal(1);
    const c = computed(() => readSignal(s) + 1);
    expect(compute(c)).toBe(2);
    expect(sources(c)).toEqual([asNode(s)]);
    set(s, 5);
    expect(read(c)).toBe(6);
  });

  it.runIf(dev)("readSignal throws in development on a computed, which it would not bring up to date", () => {
    const s = signal(1);
    const c = computed(() => read(s) * 10);
    peek(c);
    set(s, 2);
    expect(() => readSignal(c as never)).toThrow(TypeError);
    expect(read(c)).toBe(20);
  });
});
