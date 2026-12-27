// Reactive kernel: tracking, propagation, validation and execution.
// Detached edges must not retain pointers into live lists.
// See research/LOG.md for representation rationale.

import {
  Edge,
  Flag,
  CounterLimit,
  Limit,
  Seen,
  cutDeps,
  moveDep,
  skipDep,
  unlinkSub,
} from "./graph";
import type { Flags, Node, WorkStack } from "./graph";
import { stats } from "./instrumentation";

export { createNode } from "./graph";
export { stats } from "./instrumentation";

const compare = Object.is;

/** The running consumer, or null outside a tracking pass. */
let active: Node | null = null;
/**
 * The first unread edge of the running pass, where a read in order finds its
 * own; saved with `active` on nesting. What the pass has read stands before
 * it, so an edge that is made or moved up leaves it where it is.
 */
let cursor: Edge | null = null;
/**
 * One LIFO work stack shared by all walks: sibling edges to resume (mark),
 * edges to climb back through (pull), slot cells an indexed run displaced, and
 * below those the tentative edges a run after a failure started with (`hold`).
 * Every walk pops back to its own base before returning. Once the stack is
 * empty, an oversized buffer is cut back (`trim`).
 */
const stack: WorkStack = new Array(256).fill(null);
/** First free index of `stack`. */
let top = 0;
/** Longest the work stack has been when `trim` cut it (research). */
let peak = 0;
let wake: (w: Node) => void = () => {};

/**
 * The host deduplicates notifications for watchers a write or mark reaches.
 * A push can stop at an already stale computed before reaching a watcher
 * whose previous check failed (D7).
 *
 * Precondition (ARCHITECTURE.md, host policy): `fn` runs inside `write` and
 * `mark`, mid-propagation. It must run no user code and call no kernel
 * operation synchronously; it may only record the watcher.
 */
export function onWake(fn: (w: Node) => void): void {
  wake = fn;
}

/**
 * No tracked consumer, and nothing on the work stack: not even above its top,
 * where a slot that still named an edge would retain its graph (tests;
 * `untracked` suspends the cursor).
 */
export function idle(): boolean {
  return active === null && top === 0 && stack.every((slot) => slot === null);
}

/**
 * Deepest work-stack top reached so far (research). Walks null the slots
 * they pop and only `trim` shrinks the array, so the high-water mark is its
 * length or the longest length `trim` cut.
 */
export function stackHighWater(): number {
  return stack.length > peak ? stack.length : peak;
}

/** Slots the work stack holds now (tests). */
export function stackLength(): number {
  return stack.length;
}

/**
 * When empty, cut a stack that a deep walk grew past TRIM back to KEEP slots,
 * so one deep walk does not hold its depth in memory for good. Setting the
 * length right-trims V8's backing store in place: no allocation, and the
 * array stays packed.
 *
 * Only walks that push check at their exits: mark, verify (also on failure),
 * unindex, and the end of a run that held edges. An empty stack has no entries
 * to preserve even if a user callback or a graph cursor is suspended in local
 * variables. `active` is a tracking context, not a call-depth counter
 * (untracked clears it).
 * The length test comes first: a small buffer pays no load of `top`.
 */
function trim(): void {
  if (stack.length > Limit.Trim && top === 0) {
    if (__STATS__ && stack.length > peak) peak = stack.length;

    stack.length = Limit.Keep;
  }
}

// ------------------------------------------------------------------- write

/**
 * Store a changed value; true if a subscriber was reached. A source without
 * subscribers keeps its version: only an edge holds an observation, and an
 * edge attached later records the version current then. Skipping the bump
 * also keeps the version out of a loop-carried read-modify-write.
 */
