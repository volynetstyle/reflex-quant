// Structural resource witnesses: follow graph pointers from a retained
// handle through every node and edge graph field.
import { describe, expect, it } from "vitest";
import {
  compute,
  batch,
  computed,
  dispose,
  effect,
  read,
  set,
  signal,
  type Computed,
  type Effect,
} from "../../src/index";
import type { Edge, Node } from "../../src/graph";
import { idle } from "../../src/kernel";
import { checkGraph, indexAfter, SEALED, slotOf } from "../support/graph";

const n = (handle: object) => handle as Node;

/** Graph fields only; the fixtures use primitive cached values. */
function graphReachable(root: Node): number {
  const seen = new Set<Node | Edge>();
  const pending: (Node | Edge | null)[] = [root];
  while (pending.length !== 0) {
    const item = pending.pop()!;
    if (item === null || seen.has(item)) continue;
    seen.add(item);
    if ("from" in item)
      pending.push(
        item.from,
        item.to,
        item.prevDep,
        item.nextDep,
        item.prevSub,
        item.nextSub,
      );
    else pending.push(item.firstDep, item.witness, item.firstSub, item.lastDep);
  }
  return seen.size;
}

function released(handle: object): void {
  const c = n(handle);
  expect(c.fn === null).toBe(true);
  expect(c.firstDep === null).toBe(true);
  expect(slotOf(c) === null).toBe(true);
}

describe("the context of an effect", () => {
  it("is held in the field for subscribers, and let go by disposal", () => {
    const context = {};
    const e = effect(() => {}, context);
    expect((n(e).firstSub as unknown) === context).toBe(true);
    dispose(e);
    expect(n(e).firstSub === null).toBe(true);
  });

  it("is never taken for an edge: failure, reordering, a write to itself, a full queue", () => {
    const sources = Array.from({ length: 24 }, (_, i) => signal(i));
    const [mode, own] = [signal(0), signal(0)];
    const sum = computed(() => sources.reduce((t, s) => t + read(s), 0));
    let given = 0;
    const body = (c: object) => {
      if (c === SEALED) given++;
      const m = read(mode);
      const order = m % 2 ? [...sources].reverse() : sources;
      for (const s of order) read(s), read(order[0]!);
      read(sum);
      if (m === 2) throw new Error("body");
      if (m === 3 && read(own) === 0) set(own, 1);
      return () => {};
    };
    const effects = Array.from({ length: 300 }, () => effect(body, SEALED));
    const nodes = [mode, own, sum, ...sources, ...effects].map(n);
    const step = (write: () => void) => {
      given = 0;
      write();
      expect(given >= effects.length).toBe(true);
      expect(effects.every((e) => (n(e).firstSub as unknown) === SEALED)).toBe(true);
      checkGraph(nodes);
      expect(idle()).toBe(true);
    };
    step(() => set(mode, 1));
    step(() => expect(() => set(mode, 2)).toThrow("body"));
    step(() => set(mode, 3));
    step(() => batch(() => sources.forEach((s) => set(s, 100))));
    effects.forEach(dispose);
    expect(effects.every((e) => n(e).firstSub === null)).toBe(true);
    checkGraph(nodes);
  });

  it("is let go when the effect disposes itself, and its run still has it", () => {
    const context = { runs: 0 };
    const source = signal(0);
    const e: Effect = effect((c: typeof context) => {
      if (read(source) === 1) dispose(e);
      c.runs++;
    }, context);
    set(source, 1);
    set(source, 2);
    expect(context.runs).toBe(2);
    expect(n(e).firstSub === null).toBe(true);
    expect(n(source).firstSub === null).toBe(true);
    checkGraph([n(source), n(e)]);
  });
});

