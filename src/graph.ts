import { stats } from "./instrumentation";

// Graph types, constants and intrusive list operations.

// The aliases name different facts but do not brand numbers: versions wrap at
// MASK, and an edge's `ver` can carry a tracking or expiration marker instead.
export type Flags = number;
/** A multiple of CounterLimit.Unit: the low bits belong to edges (`Birth`). */
export type Version = number;

/** A computed's or watcher's body; a signal has none. */
export type NodeFn = (prev: unknown) => unknown;
/** A watcher's cleanup, run untracked. */
export type Cleanup = () => unknown;

export interface Node {
  flags: Flags;
  value: unknown;
  /** Bumps on every Object.is-visible change of value. */
  ver: Version;
  /** null for a signal and for a disposed node. */
  fn: NodeFn | null;
  /** First and last dependency edges, in read order. */
  firstDep: Edge | null;
  lastDep: Edge | null;
  /**
   * First subscriber edge, in birth order. Its prevSub is the LAST subscriber,
   * not null: the list is circular backwards only. Walk it forwards (nextSub
   * ends at null); a backward walk must stop at firstSub, or it loops.
   */
  firstSub: Edge | null;
  /**
   * An exact edge certificate; its immutable ends tell which.
   * - `witness.from === this` (slot): while a reader indexes, this node's
   *   edge into that reader. Tracking depends on it.
   * - `witness.to === this` (cause): the last edge kept as this node's
   *   cause, a retained identity. It certifies only while STALE and not
   *   UNCERTIFIED: then it is the one edge whose mark made this node STALE,
   *   every other source is settled at its observed version, and a
   *   validation may start at this edge and end once it resolves unchanged.
   *   It is kept across waves, so a later wave through the same edge stores
   *   nothing.
   * A slot displaces a cause, never the reverse: the cause is only an
   * optimization. Dropped when the edge is unlinked (`unlinkSub`), so a
   * cause is always one of this node's dependencies. `advance` relies on
   * that: a cut cause would keep its authority and send a validation to a
   * former source (T1, D1). The drop also retains nothing (S4).
   * UNCERTIFIED decides whether a live cause is trusted.
   */
  witness: Edge | null;
}

/**
 * A class for the sake of `from` and `to`. V8 keeps the class of the objects a
 * field has held if a constructor stores them, and then a step from an edge to
 * its node needs no check. An object literal forgets it at its second
 * allocation. The order of the stores is the object layout: what each walk
 * reads sits together.
 */
export class Edge {
  declare readonly from: Node;
  /**
   * Observed version, EXPIRED after wrap, or an unread tracking marker; in the
   * low bits, whatever the rest says, the edge's birth (`Birth`).
   */
  declare ver: number;
  /** Neighbours in the consumer's dependency list: nextDep and prevDep. */
  declare nextDep: Edge | null;
  declare readonly to: Node;
  /**
   * Neighbours in the source's subscriber list: nextSub and prevSub. prevSub
   * is the predecessor, except on the source's firstSub, where it is the last
   * subscriber (the tail: attach appends there). Null only on a detached edge.
   */
  declare nextSub: Edge | null;
  declare prevDep: Edge | null;
  declare prevSub: Edge | null;

  constructor(
    from: Node,
    ver: number,
    nextDep: Edge | null,
    to: Node,
    prevDep: Edge | null,
    prevSub: Edge | null,
  ) {
    this.from = from;
    this.ver = ver;
    this.nextDep = nextDep;
    this.to = to;
    this.nextSub = null;
    this.prevDep = prevDep;
    this.prevSub = prevSub;
  }
}

/** Shared LIFO of the kernel's walks: resume edges and displaced slot cells. */
export type WorkStack = (Edge | null)[];

// Flag layout and constants used by the kernel and host.
export const enum Flag {
  /** A source below may have changed; a watcher must validate. */
  Stale = 1 << 0,
  /** Must run: first run, failed run, or a direct source changed. */
  Dirty = 1 << 1,
  /** Its run is on the stack. */
  Busy = 1 << 2,
  /** Interrupted computed validation. A demand rechecks it and a push passes through. */
  Unverified = 1 << 3,
  /** A watcher: handed to the host, never read. */
  Watch = 1 << 4,
  /** Woken by signals only; computed sources need no validation. */
  Woken = 1 << 5,
  /**
   * Development builds only (C1 is a precondition): a computed whose
   * validation is on the stack, no longer STALE and not yet clean. WOKEN's
   * bit, so every mask stays a byte: WOKEN is a watcher's, CHECKING a
   * computed's, and no node is both. A production build never sets it, so
   * a mask that tests it is inert there.
   */
  Checking = 1 << 5,
  /** Host policy: scheduled by the reference host. */
  Auto = 1 << 6,
  /**
   * A computed's `witness` has no authority over this wave: a second edge
   * marked it, or a direct write reached it while it ran (P5). One bit, not
   * a null `witness`, so that the cause's identity outlives the wave; a node
   * that drops it instead stores it again on every wave (research/LOG.md,
   * "Cause bookkeeping after T1"). The next first mark clears it; at rest
   * it means nothing. AUTO's bit, which is a watcher's.
   */
  Uncertified = 1 << 6,
  /** Host policy: already in its queue. */
  Queued = 1 << 7,
  /**
   * The last run failed (F1, F3). Until one succeeds, a watcher's committed
   * computeds can be pending without a mark on it: the failed run cleared the
   * mark its cleanup left (no hot retry), and a computed that failed itself
   * leaves none. So the next delivery validates, whatever woke it (P4). Not a
   * reason to run or to be delivered: no mask of those has it.
   */
  Fell = 1 << 8,
  /**
   * The phase, one of the two: every successful run turns it over. The births
   * of the present phase are tentative (`born`). A signal's means nothing.
   */
  Even = 1 << 9,
  Odd = 1 << 10,
  Phase = Even | Odd,
  /**
   * The failed run before this one left tentative edges. Without it no unread
   * edge is tentative, so a failure looks at none (`fail`).
   */
  Bare = 1 << 11,
  // Pull masks. Computed push suppression tests STALE alone.
  Validate = Stale | Unverified,
  Pending = Validate | Dirty,
  Active = Busy | Checking,
  Pull = Pending | Active,
  // Checking and Woken share a bit on computed nodes and watchers, respectively.
  PendingMarked = Pending | Checking,
  Wake = Stale | Woken,
  AutoQueued = Auto | Queued,
}