export function write(s: Node, value: unknown): boolean {
  const old = s.value;

  // `compare` (P1), spelled out here: V8 compiles Object.is on untyped
  // values to a SameValue builtin call, while this site's `===` keeps the
  // feedback of what is written. Equal operands differ only as +0 and -0,
  // unequal ones are the same only as two NaNs. The commit in `exec` keeps
  // Object.is: it sees `undefined` first and watchers' cleanups, and the
  // spelled form measured slower there.
  if (
    old === value
      ? value !== 0 || 1 / (old as number) === 1 / (value as number)
      : old !== old && value !== value
  )
    return false;

  s.value = value;

  let e = s.firstSub;

  if (e === null) return false;
  bump(s);

  for (; e !== null; e = e.nextSub) {
    const n = e.to;
    const f = n.flags;

    if (__STATS__) stats.marks++;

    if ((f & Flag.Watch) !== 0) {
      // Running: it may not have read `s` yet, so versions decide. The host
      // deduplicates, so it is always told, as in `mark`.
      n.flags =
        f | ((f & Flag.Busy) === 0 ? Flag.Dirty | Flag.Woken : Flag.Stale);
      wake(n);
    } else {
      // The only cause: every source read before `s` is settled, so the walk
      // could only find `s` changed, and is skipped (O2). Beside a marked
      // source or behind an interrupted validation the read order decides
      // (D1). While n runs, it may not have read `s` yet: versions decide,
      // and the write is an obligation of its own (P5) that no marked cause
      // covers. A run already due stays due.
      n.flags =
        (f & (Flag.Pending | Flag.Busy)) === 0
          ? f | Flag.Written
          : (f & Flag.Dirty) === 0
            ? f | Flag.Unproved
            : f | Flag.Stale;

      if ((f & Flag.Stale) === 0) {
        const subs = n.firstSub;

        if (subs !== null) mark(subs);
      }
    }
  }
  return true;
}

/**
 * A committed change: the next producer version. Versions wrap, so at zero
 * every observation that could alias a later version expires (RQ5): EXPIRED
 * equals no version. Tracking markers (UNREAD, SKIPPED) are negative and
 * stay. O(out-degree) once per 2^29 changes.
 */
function bump(n: Node): void {
  const version = (n.ver + CounterLimit.Unit) & CounterLimit.Mask;

  if (version === 0) expire(n);
  n.ver = version;
}

/** The wrap's scan, kept out of `bump` so that `bump` stays inlinable. */
function expire(n: Node): void {
  for (let e = n.firstSub; e !== null; e = e.nextSub)
    if (e.ver >= 0) e.ver = Seen.Expired | (e.ver & Seen.New);
}

/** Mark everything below the subscriber list `first` STALE, depth first. */
function mark(first: Edge): void {
  const base = top;
  let e: Edge | null = first;

  for (;;) {
    while (e !== null) {
      const n: Node = e.to;
      const f = n.flags;

      if (__STATS__) stats.marks++;
      // A watcher has no subscribers; the host deduplicates, so it is always told.
      if ((f & Flag.Watch) !== 0) {
        n.flags = f | Flag.Stale;
        wake(n);
      } else if ((f & Flag.Stale) === 0) {
        n.flags = (f & ~Flag.Uncertified) | Flag.Stale;

        // Its cause. An interrupted validation has none (D8), and a slot (an
        // indexing reader's edge) keeps its place. A node with one dependency
        // never consults a cause (`advance` runs only with sources after a
        // settled one), so the cause is not even looked at. Sound: `e` is in
        // its dependency list, so a cause left from earlier is `e` itself (an
        // unlinked edge leaves `witness`), and dependencies added later by a
        // run in progress find it null or `e`.
        if (e.nextDep !== null || e.prevDep !== null) {
          const w: Edge | null = n.witness;

          if (
            w !== e &&
            (f & Flag.Unverified) === 0 &&
            (w === null || w.to === n)
          )
            n.witness = e;
        }

        const subs: Edge | null = n.firstSub;

        if (subs !== null) {
          const next = e.nextSub;

          if (next !== null) stack[top++] = next;

          e = subs;
          continue;
        }
      } else {
        const due = f & Flag.ByWrite;

        if (due === 0) {
          // A second cause: the first no longer certifies (see `advance`).
          if (n.witness !== e) n.flags = f | Flag.Uncertified;
        } else if (due === Flag.ByWrite) {
          // The write is no longer the only cause: this source may come
          // before it, so the walk decides (D1).
          n.flags = f & ~Flag.Dirty;
        }
      }
      e = e.nextSub;
    }

    if (top === base) {
      trim();
      return;
    }

    e = stack[--top] as Edge;
    stack[top] = null;
  }
}

// -------------------------------------------------------------------- read

/**
 * Bring `n` up to date if it is a stale computed, then track it. Each
 * outcome returns on its own and loads the value last: tracking runs no user
 * code, and V8 then keeps no value in a stack slot across `miss`.
 */
export function read(n: Node): unknown {
  if ((n.flags & Flag.Pull) !== 0) pull(n);

  const c = active;

  if (c === null) return n.value;

  if (__STATS__) stats.reads++;

  const next = cursor;

  if (next !== null) {
    // The same node as `n`, and V8 knows its shape from the field.
    const s = next.from;

    if (s === n) {
      if (__STATS__) stats.hits++;

      next.ver = s.ver;
      cursor = next.nextDep;

      return s.value;
    }
  }
  const last = next !== null ? next.prevDep : c.lastDep;

  if (last !== null) {
    // The source read last: a repeat keeps its first observation (P5);
    // anything else is resolved by `miss`.
    if (last.from === n) {
      if (__STATS__) stats.repeats++;

      return n.value;
    }
    miss(c, n, last, next);
  } else if (next !== null) miss(c, n, last, next);
  // No relation yet: the first read of a first run links at once.
  else attach(c, n, null, null);

  return n.value;
}

