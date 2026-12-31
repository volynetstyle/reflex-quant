// Policy around the kernel: the watcher lifecycle (check, consume the
// cleanup, run), a FIFO queue for scheduled watchers, and batching.
import { Flag, Limit } from "./graph";
import type { Cleanup, Edge, Node, NodeFn } from "./graph";
import { check, createNode, dispose, exec, onWake, untracked } from "./kernel";

/**
 * The queue: a ring of `mask + 1` slots, a power of two, holding the `size`
 * queued watchers from `head` on. It doubles only when full, so it holds
 * fewer than 2W + KEEP slots for W watchers queued at once (S8), and a
 * delivery takes no slot of its own: a slot is free again once taken.
 */
let queue: (Node | null)[] = new Array<Node | null>(Limit.Keep).fill(null);
let mask = Limit.Keep - 1;
let head = 0;
/**
 * Deliveries of the small drains since the last drain that needed the ring,
 * and the largest of them: the ring is given back once they add up to its
 * size (see `drain`).
 */
let spare = 0;
let calm = 0;
// The host's registers. Exported so a write's caller can test for work
// without a call into the host; ES bindings are read-only to importers, so
// only this module writes them.
/** Queued watchers. */
export let size = 0;
/**
 * Hold.Drain while a drain is open, plus Hold.Batch per open batch: work
 * waits while > 0. `hold === Hold.Drain` is a drain with no batch in it,
 * where a new watcher's first run need not wait (W6).
 */
export let hold = 0;
/** An enum, so the bundle holds literals: a `const` was a load per use. */
const enum Hold {
  Drain = 1,
  Batch = 2,
}

/** Queue a scheduled watcher once; the kernel calls this when it wakes one. */
export function wake(w: Node): void {
  const flags = w.flags;

  if ((flags & Flag.AutoQueued) !== Flag.Auto) return;

  const at = size;

  // QUEUED means the watcher holds a slot: grow, take the slot, then flag.
  if (at > mask) grow();

  queue[(head + at) & mask] = w;
  size = at + 1;
  w.flags = flags | Flag.Queued;
}

onWake(wake);

/** A full ring doubles, its watchers moved to the front in queue order. */
function grow(): void {
  const next = new Array<Node | null>(size + size).fill(null);

  for (let i = 0; i < size; i++) next[i] = queue[(head + i) & mask] as Node;

  queue = next;
  mask = size + size - 1;
  head = 0;
}

/** The public `effect`: a scheduled watcher and its first run. */
export function start(fn: NodeFn, context?: unknown): Node {
  const w = watcher(fn, true, context);

  try {
    drain(w);
  } catch (error) {
    // W5: roll the unpublished watcher back. The rollback detaches before it
    // runs the cleanup, so a throwing cleanup still leaves nothing live, and
    // its error does not replace the run's (F5).
    try {
      stop(w);
    } catch {
      /** F5 */
    }
    throw error;
  }

  return w;
}

/** A watcher runs `fn(context)` and keeps a returned function as its cleanup. */
export function watcher(fn: NodeFn, auto: boolean, context?: unknown): Node {
  const w = createNode(
    fn,
    undefined,
    Flag.Watch | Flag.Stale | Flag.Dirty | (auto ? Flag.Auto : 0),
  );
  w.firstSub = context as Edge | null;

  return w;
}

/** Terminal: detach, then run the last cleanup outside tracking. */
export function stop(w: Node): void {
  if (w.fn === null) return;

  const cleanup = w.value;
  w.value = undefined;
  // A handle that is kept does not keep the context.
  w.firstSub = null;
  dispose(w);

  if (typeof cleanup === "function") untracked(cleanup as Cleanup);
}

/** Run queued watchers until the queue drains; rethrow the first error. */
export function flush(): void {
  if (size !== 0 && hold === 0) drain(null);
}