/** Versions wrap inside the SMI range, and leave the low bits to `Birth`. */
export const enum CounterLimit {
  Unit = 1 << 2,
  Mask = 0x3fffffff & ~3,
}

/**
 * The low bits of edge.ver: whether failed runs alone have read this edge, so
 * that it is tentative. An edge is born with the mark of its reader's phase
 * (`born`), and is tentative while the two agree. A success turns the phase
 * over, which commits every edge at once, and the next read takes the mark
 * off. A success cuts what it has not read, so no mark lives through two of
 * them, and two phases are enough: there is no counter to wrap. Each phase has
 * a bit of its own, so `ver & born(flags)` is the mark if it is of the present
 * phase, and nothing otherwise.
 */
export const enum Birth {
  Mask = 3,
  /** From the phase in a node's flags to the mark. */
  Shift = 9,
  /** The rest of edge.ver: a version, or one of the markers below. */
  Rest = ~3,
}

// Markers are negative, with the low bits clear for `Birth`.
/** edge.ver of an edge the marked or indexed run has not read yet. */
export const UNREAD = -4;
/**
 * edge.ver of an unread edge a read has skipped once in this pass (`skip` in
 * the kernel). Like UNREAD it only stands where the old version is never
 * read: a read overwrites it, a successful run cuts what is left unread, and
 * a failed one leaves its node DIRTY.
 */
export const SKIPPED = -8;
/** An observation from before the producer's current version cycle. */
export const EXPIRED = -12;
/** Scan budget of every bounded search: a constant keeps a run linear. */
export const SCAN = 8;
/**
 * Budget of the scan from the end of a reader's list (LOG 47). Skipped edges
 * go to the end in skip order, so the latest is last: a swap, a reversal and
 * a source moved to the front find theirs there. Each absent source pays the
 * whole budget, so it is small.
 */
export const TAIL = 2;
/**
 * Work-stack (and host-queue) slots kept at rest, and the length past which the outermost
 * walk's end cuts the stack back to them. The gap keeps walks only a little
 * deeper than KEEP from cutting and regrowing on every pass.
 */
export const KEEP = 256;
export const TRIM = 512;

// Intrusive graph operations independent of the execution context.

export function createNode(fn: Node["fn"], value: unknown, flags: Flags): Node {
  return {
    flags: flags | Flag.Even,
    value,
    ver: 0,
    fn,
    firstDep: null,
    lastDep: null,
    firstSub: null,
    witness: null,
  };
}

/** The mark of an edge a run with these flags makes: tentative until a success. */
export function born(f: Flags): number {
  return (f >> Birth.Shift) & Birth.Mask;
}

/** Move an unread edge (strictly after `next`) up to the cursor. */
export function moveDep(c: Node, e: Edge, last: Edge | null, next: Edge): void {
  const before = e.prevDep!;
  const after = e.nextDep;
  before.nextDep = after;

  if (after !== null) after.prevDep = before;
  else c.lastDep = before;

  e.prevDep = last;
  e.nextDep = next;

  if (last !== null) last.nextDep = e;
  else c.firstDep = e;
  next.prevDep = e;
}

/**
 * A read found `e` past `next`, the edge under the cursor: `next` goes to the
 * end of the list (read later or never, see `miss`), and `e`, unless it was
 * right behind `next`, moves to the cursor, after `last`.
 */
export function skipDep(c: Node, last: Edge | null, next: Edge, e: Edge): void {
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
  if ((tail.ver & Birth.Rest) === UNREAD)
    next.ver = UNREAD | (next.ver & Birth.Mask);

  if (e !== after) moveDep(c, e, last, after);
}

/** Remove every edge of `c` after `last` (all of them when null). */
export function cutDeps(c: Node, last: Edge | null): void {
  let e = last === null ? c.firstDep : last.nextDep;

  if (e === null) return;

  if (last === null) c.firstDep = null;
  else last.nextDep = null;
  c.lastDep = last;
  // The cut head's back pointer would tie this garbage to the live list, and
  // so to garbage cut later: old garbage keeps newer garbage alive.
  e.prevDep = null;

  for (; e !== null; e = e.nextDep) unlinkSub(e);
}

/** Take an edge out of its source's subscriber list. */
export function unlinkSub(e: Edge): void {
  if (__STATS__) stats.unlinks++;

  // A cause leaves with its edge: `advance` trusts only a dependency.
  if (e.to.witness === e) e.to.witness = null;

  const s = e.from;
  const before = e.prevSub!;
  const after = e.nextSub;

  if (e === s.firstSub) s.firstSub = after;
  else before.nextSub = after;

  if (after !== null) after.prevSub = before;
  else if (s.firstSub !== null) s.firstSub.prevSub = before;
  // Subscribers are in birth order, so an old removed edge would point at a
  // much younger one and keep it (and its watcher) alive across scavenges.
  e.prevSub = null;
  e.nextSub = null;
}
