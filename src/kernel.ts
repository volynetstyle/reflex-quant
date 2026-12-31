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
const nothing = (): void => {};
let wake: (w: Node) => void = nothing;
let deliver: () => void = nothing;

/**
 * The host's part of a write: `record` gets every watcher a push reaches, and
 * deduplicates. A push can stop at an already stale computed before reaching a
 * watcher whose previous check failed (D7). `run` is called once the push of a
 * signal that has readers is complete, and delivers what is recorded if the
 * host's policy says it is time.
 *
 * Precondition (ARCHITECTURE.md, host policy): `record` runs inside `write`,
 * mid-propagation. It must run no user code and call no kernel operation
 * synchronously; it may only record the watcher. `run` may do both.
 */
export function onWake(
  record: (w: Node) => void,
  run: () => void = nothing,
): void {
  wake = record;
  deliver = run;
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
 * Only walks that push check at their exits: mark, pull (also on failure),
 * unindex, and the end of a run that held edges. An empty stack has no entries
 * to preserve even if a user callback or a graph cursor is suspended in local
 * variables. `active` is a tracking context, not a call-depth counter
 * (untracked clears it).
 * The length test comes first: a small buffer pays no load of `top`.
 */
function trim(): void {
  if (stack.length > Limit.Trim) cut();
}

/** The rest of `trim`, kept out of it so that `trim` stays small. */
function cut(): void {
  if (top !== 0) return;

  if (__STATS__ && stack.length > peak) peak = stack.length;

  stack.length = Limit.Keep;
}

// ------------------------------------------------------------------- write

/**
 * Store a changed value, tell its readers, and let the host deliver. A source
 * without subscribers keeps its version: only an edge holds an observation, and
 * an edge attached later records the version current then. Skipping the bump
 * also keeps the version out of a loop-carried read-modify-write.
 *
 * It is the public `set` itself, as `read` is. A function of its own in front of
 * it would be its only caller, and a minifier may put a function with one caller
 * into it, as a closure made at every call (`bench/consumers.test.mjs`).
 */
export function write(s: Node, value: unknown): void {
  const old = s.value;

  // `compare` (P1), spelled out here: V8 compiles Object.is on untyped
  // values to a SameValue builtin call, while this site's `===` keeps the
  // feedback of what is written. Equal operands differ only as +0 and -0,
  // unequal ones are the same only as two NaNs. Only numbers are asked for
  // that: a minifier writes `value != value`, which means the same and which V8
  // compiles to a call once it has seen values of several types. The commit in
  // `exec` keeps Object.is: it sees `undefined` first and watchers' cleanups,
  // and the spelled form measured slower there.
  if (
    old === value
      ? value !== 0 || 1 / (old as number) === 1 / (value as number)
      : typeof value === "number" && value !== value && old !== old
  )
    return;

  s.value = value;

  let e = s.firstSub;

  if (e === null) return;

  // Readers that pass nothing on: watchers, and computeds that have no readers
  // or have told them already. The first other one takes the rest of the list
  // along.
  for (;;) {
    const n: Node = e.to;
    const f = n.flags;

    if ((f & Flag.Watch) !== 0) {
      if (__STATS__) stats.marks++;

      n.flags = woken(f);
      wake(n);
    } else {
      if ((f & Flag.Stale) === 0 && n.firstSub !== null) {
        mark(s, e);
        break;
      }
      if (__STATS__) stats.marks++;

      n.flags = written(f);
    }
    e = e.nextSub;

    if (e === null) {
      bump(s);
      break;
    }
  }
  deliver();
}

/**
 * The flags of a watcher when a signal it has read is written. While it runs, it
 * may not have read the signal yet, so versions decide.
 */
function woken(f: Flags): Flags {
  return f | ((f & Flag.Busy) === 0 ? Flag.Dirty | Flag.Woken : Flag.Stale);
}

/**
 * The flags of a computed when a signal it has read is written.
 *
 * The only cause: every source read before the signal is settled, so the walk
 * could only find the signal changed, and is skipped (O2). Beside a marked
 * source or behind an interrupted validation the read order decides (D1).
 * While the computed runs, it may not have read the signal yet: versions
 * decide, and the write is an obligation of its own (P5) that no marked cause
 * covers. A run already due stays due.
 */
function written(f: Flags): Flags {
  return (f & (Flag.Pending | Flag.Busy)) === 0
    ? f | Flag.Written
    : (f & Flag.Dirty) === 0
      ? f | Flag.Unproved
      : f | Flag.Stale;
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
  // No edge observes a watcher, and its firstSub is none (`Node`).
  if ((n.flags & Flag.Watch) !== 0) return;

  for (let e = n.firstSub; e !== null; e = e.nextSub)
    if (e.ver >= 0) e.ver = Seen.Expired | (e.ver & Seen.New);
}

/**
 * Mark everything below the subscriber list `first` STALE, depth first. Of a
 * written signal `s` it is a list of its direct readers: `s` gets its next
 * version, they are told that a signal has changed, and what is below each of
 * them is marked before the next one.
 *
 * One function on purpose: at more than 460 bytes of bytecode V8 leaves it a
 * call, so a write stays small enough to be inlined whatever an application
 * writes (`bench/inlining.test.mjs`). So `bump`, `woken`, `written` and `trim`
 * are spelled out here, and it stays a call after a minifier has shortened it.
 */
function mark(s: Node | null, first: Edge): void {
  const base = top;
  let direct: Edge | null = null;
  let e: Edge | null = first;

  if (s !== null) {
    const version = (s.ver + CounterLimit.Unit) & CounterLimit.Mask;

    if (version === 0) expire(s);
    s.ver = version;
    direct = first;
    e = null;
  }

  for (;;) {
    while (direct !== null && e === null) {
      const n: Node = direct.to;
      const f = n.flags;

      direct = direct.nextSub;

      if (__STATS__) stats.marks++;

      if ((f & Flag.Watch) !== 0) {
        n.flags =
          f | ((f & Flag.Busy) === 0 ? Flag.Dirty | Flag.Woken : Flag.Stale);
        wake(n);
      } else {
        n.flags =
          (f & (Flag.Pending | Flag.Busy)) === 0
            ? f | Flag.Written
            : (f & Flag.Dirty) === 0
              ? f | Flag.Unproved
              : f | Flag.Stale;

        if ((f & Flag.Stale) === 0) e = n.firstSub;
      }
    }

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
        // never consults a cause (`pull` does only with sources after a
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
          // A second cause: the first no longer certifies (see `pull`).
          if (n.witness !== e) n.flags = f | Flag.Uncertified;
        } else if (due === Flag.ByWrite) {
          // The write is no longer the only cause: this source may come
          // before it, so the walk decides (D1).
          n.flags = f & ~Flag.Dirty;
        }
      }
      e = e.nextSub;
    }

    if (top !== base) {
      e = stack[--top] as Edge;
      stack[top] = null;
    } else if (direct === null) {
      if (stack.length > Limit.Trim) cut();
      return;
    }
  }
}

