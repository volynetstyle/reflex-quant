// Adversarial layer (test/README.md): generated programs against a runtime
// that is only the contract (test/support/read-order.ts). Both the answers and
// the order in which bodies start are compared. The programs do what the
// language of `differential` cannot: a body may catch a failed read, write a
// signal and dispose a computed, itself included. That is where a validation
// out of read order shows (D1).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as quant from "../../src/index";
import { readOrder, type Api } from "../support/read-order";

interface Program {
  signals: number;
  computeds: {
    deps: number[];
    /** Catches the errors of its reads. */
    catches: boolean;
    /** Throws on some values of its first source. */
    fails: boolean;
    /** Reads the rest only when its first source is even. */
    guarded: boolean;
    cut: number;
    /** Writes a signal: before it may fail, or at its end. */
    write: { at: number; early: boolean } | null;
    /** Disposes a computed. */
    drop: number | null;
  }[];
  steps: { write: boolean; at: number; to: number }[];
}

const nat = fc.nat({ max: 99 });
const program = (acts: boolean): fc.Arbitrary<Program> =>
  fc.record({
    signals: fc.integer({ min: 1, max: 4 }),
    computeds: fc.array(
      fc.record({
        deps: fc.array(nat, { minLength: 1, maxLength: 3 }),
        catches: fc.boolean(),
        fails: fc.nat({ max: 2 }).map((x) => x === 0),
        guarded: fc.nat({ max: 2 }).map((x) => x === 0),
        cut: fc.integer({ min: 1, max: 3 }),
        write: acts ? fc.option(fc.record({ at: nat, early: fc.boolean() }), { freq: 1 }) : fc.constant(null),
        drop: acts ? fc.option(nat, { freq: 1 }) : fc.constant(null),
      }),
      { minLength: 2, maxLength: 7 },
    ),
    steps: fc.array(fc.record({ write: fc.boolean(), at: nat, to: fc.nat({ max: 5 }) }), { minLength: 3, maxLength: 12 }),
  });

/** Every body that starts and every answer, in order. */
function play<S extends N, N>(api: Api<S, N>, { signals, computeds, steps }: Program): string[] {
  const log: string[] = [];
  const inputs = Array.from({ length: signals }, (_, i) => api.signal(i));
  const nodes: N[] = [...inputs];
  const own: N[] = [];
  computeds.forEach(({ deps, catches, fails, guarded, cut, write, drop }, i) => {
    const from = deps.map((d) => nodes[d % nodes.length]!);
    const get = (n: N): number => {
      if (!catches) return api.read(n);
      try {
        return api.read(n);
      } catch {
        return -7;
      }
    };
    const node = api.computed(() => {
      log.push(`run c${i}`);
      let sum = get(from[0]!);
      const act = () => {
        const size = Math.abs(sum);
        if (write !== null && size % 3 === 1) api.set(inputs[write.at % signals]!, (size + 1) % 6);
        if (drop !== null && size % 5 === 2) api.dispose(own[drop % own.length]!);
      };
      if (write?.early === true) act();
      if (fails && Math.abs(sum) % 4 === 3) throw new Error(`c${i} fails`);
      if (!guarded || sum % 2 === 0) for (const n of from.slice(1)) sum = sum * 2 + get(n);
      if (write?.early !== true) act();
      return Math.floor(sum / cut);
    });
    own.push(node);
    nodes.push(node);
  });
  const ask = (n: N) => {
    try {
      log.push(`= ${api.peek(n)}`);
    } catch (error) {
      log.push(`throws ${(error as Error).message}`);
    }
  };
  for (const { write, at, to } of steps)
    if (write) api.set(inputs[at % signals]!, to);
    else ask(own[at % own.length]!);
  // Twice: the second round finds what the first left owed.
  for (const n of [...own, ...own]) ask(n);
  return log;
}

describe("generated programs answer and run as the contract alone does (D1)", () => {
  it.each([
    ["bodies that read, fail and catch", false],
    ["bodies that also write and dispose", true],
  ])("%s", (_, acts) => {
    fc.assert(
      fc.property(program(acts), (p) => {
        expect(play(quant as Api<quant.Signal<number>, quant.Readable<number>>, p)).toEqual(play(readOrder(), p));
      }),
      { numRuns: 6000, seed: 20261226 },
    );
  });
});
