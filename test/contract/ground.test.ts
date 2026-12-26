// Contract layer (test/README.md): D7, what a failed delivery rests on. Each
// history fails one delivery and then writes a source: the watcher is
// delivered again if and only if the ground of the failure has changed.
import { describe, expect, it } from "vitest";
import { batch, compute, computed, dispose, effect, read, set, signal } from "../../src/index";

const boom = new Error("boom");

/** Runs `operation`; does it report the failure? */
function fails(operation: () => void): boolean {
  try {
    operation();
    return false;
  } catch (error) {
    if (error !== boom) throw error;
    return true;
  }
}

describe("D7: the validation failed", () => {
  function watcher() {
    const y = signal(0);
    const z = signal(0);
    const bad = computed(() => {
      if (read(y) === 1) throw boom;
      return read(y);
    });
    const other = computed(() => read(z));
    let runs = 0;
    const stop = effect(() => {
      compute(bad);
      compute(other);
      runs++;
    });
    expect(fails(() => set(y, 1))).toBe(true);
    return { y, z, bad, stop, runs: () => runs };
  }

  it("news of the source that threw delivers the watcher again", () => {
    const w = watcher();
    set(w.y, 2);
    expect(w.runs()).toBe(2);
    dispose(w.stop);
  });

  it("news of a source that had no part in the failure does not, and is asked about later", () => {
    const w = watcher();
    expect(fails(() => set(w.z, 1))).toBe(false);
    expect(w.runs()).toBe(1);
    set(w.y, 0);
    // y is back at 0, but z has changed meanwhile.
    expect(w.runs()).toBe(2);
    dispose(w.stop);
  });

  it("the disposal of the failed computed is news: its last value answers again (W3)", () => {
    const w = watcher();
    // z has changed, and that alone delivers nothing.
    set(w.z, 1);
    expect(w.runs()).toBe(1);
    dispose(w.bad);
    expect(w.runs()).toBe(2);
    dispose(w.stop);
  });
});

describe("D7: the run failed after it had asked for a source", () => {
  it("rests on what it had read", () => {
    const [a, b] = [signal(0), signal(0)];
    let runs = 0;
    const stop = effect(() => {
      runs++;
      if (read(a) === 1) throw boom;
      read(b);
    });
    expect(fails(() => set(a, 1))).toBe(true);
    set(b, 1);
    expect(runs).toBe(2);
    set(a, 2);
    expect(runs).toBe(3);
    dispose(stop);
  });

  it("rests on a read that threw, though it is no observation (F2)", () => {
    const [a, y] = [signal(0), signal(1)];
    const bad = computed(() => {
      if (read(y) === 1) throw boom;
      return read(y);
    });
    let runs = 0;
    const stop = effect(() => {
      runs++;
      if (read(a) === 1) compute(bad);
    });
    expect(fails(() => set(a, 1))).toBe(true);
    set(y, 2);
    expect(runs).toBe(3);
    dispose(stop);
  });

  it("also one whose error it has caught, when a run inside has caught another one", () => {
    const [a, x, y] = [signal(0), signal(1), signal(1)];
    const bad = [x, y].map((s) =>
      computed(() => {
        if (read(s) === 1) throw boom;
        return read(s);
      }),
    );
    // This one goes well.
    const inside = computed(() => fails(() => compute(bad[1]!)));
    let runs = 0;
    const stop = effect(() => {
      runs++;
      if (read(a) !== 1) return;
      fails(() => compute(bad[0]!));
      compute(inside);
      throw boom;
    });
    expect(fails(() => set(a, 1))).toBe(true);
    expect(fails(() => set(x, 2))).toBe(true);
    expect(runs).toBe(3);
    dispose(stop);
  });

  it("news of what it had read, before the failure ended, delivers it again in the same drain", () => {
    const a = signal(0);
    let runs = 0;
    const stop = effect(() => {
      runs++;
      if (read(a) !== 1) return;
      set(a, 2);
      throw boom;
    });
    expect(fails(() => set(a, 1))).toBe(true);
    expect(runs).toBe(3);
    dispose(stop);
  });

  it("does not rest on what only the attempt before had read", () => {
    const [a, b] = [signal(0), signal(0)];
    let runs = 0;
    const stop = effect(() => {
      runs++;
      const v = read(a);
      if (v === 2) throw boom;
      read(b);
      if (v === 1) throw boom;
    });
    expect(fails(() => set(a, 1))).toBe(true);
    expect(fails(() => set(a, 2))).toBe(true);
    expect(fails(() => set(b, 1))).toBe(false);
    expect(runs).toBe(3);
    dispose(stop);
  });

  it("nor when this attempt has passed that source by twice", () => {
    const a = signal(0);
    const [b, c, d, e, f] = [1, 2, 3, 4, 5].map((i) => signal(i));
    let runs = 0;
    const stop = effect(() => {
      runs++;
      const v = read(a);
      if (v !== 2) read(b!);
      read(c!);
      read(d!);
      if (v !== 0) throw boom;
      read(e!);
      read(f!);
    });
    expect(fails(() => set(a, 1))).toBe(true);
    expect(fails(() => set(a, 2))).toBe(true);
    expect(fails(() => set(b!, 9))).toBe(false);
    expect(runs).toBe(3);
    dispose(stop);
  });

  it("a source only the failed run has read wakes the watcher and is not demanded (F3, L3)", () => {
    const [a, y] = [signal(0), signal(0)];
    const log: string[] = [];
    const extra = computed(() => {
      log.push("extra");
      return read(y);
    });
    const stop = effect(() => {
      const v = read(a);
      log.push(`run ${v}`);
      if (v === 1 && log.length < 4) {
        compute(extra);
        throw boom;
      }
    });
    expect(fails(() => set(a, 1))).toBe(true);
    expect(log).toEqual(["run 0", "run 1", "extra"]);
    log.push("write");
    set(y, 1);
    expect(log.slice(4)).toEqual(["run 1"]);
    dispose(stop);
  });
});

