// GRF-T6 prototype: what a failed watcher run leaves in its list. The journal
// is materialized only before a run destroys part of the committed order, so
// every destructive site has to be covered; these programs reach all of them
// and check the list itself.
import { describe, expect, it } from "vitest";
import { batch, compute, computed, effect, read, set, signal, type Signal } from "../../src/index";
import type { Edge, Node } from "../../src/graph";
import { run, watcher as createWatcher } from "../../src/host";

const n = (x: object) => x as unknown as Node;

const edges = (watcher: object): Edge[] => {
  const list: Edge[] = [];
  for (let e = n(watcher).firstDep; e !== null; e = e.nextDep) list.push(e);
  return list;
};

describe("a failed watcher run keeps its committed list (GRF-T6)", () => {
  it("committed edges keep order and versions; failed-only edges follow in read order", () => {
    let seed = 0x9e3779b9;
    const random = (m: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 8) % m;
    };
    const shuffle = <T,>(xs: T[]) => {
      for (let k = xs.length - 1; k > 0; k--) {
        const j = random(k + 1);
        [xs[k], xs[j]] = [xs[j]!, xs[k]!];
      }
      return xs;
    };
    // Mostly local edits of the previous order, sometimes a fresh one: the
    // first destructive step is then a skip, a tail move or a lookup.
    const edit = (xs: Signal<number>[], pool: Signal<number>[]) => {
      const out = [...xs];
      if (random(4) === 0) return shuffle([...pool]).slice(0, 1 + random(pool.length));
      for (let k = 1 + random(3); k > 0; k--) {
        const at = random(out.length + 1);
        const kind = random(4);
        if (kind === 0) out.splice(at, 1);
        else if (kind === 1) out.splice(at, 0, pool[random(pool.length)]!);
        else if (kind === 2 && out.length > 0) out.push(...out.splice(at % out.length, 1));
        else if (out.length > 0) out.splice(at, 0, ...out.splice(random(out.length), 1));
      }
      return out;
    };

    for (let round = 0; round < 1500; round++) {
      const pool = Array.from({ length: 3 + random(20) }, (_, k) => signal(k));
      const crowd = [0, 1, 12][random(3)]!;
      // Other subscribers, before or after the watcher under test: they pick
      // the lookup (list scan, suffix sweep or slot index).
      const subscribe = () => {
        for (let k = 0; k < crowd; k++) effect(() => void pool.forEach((s) => read(s)));
      };
      const early = random(2) === 0;
      if (early) subscribe();

      const t = signal(0);
      let plan = shuffle([...pool]).slice(0, 1 + random(pool.length));
      let fail = false;
      const watcher = effect(() => {
        read(t);
        for (const s of plan) read(s);
        if (fail) throw new Error("run");
      });
      if (!early) subscribe();

      const committed = edges(watcher).map((e) => [e, e.ver] as const);

      for (let attempt = 1; attempt <= 1 + random(3); attempt++) {
        plan = edit(plan, pool);
        fail = true;
        expect(() => set(t, attempt)).toThrow("run");

        const now = edges(watcher);
        const label = `round ${round}, attempt ${attempt}`;
        expect(now.slice(0, committed.length), label).toEqual(committed.map(([e]) => e));
        // t is read by every run; the sources are never written.
        expect(committed.slice(1).map(([e]) => e.ver), label).toEqual(committed.slice(1).map(([, ver]) => ver));

        const known = new Set(committed.map(([e]) => e.from));
        const added = [...new Set(plan.map((s) => n(s)))].filter((s) => !known.has(s));
        expect(now.slice(committed.length).map((e) => e.from), label).toEqual(added);
      }
    }
  });

  // A relation first read by a failed run stands behind the committed ones,
  // so it is judged after them: the committed source's error is first, and
  // the failed-only computed is never brought up to date (D1).
  it("a failed-only relation attached mid-list is judged after the committed frontier", () => {
    const t = signal(0);
    const u = signal(0);
    const v = signal(0);
    const b = computed(() => {
      if (read(v) === 1) throw new Error("b");
      return 0;
    });
    let evaluations = 0;
    const x = computed(() => {
      evaluations++;
      return read(u) > 5;
    });
    let runs = 0;
    effect(() => {
      runs++;
      read(t);
      if (runs === 2) {
        compute(x);
        batch(() => {
          set(u, 1);
          set(v, 1);
        });
        throw new Error("run");
      }
      compute(b);
    });
    expect(() => set(t, 1)).toThrow("run");
    expect(evaluations).toBe(1);
  });

  // A mark made while another watcher's run is open inside this one belongs
  // to this one: the inner run's end must leave it. Judged, `c` is unchanged
  // and the owed run stays; a lost mark would execute it again.
  it("a nested watcher run keeps the outer run's own marks", () => {
    const t = signal(0);
    const u = signal(0);
    const c = computed(() => read(u) > 5);
    let runs = 0;
    effect(() => {
      runs++;
      read(t);
      compute(c);
      if (runs === 2) {
        run(createWatcher(() => void set(u, 1), false));
        throw new Error("run");
      }
    });
    expect(() => set(t, 1)).toThrow("run");
    expect(runs).toBe(2);
  });
});