/**
 * `read` for a node that needs no pull: a signal (`readSignal`). The same
 * tracking body as `read`, kept as its own copy so that `read` stays the
 * single function of 1.x and a signal read carries no call to `pull`: when
 * a caller inlines one entry for both kinds, feedback warmed by computed
 * reads makes that call keep the caller's loop values in stack slots
 * (track.duplicate-64). Change both copies together.
 */
export function track(n: Node): unknown {
  const c = active;

  if (c === null) return n.value;

  if (__STATS__) stats.reads++;

  const next = cursor;

  if (next !== null) {
    // The same node as `n`, and V8 knows its shape from the field.
    const s = next.from;

    if (s === n) {
      if (__STATS__) stats.hits++;

      next.ver = s.ver;
      cursor = next.nextDep;

      return s.value;
    }
  }
  const last = next !== null ? next.prevDep : c.lastDep;

  if (last !== null) {
    // The source read last: a repeat keeps its first observation (P5);
    // anything else is resolved by `miss`.
    if (last.from === n) {
      if (__STATS__) stats.repeats++;

      return n.value;
    }
    miss(c, n, last, next);
  } else if (next !== null) miss(c, n, last, next);
  // No relation yet: the first read of a first run links at once.
  else attach(c, n, null, null);

  return n.value;
}

/** `read` without its tracking half: bring `n` up to date, record no relation. */
export function peek(n: Node): unknown {
  if ((n.flags & Flag.Pull) !== 0) pull(n);

  return n.value;
}

/**
 * Pull a computed up to date. Existential, in read order: sources are
 * checked first to last and the first changed one makes the node run. A
 * STALE or UNVERIFIED source is descended into (the stack keeps the edge to
 * climb back through). A DIRTY source runs.
 * A development build diagnoses a demand on a node whose run or validation
 * is on the stack (BUSY or CHECKING): C1 is a precondition, so its committed
 * value never answers such a demand there.
 */
function pull(root: Node): void {
  const f = root.flags;

  if (__DEV__ && (f & Flag.Active) !== 0) throw new Error("Cycle detected");

  if ((f & Flag.Dirty) !== 0) return exec(root);

  verify(root, f);
}

/**
 * The walk of `pull` for a pending validation, kept apart so `pull` stays
 * small. Disposing a node during the walk clears its pending flags (W3).
 *
 * Development builds diagnose C1: a node on the walk is CHECKING until it is
 * clean or runs, and a source on the stack (BUSY or CHECKING) is a cycle
 * even when no push marked it again, since its version is not yet a fact.
 * The store that consumes the validation flags sets CHECKING. `exec` clears
 * CHECKING as it sets BUSY. Production builds omit this active marker.
 *
 * A run of settled sources is crossed by `advance`, which a causal certificate
 * reduces to one edge: it narrows the ordered interval D1 has to check.
 */
