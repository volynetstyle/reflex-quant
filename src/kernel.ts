// Reactive kernel: tracking, propagation, validation and execution.
// Detached edges must not retain pointers into live lists.
// See research/LOG.md for representation rationale.

import {
  Flag,
  KEEP,
  CounterLimit,
  EXPIRED,
  SCAN,
  SETTLE,
  SKIPPED,
  TAIL,
  TRIM,
  UNREAD,
  cutDeps,
  moveDep,
  settleDeps,
  skipDep,
  unlinkSub,
} from "./graph";
import type { Edge, Flags, Node, WorkStack } from "./graph";
import { stats } from "./instrumentation";

export { createNode } from "./graph";
export { stats } from "./instrumentation";

const compare = Object.is;

/** The running consumer, or null outside a tracking pass. */
let active: Node | null = null;
/** Last accepted edge of the running pass; saved with `active` on nesting. */
let cursor: Edge | null = null;
/**
 * Prototype (GRF-T6): the inverse of what a running watcher's tracking did to
 * its list, as pairs: an edge and its predecessor before a move, or an edge
 * and its version before a tracking marker overwrote it (a number). Attaching
 * destroys nothing and is not logged. One stack for all runs, never shrunk,
 * so a run allocates nothing once it has grown: the innermost open watcher
 * run owns the entries from `opened` to `logged`; success drops them, failure
 * replays them backwards (`rewind`).
 */
const journal: unknown[] = [];
/** Entries of `journal` in use. */
let logged = 0;
/** Where the innermost open watcher run's entries start. */
let opened = 0;
/**
 * Prototype (F3): edges that marked a running watcher, until its run ends
 * (`takeOwn`). A run nested inside another leaves the outer one's in place.
 */
const own: Edge[] = [];
/**
 * Prototype (F3): a failed watcher's own marks, moved here at the failure
 * boundary with its STALE cleared (HVC-T3) and JUDGED set. Without STALE
 * they are still to be judged by the edges; STALE again means a later mark,
 * an ordinary wake.
 */
export const judge: Map<Node, Set<Edge>> = new Map();

