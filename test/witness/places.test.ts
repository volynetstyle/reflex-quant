// The order of a reader's sources is a number on each edge, its place. There is
// no version: a source that changes says so on its edges. So no counter wraps,
// however often a source is written, but the places of a list can run out, and
// then the list gets new ones. The witnesses forge the places, as if very many
// reorders had passed; the renumbering itself happens in a real run.
import { describe, expect, it } from "vitest";
import { Bit, Flag } from "../../src/graph";
import type { Edge, Node } from "../../src/graph";
import { createNode, idle, read as readNode, write } from "../../src/kernel";
import { compute, computed, dispose, effect, read, set, signal } from "../../src/index";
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

  function setup(orders: number[][]) {
    const ps = signals(24);
    const at = createNode(null, 0, 0);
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

  it.each([Bit.Unit, Bit.Step])("a new source after the last one (gap %i)", (gap) => {
    const { c, step } = setup([first, [...first, 12, 13, 14]]);
    forge(c, gap);
    step(1);
    expect(place(c.lastDep!)).toBeLessThan(Bit.Max / 2);
  });

  it.each([
    ["a new source between two old ones", [0, 1, 2, 20, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
    ["the last one first", [11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ["the other way round", [...first].reverse()],
    ["other sources", [...first].map((i) => i + 12)],
  ])("%s", (_name, order) => {
    for (const gap of [Bit.Unit, Bit.Step]) {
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
});
