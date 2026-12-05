// One exact-edge register per node (Node.witness): an indexing
// reader's slot (outward edge) and a causal certificate (inward edge) share
// Node.witness. The slot is tracking state; the cause is an optimization. So
// every write of a cause must leave a slot in place, and a slot may displace
// a cause for good. Each pin builds the overlap inside an indexed run.
// Mutants: cause-displaces-slot, start-takes-slot, claim-keeps-cause. A
// second cause and a busy write set UNCERTIFIED and do not touch the field;
// their pins stay as the gate for any change that would. A node with one
// dependency records no cause (T1), nor one with two (T1c), so the pins
// give their nodes three.
import { expect, it } from "vitest";
import { Flag } from "../src/graph";
import type { Node } from "../src/graph";
import { createNode, idle, read, write } from "../src/kernel";
import { checkGraph, indexAfter } from "./support/graph";

const signal = (value: number) => createNode(null, value, 0);
const computed = (fn: () => unknown) => createNode(fn, undefined, Flag.Dirty);
const pads = (n: number) => Array.from({ length: n }, (_, i) => signal(i));

it("a first mark during an indexed run leaves the reader's slot in place", () => {
  const s = signal(0);
  const p = computed(() => read(s));
  // More sources: a node with fewer than three records no cause (T1, T1c).
  const q = signal(0);
  const r = signal(0);
  const m = computed(() => (read(p) as number) + (read(q) as number) + (read(r) as number) + 1);
  const others = pads(8);
  let armed = false;
  const c: Node = computed(() => {
    let sum = read(m) as number;
    for (const o of others) sum += read(o) as number;
    indexAfter(c, others[others.length - 1]!);
    if (armed) {
      armed = false;
      // Marks m (first cause, through p) while m holds c's slot.
      write(s, 1);
      sum += read(m) as number;
    }
    return sum;
  });
  expect(read(c)).toBe(29);
  armed = true;
  write(others[0]!, 10);
  expect(read(c)).toBe(41);
  expect(idle()).toBe(true);
  checkGraph([c]);
});

it("a second mark during an indexed run leaves the reader's slot in place", () => {
  const s1 = signal(0);
  const s2 = signal(0);
  const p1 = computed(() => read(s1));
  const p2 = computed(() => read(s2));
  const m = computed(() => (read(p1) as number) + (read(p2) as number) + 1);
  const others = pads(8);
  let armed = false;
  const c: Node = computed(() => {
    let sum = read(m) as number;
    for (const o of others) sum += read(o) as number;
    indexAfter(c, others[others.length - 1]!);
    if (armed) {
      armed = false;
      write(s1, 1);
      // A second cause of m, through p2, while m holds c's slot.
      write(s2, 1);
      sum += read(m) as number;
    }
    return sum;
  });
  expect(read(c)).toBe(29);
  armed = true;
  write(others[0]!, 10);
  expect(read(c)).toBe(42);
  expect(idle()).toBe(true);
  checkGraph([c]);
});

it("a direct write to a running source keeps its reader's slot (P5)", () => {
  const s = signal(0);
  let armed = false;
  const m = computed(() => {
    const v = read(s) as number;
    if (armed) {
      armed = false;
      // m runs inside c's indexed run and writes its own source.
      write(s, v + 1);
    }
    return v;
  });
  const others = pads(8);
  let again = false;
  const c: Node = computed(() => {
    let sum = read(m) as number;
    for (const o of others) sum += read(o) as number;
    indexAfter(c, others[others.length - 1]!);
    if (again) {
      again = false;
      write(s, 5);
      armed = true;
      sum += read(m) as number;
    }
    return sum;
  });
  expect(read(c)).toBe(28);
  again = true;
  write(others[0]!, 10);
  expect(read(c)).toBe(43);
  expect(idle()).toBe(true);
  checkGraph([c]);
});

it("a source holding its reader's slot is validated from its first dependency", () => {
  const s = signal(0);
  const p = computed(() => read(s));
  const pad = signal(0);
  const tail = signal(0);
  // A settled source first: after it m's validation looks for its cause.
  // A third source: a node with two records no cause (T1c).
  const m = computed(() => (read(pad) as number) + (read(p) as number) + (read(tail) as number) + 1);
  const others = pads(8);
  let armed = false;
  const c: Node = computed(() => {
    let sum = 0;
    for (const o of others) sum += read(o) as number;
    sum += read(m) as number;
    // m's edge is c's last: a walk that took it for m's own would end there.
    indexAfter(c, m);
    if (armed) {
      armed = false;
      write(s, 1);
      sum += 100 * (read(m) as number);
    }
    return sum;
  });
  expect(read(c)).toBe(29);
  armed = true;
  write(others[0]!, 10);
  expect(read(c)).toBe(239);
  expect(idle()).toBe(true);
  checkGraph([c]);
});

it("an indexed run drops a cause it displaces instead of giving it back", () => {
  const s = signal(0);
  const p = computed(() => read(s));
  // More sources: a node with fewer than three records no cause (T1, T1c).
  const q = signal(0);
  const r = signal(0);
  const m = computed(() => (read(p) as number) + (read(q) as number) + (read(r) as number) + 1);
  const t = signal(0);
  const others = pads(8);
  const c: Node = computed(() => {
    let sum = (read(t) as number) + (read(m) as number);
    for (const o of others) sum += read(o) as number;
    indexAfter(c, others[others.length - 1]!);
    return sum;
  });
  expect(read(c)).toBe(29);
  // m keeps a cause (p's edge) from this mark after its validation.
  write(s, 1);
  expect(read(c)).toBe(30);
  // c runs and indexes while m's witness is that cause.
  write(t, 1);
  expect(read(c)).toBe(31);
  expect(idle()).toBe(true);
  checkGraph([c, p]);
});