describe("disposed dependency retention", () => {
  it.each([0, 1, 8, 64, 512])(
    "a retained handle releases a %i-source dependency graph",
    (width) => {
      const sources = Array.from({ length: width }, (_, i) => signal(i + 1));
      let runs = 0;
      const c = computed(() => {
        runs++;
        return sources.reduce((sum, s) => sum + read(s), 0);
      });
      const value = (width * (width + 1)) / 2;
      expect(compute(c)).toBe(value);
      dispose(c);
      // Subscriptions and all graph paths disappear while the handle is retained.
      expect(n(c).firstDep === null).toBe(true);
      expect(sources.every((s) => n(s).firstSub === null)).toBe(true);
      expect(graphReachable(n(c))).toBe(1);
      released(c);
      dispose(c);
      for (const s of sources) set(s, 99);
      expect(compute(c)).toBe(value);
      expect(runs).toBe(1);
      checkGraph([n(c), ...sources.map(n)]);
      expect(idle()).toBe(true);
    },
  );

  it.each([false, true])(
    "releases the last failed attempt (established: %s)",
    (established) => {
      const old = Array.from({ length: 12 }, (_, i) => signal(i));
      const fresh = Array.from({ length: 12 }, (_, i) => signal(i + 100));
      const mode = signal(established ? 0 : 1);
      const c = computed(() => {
        const m = read(mode);
        const sources = m === 0 ? old : fresh.slice(m);
        const sum = sources.reduce((value, s) => value + read(s), 0);
        if (m !== 0) throw new Error("attempt");
        return sum;
      });
      if (established) expect(compute(c)).toBe(66);
      for (const m of [1, 2, 3]) {
        set(mode, m);
        expect(() => compute(c)).toThrow("attempt");
        checkGraph([n(c)]);
      }
      dispose(c);
      expect(graphReachable(n(c))).toBe(1);
      released(c);
      expect(compute(c)).toBe(established ? 66 : undefined);
      checkGraph([n(c), ...old.map(n), ...fresh.map(n), n(mode)]);
      expect(idle()).toBe(true);
    },
  );

  it.each([false, true])(
    "keeps an indexed cursor until self-disposal finishes (throw: %s)",
    (throws) => {
      const tick = signal(0);
      const sources = Array.from({ length: 24 }, (_, i) => signal(i));
      const fresh = signal(100);
      let armed = false;
      const c: Computed<number> = computed(() => {
        read(tick);
        const sum = (armed ? [...sources].reverse() : sources).reduce(
          (value, s) => value + read(s),
          0,
        );
        if (armed) {
          const cn = n(c);
          const edge = indexAfter(cn, n(sources[0]!));
          dispose(c);
          expect(slotOf(edge.from) === edge && cn.firstDep !== null).toBe(true);
          read(fresh);
          read(sources[0]!);
          expect(slotOf(edge.from) === edge).toBe(true);
          if (throws) throw new Error("self-dispose");
        }
        return sum;
      });
      expect(compute(c)).toBe(276);
      armed = true;
      set(tick, 1);
      if (throws) expect(() => compute(c)).toThrow("self-dispose");
      else expect(compute(c)).toBe(276);
      released(c);
      expect(graphReachable(n(c))).toBe(1);
      expect(compute(c)).toBe(276);
      checkGraph([n(c), n(tick), n(fresh), ...sources.map(n)]);
      expect(idle()).toBe(true);
    },
  );

  it.each([false, true])(
    "releases a watcher disposed inside its own run (throw: %s)",
    (throws) => {
      const source = signal(0);
      const fresh = signal(1);
      let runs = 0;
      let cleanups = 0;
      let e!: Effect;
      e = effect(() => {
        runs++;
        if (read(source) === 1) {
          dispose(e);
          expect(n(e).firstDep !== null).toBe(true);
          read(fresh);
          read(source);
          if (throws) throw new Error("watcher self-dispose");
        }
        return () => {
          cleanups++;
        };
      });
      if (throws) expect(() => set(source, 1)).toThrow("watcher self-dispose");
      else set(source, 1);
      released(e);
      expect(graphReachable(n(e))).toBe(1);
      set(source, 2);
      set(fresh, 2);
      expect([runs, cleanups]).toEqual([2, 1]);
      checkGraph([e, source, fresh].map(n));
      expect(idle()).toBe(true);
    },
  );

  it.each([false, true])(
    "releases dependencies before disposal cleanup (throw: %s)",
    (throws) => {
      const source = signal(0);
      const untracked = signal(0);
      let runs = 0;
      let cleanups = 0;
      const survivor = effect(() => {
        read(source);
        runs++;
      });
      const e = effect(() => {
        read(source);
        return () => {
          cleanups++;
          released(e);
          read(untracked);
          set(source, 1);
          if (throws) throw new Error("cleanup");
        };
      });
      if (throws) expect(() => dispose(e)).toThrow("cleanup");
      else dispose(e);
      released(e);
      expect(graphReachable(n(e))).toBe(1);
      expect([runs, cleanups]).toEqual([2, 1]);
      expect(n(untracked).firstSub === null).toBe(true);
      dispose(e);
      dispose(survivor);
      checkGraph([n(e), n(survivor), n(source), n(untracked)]);
      expect(idle()).toBe(true);
    },
  );

  it("releases a watcher while it is queued without delivering it again", () => {
    const source = signal(0);
    let runs = 0;
    const e = effect(() => {
      read(source);
      runs++;
    });
    batch(() => {
      set(source, 1);
      dispose(e);
      released(e);
    });
    expect(runs).toBe(1);
    // The queued entry is inert: a later write does not revive the watcher.
    set(source, 2);
    expect(runs).toBe(1);
    expect(n(source).firstSub).toBe(null);
    checkGraph([n(e), n(source)]);
    expect(idle()).toBe(true);
  });

  for (const through of [false, true])
    it.each([false, true])(
      `releases dependencies during ${through ? "indirect" : "direct"} validation (later throw: %s)`,
      (throws) => {
        const source = signal(0);
        const fault = signal(false);
        let b!: Computed<number>;
        const a = computed(() => {
          if (read(source) === 1) dispose(b);
          return 0;
        });
        const m = computed(() => compute(a));
        const tail = computed(() => {
          if (read(fault)) throw new Error("validation");
          return 1;
        });
        b = computed(() => (through ? compute(m) : compute(a)) + compute(tail));
        expect(compute(b)).toBe(1);
        set(source, 1);
        set(fault, throws);
        if (throws) expect(() => compute(b)).toThrow("validation");
        else expect(compute(b)).toBe(1);
        released(b);
        expect(graphReachable(n(b))).toBe(1);
        expect(compute(b)).toBe(1);
        checkGraph([b, a, m, tail, source, fault].map(n));
        expect(idle()).toBe(true);
      },
    );

  it("preserves frozen values and downstream subscriptions", () => {
    const source = signal(2);
    const c = computed(() => read(source) * 2);
    const d = computed(() => compute(c) + 1);
    expect(compute(d)).toBe(5);
    dispose(c);
    released(c);
    expect(n(c).firstSub !== null).toBe(true);
    set(source, 9);
    expect(compute(d)).toBe(5);
    checkGraph([source, c, d].map(n));
    dispose(d);
  });

  it("keeps an object cached as the computed value", () => {
    const source = signal(1);
    const c = computed(() => {
      read(source);
      return source;
    });
    expect(compute(c) === source).toBe(true);
    dispose(c);
    released(c);
    expect(compute(c) === source).toBe(true);
    checkGraph([n(c), n(source)]);
  });

  it("disposes a never-demanded computed without running it", () => {
    const c = computed(() => {
      throw new Error("unreachable");
    }, 7);
    dispose(c);
    released(c);
    expect(compute(c)).toBe(7);
    expect(idle()).toBe(true);
  });
});