// -------------------------------------------------------------------- read

/**
 * Bring `n` up to date if it is a stale computed, then track it. Each
 * outcome returns on its own and loads the value last: tracking runs no user
 * code, and V8 then keeps no value in a stack slot. `miss` returns the value
 * itself, so a loop of reads keeps nothing across that call either.
 *
 * Whatever an application reads, V8 inlines nothing into this function: `pull`
 * and `miss` are too large. So it never weighs more than its own bytecode, and
 * one function has room for six reads (`bench/inlining.test.mjs`).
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

  // The source read last: a repeat keeps its first observation (P5);
  // anything else is resolved by `miss`.
  if (last !== null && last.from === n) {
    if (__STATS__) stats.repeats++;

    return n.value;
  }
  return miss(c, n);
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

  // The source read last: a repeat keeps its first observation (P5);
  // anything else is resolved by `miss`.
  if (last !== null && last.from === n) {
    if (__STATS__) stats.repeats++;

    return n.value;
  }
  return miss(c, n);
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
 * value never answers such a demand there. Disposing a node during the walk
 * clears its pending flags (W3).
 *
 * Development builds diagnose C1: a node on the walk is CHECKING until it is
 * clean or runs, and a source on the stack (BUSY or CHECKING) is a cycle
 * even when no push marked it again, since its version is not yet a fact.
 * The store that consumes the validation flags sets CHECKING. `exec` clears
 * CHECKING as it sets BUSY. Production builds omit this active marker.
 *
 * After a settled, unchanged source the walk goes on at the cause of the mark,
 * or nowhere once that is settled and unchanged too, because the certificate
 * covers every other source: it narrows the ordered interval D1 has to check.
 * Certificate: one edge made the node STALE, and nothing marked the node since
 * this walk took it up (P5). Without one, the walk goes on at the next source
 * that is pending or changed; that loop runs no user code.
 *
 * One function on purpose: at more than 460 bytes of bytecode V8 leaves it a
 * call, so a read stays small enough to be inlined whatever an application
 * reads (`bench/inlining.test.mjs`).
 */