/**
 * Deliver `fresh`, a scheduled watcher that has not run yet, and what is queued:
 * FIFO, the first error rethrown at the end. Without `fresh` the caller tests
 * `size !== 0 && hold === 0` first (the queue first, so a write that woke nothing
 * costs one load).
 *
 * The first run happens under an open drain, so a write it makes queues
 * deliveries instead of nesting them (LOG 11):
 * - inside a drain, at once, ahead of the queue (W6);
 * - inside a batch, queued (W4), and the batch end or the drain runs it;
 * - otherwise the drain opens on it, behind what is queued already.
 *
 * A delivery checks every committed source unless only signals woke the watcher
 * after a run that succeeded, then, if a run is owed, consumes the previous
 * cleanup and runs. WOKEN without STALE means only signals woke it, and they made
 * it DIRTY: no check, no reload. After a failed run that says nothing about the
 * committed computeds, so FELL asks for the check as well (P4). A failed check
 * leaves the watcher STALE. A later delivered invalidation checks the committed
 * sources again. Already coalesced invalidations need not reschedule it (D7).
 *
 * A drain whose deliveries (which bound its watchers queued at once) fill
 * less than a quarter of the ring is small. The ring is cut back at rest,
 * to KEEP or to the power of two above twice the largest small drain, once
 * the small drains since the last large one have delivered as many watchers
 * as the ring holds. Growing back costs O(ring), so a give-back followed by
 * a burst is O(1) per delivery; a burst after every few small drains keeps
 * its ring, and a burst followed by small drains is still given back.
 *
 * One function on purpose: at more than 460 bytes of bytecode V8 leaves it a
 * call, so a write stays small enough to be inlined whatever an application's
 * watchers do (`bench/inlining.test.mjs`).
 */
export function drain(fresh: Node | null): void {
  let first = fresh;

  if (first !== null) {
    if (hold === Hold.Drain) return exec(first);

    if (hold !== 0 || size !== 0) {
      wake(first);
      first = null;

      if (hold !== 0) return;
    }
  }
  let failed = false;
  let failure: unknown;
  let taken = 0;

  hold = Hold.Drain;

  if (first !== null) {
    // No sources to check, and no cleanup.
    try {
      exec(first);
    } catch (error) {
      failed = true;
      failure = error;
    }
  }

  // The registers go through locals: V8 loads and checks a module's `let` at
  // every use, also twice in a row.
  for (let left = size; left !== 0; left = size, taken++) {
    const ring = queue;
    const at = head;
    const w = ring[at]!;
    ring[at] = null;
    head = (at + 1) & mask;
    size = left - 1;
    // Off the ring means not QUEUED, before the delivery runs user code.
    const flags = w.flags & ~Flag.Queued;

    if (w.fn === null || (flags & Flag.Wake) === 0) {
      w.flags = flags;
      continue;
    }
    w.flags = flags & ~Flag.Wake;

    try {
      if ((flags & (Flag.Stale | Flag.Fell)) !== 0) {
        try {
          if ((check(w, flags) & Flag.Dirty) === 0) continue;
        } catch (error) {
          w.flags |= Flag.Stale;
          throw error;
        }
      }
      const cleanup = w.value;

      if (typeof cleanup === "function") {
        w.value = undefined;
        untracked(cleanup as Cleanup);

        if (w.fn === null) continue;
      }
      exec(w);
    } catch (error) {
      if (!failed) failure = error;

      failed = true;
    }
  }
  head = 0;

  if (mask >= Limit.Trim) {
    if (taken + taken < mask >> 1) {
      if (taken > calm) calm = taken;

      if ((spare += taken) > mask) {
        // Cut the empty ring to KEEP slots, or to the power of two above
        // 2 * calm.
        let length = Limit.Keep;

        while (length < calm + calm) length += length;

        queue.length = length;
        mask = length - 1;
        spare = calm = 0;
      }
    } else spare = calm = 0;
  }
  hold = 0;

  if (failed) throw failure;
}

/**
 * The outermost batch end runs what the body deferred, also when the body
 * threw; then the body's error is the batch's error (F5), and a deferred
 * watcher's failure leaves only that watcher cold (F3). Inside a drain the
 * drain runs it.
 */
export function batch<T>(fn: () => T): T {
  hold += Hold.Batch;
  let value: T;

  try {
    value = fn();
  } catch (error) {
    if ((hold -= Hold.Batch) === 0) {
      try {
        flush();
      } catch {
        // F5: a later error does not replace the body's.
      }
    }
    throw error;
  }
  if ((hold -= Hold.Batch) === 0) flush();

  return value;
}

/** Slots the queue holds now (tests). */
export function queueLength(): number {
  return queue.length;
}