/**
 * One LIFO work stack shared by all walks: sibling edges to resume (mark),
 * edges to climb back through (pull), and slot cells an indexed run displaced.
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

/** No tracked consumer or occupied work-stack slot (tests; untracked suspends cursor). */
export function idle(): boolean {
  return active === null && top === 0;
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
 * and unindex. An empty stack has no entries to preserve even if a user
 * callback or a graph cursor is suspended in local variables. `active`
 * is a tracking context, not a call-depth counter (untracked clears it).
 * The length test comes first: a small buffer pays no load of `top`.
 */
function trim(): void {
  if (stack.length > TRIM && top === 0) {
    if (__STATS__ && stack.length > peak) peak = stack.length;

    stack.length = KEEP;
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

    if ((f & Flag.Busy) !== 0) {
      // Running: it may not have read s yet, so versions decide. The write
      // is an obligation of its own (P5) that no marked cause covers.
      if ((f & Flag.Watch) !== 0) {
        own.push(e);

        if ((f & Flag.Stale) === 0) {
          n.flags = f | Flag.Stale;
          wake(n);
        }
      } else {
        n.flags = f | Flag.Stale | Flag.Uncertified;

        if ((f & Flag.Stale) === 0) {
          const subs = n.firstSub;

          if (subs !== null) mark(subs);
        }
      }
    } else if ((f & Flag.Watch) !== 0) {
      n.flags = f | Flag.Dirty | Flag.Woken;

      wake(n);
    } else if ((f & Flag.Stale) !== 0) {
      n.flags = f | Flag.Dirty;
    } else {
      n.flags = f | Flag.Dirty | Flag.Stale;

      const subs = n.firstSub;

      if (subs !== null) mark(subs);
    }
  }
  return true;
}

/**
 * A committed change: the next producer version. Versions wrap, so at zero
 * every observation that could alias a later version expires (RQ5): EXPIRED
 * equals no version. Tracking markers (UNREAD, SKIPPED) are negative and
 * stay. O(out-degree) once per 2^30 changes.
 */
function bump(n: Node): void {
  const version = (n.ver + 1) & CounterLimit.Mask;

  if (version === 0) expire(n);
  n.ver = version;
}

/** The wrap's scan, kept out of `bump` so that `bump` stays inlinable. */
function expire(n: Node): void {
  for (let e = n.firstSub; e !== null; e = e.nextSub)
    if (e.ver >= 0) e.ver = EXPIRED;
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
        if ((f & Flag.Busy) !== 0) own.push(e);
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
      } else if ((f & Flag.Uncertified) === 0 && n.witness !== e) {
        // A second cause: the first no longer certifies (see `advance`).
        n.flags = f | Flag.Uncertified;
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

  const last = cursor;
  const next = last === null ? c.firstDep : last.nextDep;

  if (next !== null && next.from === n) {
    if (__STATS__) stats.hits++;

    cursor = next;
    next.ver = n.ver;

    return n.value;
  }

  if (last !== null) {
    // The cursor's own source again: a repeat keeps its first observation
    // (P5); anything else is resolved by `miss`.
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

  const last = cursor;
  const next = last === null ? c.firstDep : last.nextDep;

  if (next !== null && next.from === n) {
    if (__STATS__) stats.hits++;

    cursor = next;
    next.ver = n.ver;

    return n.value;
  }

  if (last !== null) {
    // The cursor's own source again: a repeat keeps its first observation
    // (P5); anything else is resolved by `miss`.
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
            if (s.ver === e.ver) {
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

            if (s.ver === e.ver) {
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

        if (up.from.ver === up.ver) {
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
 * with no cause to start from. A direct write during the validation or a
 * failed execution can already have established DIRTY.
 */
function reopen(n: Node): void {
  const w = n.witness;

  if (w !== null && w.to === n) n.witness = null;

  const flags = n.flags & ~(Flag.Validate | Flag.Checking);
  n.flags = (flags & Flag.Dirty) === 0 ? flags | Flag.Unverified : flags;
}

/**
 * Validate a watcher's committed frontier before any lifecycle step (P4).
 * A fresh STALE mark restarts the pass. Return the final flags or zero if
 * the watcher was disposed. Tentative edges from failed runs only wake.
 */
export function check(w: Node, flags: Flags): Flags {
  if ((flags & Flag.Judged) !== 0) return checkJudged(w, flags);
  const tentative = (w.gen + 1) & CounterLimit.Mask;

  for (;;) {
    let e = w.firstDep;

    // A watcher without an execution obligation has only committed edges.
    if ((flags & Flag.Dirty) === 0) {
      while (e !== null) {
        const s = e.from;

        if (__STATS__) stats.checks++;

        // Separate back edges for a settled and a pulled source (see verify).
        if ((s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0) {
          if (s.ver === e.ver) {
            e = e.nextDep;
            continue;
          }
        } else {
          pull(s);

          if (s.ver === e.ver) {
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
        e.gen === tentative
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

/**
 * Prototype (F3): `check` of a failed watcher with marks of its own run. Only
 * the marked edges are judged: each holds what the run observed, so a pending
 * source is brought up to date and compared, tentative or not. The owed run
 * (DIRTY) stays, and executes only if one changed. A mark delivered after the
 * failure, or while judging, is an ordinary wake (F4, R2).
 */
function checkJudged(w: Node, flags: Flags): Flags {
  const causes = judge.get(w)!;
  judge.delete(w);
  w.flags &= ~Flag.Judged;
  flags &= ~Flag.Judged;
  const wake = flags & Flag.Wake;

  // Signals alone woke it since: the run is owed, nothing to validate.
  if (wake === Flag.Woken) return flags;

  if ((wake & Flag.Stale) !== 0) return check(w, flags);

  const tentative = (w.gen + 1) & CounterLimit.Mask;
  let changed = false;

  for (let e = w.firstDep; e !== null; e = e.nextDep) {
    if (__STATS__) stats.checks++;

    const s = e.from;
    const pending = (s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) !== 0;

    if (causes.has(e)) {
      if (pending) pull(s);
      if (s.ver !== e.ver) changed = true;
    } else if (pending && e.gen !== tentative) pull(s);
  }

  if (w.fn === null) return 0;
  flags = w.flags;

  if ((flags & Flag.Stale) !== 0) {
    w.flags = flags & ~Flag.Stale;
    return check(w, flags & ~Flag.Stale);
  }
  // No change: the owed run stays, unexecuted.
  return changed ? flags : flags & ~Flag.Dirty;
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

  if (__STATS__) stats.runs++;
  // Cleared before the run: a push during it marks the node again. In a
  // development build a computed's validation ends here, BUSY taking over
  // from CHECKING; on a watcher the bit is WOKEN, which this run discharges.
  // Also consume a watcher's pre-run WOKEN in production. A cleanup write
  // preceded this attempt; retaining its wake would hot-retry a failed body.
  // Writes during the body set a fresh wake and still survive (W2/F4).
  n.flags = (n.flags & ~Flag.PendingMarked) | Flag.Busy;
  active = n;
  cursor = null;
  let value: unknown;

  try {
    value = n.fn!(n.value);
  } catch (error) {
    const last = cursor as Edge | null;
    active = prev;
    cursor = prevCursor;
    // The activation has ended: BUSY goes and the owed run is stored here,
    // so the flags are true before `fail` cleans up (truthful state).
    n.flags = (n.flags & ~Flag.Busy) | (n.fn !== null ? Flag.Dirty : 0);
    fail(n, base, last);
    throw error;
  }
  const last = cursor as Edge | null;
  active = prev;
  cursor = prevCursor;
  const f = n.flags;

  if (last !== null && last.from.witness === last) unindex(n, base);

  n.flags = f & ~Flag.Busy;

  if (n.fn === null) return disposed(n, value);
  // Commit only after a successful run. Dropping the unread suffix removes
  // sources that this pass no longer depends on.
  if ((last === null ? n.firstDep : last.nextDep) !== null) cutDeps(n, last);

  n.gen = (n.gen + 1) & CounterLimit.Mask;

  // Every edge is committed now; see SETTLE.
  if ((n.gen & SETTLE) === 0) settleDeps(n);

  if (compare(value, n.value) === false) {
    n.value = value;
    bump(n);
  }
}

/**
 * A watcher's run: `exec`, with the transient evidence a failure needs
 * around it (GRF-T6, F3). Only the host calls it, so a computed's run carries
 * none of it.
 */
export function execWatcher(w: Node): void {
  const prevOpened = opened;
  const base = own.length;
  opened = logged;

  try {
    exec(w);
  } catch (error) {
    const causes = own.length === base ? null : takeOwn(w, base, true);
    drop(opened);
    opened = prevOpened;

    // `exec` has run `fail` (and `rewind`) by now: the committed edges are
    // back in their order, with the failed-only ones among them.
    if (w.fn !== null) {
      partition(w);

      // Failure projection (HVC-T3): the run's own marks become evidence to
      // judge, and their STALE goes, so a later mark is told apart (F3, F4).
      if (causes !== null) {
        judge.set(w, causes);
        w.flags = (w.flags & ~Flag.Stale) | Flag.Judged;
      }
    }
    throw error;
  }
  drop(opened);
  opened = prevOpened;

  if (own.length !== base) takeOwn(w, base, false);
}

/**
 * Remove the marks of `w` collected since `base`, returning them if asked;
 * those of watchers whose runs are still open stay.
 */
function takeOwn(w: Node, base: number, collect: boolean): Set<Edge> | null {
  let mine: Set<Edge> | null = null;
  let kept = base;

  for (let i = base; i < own.length; i++) {
    const e = own[i]!;

    if (e.to !== w) own[kept++] = e;
    else if (collect) (mine ??= new Set()).add(e);
  }
  own.length = kept;
  return mine;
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
    (s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0 && s.ver === e.ver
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
 * A failed run's cleanup, after `exec` ended the activation and owed a run:
 * keep committed edges and this run's reads as the wake set, drop unread
 * edges earlier failed runs left behind.
 */
function fail(n: Node, base: number, last: Edge | null): void {
  // Prototype (GRF-T6): a watcher's run that destroyed part of its order
  // undoes that first; the edges removed below then stand at the end.
  if (logged !== opened && (n.flags & Flag.Watch) !== 0 && n.fn !== null)
    last = rewind(n, base, last);
  if (last !== null && last.from.witness === last) unindex(n, base);

  if (n.fn === null) return detach(n);

  const tentative = (n.gen + 1) & CounterLimit.Mask;
  for (let e = last === null ? n.firstDep : last.nextDep; e !== null;) {
    const after: Edge | null = e.nextDep;

    if (e.gen === tentative) {
      const before = e.prevDep;

      if (before !== null) before.nextDep = after;
      else n.firstDep = after;

      if (after !== null) after.prevDep = before;
      else n.lastDep = before;

      unlinkSub(e);
      e.prevDep = null;
      e.nextDep = null;
    }
    e = after;
  }
}

/** Log that a watcher's `e` is about to move: its predecessor now (GRF-T6). */
function moved(c: Node, e: Edge): void {
  if ((c.flags & Flag.Watch) !== 0) note(e, e.prevDep);
}

/** Push one journal entry. */
function note(e: Edge, inverse: Edge | null | number): void {
  journal[logged++] = e;
  journal[logged++] = inverse;
}

/** Drop the journal entries from `start` on, letting go of their edges. */
function drop(start: number): void {
  while (logged > start) journal[--logged] = null;
}

/**
 * Log the inverse of a watcher's `skip` (GRF-T6), in the order it acts: the
 * first time, `next` is marked SKIPPED and `e` moves; again, `next` goes to
 * the end (and becomes UNREAD there inside a marked suffix), then `e` moves
 * unless it was right behind `next`.
 */
function skipped(c: Node, next: Edge, e: Edge): void {
  if (next.ver !== SKIPPED) {
    note(next, next.ver);
    note(e, e.prevDep);
    return;
  }
  note(next, next.prevDep);

  if (c.lastDep!.ver === UNREAD) note(next, next.ver);

  if (e !== next.nextDep) note(e, e.prevDep);
}

/**
 * Log the versions UNREAD is about to overwrite on a watcher's list, from `e`
 * to the end (GRF-T6): a marked suffix (`begin`) or an index (`index`).
 */
function overwritten(c: Node, e: Edge | null): void {
  if ((c.flags & Flag.Watch) === 0) return;

  for (; e !== null; e = e.nextDep) note(e, e.ver);
}

/**
 * The start of a failed watcher run's `fail`: replay the journal backwards.
 * Attaching inserts and no step of a run removes, so undoing the last step
 * first gives every earlier one the list it left, give or take inserted
 * edges, which are tentative. A version comes back only over a marker: an
 * edge the run read keeps what it observed (F3, HVC-T3).
 *
 * The replay puts every edge back, tentative ones too, so the failed-only
 * edges are taken in this run's read order first: those up to the cursor.
 * The rest, after the cursor, are what `fail` removes; they can anchor a
 * step, so they stay listed until the replay is done. The list is then the
 * committed edges in their order, the read failed-only ones, and the ones to
 * remove; the new `last` is the edge before those, for `fail` to cut after.
 */
function rewind(n: Node, base: number, last: Edge | null): Edge | null {
  if (last !== null && last.from.witness === last) unindex(n, base);

  const tentative = (n.gen + 1) & CounterLimit.Mask;
  const read: Edge[] = [];
  const doomed: Edge[] = [];
  let e = n.firstDep;

  if (last !== null) {
    for (;;) {
      const x = e!;

      if (x.gen === tentative) read.push(x);
      e = x.nextDep;

      if (x === last) break;
    }
  }
  for (; e !== null; e = e.nextDep) if (e.gen === tentative) doomed.push(e);

  for (let i = logged - 2; i >= opened; i -= 2) {
    const x = journal[i] as Edge;
    const y = journal[i + 1] as Edge | null | number;

    if (typeof y === "number") {
      if (x.ver === UNREAD || x.ver === SKIPPED) x.ver = y;
    } else place(n, x, y);
  }
  drop(opened);
  const order: Edge[] = [];

  for (e = n.firstDep; e !== null; e = e.nextDep)
    if (e.gen !== tentative) order.push(e);

  const list = order.concat(read);
  const kept = list.length;
  relink(n, list.concat(doomed));

  return kept === 0 ? null : list[kept - 1]!;
}

/** Put `e`, an edge of `n`, right after `p`, or first when `p` is null. */
function place(n: Node, e: Edge, p: Edge | null): void {
  const before = e.prevDep;

  if (before === p) return;

  const after = e.nextDep;

  if (before !== null) before.nextDep = after;
  else n.firstDep = after;

  if (after !== null) after.prevDep = before;
  else n.lastDep = before;

  const next = p === null ? n.firstDep : p.nextDep;
  e.prevDep = p;
  e.nextDep = next;

  if (p !== null) p.nextDep = e;
  else n.firstDep = e;

  if (next !== null) next.prevDep = e;
  else n.lastDep = e;
}

/** Make `order` the dependency list of `n`. */
function relink(n: Node, order: Edge[]): void {
  let before: Edge | null = null;

  for (const x of order) {
    x.prevDep = before;

    if (before !== null) before.nextDep = x;
    else n.firstDep = x;
    before = x;
  }
  if (before !== null) before.nextDep = null;
  else n.firstDep = null;
  n.lastDep = before;
}

/**
 * After a failed watcher run: the failed-only edges (tentative) behind the
 * committed ones, each part in its order. A committed source is then judged
 * before any relation only the failed run has (D1).
 */
function partition(n: Node): void {
  const tentative = (n.gen + 1) & CounterLimit.Mask;
  let e = n.firstDep;

  // Only an edge attached before a committed one needs a move.
  while (e !== null && e.gen !== tentative) e = e.nextDep;
  while (e !== null && e.gen === tentative) e = e.nextDep;

  if (e === null) return;

  const order: Edge[] = [];

  for (e = n.firstDep; e !== null; e = e.nextDep)
    if (e.gen !== tentative) order.push(e);

  for (e = n.firstDep; e !== null; e = e.nextDep)
    if (e.gen === tentative) order.push(e);

  relink(n, order);
}

/** Detach `n` from its sources for good; inside its own run, at its end. */
export function dispose(n: Node): void {
  if (n.fn === null) return;

  // Prototype (F3): a disposed watcher's failed-run marks are not judged.
  if ((n.flags & (Flag.Watch | Flag.Judged)) === (Flag.Watch | Flag.Judged))
    judge.delete(n);

  n.fn = null;

  if ((n.flags & Flag.Busy) === 0) detach(n);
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
  n.flags &= ~Flag.PendingMarked;
}

// ---------------------------------------------------------------- tracking

/** Put every edge of `c` into its source's slot; mark the unread ones. */
export function index(c: Node, next: Edge | null): void {
  if (__STATS__) stats.indexes++;

  overwritten(c, next);

  let unread = false;

  for (let e = c.firstDep; e !== null; e = e.nextDep) {
    if (__STATS__) stats.indexed++;

    if (e === next) unread = true;

    if (unread) e.ver = UNREAD;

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

/** Clear the run's slots, give back the cells it displaced. */
function unindex(n: Node, base: number): void {
  for (let e = n.firstDep; e !== null; e = e.nextDep) e.from.witness = null;

  while (top > base) {
    const cell = stack[--top] as Edge;
    stack[top] = null;
    cell.from.witness = cell;
  }
  trim();
}

/** Attach a new observation after a successful peek. */
function attach(c: Node, s: Node, last: Edge | null, next: Edge | null): void {
  if (__STATS__) stats.links++;

  const first = s.firstSub;
  const tail = first !== null ? first.prevSub : null;
  // Field order is the object layout: what each walk reads sits together.
  const e: Edge = {
    from: s,
    ver: s.ver,
    nextDep: next,
    to: c,
    nextSub: null,
    gen: (c.gen + 1) & CounterLimit.Mask,
    prevDep: last,
    prevSub: tail,
  };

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
  cursor = e;

  // If the source is still STALE after peek, its push preceded this edge.
  // Pass that pending validation to the new subscriber (P5).
  if ((s.flags & Flag.Stale) !== 0) mark(e);
}

// Exact dependency tracking: resolve a read outside the stable cursor path.
// Proofs come cheapest first: in `read`, the edge after the cursor, the
// cursor's own (a repeat) and an empty list (the first relation); then a
// source nobody reads or whose at most two subscribers are other readers,
// bounded scans of this reader's list, and the source's first subscribers.
// Only a source with more subscribers than the budget needs the slot index. Slot walks and edge creation remain in the kernel because
// they mutate its shared stack.

/**
 * A read that is neither the next edge in read order, nor the cursor's, nor
 * the first relation of an empty list. Every answer is exact. A repeated read
 * keeps the version of the pass's first observation (P5): a change between
 * the two reads stays visible to the next validation.
 */
function miss(c: Node, s: Node, last: Edge | null, next: Edge | null): void {
  // An indexed pass owns its cursor's source slot. Nested passes restore it.
  if (last !== null && last.from.witness === last)
    return slot(c, s, last, next);
  const first = s.firstSub;

  // Absent, whatever the unread suffix mode: a source nobody reads, or one
  // whose first and last subscribers, all it has, are other readers.
  if (first === null || alien(first, c)) return attach(c, s, last, next);

  // Marking, moves and links preserve a continuous UNREAD suffix.
  if (next !== null && next.ver === UNREAD)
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
    let budget = TAIL;
    e = c.lastDep!;

    while (e !== next && e.from !== s && --budget !== 0) e = e.prevDep!;

    if (e.from === s) {
      if (__STATS__) stats.tails++;

      moved(c, e);
      e.ver = s.ver;
      cursor = e;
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
    let budget = SCAN;
    e = next.nextDep;

    while (e !== null && e.from !== s && --budget !== 0) e = e.nextDep;

    if (e !== null && e.from === s) {
      if (__STATS__) stats.scans++;

      return skip(c, s, last, next, e);
    }
  }
  let p = last !== null ? last.prevDep : null;
  let budget = SCAN;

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
  cursor = e;

  if ((c.flags & Flag.Watch) !== 0) skipped(c, next, e);

  if (next.ver === SKIPPED) return skipDep(c, last, next, e);

  next.ver = SKIPPED;
  moveDep(c, e, last, next);
}

/**
 * The source's first subscribers decide what the reader's list could not.
 * A found SKIPPED edge already proves it is unread, even after a failure or
 * its source's wrap (CONTRACT, SKIPPED lemma), so the suffix holds it and
 * `next` is an edge. For other matches, the first subscriber selects a suffix mark. A deeper
 * subscriber selects an index to avoid walking other readers on every lookup.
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
    if (found.ver === SKIPPED) {
      if (__STATS__) stats.moves++;
      moved(c, found);
      found.ver = s.ver;
      cursor = found;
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
  claim(s, cursor as Edge);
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

  let budget = SCAN;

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

  overwritten(c, next);

  for (let u: Edge | null = next; u !== null; u = u.nextDep) {
    if (__STATS__) stats.indexed++;

    u.ver = UNREAD;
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
  if (e.ver !== UNREAD) {
    if (__STATS__) stats.dups++;

    return;
  }
  if (__STATS__) stats.moves++;

  e.ver = s.ver;
  moved(c, e);
  moveDep(c, e, last, next!);
  cursor = e;
}
