// Arity transitions against the causal certificate. `mark` keeps no cause
// for a node with one dependency (T1), on the argument that such a node's
// inward witness can only be null or the marking edge: an unlinked edge
// clears it, and edges a run adds later are new. These programs change
// in-degree between 1, 2 and many while marks, failures and interrupted
// validations are outstanding, and compare with the contract spec.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { Flag } from "../src/graph";
import type { Node } from "../src/graph";
import { createNode, idle, read, write } from "../src/kernel";
import { checkGraph } from "./support/graph";
import { arityProgramArbitrary } from "./support/generator";
import { brief, quantNodes, runThreeWay } from "./support/machines";

const signal = (value: number) => createNode(null, value, 0);
const computed = (fn: () => unknown) => createNode(fn, undefined, Flag.Dirty);
const cut = (s: Node) => computed(() => ((read(s) as number) > 1 ? 1 : 0));

describe("arity transitions", () => {
  it("generated 1 → 2 → wide → 1 programs equal the contract spec", () => {
    fc.assert(
      fc.property(arityProgramArbitrary, (operations) => {
        const r = runThreeWay({ id: "arity", operations }, (_op, i) => {
          checkGraph(quantNodes, `arity@${i}`);
          expect(idle()).toBe(true);
        });
        expect(r.quantVsContract, `quant ${brief(r.quant).join(" | ")}\ncontract ${brief(r.contract).join(" | ")}`).toBe(-1);
      }),
      { numRuns: Number(process.env.QUANT_ARITY_RUNS ?? 1500), seed: Number(process.env.QUANT_SEED ?? 7) },
    );
  });

  // The pins below switch arity with plain variables, so the switch itself
  // adds no source: n has exactly the dependencies named.
  it("a mark while a run has read its one source, then the run widens", () => {
    const s = signal(0);
    const a = cut(s);
    const b = signal(0);
    const c = signal(0);
    let widen = false;
    let armed = false;
    const n = computed(() => {
      const v = read(a) as number;
      if (!widen) return v;
      if (armed) {
        armed = false;
        // a changes after n read it, while n has one edge: no cause.
        write(s, 0);
      }
      return v + (read(b) as number) + (read(c) as number);
    });
    expect(read(n)).toBe(0);
    widen = armed = true;
    write(s, 5);
    // That run read a = 1 and returns it; n is STALE through a, and the run
    // added b and c. The next demand must see a = 0.
    expect(read(n)).toBe(1);
    expect(read(n)).toBe(0);
    write(c, 2);
    expect(read(n)).toBe(2);
    expect(idle()).toBe(true);
    checkGraph([n]);
  });

  it("a cause survives narrowing to one edge only as that edge", () => {
    const s = signal(0);
    const a = cut(s);
    const t = signal(0);
    const b = cut(t);
    let narrow = false;
    const n = computed(() => {
      const v = read(a) as number;
      return narrow ? v : v + (read(b) as number);
    });
    expect(read(n)).toBe(0);
    write(t, 5); // cause: b's edge
    expect(read(n)).toBe(1);
    narrow = true;
    write(s, 5); // cause: a's edge; the run cuts b's
    expect(read(n)).toBe(1);
    write(s, 0); // one edge: no cause kept
    expect(read(n)).toBe(0);
    narrow = false;
    write(s, 5); // one edge at the mark, two after the run
    expect(read(n)).toBe(2);
    write(t, 0); // cause: b's new edge
    expect(read(n)).toBe(1);
    write(s, 0);
    write(t, 5); // two causes
    expect(read(n)).toBe(1);
    expect(idle()).toBe(true);
    checkGraph([n]);
  });

  it("a failed widening run leaves no cause on its tentative edges", () => {
    const s = signal(0);
    const a = cut(s);
    const x = signal(0);
    const b = cut(x);
    let fail = false;
    const n = computed(() => {
      const v = read(a) as number;
      if (fail) {
        read(b);
        throw new Error("widening");
      }
      return v;
    });
    expect(read(n)).toBe(0);
    fail = true;
    write(s, 5);
    expect(() => read(n)).toThrow("widening");
    // A mark through the failed run's tentative edge, then recovery.
    write(x, 5);
    fail = false;
    expect(read(n)).toBe(1);
    write(s, 0);
    expect(read(n)).toBe(0);
    expect(idle()).toBe(true);
    checkGraph([n]);
  });

  it("a cause from a wider wave does not certify a node with two dependencies", () => {
    // n's cause is a's edge, from a wave at d = 3. n narrows to [a, b],
    // keeping a's edge, and b changes. A first mark at d = 2 keeps no cause,
    // and must not leave a's: the walk would end at a, settled, without b.
    const s = signal(0);
    const a = cut(s);
    const t = signal(0);
    const b = cut(t);
    const c = signal(0);
    let narrow = false;
    const n = computed(() => {
      const v = (read(a) as number) + (read(b) as number);
      return narrow ? v : v + (read(c) as number);
    });
    expect(read(n)).toBe(0);
    narrow = true;
    write(s, 5); // cause: a's edge at d = 3; the run cuts c's
    expect(read(n)).toBe(1);
    write(t, 5); // b changes; n has two dependencies
    expect(read(n)).toBe(2);
    expect(idle()).toBe(true);
    checkGraph([n]);
  });

  it("a wave through the same edge after narrowing to two dependencies", () => {
    // n's cause is a's edge from a wave at d = 3; n narrows to [a, b] and the
    // next wave comes through a again. witness === e looks like a valid
    // cause, and here it is one (a is the only cause), so this pin holds with
    // or without UNCERTIFIED on the d = 2 mark: it fixes values and the
    // cutoff, not the representation.
    const s = signal(0);
    const a = cut(s);
    const t = signal(0);
    const b = cut(t);
    const c = signal(0);
    let narrow = false;
    let runs = 0;
    const n = computed(() => {
      runs++;
      const v = (read(a) as number) + (read(b) as number);
      return narrow ? v : v + (read(c) as number);
    });
    expect(read(n)).toBe(0);
    narrow = true;
    write(s, 5); // cause: a's edge at d = 3; the run cuts c's
    expect(read(n)).toBe(1);
    write(s, 0); // through a again, at d = 2: a changes
    expect(read(n)).toBe(0);
    write(s, 3);
    expect(read(n)).toBe(1);
    const before = runs;
    write(s, 4); // through a again: a cuts off, n does not run
    expect(read(n)).toBe(1);
    expect(runs).toBe(before);
    write(t, 5); // and b is still seen
    expect(read(n)).toBe(2);
    expect(idle()).toBe(true);
    checkGraph([n]);
  });
});
