// The order of a reader's sources is a number on each edge, its place. There is
// no version: a source that changes says so on its edges. So no counter wraps,
// however often a source is written, but the places of a list can run out, and
// then the list gets new ones. The witnesses forge the places, as if very many
// reorders had passed; the renumbering itself happens in a real run. A run that
// moves edges leaves neighbours on one place, and the questions which of two
// sources comes first have to see to that.
import { describe, expect, it } from "vitest";
import { Bit, Flag } from "../../src/graph";
import type { Edge, Node } from "../../src/graph";
import { createNode, idle, read as readNode, write } from "../../src/kernel";
import { batch, compute, computed, dispose, effect, read, set, signal } from "../../src/index";
import { checkGraph, deps } from "../support/graph";

it("retains an in-pass obligation however often its source is written (P5)", () => {
  const source = signal(0);
  const other = signal(null);
  const seen: number[] = [];
  const watcher = effect(() => {
    const value = read(source);
    read(other);
    seen.push(value);
    if (value === 0) {
      set(source, 1);
      expect(read(source)).toBe(1);
      set(source, 2);
    }
  });
  expect(seen).toEqual([0, 2]);
  dispose(watcher);
});

it("a consumer nobody has asked learns of a change its producer has settled twice over (P1)", () => {
  const source = signal(0);
  const producer = computed(() => read(source));
  const consumer = computed(() => compute(producer));
  expect(compute(consumer)).toBe(0);
  set(source, 1);
  expect(compute(producer)).toBe(1);
  set(source, 2);
  expect(compute(producer)).toBe(2);
  expect(compute(consumer)).toBe(2);
});

