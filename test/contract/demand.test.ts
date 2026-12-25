// Contract layer (test/README.md): which bodies run, and on whose demand
// (L1-L3). Values cannot show this: a runtime that computes ahead returns the
// same ones.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { batch, computed, dispose, effect, peek, read, set, signal } from "../../src/index";
import { DemandModel, type Source, type Watcher } from "../support/demand";

/** A computed that records its runs. */
const traced = <T>(log: string[], name: string, fn: () => T) => computed(() => (log.push(name), fn()));

describe("L1 origin of demand", () => {
  it("creation, a write and a dependent are no demand; a read is", () => {
    const log: string[] = [];
    const a = signal(1);
    const m = traced(log, "m", () => read(a) + 1);
    const n = traced(log, "n", () => read(m) + 1);
    expect(log).toEqual([]);
    expect(peek(n)).toBe(3);
    expect(log.splice(0)).toEqual(["n", "m"]);
    set(a, 2);
    batch(() => set(a, 3));
    expect(log).toEqual([]);
    expect(peek(m)).toBe(4);
    expect(log.splice(0)).toEqual(["m"]);
    expect(peek(n)).toBe(5);
    expect(log).toEqual(["n"]);
  });

  it("a live watcher demands; a disposed one does not", () => {
    const log: string[] = [];
    const a = signal(0);
    const m = traced(log, "m", () => read(a));
    const w = effect(() => void read(m));
    log.length = 0;
    set(a, 1);
    expect(log.splice(0)).toEqual(["m"]);
    dispose(w);
    set(a, 2);
    expect(log).toEqual([]);
  });
});

describe("L2 no speculation", () => {
  it("a demand runs what its answer needs, not what else is out of date", () => {
    const log: string[] = [];
    const a = signal(0);
    const x = traced(log, "x", () => read(a));
    const y = traced(log, "y", () => read(a));
    const readsX = traced(log, "readsX", () => read(x));
    const readsBoth = traced(log, "readsBoth", () => read(x) + read(y));
    peek(readsX);
    peek(readsBoth);
    log.length = 0;
    set(a, 1);
    peek(readsX);
    expect(log).toEqual(["x", "readsX"]);
  });

  it("a demand on a result its sources still support runs nothing (P2)", () => {
    const log: string[] = [];
    const a = signal(1);
    const sign = traced(log, "sign", () => Math.sign(read(a)));
    const below = traced(log, "below", () => read(sign));
    peek(below);
    log.length = 0;
    set(a, 2);
    peek(below);
    expect(log.splice(0)).toEqual(["sign"]);
    peek(below);
    expect(log).toEqual([]);
  });

  it("a write in an open batch demands nothing; a read in it demands its own source only", () => {
    const log: string[] = [];
    const a = signal(0);
    const x = traced(log, "x", () => read(a));
    const y = traced(log, "y", () => read(a));
    effect(() => void (read(x) + read(y)));
    log.length = 0;
    batch(() => {
      set(a, 1);
      expect(log).toEqual([]);
      peek(y);
      expect(log).toEqual(["y"]);
    });
    expect(log).toEqual(["y", "x"]);
  });
});

describe("L3 conditional demand", () => {
  /** `n` reads `gate`, and `heavy` only while the gate is open; both are out of date. */
  const guarded = (log: string[], watched: boolean) => {
    const open = signal(1);
    const input = signal(0);
    const gate = traced(log, "gate", () => read(open) > 0);
    const heavy = traced(log, "heavy", () => read(input));
    const body = () => (log.push("n"), read(gate) ? read(heavy) : -1);
    if (watched) effect(() => void body());
    const n = computed(body);
    if (!watched) peek(n);
    log.length = 0;
    return { open, input, n };
  };

  it("a computed demands nothing behind its first changed source (D1)", () => {
    const log: string[] = [];
    const { open, input, n } = guarded(log, false);
    set(input, 1);
    set(open, 0);
    expect(peek(n)).toBe(-1);
    expect(log).toEqual(["gate", "n"]);
  });

  it("sources that resolve unchanged pass the demand on, in read order", () => {
    const log: string[] = [];
    const { open, input, n } = guarded(log, false);
    set(input, 1);
    set(open, 2);
    expect(peek(n)).toBe(1);
    expect(log).toEqual(["gate", "heavy", "n"]);
  });

  it("a watcher demands its whole committed set before it reruns (P4)", () => {
    const log: string[] = [];
    const { open, input } = guarded(log, true);
    batch(() => {
      set(input, 1);
      set(open, 0);
    });
    expect(log).toEqual(["gate", "heavy", "n"]);
  });

  it("a source that throws ends the demand of the validation it is in (D7, D8)", () => {
    for (const watched of [false, true]) {
      const log: string[] = [];
      const a = signal(0);
      const bad = traced(log, "bad", () => {
        if (read(a) === 1) throw new Error("bad");
        return 0;
      });
      const late = traced(log, "late", () => read(a));
      const body = () => (log.push("n"), read(bad) + read(late));
      const n = computed(body);
      if (watched) effect(() => void body());
      else peek(n);
      log.length = 0;
      expect(() => (set(a, 1), watched ? 0 : peek(n))).toThrow("bad");
      expect(log).toEqual(["bad"]);
    }
  });
});

