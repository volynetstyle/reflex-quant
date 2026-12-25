// Pins for causal evidence: the edge whose mark alone made a node STALE.
// The kernel uses it as a certificate that narrows the ordered interval a
// validation checks: after a settled source the walk goes to the cause, and
// ends once that is settled too. So a pin needs a settled source ("pad")
// before or after the cause. An independent earlier obligation invalidates
// the certificate. Each pin fixes
// behaviour main had before the certificate existed. A push-side use
// (retract, confirm) must keep them too. Rule: evidence may withdraw a
// conservative question; it may not outlive its own lifetime as an
// obligation. Mutants: research/mutants.mjs (retract-foreign-cause,
// retract-same-cause-moved, confirm-as-dirty, busy-write-keeps-cause,
// second-cause-keeps-certificate, exit-ignores-mark, exit-keeps-old-cause,
// interrupted-mark-keeps-cause, settled-cause-unversioned, unlink-keeps-cause).
import { expect, it } from "vitest";
import { compute, computed, read, set, signal } from "../../src/index";

it("a mark made during a validation is not discharged by a source that validation proves unchanged (P5, D6)", () => {
  const x = signal(0);
  const y = signal(0);
  const q = computed(() => read(y));
  // p's run writes y (q's source) and returns its old value: a cutoff.
  const p = computed(() => {
    if (read(x) === 1) set(y, 1);
    return 0;
  });
  const n = computed(() => compute(q) * 10 + compute(p));
  expect(compute(n)).toBe(0);
  set(x, 1);
  // The walk of n checks q (equal), then runs p: q marks n during the walk.
  expect(compute(n)).toBe(0);
  // n's STALE now belongs to q: p's proof does not cover it.
  expect(compute(n)).toBe(10);
  // q was pulled, so a later write reaches n again.
  set(y, 2);
  expect(compute(n)).toBe(20);
});

it("a source marked while the cause resolves does not become the walk's next cause (D6)", () => {
  const s = signal(0);
  const y = signal(0);
  const q = computed(() => read(y));
  // The cause: its run writes y, which marks n through q, and keeps its value.
  const p = computed(() => {
    if (read(s) === 1) set(y, 1);
    return 0;
  });
  const pad = signal(0);
  const last = signal(0);
  const n = computed(() => compute(q) * 10 + compute(p) + read(pad) + read(last));
  expect(compute(n)).toBe(0);
  set(s, 1);
  // The walk has passed q. Past pad it asks for the cause again: that is q's
  // edge now, and following it would go back in read order.
  expect(compute(n)).toBe(0);
  expect(compute(n)).toBe(10);
});

it("an in-pass obligation survives a source that resolves unchanged (P5)", () => {
  const s = signal(3);
  const c0 = computed(() => read(s) % 3);
  // c1 reads s, then writes it: its own observation is now out of date (P5).
  // The write also marks c1 through c0, which reaches it first.
  const c1 = computed(() => {
    const value = compute(c0) + read(s);
    set(s, value % 3);
    return value % 2;
  });
  expect(compute(c0)).toBe(0);
  expect(compute(c1)).toBe(1);
  // c0 runs again and keeps its value; c1 still owes a run for s.
  expect(compute(c0)).toBe(0);
  expect(compute(c1)).toBe(0);
});

it("an earlier source that now throws interrupts validation after a later one changed (D1)", () => {
  const s0 = signal(0);
  const s1 = signal(0);
  const a = computed(() => {
    if (read(s0) === 1) throw new Error("a");
    return read(s0);
  });
  const b = computed(() => read(s1));
  const n = computed(() => {
    let head: unknown;
    try {
      head = compute(a);
    } catch {
      head = "caught";
    }
    return `${head}:${compute(b)}`;
  });
  const sibling = computed(() => compute(b));
  expect(compute(n)).toBe("0:0");
  expect(compute(sibling)).toBe(0);
  // b resolves changed through the sibling while n's only cause is b.
  set(s1, 1);
  expect(compute(sibling)).toBe(1);
  // a now throws. D1 validates n in read order: a first, so validation
  // fails; n does not run and catch a's error.
  set(s0, 1);
  expect(() => compute(n)).toThrow("a");
  set(s0, 0);
  expect(compute(n)).toBe("0:1");
});

