import { expect, it } from "vitest";
import { CounterLimit } from "../../src/graph";
import type { Node } from "../../src/graph";
import { SEALED } from "../support/graph";
import { compute, computed, dispose, effect, read, set, signal } from "../../src/index";

it("retains an in-pass obligation across a signal version wrap (RQ5, P5)", () => {
  const source = signal(0);
  const other = signal(null);
  const node = source as unknown as Node;
  node.ver = CounterLimit.Unit;
  const seen: number[] = [];
  const watcher = effect(() => {
    const value = read(source);
    read(other);
    seen.push(value);
    if (value === 0) {
      // Advance the producer clock without changing the recorded observation.
      node.ver = CounterLimit.Mask;
      set(source, 1);
      expect(read(source)).toBe(1);
      set(source, 2);
    }
  });
  expect(node.ver).toBe(CounterLimit.Unit);
  expect(seen).toEqual([0, 2]);
  dispose(watcher);
});

it("expires an unvalidated computed observation when its source wraps (RQ5, P1)", () => {
  const source = signal(0);
  const producer = computed(() => read(source));
  const consumer = computed(() => compute(producer));
  const node = producer as unknown as Node;
  expect(compute(consumer)).toBe(0);
  expect(node.ver).toBe(CounterLimit.Unit);

  node.ver = CounterLimit.Mask;
  set(source, 1);
  expect(compute(producer)).toBe(1);
  set(source, 2);
  expect(compute(producer)).toBe(2);
  expect(node.ver).toBe(CounterLimit.Unit);
  expect(compute(consumer)).toBe(2);
});

it.each(["no", "a"])(
  "a watcher's own version wraps with %s context: it has no observers to expire",
  (which) => {
    const context = which === "a" ? SEALED : undefined;
    const source = signal(0);
    let runs = 0;
    // Every run commits another cleanup, which is a change of the watcher's value.
    const watcher = effect((c: object | undefined) => {
      read(source);
      expect(c === context).toBe(true);
      runs++;
      return () => {};
    }, context);
    const node = watcher as unknown as Node;
    node.ver = CounterLimit.Mask;
    set(source, 1);
    expect(node.ver).toBe(0);
    set(source, 2);
    expect(runs).toBe(3);
    dispose(watcher);
  },
);
