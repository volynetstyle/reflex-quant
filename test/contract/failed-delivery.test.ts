// Contract layer (test/README.md): P4 at the delivery after a failed one.
//
// A KNOWN DEFECT of the kernel, kept as it is on purpose (research/LOG.md,
// "P4 after a failed run"): when a cleanup makes a committed computed pending,
// the body then fails, and the next wake is a written signal, the watcher runs
// without asking that computed first. The two histories below state what the
// contract demands. They are expected to fail here, and `it.fails` turns red
// once they pass: then drop it. QUANT_REQUIRE_P4=1 demands them from another
// source tree (QUANT_SRC).
import { describe, expect, it } from "vitest";
import { batch, computed, effect, read, set, signal, type Signal } from "../../src/index";

const required = process.env.QUANT_REQUIRE_P4 === "1";
const demanded = required ? it : it.fails;

interface Program {
  a: Signal<number>;
  y: Signal<number>;
  log: string[];
}

/**
 * An effect that reads `a` and then the computed `c`, which throws while
 * `y` is 1. Its first cleanup may write `y`; its body may fail before `c`.
 */
function program(cleanupWrites: boolean, bodyFailsFirst: boolean): Program {
  const log: string[] = [];
  const a = signal(0);
  const y = signal(0);
  const c = computed(() => {
    log.push("c");
    if (read(y) === 1) throw new Error("c");
    return 0;
  });

  effect(() => {
    const v = read(a);
    log.push(`body ${v}`);
    if (bodyFailsFirst && v === 1) throw new Error("body");
    read(c);
    return () => {
      if (cleanupWrites && v === 0) set(y, 1);
    };
  });
  return { a, y, log };
}

/** What one operation runs, and what it throws. */
function step(log: string[], operation: () => void): string[] {
  log.length = 0;
  try {
    operation();
  } catch (error) {
    log.push(`throws ${(error as Error).message}`);
  }
  return [...log];
}

/** The committed source is asked first, and its error ends the delivery. */
const CONTRACT = ["c", "throws c"];
/** What the kernel does: the body starts, and only its own read asks `c`. */
const DEFECT = ["body 2", "c", "throws c"];

const histories: [name: string, bodyFailsFirst: boolean, second: string[]][] = [
  ["the body failed before it read the pending computed", true, ["body 1", "throws body"]],
  ["the body read the pending computed and got its error", false, ["body 1", "c", "throws c"]],
];

describe("P4 at the delivery after a failed run", () => {
  describe.each(histories)("%s", (_name, bodyFailsFirst, second) => {
    const next = () => {
      const { a, log } = program(true, bodyFailsFirst);

      expect(step(log, () => set(a, 1))).toEqual(second);
      return step(log, () => set(a, 2));
    };

    demanded("the whole committed set is validated before the body runs (P4)", () => {
      expect(next()).toEqual(CONTRACT);
    });

    // `it.fails` accepts any failure: this says that it is the known one.
    it("runs in one of the two known ways", () => {
      expect([CONTRACT, DEFECT]).toContainEqual(next());
    });
  });

  it("holds when the computed is made pending together with the wake", () => {
    const { a, y, log } = program(false, true);

    expect(step(log, () => set(a, 1))).toEqual(["body 1", "throws body"]);
    expect(
      step(log, () =>
        batch(() => {
          set(y, 1);
          set(a, 2);
        }),
      ),
    ).toEqual(CONTRACT);
  });
});