it("a cause proved unchanged since its last change does not clear an observation from before that change (P1)", () => {
  const s = signal(0);
  const b = computed(() => Math.min(read(s), 1));
  // A second source: a node with one dependency records no cause (T1).
  const pad = signal(0);
  const n = computed(() => compute(b) + read(pad));
  const sibling = computed(() => compute(b));
  expect(compute(n)).toBe(0);
  expect(compute(sibling)).toBe(0);
  // b changes, resolved through the sibling; n has not observed it.
  set(s, 1);
  expect(compute(sibling)).toBe(1);
  // b is marked again through the same edge and keeps its new value: it is
  // unchanged since then, not since n's observation.
  set(s, 2);
  expect(compute(sibling)).toBe(1);
  expect(compute(n)).toBe(1);
});

it("a write during the resolution of a cause outlives the cause's proof (P5, run path)", () => {
  const s = signal(0);
  const x = signal(0);
  // b's run writes x, a later source of n, and keeps its value: a cutoff.
  const b = computed(() => {
    if (read(s) > 0) set(x, read(s));
    return 0;
  });
  const pad = signal(0);
  const n = computed(() => compute(b) + read(pad) + read(x));
  expect(compute(n)).toBe(0);
  set(s, 1);
  // n's cause is b. b runs during n's validation, proves unchanged, and has
  // marked n through x: the proof no longer covers n's other sources.
  expect(compute(n)).toBe(1);
});

it("a write during the resolution of a cause outlives the cause's proof (P5, climb path)", () => {
  const s = signal(0);
  const x = signal(0);
  const a = computed(() => {
    if (read(s) > 0) set(x, read(s));
    return 0;
  });
  // b is validated, not run: its proof reaches n by the climb.
  const b = computed(() => compute(a));
  const pad = signal(0);
  const n = computed(() => compute(b) + read(pad) + read(x));
  expect(compute(n)).toBe(0);
  set(s, 1);
  expect(compute(n)).toBe(1);
});

it("a mark after an interrupted validation does not cover what that one still owes (D8)", () => {
  const s = signal(0);
  const t = signal(0);
  const pad = signal(0);
  const x = computed(() => read(t) & 0);
  const y = computed(() => {
    if (read(s) === 1) throw new Error("y");
    return read(s);
  });
  const n = computed(() => {
    const head = compute(x) + read(pad);
    let tail: unknown;
    try {
      tail = compute(y);
    } catch {
      tail = "caught";
    }
    return `${head}:${tail}`;
  });
  expect(compute(n)).toBe("0:0");
  // n's cause is y, whose run throws: the validation is interrupted.
  set(s, 1);
  expect(() => compute(n)).toThrow("y");
  // n is marked again through x, which keeps its value. y is still owed.
  set(t, 1);
  expect(() => compute(n)).toThrow("y");
  set(s, 2);
  expect(compute(n)).toBe("0:2");
});

it("an in-pass obligation on a source read before the cause survives (P5)", () => {
  const pad = signal(0);
  const s = signal(0);
  // b subscribes to s first, so a write to s marks n through b first.
  const b = computed(() => {
    read(s);
    return 1;
  });
  // n reads s, then b, then writes s: its own observation of s is out of
  // date, and s comes before b, the cause the mark through b names.
  const n = computed(() => {
    const value = read(pad) + read(s) + compute(b);
    set(s, value % 2);
    return value;
  });
  expect(compute(b)).toBe(1);
  expect(compute(n)).toBe(1);
  expect(compute(b)).toBe(1);
  expect(compute(n)).toBe(2);
});

