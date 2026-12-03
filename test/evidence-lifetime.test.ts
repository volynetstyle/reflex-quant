// Pins for push-side evidence (research: causal STALE). Each fixes behaviour
// the current kernel already has. A mechanism that clears STALE (retract) or
// adds an obligation (confirm) from what a resolution learned must keep it.
// Rule: evidence may withdraw a conservative question; it may not outlive
// its own lifetime as an obligation. Mutants: research/mutants.mjs
// (retract-foreign-cause, retract-drops-inpass-debt, confirm-as-dirty).
import { expect, it } from "vitest";
import { compute, computed, read, set, signal } from "../src/index";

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
  const n = computed(() => compute(b));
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