function pull(root: Node): void {
  const f = root.flags;

  if (__DEV__ && (f & Flag.Active) !== 0) throw new Error("Cycle detected");

  if ((f & Flag.Dirty) !== 0) return exec(root);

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

              if (e === null) continue;

              const w = n.witness;

              if (
                w !== null &&
                w.to === n &&
                (n.flags & (Flag.Pending | Flag.Uncertified)) === 0
              ) {
                e = settled(w) ? null : w;

                if (__STATS__ && e === null) stats.checks++;
              } else
                while (e !== null && settled(e)) {
                  if (__STATS__) stats.checks++;

                  e = e.nextDep;
                }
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
 * `pull` for `check`, which a delivery calls already: a source that has to run
 * needs no walk, and no second call.
 */
function demand(n: Node): void {
  if (!__DEV__ && (n.flags & Flag.Dirty) !== 0) exec(n);
  else pull(n);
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

        // Separate back edges for a settled and a pulled source (see `pull`).
        if ((s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0) {
          if (s.ver === (e.ver & Seen.Version)) {
            e = e.nextDep;
            continue;
          }
        } else {
          demand(s);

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
      demand(s);
      e = e.nextDep;
    }

    if (w.fn === null) return 0;
    flags = w.flags;

    if ((flags & Flag.Stale) === 0) return flags;
    w.flags = flags & ~Flag.Stale;
  }
}

/**
 * Run `fn` without tracking. With `arg` it is `untracked(() => fn(arg))`
 * without the closure: `update` would otherwise allocate a function and its
 * context on every call.
 */
export function untracked<T>(fn: () => T): T;
export function untracked<P, T>(fn: (arg: P) => T, arg: P): T;
export function untracked<P, T>(fn: (arg?: P) => T, arg?: P): T {
  const prev = active;
  active = null;

  try {
    // An explicit undefined is an argument, and a callback alone gets none.
    // eslint-disable-next-line prefer-rest-params
    return arguments.length === 1 ? fn() : fn(arg);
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
    // Nothing subscribes to a watcher: its firstSub is the context (`Node`).
    value = (due & Flag.Watch) !== 0 ? n.fn!(n.firstSub) : n.fn!(n.value);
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
  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Bare);

  if ((f & Flag.After) !== 0) {
    if ((f & Flag.Indexed) !== 0) unindex(n, base);

    if ((f & Flag.Bare) !== 0) release(base);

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
 * drops it. At rest `ver` says so (TENTATIVE). A read stores its version over
 * whatever the edge says, so the next run holds them on the work stack while
 * it reads. The walk ends at the last of them, and the last failed run has
 * read everything up to there, so it costs no more than that run has read.
 */
function hold(n: Node): void {
  for (let e = n.firstDep; e !== null; e = e.nextDep) {
    if (__STATS__) stats.pruned++;

    if (e.ver > Seen.Tentative) continue;
    stack[top++] = e;

    if (e.ver === Seen.LastTentative) return;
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

  let tag = Seen.LastTentative;

  for (let e = last; e !== null; e = e.prevDep) {
    if (__STATS__) stats.pruned++;

    if ((e.ver & Seen.New) === 0) continue;
    e.ver = tag;
    tag = Seen.Tentative;
  }
  if (tag === Seen.Tentative) n.flags |= Flag.Bare;
  else n.flags &= ~Flag.Bare;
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

/** Attach a new observation after a successful peek; the source's value. */
function attach(
  c: Node,
  s: Node,
  last: Edge | null,
  next: Edge | null,
): unknown {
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
  if ((s.flags & Flag.Stale) !== 0) mark(null, e);

  return s.value;
}

// Exact dependency tracking: resolve a read outside the stable cursor path.
// Proofs come cheapest first: in `read`, the edge under the cursor and the one
// before it (a repeat); in `miss`, an empty list (the first relation), a source
// nobody reads or whose at most two subscribers are other readers, bounded
// scans of this reader's list, and the source's first subscribers.
// Only a source with more subscribers than the budget needs the slot index.
// Slot walks and edge creation remain in the kernel because they mutate its
// shared stack.

/**
 * A read that is neither the next edge in read order nor the last one read:
 * track `s` and return its value. Every answer is exact. A repeated read keeps
 * the version of the pass's first observation (P5): a change between the two
 * reads stays visible to the next validation.
 *
 * One function on purpose: at more than 460 bytes of bytecode V8 leaves it a
 * call, so a read stays small enough to be inlined whatever an application
 * reads (`bench/inlining.test.mjs`).
 */
function miss(c: Node, s: Node): unknown {
  const next = cursor;
  const last = next !== null ? next.prevDep : c.lastDep;

  // An indexed pass owns the slots of what it has read. Nested passes restore
  // them.
  if ((c.flags & Flag.Indexed) !== 0) return slot(c, s, last, next);

  const first = s.firstSub;

  // Absent, whatever the unread suffix mode: a source nobody reads, any while
  // `c` has no relation yet, or one whose first and last subscribers, one load
  // apart and all it has, are other readers.
  if (first === null) return attach(c, s, last, next);

  if (first.to !== c) {
    if (
      c.firstDep === null ||
      (first.prevSub!.to !== c &&
        (first.prevSub === first || first.nextSub === first.prevSub))
    )
      return attach(c, s, last, next);
  } else if (first.ver === Seen.Unread && next!.ver === Seen.Unread) {
    // Where a marked pass finds its edges. UNREAD on an edge of `c` says that it
    // stands behind the cursor, so there is a `next`.
    if (__STATS__) {
      stats.lookups++;
      stats.moves++;
    }
    first.ver = s.ver;
    moveDep(c, first, last, next!);
    return s.value;
  }

  // Marking, moves and links preserve a continuous UNREAD suffix.
  const marked = next !== null && next.ver === Seen.Unread;

  if (!marked) {
    // Bounded scans of this reader's list: the unread suffix after `next` (a
    // match is the pair's only edge), the accepted prefix (a match is a repeat).
    // Absence needs one side scanned completely: this reader's list, or the
    // source's subscribers.
    let e: Edge | null = null;

    if (next !== null) {
      // One past `next`: the commonest skip (a swap, a rotation, a deletion).
      e = next.nextDep;

      if (e !== null && e.from !== s) {
        // The end of the list holds the edges reads skipped twice (below), the
        // latest last: read after all, or a source moved to the front.
        let budget = Limit.Tail;
        let end = c.lastDep!;

        while (end !== next && end.from !== s && --budget !== 0)
          end = end.prevDep!;

        if (end.from === s) {
          if (__STATS__) stats.tails++;

          end.ver = s.ver;
          moveDep(c, end, last, next);
          return s.value;
        }
        budget = Limit.Scan - 1;

        do e = e.nextDep;
        while (e !== null && e.from !== s && --budget !== 0);
      }

      if (e !== null && e.from === s) {
        if (__STATS__) stats.scans++;

        // The read skips `next`. The first time, `next` is most likely read next
        // (a swap, a source moved earlier): `e` moves to the cursor and `next` is
        // marked. Skipped again, it is read later or never (a rotation, a
        // deletion, a later move); left in place it would stand before every
        // following read, so it goes to the end of the list, where it is found
        // if it is read after all.
        e.ver = s.ver;

        if (next.ver !== Seen.Skipped) {
          next.ver = Seen.Skipped;
          moveDep(c, e, last, next);
        } else {
          skipDep(c, last, next, e);
          cursor = e.nextDep;
        }
        return s.value;
      }
    }
    let p = last !== null ? last.prevDep : null;
    let budget = Limit.Scan;

    while (p !== null && p.from !== s && --budget !== 0) p = p.prevDep;

    if (p !== null && p.from === s) {
      if (__STATS__) stats.dups++;

      return s.value;
    }

    if (e === null && p === null) return attach(c, s, last, next);
  }

  // The source's first subscribers decide what the reader's list could not.
  const found = pair(first, c);

  if (found === null) return attach(c, s, last, next);

  if (found === undefined) {
    // Past the budget: index the pass, and the slot decides from here on.
    index(c, next);
    return slot(c, s, last, next);
  }

  if (!marked) {
    // A found SKIPPED edge already proves it is unread, even after a failure or
    // its source's wrap (CONTRACT, SKIPPED lemma), so the suffix holds it and
    // `next` is an edge. For other matches, the first subscriber selects a suffix
    // mark. A deeper subscriber selects an index to avoid walking other readers on
    // every lookup.
    if (found.ver === Seen.Skipped) {
      if (__STATS__) stats.moves++;
      found.ver = s.ver;
      moveDep(c, found, last, next!);
      return s.value;
    }
    begin(c, found, first, next);
  }
  return take(c, found, s, last, next);
}

/** An indexed pass's lookup: the source's slot holds the pair's edge, or the pair is absent. */
function slot(c: Node, s: Node, last: Edge | null, next: Edge | null): unknown {
  if (__STATS__) stats.lookups++;

  const cell = s.witness;

  if (cell !== null && cell.to === c) return take(c, cell, s, last, next);
  attach(c, s, last, next);
  claim(s, (next !== null ? next.prevDep : c.lastDep) as Edge);
  return s.value;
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
 * A read found `e` past `next`, the edge under the cursor: `next` goes to the
 * end of the list (read later or never, see `miss`), and `e`, unless it was
 * right behind `next`, moves to the cursor, after `last`.
 */
function skipDep(c: Node, last: Edge | null, next: Edge, e: Edge): void {
  const after = next.nextDep!;
  const tail = c.lastDep!;

  if (last !== null) last.nextDep = after;
  else c.firstDep = after;
  after.prevDep = last;

  next.prevDep = tail;
  next.nextDep = null;
  tail.nextDep = next;
  c.lastDep = next;
  // A failed marked pass can leave a marked suffix behind: stay inside it.
  if (tail.ver === Seen.Unread) next.ver = Seen.Unread;

  if (e !== after) moveDep(c, e, last, after);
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
): unknown {
  if (e.ver !== Seen.Unread) {
    if (__STATS__) stats.dups++;

    return s.value;
  }
  if (__STATS__) stats.moves++;

  e.ver = s.ver;
  moveDep(c, e, last, next!);
  return s.value;
}