describe("D7: the run failed before it asked for any source", () => {
  /** A watcher of `source`, whose runs fail at once while `armed`. `cleanup` runs once, before the first failure. */
  function watcher(source: () => unknown, cleanup?: () => void) {
    const kick = signal(0);
    const state = { armed: false, runs: 0 };
    const stop = effect(() => {
      state.runs++;
      if (state.armed) throw boom;
      source();
      read(kick);
      return cleanup;
    });
    state.armed = true;
    expect(fails(() => set(kick, 1))).toBe(true);
    expect(state.runs).toBe(2);
    state.armed = false;
    return { kick, state, stop };
  }

  it("rests on the sources of the last run that went well: the one that woke it", () => {
    const w = watcher(() => 0);
    set(w.kick, 2);
    expect(w.state.runs).toBe(3);
    dispose(w.stop);
  });

  it("and any other of them", () => {
    const a = signal(0);
    const c = computed(() => read(a));
    const w = watcher(() => compute(c));
    set(a, 1);
    expect(w.state.runs).toBe(3);
    dispose(w.stop);
  });

  it("also one that has had news since: a computed over a written signal", () => {
    const a = signal(0);
    const c = computed(() => read(a));
    const w = watcher(() => compute(c), () => set(a, read(a) + 1));
    set(a, 7);
    expect(w.state.runs).toBe(3);
    dispose(w.stop);
  });

  it("also one that has had news since: a computed over another one", () => {
    const a = signal(0);
    const inner = computed(() => read(a));
    const c = computed(() => compute(inner));
    const w = watcher(() => compute(c), () => set(a, read(a) + 1));
    set(a, 7);
    expect(w.state.runs).toBe(3);
    dispose(w.stop);
  });

  it("and that one still answers with its news (P1)", () => {
    const a = signal(0);
    const inner = computed(() => read(a));
    const c = computed(() => compute(inner));
    const w = watcher(() => compute(c), () => set(a, read(a) + 1));
    expect(compute(c)).toBe(1);
    dispose(w.stop);
  });

  it("news from before the end of the failure is no reason to try again", () => {
    const a = signal(0);
    let runs = 0;
    let armed = false;
    const stop = effect(() => {
      if (++runs > 10) return;
      if (armed) {
        set(a, runs);
        throw boom;
      }
      read(a);
    });
    armed = true;
    expect(fails(() => set(a, 100))).toBe(true);
    expect(runs).toBe(2);
    dispose(stop);
  });

  it("a computed too: with many sources, the one whose change started the run", () => {
    const heads = [signal(0), signal(0)];
    const changed = heads.map((s) => computed(() => read(s)));
    const rest = Array.from({ length: 64 }, (_, i) => signal(i));
    let armed = false;
    const wide = computed(() => {
      if (armed) throw boom;
      let sum = 0;
      for (const c of changed) sum += compute(c);
      for (const s of rest) sum += read(s);
      return sum;
    });
    let runs = 0;
    const stop = effect(() => {
      compute(wide);
      runs++;
    });
    armed = true;
    expect(
      fails(() =>
        batch(() => {
          for (const s of heads) set(s, 1);
        }),
      ),
    ).toBe(true);
    armed = false;
    set(heads[0]!, 2);
    expect(runs).toBe(2);
    dispose(stop);
  });

  it("a computed too: over one that has changed and has had news again, from its own run", () => {
    const a = signal(0);
    const inner = computed(() => {
      const v = read(a);
      if (v === 1) set(a, 2);
      return v;
    });
    let armed = false;
    const outer = computed(() => {
      if (armed) throw boom;
      return compute(inner);
    });
    let runs = 0;
    const stop = effect(() => {
      compute(outer);
      runs++;
    });
    armed = true;
    expect(fails(() => set(a, 1))).toBe(true);
    armed = false;
    set(a, 3);
    expect(runs).toBe(2);
    dispose(stop);
  });
});