interface Shape {
  signals: number;
  computeds: { deps: number[]; guarded: boolean; cut: number; fails: boolean }[];
  effects: { deps: number[]; writes: number | null }[];
  steps: { kind: "set" | "batch" | "peek" | "dispose"; at: number; to: number }[];
}

const nat = fc.nat({ max: 99 });
const shape: fc.Arbitrary<Shape> = fc.record({
  signals: fc.integer({ min: 1, max: 4 }),
  computeds: fc.array(
    fc.record({
      deps: fc.array(nat, { minLength: 1, maxLength: 4 }),
      guarded: fc.boolean(),
      cut: fc.integer({ min: 1, max: 4 }),
      fails: fc.nat({ max: 5 }).map((x) => x === 0),
    }),
    { minLength: 2, maxLength: 9 },
  ),
  effects: fc.array(
    fc.record({ deps: fc.array(nat, { minLength: 1, maxLength: 3 }), writes: fc.option(nat, { freq: 3 }) }),
    { maxLength: 4 },
  ),
  steps: fc.array(
    fc.record({ kind: fc.constantFrom("set", "set", "set", "batch", "peek", "peek", "dispose"), at: nat, to: fc.nat({ max: 9 }) }),
    { minLength: 3, maxLength: 14 },
  ),
});

/** Runs a generated program under the model and returns the differences it found. */
function play({ signals, computeds, effects, steps }: Shape): string[] {
  const model = new DemandModel();
  const attempt = (action: () => void): boolean => {
    try {
      action();
      return true;
    } catch (error) {
      if ((error as Error).message !== "fails") throw error;
      return false;
    }
  };
  const inputs = Array.from({ length: signals }, (_, i) => model.signal(i));
  const nodes: Source[] = [...inputs];
  computeds.forEach(({ deps, guarded, cut, fails }, i) => {
    const from = deps.map((d) => nodes[d % nodes.length]!);
    nodes.push(
      model.computed(`c${i}`, () => {
        let sum = model.read(from[0]!);
        if (fails && sum % 5 === 4) throw new Error("fails");
        if (!guarded || sum % 2 === 0) for (const d of from.slice(1)) sum += model.read(d);
        return Math.floor(sum / cut);
      }),
    );
  });
  const live: Watcher[] = [];
  effects.forEach(({ deps, writes }, i) => {
    const from = deps.map((d) => nodes[d % nodes.length]!);
    let fuel = 2;
    attempt(() =>
      live.push(
        model.effect(`e${i}`, () => {
          let sum = 0;
          for (const d of from) sum += model.read(d);
          if (writes !== null && fuel > 0) {
            fuel--;
            model.set(inputs[writes % signals]!, sum % 10);
          }
        }),
      ),
    );
  });
  for (const { kind, at, to } of steps) {
    const quiet = attempt(() => {
      if (kind === "set") model.set(inputs[at % signals]!, to);
      else if (kind === "peek") model.peek(nodes[at % nodes.length]!);
      else if (kind === "dispose") live.splice(at % (live.length + 1), 1).forEach((w) => model.dispose(w));
      else model.batch(() => inputs.forEach((x, i) => (at >> i) & 1 && model.set(x, to + i)));
    });
    if (quiet && kind !== "peek" && kind !== "dispose") model.checkSettled();
  }
  return model.errors;
}

it("generated programs run exactly what the open demand needs next (L1-L3)", () => {
  fc.assert(
    fc.property(shape, (program) => {
      expect(play(program)).toEqual([]);
    }),
    { numRuns: 4000, seed: 20261225 },
  );
});