describe("places run out", () => {
  const signals = (k: number) => Array.from({ length: k }, (_, i) => createNode(null, i, 0));
  const place = (e: Edge) => e.pos & Bit.Place;

  /** Moves the places of `c` up to the end of their range, `gap` apart. */
  function forge(c: Node, gap: number): void {
    let p = Bit.Max as number;
    for (let e = c.lastDep; e !== null; e = e.prevDep) {
      e.pos = p | (e.pos & Bit.All);
      p -= gap;
    }
  }

  function setup(orders: number[][], others = 0) {
    const ps = signals(24);
    const at = createNode(null, 0, 0);
    for (let i = 0; i < others; i++)
      readNode(createNode(() => ps.map(readNode).length, undefined, Flag.Dirty));
    const c = createNode(
      () => {
        let sum = "";
        for (const i of orders[readNode(at) as number]!) sum += `${readNode(ps[i]!)},`;
        return sum;
      },
      undefined,
      Flag.Dirty,
    );
    const step = (k: number) => {
      write(at, k);
      const got = readNode(c);
      expect(got).toBe(orders[k]!.map((i) => `${ps[i]!.value},`).join(""));
      expect(deps(c).slice(1).map((s) => ps.indexOf(s))).toEqual(orders[k]);
      expect(idle()).toBe(true);
      checkGraph([c]);
    };
    readNode(c);
    return { c, ps, step };
  }
  const first = Array.from({ length: 12 }, (_, i) => i);

  it.each([Bit.Unit, 8 * Bit.Unit])("a new source after the last one (gap %i)", (gap) => {
    const { c, step } = setup([first, [...first, 12, 13, 14]]);
    forge(c, gap);
    step(1);
    expect(place(c.lastDep!)).toBeLessThan(Bit.Max / 2);
  });

  it.each([
    ["a new source between two old ones", [0, 1, 2, 20, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
    ["the last one first", [11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ["the first one last", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0]],
    ["the other way round", [...first].reverse()],
    ["other sources", [...first].map((i) => i + 12)],
  ])("%s", (_name, order) => {
    for (const gap of [Bit.Unit, 8 * Bit.Unit]) {
      const { c, ps, step } = setup([first, order, first, [...order].reverse()]);
      for (const k of [1, 2, 3, 0]) {
        forge(c, gap);
        step(k);
      }
      // The marks have come along: a write still reaches the reader.
      write(ps[0]!, "new");
      step(1);
      step(0);
    }
  });

  it.each([0, 1, 10])("in a run that asks the sources which edge it is, with all of them on one place (%i other readers)", (others) => {
    const plain = Array.from({ length: 24 }, (_, i) => i);
    const { c, ps, step } = setup([plain, outside(24), plain, outside(24).reverse()], others);
    for (const k of [1, 2, 3, 0, 1]) {
      for (let e = c.firstDep; e !== null; e = e.nextDep) e.pos = Bit.Max | (e.pos & Bit.All);
      c.flags |= Flag.Loose;
      step(k);
    }
    write(ps[0]!, "new");
    step(2);
  });
});

/** The middle one of `n` first and the rest from both ends inward: no bounded scan finds the first. */
function outside(n: number): number[] {
  const mid = n >> 1;
  return [mid, ...Array.from({ length: n - mid - 1 }, (_, i) => n - 1 - i), ...Array.from({ length: mid }, (_, i) => mid - 1 - i)];
}

describe("which of two sources comes first, after a run that has moved them", () => {
  // The first news after a failure gives its cause a name, and puts the list in order for that. Where news has come during the
  // question the causes have no names, and only the failure itself can see to the order.
  it.each([
    ["", false],
    [", also when it got its news during the question", true],
  ])("news of one before the source that threw concerns the failure, news of one behind it does not (D8)%s", (_, during) => {
    const names = ["a", "b", "c", "x"];
    const under = names.map(() => signal(0));
    const over = names.map((name, i) =>
      computed(() => {
        const value = read(under[i]!);
        if (value < 0) throw new Error(name);
        if (value !== 5) return value;
        set(under[3]!, -1);
        return 0;
      }),
    );
    const at = signal(0);
    const orders = [[0, 1, 2, 3], [2, 3, 0, 1]];
    const c = computed(() => orders[read(at)]!.reduce((sum, i) => sum + compute(over[i]!), 0));
    let runs = 0;
    effect(() => {
      compute(c);
      runs++;
    });
    set(at, 1);
    expect(() => (during ? set(under[2]!, 5) : set(under[3]!, -1))).toThrow("x");
    // a and b stand behind x now.
    set(under[0]!, 1);
    set(under[1]!, 1);
    // c stands before it: the validation goes there first, and the run that follows meets x.
    expect(() => set(under[2]!, 1)).toThrow("x");
    expect(runs).toBe(1);
    set(under[3]!, 1);
    expect(runs).toBe(2);
    expect(compute(c)).toBe(4);
  });

  it("a read that threw is a part of the failure, although its edge shares a place with the cursor's (D7)", () => {
    const at = signal(0);
    const [a, x, under] = [signal(1), signal(1), signal(0)];
    const b = computed(() => {
      if (read(under) < 0) throw new Error("b");
      return read(under);
    });
    const reads = [() => read(a), () => compute(b), () => read(x)];
    // The other way round x and b move behind `at` and take its place. Then b comes first, and the cursor stands on that place.
    const orders = [[0, 1, 2], [2, 1, 0], [1]];
    let broken = false;
    const c = computed(() => {
      const order = orders[read(at)]!;
      // From inside: as a second cause of this run the news would have put the list in order.
      if (order.length === 1 && !broken) {
        broken = true;
        set(under, -1);
      }
      return order.reduce((sum, i) => sum + reads[i]!(), 0);
    });
    let runs = 0;
    effect(() => {
      compute(c);
      runs++;
    });
    set(at, 1);
    expect(() => set(at, 2)).toThrow("b");
    expect(runs).toBe(1);
    set(under, 0);
    expect(runs).toBe(2);
    expect(compute(c)).toBe(0);
  });

  it("the causes are asked in the order of the last run (D1)", () => {
    const n = 48;
    const under = Array.from({ length: n }, () => signal(0));
    let asked: number[] = [];
    const over = under.map((s, i) =>
      computed(() => {
        asked.push(i);
        return read(s) >= 0;
      }),
    );
    const at = signal(0);
    const orders = [Array.from({ length: n }, (_, i) => i), outside(n)];
    const c = computed(() => orders[read(at)]!.filter((i) => compute(over[i]!)).length);
    expect(compute(c)).toBe(n);
    for (const k of [1, 0, 1]) {
      set(at, k);
      expect(compute(c)).toBe(n);
      for (const written of [[5, 30], [40, 2, 24], [47, 0, 23, 25]]) {
        asked = [];
        batch(() => written.forEach((i) => set(under[i]!, read(under[i]!) + 1)));
        expect(compute(c)).toBe(n);
        expect(asked).toEqual(orders[k]!.filter((i) => written.includes(i)));
      }
    }
  });
});