function verify(root: Node, f: Flags): void {
  root.flags = __DEV__
    ? (f & ~Flag.Validate) | Flag.Checking
    : f & ~Flag.Validate;
  const base = top;
  let n = root;
  let e = root.firstDep;

  try {
    for (;;) {
      settled: {
        while (e !== null) {
          const s: Node = e.from;
          const sf = s.flags;

          if (__STATS__) stats.checks++;

          // A settled, unchanged source: only here, with more sources after
          // it, can a certificate save work. Every other path is the plain
          // ordered walk.
          if ((sf & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0) {
            if (s.ver === (e.ver & Seen.Version)) {
              e = e.nextDep;

              if (e !== null) e = advance(n, e);
              continue;
            }
          } else {
            if (__DEV__ && (sf & Flag.Active) !== 0)
              throw new Error("Cycle detected");

            if ((sf & Flag.Dirty) === 0) {
              s.flags = __DEV__
                ? (sf & ~Flag.Validate) | Flag.Checking
                : sf & ~Flag.Validate;
              stack[top++] = e;
              n = s;
              e = s.firstDep;
              continue;
            }
            exec(s);

            if (s.ver === (e.ver & Seen.Version)) {
              e = e.nextDep;
              continue;
            }
          }
          if (n.fn !== null) exec(n);
          break settled;
        }
        // Every source unchanged: clean, and no longer on the walk.
        if (__DEV__) n.flags &= ~Flag.Checking;
      }

      // Climb; a parent whose child changed runs as well.
      for (;;) {
        if (top === base) {
          trim();

          return;
        }

        const up = stack[--top] as Edge;
        stack[top] = null;
        n = up.to;

        if (up.from.ver === (up.ver & Seen.Version)) {
          e = up.nextDep;
          break;
        }

        if (n.fn !== null) exec(n);
      }
    }
  } catch (error) {
    for (;;) {
      if (n.fn !== null) reopen(n);
      if (top === base) break;
      n = (stack[--top] as Edge).to;
      stack[top] = null;
    }
    trim();
    throw error;
  }
}

/**
 * An interrupted validation of `n` (D8): reopen its path to a later push,
 * with no cause to start from. The run a failed execution owes stays owed
 * (F4). A direct write during the validation owes none yet: the source that
 * failed may come first in read order, so the next walk decides (D1).
 */
function reopen(n: Node): void {
  const w = n.witness;

  if (w !== null && w.to === n) n.witness = null;

  const flags = n.flags & ~(Flag.Validate | Flag.Checking);
  n.flags =
    (flags & Flag.ByWrite) === Flag.Dirty
      ? flags
      : (flags & ~Flag.Dirty) | Flag.Unverified;
}

/**
 * Validate a watcher's committed frontier before any lifecycle step (P4).
 * A fresh STALE mark restarts the pass. Return the final flags or zero if
 * the watcher was disposed. Tentative edges from failed runs only wake.
 */
export function check(w: Node, flags: Flags): Flags {
  for (;;) {
    let e = w.firstDep;

    // A watcher without an execution obligation has only committed edges.
    if ((flags & Flag.Dirty) === 0) {
      while (e !== null) {
        const s = e.from;

        if (__STATS__) stats.checks++;

        // Separate back edges for a settled and a pulled source (see verify).
        if ((s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0) {
          if (s.ver === (e.ver & Seen.Version)) {
            e = e.nextDep;
            continue;
          }
        } else {
          pull(s);

          if (s.ver === (e.ver & Seen.Version)) {
            e = e.nextDep;
            continue;
          }
        }
        w.flags |= Flag.Dirty;
        e = e.nextDep;
        break;
      }
    }

    while (e !== null) {
      if (__STATS__) stats.checks++;

      const s = e.from;

      if (
        (s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0 ||
        e.ver <= Seen.Tentative
      ) {
        e = e.nextDep;
        continue;
      }
      pull(s);
      e = e.nextDep;
    }

    if (w.fn === null) return 0;
    flags = w.flags;

    if ((flags & Flag.Stale) === 0) return flags;
    w.flags = flags & ~Flag.Stale;
  }
}

export function untracked<T>(fn: () => T): T {
  const prev = active;
  active = null;

  try {
    return fn();
  } finally {
    active = prev;
  }
}

/**
 * `untracked(() => fn(arg))` without the closure: `update` would otherwise
 * allocate a function and its context on every call (optimization; see
 * research/LOG.md, "Interpreter levers").
 */
export function untrackedCall<A, T>(fn: (arg: A) => T, arg: A): T {
  const prev = active;
  active = null;

  try {
    return fn(arg);
  } finally {
    active = prev;
  }
}

// --------------------------------------------------------------------- run

/** Run `n.fn` as a tracking pass; commit value and edges on success. */
export function exec(n: Node): void {
  const prev = active;
  const prevCursor = cursor;
  const base = top;
  const due = n.flags;

  if (__STATS__) stats.runs++;

  if ((due & Flag.Bare) !== 0) hold(n);
  // Cleared before the run: a push during it marks the node again. In a
  // development build a computed's validation ends here, BUSY taking over
  // from CHECKING; on a watcher the bit is WOKEN, which this run discharges.
  // Also consume a watcher's pre-run WOKEN in production. A cleanup write
  // preceded this attempt; retaining its wake would hot-retry a failed body.
  // Writes during the body set a fresh wake and still survive (W2/F4).
  n.flags = (due & ~Flag.PendingMarked) | Flag.Busy;
  active = n;
  cursor = n.firstDep;
  let value: unknown;

  try {
    value = n.fn!(n.value);
  } catch (error) {
    const next = cursor as Edge | null;
    active = prev;
    cursor = prevCursor;
    // The activation has ended: BUSY goes and the owed run is stored here,
    // so the flags are true before `fail` cleans up (truthful state).
    n.flags =
      (n.flags & ~Flag.Busy) | (n.fn !== null ? Flag.Dirty | Flag.Fell : 0);
    fail(n, base, next !== null ? next.prevDep : n.lastDep);
    throw error;
  }
  const next = cursor as Edge | null;
  active = prev;
  cursor = prevCursor;
  const f = n.flags;
  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Bare | Flag.Held);

  if ((f & Flag.After) !== 0) {
    if ((f & Flag.Indexed) !== 0) unindex(n, base);

    if ((f & (Flag.Bare | Flag.Held)) !== 0) release(base);

    if (n.fn === null) return disposed(n, value);
  }
  // Commit only after a successful run. Dropping the unread suffix removes
  // sources that this pass no longer depends on.
  if (next !== null) cutDeps(n, next.prevDep);

  if (compare(value, n.value) === false) {
    n.value = value;
    bump(n);
  }
}

/**
 * Where the validation of `n` goes on at `e`, after a settled, unchanged
 * source: at its cause, or nowhere once that is settled and unchanged too,
 * because the certificate covers every other source. Certificate: one edge
 * made `n` STALE, and nothing marked `n` since this walk took it up (P5).
 * Without one, at the next source that is pending or changed. This loop runs
 * no user code.
 */
function advance(n: Node, e: Edge): Edge | null {
  const w = n.witness;

  if (
    w !== null &&
    w.to === n &&
    (n.flags & (Flag.Pending | Flag.Uncertified)) === 0
  ) {
    if (!settled(w)) return w;
    if (__STATS__) stats.checks++;

    return null;
  }
  let next: Edge | null = e;

  while (next !== null && settled(next)) {
    if (__STATS__) stats.checks++;

    next = next.nextDep;
  }
  return next;
}

/** The edge's source is up to date, at the version the edge observed. */
function settled(e: Edge): boolean {
  const s = e.from;

  return (
    (s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0 &&
    s.ver === (e.ver & Seen.Version)
  );
}

/**
 * The end of a successful run that disposed its node (W3). The relations are
 * detached, not committed. A computed's value still commits; a watcher's
 * returned cleanup is dropped, as disposal already consumed the last one.
 * Kept out of `exec` so that the live path keeps its shape.
 */
function disposed(n: Node, value: unknown): void {
  detach(n);

  if ((n.flags & Flag.Watch) !== 0) return;

  if (compare(value, n.value) === false) {
    n.value = value;
    bump(n);
  }
}

/**
 * The edges only failed runs have read are tentative: they wake their node
 * (F3), but no validation covers them, and a failure that has not read one
 * drops it. At rest `ver` says so (TENTATIVE), but a read stores its version
 * over whatever the edge says. So the next run holds them on the work stack.
 *
 * It starts with rows: the first and the last edge of each group of
 * neighbours. While reads come in the order of the list, the list stays as it
 * is, and the ends say which edges lie between them. The walk stops at the last
 * tentative edge, and the last failed run has read everything up to there, so
 * it costs no more than that run has read.
 */
function hold(n: Node): void {
  let open = false;

  for (let e = n.firstDep; e !== null; e = e.nextDep) {
    if (__STATS__) stats.pruned++;

    if (e.ver > Seen.Tentative) {
      if (open) stack[top++] = e.prevDep;
      open = false;
      continue;
    }
    if (!open) stack[top++] = e;
    open = true;

    if (e.ver === Seen.LastTentative) {
      stack[top++] = e;
      return;
    }
  }
}

/**
 * The rows of a run whose list is about to change, or that has failed; `next`
 * is its first unread edge. An edge the run has read keeps what `ver` says until
 * the run ends, so NEW can say it there. One it has not read still has its tag,
 * and a later read or a marker may write over it: those are held one by one.
 */
function scatter(n: Node, next: Edge | null): void {
  const end = stack[top - 1] as Edge;
  n.flags = (n.flags & ~Flag.Bare) | Flag.Held;

  // Below the rows lie edges of other readers (see `unindex`).
  while (top > 0 && (stack[top - 1] as Edge).to === n) {
    const last = stack[--top] as Edge;
    stack[top] = null;
    let e: Edge | null = stack[--top] as Edge;
    stack[top] = null;

    while (e !== null && e.ver >= Seen.Expired) {
      if (__STATS__) stats.pruned++;
      e.ver |= Seen.New;
      e = e === last ? null : e.nextDep;
    }
  }

  if (end.ver >= Seen.Expired) return;

  for (let e = next; e !== null; e = e === end ? null : e.nextDep) {
    if (__STATS__) stats.pruned++;

    if (e.ver <= Seen.Tentative) stack[top++] = e;
  }
}

/** The run succeeded or its node is gone: nothing it held is tentative. */
function release(base: number): void {
  while (top > base) stack[--top] = null;
  trim();
}

/**
 * A failed run's cleanup, after `exec` ended the activation and owed a run:
 * keep committed edges and this run's reads as the wake set, drop the edges
 * only earlier failed runs have read. It looks at the edges they left and at
 * what this run has read, never at the rest of the list.
 */
function fail(n: Node, base: number, last: Edge | null): void {
  // Owed by the failure (F1), whatever was written during the run. On a
  // watcher the bit is AUTO.
  if ((n.flags & Flag.Watch) === 0) n.flags &= ~Flag.Uncertified;

  if ((n.flags & Flag.Indexed) !== 0) unindex(n, base);

  if (n.fn === null) {
    release(base);
    return detach(n);
  }

  if ((n.flags & Flag.Bare) !== 0)
    scatter(n, last !== null ? last.nextDep : n.firstDep);

  while (top > base) {
    const e = stack[--top] as Edge;
    stack[top] = null;

    if (__STATS__) stats.pruned++;

    // Not read in this run: its tag still stands, or another marker does. One
    // it has read is still an edge that only failed runs have made and read.
    if (e.ver < Seen.Expired) drop(n, e);
    else e.ver |= Seen.New;
  }
  trim();

  let end: Edge | null = null;

  // Forwards, as the reads went: an edge's version and its successor lie
  // together, its predecessor does not.
  for (
    let e = last !== null ? n.firstDep : null;
    e !== null;
    e = e === last ? null : e.nextDep
  ) {
    if (__STATS__) stats.pruned++;

    if ((e.ver & Seen.New) === 0) continue;
    e.ver = Seen.Tentative;
    end = e;
  }
  n.flags &= ~(Flag.Bare | Flag.Held);

  if (end !== null) {
    end.ver = Seen.LastTentative;
    n.flags |= Flag.Bare;
  }
}

/** Take one edge out of its reader's list and out of its source's. */
function drop(n: Node, e: Edge): void {
  const before = e.prevDep;
  const after = e.nextDep;

  if (before !== null) before.nextDep = after;
  else n.firstDep = after;

  if (after !== null) after.prevDep = before;
  else n.lastDep = before;

  unlinkSub(e);
  e.prevDep = null;
  e.nextDep = null;
}

/** Detach `n` from its sources for good; inside its own run, at its end. */
export function dispose(n: Node): void {
  if (n.fn === null) return;

  n.fn = null;

  if ((n.flags & Flag.Busy) === 0) detach(n);
  else n.flags |= Flag.Gone;
}

/**
 * Disposal's teardown. A watcher's also clears each removed edge's
 * `nextDep`, so a `check` walking the list ends after the pull that disposed
 * it and starts no further pulls for its delivery (W3). A computed keeps the
 * chain: the walk belongs to the demand in progress, which goes on (W3).
 */
function detach(n: Node): void {
  if ((n.flags & Flag.Watch) === 0) cutDeps(n, null);
  else {
    let e = n.firstDep;

    n.firstDep = n.lastDep = null;

    while (e !== null) {
      const next: Edge | null = e.nextDep;

      unlinkSub(e);
      e.prevDep = e.nextDep = null;
      e = next;
    }
  }
  n.flags &= ~(Flag.PendingMarked | Flag.Fell | Flag.After);
}

// ---------------------------------------------------------------- tracking

/** Put every edge of `c` into its source's slot; mark the unread ones. */
export function index(c: Node, next: Edge | null): void {
  if (__STATS__) stats.indexes++;

  c.flags |= Flag.Indexed;
  let unread = false;

  for (let e = c.firstDep; e !== null; e = e.nextDep) {
    if (__STATS__) stats.indexed++;

    if (e === next) unread = true;

    if (unread) e.ver = Seen.Unread;

    claim(e.from, e);
  }
}

/**
 * Point the source's slot at `e`, keeping a displaced cell to give back.
 * A cell's immutable `from` is its source, so the cell alone is enough.
 */
export function claim(s: Node, e: Edge): void {
  const cell = s.witness;

  // A displaced slot is given back; a displaced cause is dropped.
  if (cell !== null && cell.from === s) stack[top++] = cell;

  s.witness = e;
}

/**
 * Clear the run's slots, give back the cells it displaced. A cell belongs to
 * another reader; an edge of `n` itself is one the run holds (`hold`), and
 * those lie below the cells.
 */
function unindex(n: Node, base: number): void {
  n.flags &= ~Flag.Indexed;

  for (let e = n.firstDep; e !== null; e = e.nextDep) e.from.witness = null;

  while (top > base) {
    const cell = stack[top - 1] as Edge;

    if (cell.to === n) break;
    stack[--top] = null;
    cell.from.witness = cell;
  }
  trim();
}

/** Attach a new observation after a successful peek. */
function attach(c: Node, s: Node, last: Edge | null, next: Edge | null): void {
  if (__STATS__) stats.links++;

  const first = s.firstSub;
  const tail = first !== null ? first.prevSub : null;
  const e = new Edge(s, s.ver | Seen.New, next, c, last, tail);

  if (last !== null) last.nextDep = e;
  else c.firstDep = e;

  if (next !== null) next.prevDep = e;
  else c.lastDep = e;

  if (first !== null) {
    tail!.nextSub = e;
    first.prevSub = e;
  } else {
    s.firstSub = e;
    e.prevSub = e;
  }

  // If the source is still STALE after peek, its push preceded this edge.
  // Pass that pending validation to the new subscriber (P5).
  if ((s.flags & Flag.Stale) !== 0) mark(e);
}

// Exact dependency tracking: resolve a read outside the stable cursor path.
// Proofs come cheapest first: in `read`, the edge under the cursor, the one
// before it (a repeat) and an empty list (the first relation); then a
// source nobody reads or whose at most two subscribers are other readers,
// bounded scans of this reader's list, and the source's first subscribers.
// Only a source with more subscribers than the budget needs the slot index.
// Slot walks and edge creation remain in the kernel because they mutate its
// shared stack.

/**
 * A read that is neither the next edge in read order, nor the last one read,
 * nor the first relation of an empty list. Every answer is exact. A repeated
 * read keeps the version of the pass's first observation (P5): a change
 * between the two reads stays visible to the next validation.
 */
function miss(c: Node, s: Node, last: Edge | null, next: Edge | null): void {
  const f = c.flags;

  if ((f & (Flag.Indexed | Flag.Bare)) !== 0) {
    // An indexed pass owns the slots of what it has read. Nested passes restore
    // them.
    if ((f & Flag.Indexed) !== 0) return slot(c, s, last, next);
    // Rows of tentative edges end with the order of the list.
    scatter(c, next);
  }

  const first = s.firstSub;

  // Absent, whatever the unread suffix mode: a source nobody reads, or one
  // whose first and last subscribers, all it has, are other readers.
  if (first === null || alien(first, c)) return attach(c, s, last, next);

  // Marking, moves and links preserve a continuous UNREAD suffix.
  if (next !== null && next.ver === Seen.Unread)
    return settle(c, s, last, next, pair(first, c));

  if (next !== null) {
    let e = next.nextDep;

    // One past `next`: the commonest skip (a swap, a rotation, a deletion).
    if (e !== null && e.from === s) {
      if (__STATS__) stats.scans++;

      return skip(c, s, last, next, e);
    }
    // The end of the list holds the edges reads skipped twice (`skip`), the
    // latest last: read after all, or a source moved to the front. A match
    // is the pair's only edge.
    let budget = Limit.Tail;
    e = c.lastDep!;

    while (e !== next && e.from !== s && --budget !== 0) e = e.prevDep!;

    if (e.from === s) {
      if (__STATS__) stats.tails++;

      e.ver = s.ver;
      return moveDep(c, e, last, next);
    }
  }
  near(c, s, last, next, first);
}

/**
 * A miss that neither the source, a marked pass nor the end of the list
 * settles.
 */
function near(
  c: Node,
  s: Node,
  last: Edge | null,
  next: Edge | null,
  first: Edge,
): void {
  // Bounded scans of this reader's list: the unread suffix after `next` (a
  // match is the pair's only edge), the accepted prefix (a match is a
  // repeat). Absence needs one side scanned completely: this reader's list,
  // or the source's subscribers.
  let e: Edge | null = null;

  if (next !== null) {
    let budget = Limit.Scan;
    e = next.nextDep;

    while (e !== null && e.from !== s && --budget !== 0) e = e.nextDep;

    if (e !== null && e.from === s) {
      if (__STATS__) stats.scans++;

      return skip(c, s, last, next, e);
    }
  }
  let p = last !== null ? last.prevDep : null;
  let budget = Limit.Scan;

  while (p !== null && p.from !== s && --budget !== 0) p = p.prevDep;

  if (p !== null && p.from === s) {
    if (__STATS__) stats.dups++;

    return;
  }

  if (e === null && p === null) return attach(c, s, last, next);

  lookup(c, s, last, next, first);
}

/**
 * A read found its edge `e` past `next`, which it skips. The first time,
 * `next` is most likely read next (a swap, a source moved earlier): `e` moves
 * to the cursor and `next` is marked. Skipped again, it is read later or
 * never (a rotation, a deletion, a later move); left in place it would stand
 * before every following read, so it goes to the end of the list, where the
 * tail scan in `miss` finds it if it is read after all.
 */
function skip(c: Node, s: Node, last: Edge | null, next: Edge, e: Edge): void {
  e.ver = s.ver;

  if (next.ver === Seen.Skipped) {
    skipDep(c, last, next, e);
    cursor = e.nextDep;
    return;
  }
  next.ver = Seen.Skipped;
  moveDep(c, e, last, next);
}

/**
 * The source's first subscribers decide what the reader's list could not.
 * A found SKIPPED edge already proves it is unread, even after a failure or
 * its source's wrap (CONTRACT, SKIPPED lemma), so the suffix holds it and
 * `next` is an edge. For other matches, the first subscriber selects a suffix
 * mark. A deeper subscriber selects an index to avoid walking other readers on
 * every lookup.
 */
function lookup(
  c: Node,
  s: Node,
  last: Edge | null,
  next: Edge | null,
  first: Edge,
): void {
  const found = pair(first, c);

  if (found !== null && found !== undefined) {
    if (found.ver === Seen.Skipped) {
      if (__STATS__) stats.moves++;
      found.ver = s.ver;
      return moveDep(c, found, last, next!);
    }
    begin(c, found, first, next);
  }

  settle(c, s, last, next, found);
}

/** A lookup's answer: absent links, found is taken, unknown indexes the pass. */
function settle(
  c: Node,
  s: Node,
  last: Edge | null,
  next: Edge | null,
  found: Edge | null | undefined,
): void {
  if (found === null) return attach(c, s, last, next);

  if (found !== undefined) return take(c, found, s, last, next);
  // Past the budget: index the pass, and the slot decides from here on.
  index(c, next);
  slot(c, s, last, next);
}

/** An indexed pass's lookup: the source's slot holds the pair's edge, or the pair is absent. */
function slot(c: Node, s: Node, last: Edge | null, next: Edge | null): void {
  if (__STATS__) stats.lookups++;

  const cell = s.witness;

  if (cell !== null && cell.to === c) return take(c, cell, s, last, next);
  attach(c, s, last, next);
  claim(s, (next !== null ? next.prevDep : c.lastDep) as Edge);
}

/**
 * Whether the source's subscriber list, at most two edges long, holds no edge
 * to `c`: its first and last subscribers are one load apart (the first one's
 * prevSub), so this proves absence before the reader's list is scanned.
 */
function alien(first: Edge, c: Node): boolean {
  const tail = first.prevSub!;

  return (
    first.to !== c &&
    tail.to !== c &&
    (tail === first || first.nextSub === tail)
  );
}

/**
 * The pair's edge among the source's first SCAN subscribers: null if the list
 * ends first (absent), undefined if the budget runs out (unknown).
 */
function pair(first: Edge | null, c: Node): Edge | null | undefined {
  if (__STATS__) stats.lookups++;

  let budget = Limit.Scan;

  for (let e = first; e !== null; e = e.nextSub) {
    if (e.to === c) return e;

    if (--budget === 0) return undefined;
  }
  return null;
}

/**
 * The pass's lookup from here on, decided by the found edge's place: the
 * source's first subscriber marks the unread suffix, from `next` on (a walk
 * over edges, not sources); deeper, index.
 */
function begin(c: Node, e: Edge, first: Edge | null, next: Edge | null): void {
  if (next === null) return;

  if (e !== first) return index(c, next);

  if (__STATS__) stats.sweeps++;

  // Marked edges stand together at the end, so where a failed run has marked
  // them the walk is over: failing early again costs what the run reads.
  for (
    let u: Edge | null = next;
    u !== null && u.ver !== Seen.Unread;
    u = u.nextDep
  ) {
    if (__STATS__) stats.indexed++;

    u.ver = Seen.Unread;
  }
}

/**
 * A found edge: an unread one is observed and moves to the cursor; a repeated
 * read keeps its place and its first observation's version (P5).
 */
function take(
  c: Node,
  e: Edge,
  s: Node,
  last: Edge | null,
  next: Edge | null,
): void {
  if (e.ver !== Seen.Unread) {
    if (__STATS__) stats.dups++;

    return;
  }
  if (__STATS__) stats.moves++;

  e.ver = s.ver;
  moveDep(c, e, last, next!);
}