it("a cause left from an interrupted validation does not certify a later one (D8)", () => {
  const pad = signal(0);
  const t = signal(0);
  const s = signal(0);
  const x = computed(() => read(t));
  const y = computed(() => {
    if (read(s) === 1) throw new Error("y");
    return 0;
  });
  const n = computed(() => read(pad) + compute(x) * 10 + compute(y));
  expect(compute(n)).toBe(0);
  // n's cause is y, whose run throws: the validation is interrupted.
  set(s, 1);
  expect(() => compute(n)).toThrow("y");
  // x changes, then y recovers unchanged: y's proof does not cover x.
  set(t, 1);
  set(s, 2);
  expect(compute(n)).toBe(10);
});

it("a second cause leaves no single cause to validate from (D1)", () => {
  const pad = signal(0);
  const s = signal(0);
  const t = signal(0);
  const q = computed(() => read(t));
  const p = computed(() => read(s) & 0);
  const n = computed(() => read(pad) + compute(q) + compute(p));
  expect(compute(n)).toBe(0);
  // p marks n first and cuts off; q, read before it, has changed.
  set(s, 1);
  set(t, 1);
  expect(compute(n)).toBe(1);
});

it("a cause another demand resolved as changed still makes its node run (P1)", () => {
  const pad = signal(0);
  const s = signal(0);
  const tail = signal(0);
  const a = computed(() => read(s));
  // Subscribed after n, so the mark reaches n first.
  const n = computed(() => read(pad) + compute(a) + read(tail));
  const sibling = computed(() => compute(a));
  expect(compute(n)).toBe(0);
  expect(compute(sibling)).toBe(0);
  // n's cause is a's edge. The sibling's demand runs a, which changes: a is
  // settled again, but at a version n has not observed.
  set(s, 1);
  expect(compute(sibling)).toBe(1);
  expect(compute(n)).toBe(1);
});

// An edge unlinked from its node's dependencies takes its cause along
// (graph.ts, unlinkSub). Otherwise the cause keeps its authority and the next
// validation pulls a source the node no longer reads (T1, D1). Mutant:
// unlink-keeps-cause.

it("a cause its own run cuts does not certify a later validation (T1, D1)", () => {
  const s = signal(0);
  const p = signal(1);
  const q = signal(2);
  let uRuns = 0;
  const u = computed(() => {
    uRuns++;
    if (read(s) === 9) throw new Error("u");
    return 0;
  });
  let narrow = false;
  const v = computed(() => {
    if (!narrow) return read(p) + compute(u) + read(q);
    // Marks v through u's edge while v runs (three sources: a cause), then
    // leaves that edge unread, so the commit cuts it.
    set(s, 1);
    return read(p) + read(q);
  });
  expect(compute(v)).toBe(3);
  narrow = true;
  set(p, 10);
  expect(compute(v)).toBe(12);
  // v is STALE from its own run; u is no source of v any more.
  set(s, 9);
  const runs = uRuns;
  expect(compute(v)).toBe(12);
  expect(uRuns).toBe(runs);
});

it("a cause a run cut is not left for a later single-dependency mark (T1, D1)", () => {
  const s = signal(0);
  const t = signal(0);
  const c = signal(0);
  const a = computed(() => (read(s) > 1 ? 1 : 0));
  let bRuns = 0;
  const b = computed(() => {
    bRuns++;
    if (read(t) === 9) throw new Error("b");
    return read(t) > 1 ? 1 : 0;
  });
  let mode = 0;
  let armed = false;
  const n = computed(() => {
    if (mode === 0) return compute(a) + compute(b);
    if (mode === 1) return compute(a);
    if (armed) {
      armed = false;
      // A first mark through n's only edge: one dependency, no cause stored.
      set(s, 0);
    }
    return read(c) + compute(a);
  });
  expect(compute(n)).toBe(0);
  // Two dependencies: b's edge becomes n's cause.
  set(t, 5);
  mode = 1;
  // n runs and cuts b's edge.
  expect(compute(n)).toBe(0);
  mode = 2;
  armed = true;
  set(s, 5);
  expect(compute(n)).toBe(0);
  // n is STALE from its own run; b is no source of n any more.
  set(t, 9);
  const runs = bRuns;
  expect(compute(n)).toBe(0);
  expect(bRuns).toBe(runs);
});
