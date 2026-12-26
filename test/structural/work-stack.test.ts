// Representation tests: exercise indexed runs directly so scan heuristics
// cannot make a supposed slot-restoration witness skip the index entirely.
import { describe, expect, it } from "vitest";
import { Flag } from "../../src/graph";
import type { Node } from "../../src/graph";
import {
  dispose,
  idle,
  index,
  createNode,
  onWake,
  read,
  stackLength,
  write,
} from "../../src/kernel";
import { checkGraph, deps, indexAfter, slotOf } from "../support/graph";

const signal = (value: number) => createNode(null, value, 0);
const computed = (fn: () => unknown) => createNode(fn, undefined, Flag.Dirty);

describe("displaced slot cells", () => {
  it("uses one stack slot per displaced edge, and one for every indexed run, at three increasing widths", () => {
    for (const width of [300, 400, 500]) {
      const sources = Array.from({ length: width }, (_, i) => signal(i));
      let child: Node | null = null;
      for (let level = 0; level < 3; level++) {
        const below = child;
        const c: Node = computed(() => {
          let sum = 0;
          for (const s of sources) sum += read(s) as number;
          index(c, null);
          if (below !== null) sum += read(below) as number;
          else expect(stackLength()).toBe(2 * width + 3);
          return sum;
        });
        child = c;
      }
      expect(read(child!)).toBe((3 * width * (width - 1)) / 2);
      expect(idle()).toBe(true);
      checkGraph([child!]);
    }
  });

  for (const validation of [false, true]) {
    it.each([
      "success",
      "throw",
      "caught",
      "dispose-self",
      "dispose-self-throw",
      "dispose-outer",
      "dispose-outer-throw",
    ])(
      `restores the enclosing cells on %s${validation ? " above suspended validation frames" : ""}`,
      (outcome) => {
        const tick = signal(0);
        const sources = Array.from({ length: 24 }, (_, i) => signal(i + 1));
        const shared = [tick, ...sources];
        const readers: Node[] = [];
        let armed = false;
        let restored = 0;
        let caught = 0;

        for (let level = 0; level < 4; level++) {
          const below = readers[level - 1];
          const c: Node = computed(() => {
            const t = read(tick) as number;
            let sum = 0;
            for (const s of t & 1 ? [...sources].reverse() : sources)
              sum += read(s) as number;
            indexAfter(c, sources[t & 1 ? 0 : sources.length - 1]!);
            const cells = shared.map((s) => slotOf(s));
            expect(
              cells.every(
                (e, i) => e !== null && e.from === shared[i] && e.to === c,
              ),
            ).toBe(true);

            if (below !== undefined) {
              try {
                sum += read(below) as number;
              } catch (error) {
                if (outcome !== "caught" || level !== 1) throw error;
                caught++;
              } finally {
                expect(shared.every((s, i) => slotOf(s) === cells[i])).toBe(
                  true,
                );
                restored++;
              }
            } else if (armed) {
              if (outcome.startsWith("dispose-self")) dispose(c);
              if (outcome.startsWith("dispose-outer")) dispose(readers[3]!);
              if (
                outcome === "throw" ||
                outcome === "caught" ||
                outcome.endsWith("-throw")
              )
                throw new Error("slot failure");
            }
            return sum + (read(sources[0]!) as number);
          });
          readers.push(c);
        }

        const outer = readers[3]!;
        let demand = outer;
        if (validation) {
          for (let i = 0; i < 20; i++) {
            const below = demand;
            demand = computed(() => read(below));
          }
        }
        expect(read(demand)).toBe(1204);
        armed = true;
        restored = 0;
        write(tick, 1);
        if (outcome === "throw" || outcome.endsWith("-throw"))
          expect(() => read(demand)).toThrow("slot failure");
        else read(demand);
        expect(restored).toBe(3);
        expect(caught).toBe(outcome === "caught" ? 1 : 0);
        expect(idle()).toBe(true);
        checkGraph([demand, ...readers]);

        if (outcome.startsWith("dispose")) {
          const disposed = outcome.startsWith("dispose-self")
            ? readers[0]!
            : outer;
          expect(disposed.fn).toBeNull();
          expect(deps(disposed).length).toBe(0);
        } else {
          armed = false;
          write(tick, 2);
          expect(read(demand)).toBe(1204);
          checkGraph([demand, ...readers]);
          expect(idle()).toBe(true);
        }
      },
    );
  }

  it.each(["success", "throw", "dispose"])(
    "a validation that goes through the sources of an indexed run gives their slots back on %s",
    (outcome) => {
      const gate = signal(0);
      const tick = signal(0);
      let armed = false;
      const below = Array.from({ length: 24 }, (_, i) =>
        computed(() => {
          read(tick);
          if (armed && i === 5) {
            if (outcome === "throw") throw new Error("below");
            if (outcome === "dispose") dispose(middle);
          }
          return i;
        }),
      );
      const low = below.map((s) => computed(() => read(s)));
      const middle: Node = computed(() =>
        low.reduce((sum, s) => sum + (read(s) as number), 0),
      );
      const high = computed(() => read(middle));
      const shared = [...low, middle];
      const attempt = (s: Node) => {
        try {
          return read(s) as number;
        } catch (error) {
          expect((error as Error).message).toBe("below");
          return 0;
        }
      };
      let passed = 0;
      // The edges of its last run are in the slots, and the way of `high` leads down through two of these sources at a time.
      const reader: Node = computed(() => {
        const had = new Set(deps(reader));
        read(gate);
        indexAfter(reader, gate);
        const cells = shared.map((s) => slotOf(s));
        expect(cells.every((e, i) => (e !== null) === had.has(shared[i]!))).toBe(true);
        if (passed === 1) expect(had.size).toBe(shared.length + 2);
        let sum = attempt(high);
        expect(shared.every((s, i) => slotOf(s) === cells[i])).toBe(true);
        passed++;
        for (const s of shared) sum += attempt(s);
        return sum;
      });
      const all = 3 * ((24 * 23) / 2);

      expect(read(reader)).toBe(all);
      armed = true;
      write(gate, 1);
      write(tick, 1);
      expect(read(reader)).toBe(outcome === "throw" ? all / 3 - 5 : all);
      expect(passed).toBe(2);
      expect(idle()).toBe(true);
      checkGraph([reader, high, middle, ...low]);

      armed = false;
      write(gate, 2);
      write(tick, 2);
      expect(read(reader)).toBe(all);
      expect(passed).toBe(3);
      expect(idle()).toBe(true);
      checkGraph([reader, high, middle, ...low]);
    },
  );

  it("keeps pending mark siblings below a nested indexed run", () => {
    const tick = signal(0);
    const sources = Array.from({ length: 24 }, (_, i) => signal(i));
    const inner: Node = computed(() => {
      read(tick);
      for (const s of sources) read(s);
      index(inner, null);
      return read(sources[0]!);
    });
    const outer: Node = computed(() => {
      read(tick);
      for (const s of sources) read(s);
      indexAfter(outer, sources[sources.length - 1]!);
      const cells = sources.map((s) => slotOf(s));
      read(inner);
      expect(sources.every((s, i) => slotOf(s) === cells[i])).toBe(true);
      return read(sources[0]!);
    });
    read(outer);
    write(tick, 1);

    const trigger = signal(0);
    const trunk = computed(() => read(trigger));
    const branch = computed(() => read(trunk));
    const sibling = computed(() => read(trunk));
    const watcher = createNode(
      () => read(branch),
      undefined,
      Flag.Dirty | Flag.Watch,
    );
    read(watcher);
    read(sibling);
    let wakes = 0;
    onWake(() => {
      wakes++;
      expect(read(outer)).toBe(0);
    });
    try {
      write(trigger, 1);
    } finally {
      onWake(() => {});
    }
    expect(wakes).toBe(1);
    expect((sibling.flags & Flag.Stale) !== 0).toBe(true);
    expect(read(sibling)).toBe(1);
    expect(read(watcher)).toBe(1);
    expect(idle()).toBe(true);
    checkGraph([outer, watcher, sibling]);
  });
});
