// Node, edge and the intrusive lists.
// Nine fields a node, seven an edge. No versions and no clock: a source that changes says so on the
// edges to its readers, and what is left of a moment is the place of an edge in its reader's list.
import { stats } from "./instrumentation";

export type Flags = number;
export type NodeFn = (prev: unknown) => unknown;
export type Cleanup = () => unknown;

export interface Node {
  flags: Flags;
  value: unknown;
  /** null for a signal and for a disposed node. */
  fn: NodeFn | null;
  /** The sources in read order: first and last. */
  firstDep: Edge | null;
  lastDep: Edge | null;
  /** The readers. Its prevSub is the last one: circular backwards only. */
  firstSub: Edge | null;
  /**
   * Not null: the open edges stand first, and this is the first shut one, so news stops here. Null: they stand as
   * they were made, and news passes the shut ones by; it draws the line when they are many (`mark`).
   */
  bound: Edge | null;
  /**
   * Index of the causes: the edge that had news last (a hint, its bits decide), or, with MANY, an array of
   * them. After a halted validation the edge it stands at: the only one, or the first of the array.
   */
  cause: Edge | Edge[] | null;
  /** One of its edges to a reader: to the one that runs and has indexed its sources, or to the one a validation has come down from. */
  slot: Edge | null;
}

/**
 * A class, because of its two nodes: V8 keeps in mind what `from` and `to` are if a constructor sets them, and a step from an
 * edge to a node checks nothing. With a literal it forgets that when it makes the second edge.
 */
export class Edge {
  declare readonly from: Node;
  /** Place in the reader's list, never falling along it, and the bits. */
  declare pos: number;
  declare nextDep: Edge | null;
  declare readonly to: Node;
  declare nextSub: Edge | null;
  declare prevDep: Edge | null;
  declare prevSub: Edge | null;

  constructor(
    from: Node,
    pos: number,
    nextDep: Edge | null,
    to: Node,
    nextSub: Edge | null,
    prevDep: Edge | null,
    prevSub: Edge | null,
  ) {
    this.from = from;
    this.pos = pos;
    this.nextDep = nextDep;
    this.to = to;
    this.nextSub = nextSub;
    this.prevDep = prevDep;
    this.prevSub = prevSub;
  }
}

/**
 * News and Shut may be missing on the edge of a node with one cause (`Flag.Stale`): the node says it, and an edge need not
 * be written for every news. Where they matter to somebody else they are there: in a list with a line, and as soon as the
 * node has a second cause or is heard again (`spell`).
 */
export const enum Bit {
  /** The source has news, and the question about it has no answer yet. */
  News = 1,
  /** The source has changed since its reader read it. */
  Changed = 2,
  /** Nothing more is sent through. */
  Shut = 4,
  /** What an answer takes off. */
  Live = News | Changed | Shut,
  /**
   * Made in a run while the reader's Flag.Odd was off, or on. A run that goes well turns the flag over, and the next read
   * takes the mark off; so an edge whose mark agrees with the flag has been read by failed runs only: it is bare. It wakes, and its
   * source is not asked for (F3, L3).
   */
  Even = 8,
  Odd = 16,
  /** The last run has failed, and this is what it had read (D7). */
  Ground = 32,
  /** Unread, and a read has gone past it once: the second time it goes to the end of the list. */
  Skipped = 64,
  All = 127,
  /** One place. */
  Unit = 128,
  Place = ~127,
  Max = 0x3fffffff & ~127,
  /** Causes get names as long as the list has more places than this for every one of them: else it is looked through. */
  Crowd = 16 * Unit,
}

export const enum Flag {
  // What a node at rest may have. `flags < Stale` says that nothing is to be done: a higher flag never stands without one of `Pull`.
  // One comparison with a small number, where the mask would not fit in a byte and `peek` would be too long to be inlined always.
  Watch = 1 << 0,
  Auto = 1 << 1,
  Queued = 1 << 2,
  /** Turned over by every run that goes well: see Bit.Even. */
  Odd = 1 << 3,
  /** Neighbours in the list of its sources may share a place (`order`). */
  Loose = 1 << 4,
  Kind = Watch | Auto | Queued | Odd | Loose,
  /**
   * There is a cause to look at. While a question to the node is in progress: news has come during it. On a node
   * whose question has failed: news of what the failure rests on (D7, D8).
   */
  Stale = 1 << 5,
  /**
   * Every cause is a signal that was written: whichever is first in read order, it decides (D1). `Stale <= flags < Dirty`
   * says that there is one cause and nothing else to be done. The cause is in `cause`, and its edge need not say so.
   */
  Due = 1 << 6,
  /** A run is owed, whatever the sources say (F1, F4). */
  Dirty = 1 << 7,
  /** A run is on the stack. */
  Busy = 1 << 8,
  /** A validation is on the stack. */
  Asked = 1 << 9,
  /** The last validation has failed, and stands where it did. */
  Halted = 1 << 10,
  /** The last run has failed. */
  Fell = 1 << 11,
  /** `cause` is an array. */
  Many = 1 << 12,
  /** The causes have no names: look through the sources. */
  Lost = 1 << 13,
  /** Everybody has heard, and causes get no names: more news changes nothing here. */
  Quiet = 1 << 14,
  // From here on they are for rare paths.
  /** The run that failed had read nothing: it rests on the sources of the last run that went well. */
  Void = 1 << 15,
  /** A reader hears of the node again although it is unsettled (`reopen`). */
  Ajar = 1 << 16,
  /** The run in progress has put its sources' edges into their slots. */
  Indexed = 1 << 17,
  /** Reads of the run in progress are out of order: ask the sources first which edge it is. */
  Mixed = 1 << 18,
  /** A read of the run in progress has thrown. */
  Missed = 1 << 19,
  Active = Busy | Asked,
  Pending = Stale | Dirty | Halted,
  /** A run, whatever the causes: it is due already, or each of them is a signal that was written. */
  Owed = Dirty | Due,
  Pull = Pending | Active,
  /** What the beginning of a question takes off. */
  Before = Stale | Halted | Due | Quiet | Ajar,
  /** The end of a run has more to do than to commit. */
  After = Stale | Many | Indexed | Missed,
  AutoQueued = Auto | Queued,
}

export const KEEP = 256;
export const TRIM = 512;
/** Budget of every bounded search. */
export const SCAN = 8;
/** Budget of the search from the end of a reader's list. */
export const TAIL = 2;
/** What a push knows of the list it goes through. Less than these: so many shut edges passed by, and no line. */
export const enum Way {
  /** SCAN + 1: the line was drawn on the way, and open edges may still come. */
  Drawn = 9,
  /** The line was there: the first shut edge is the end. */
  Lined = 10,
  /** Here it is. */
  End = 11,
}

/** The mark of an edge made now: with it, the edge is bare until a run of its reader goes well. */
export function born(f: Flags): number {
  return (f & Flag.Odd) === 0 ? Bit.Even : Bit.Odd;
}

export function createNode(
  fn: NodeFn | null,
  value: unknown,
  flags: Flags,
): Node {
  return {
    flags,
    value,
    fn,
    firstDep: null,
    lastDep: null,
    firstSub: null,
    bound: null,
    cause: null,
    slot: null,
  };
}

// ------------------------------------------------------- the readers of a source

/** `e` before `at`, or last. */
export function putSub(s: Node, e: Edge, at: Edge | null): void {
  const first = s.firstSub;

  e.nextSub = at;
  if (first === null) {
    s.firstSub = e;
    e.prevSub = e;
  } else if (at === null) {
    const tail = first.prevSub!;
    tail.nextSub = e;
    e.prevSub = tail;
    first.prevSub = e;
  } else {
    const before = at.prevSub!;
    e.prevSub = before;
    at.prevSub = e;
    if (at === first) s.firstSub = e;
    else before.nextSub = e;
  }
}

function takeSub(s: Node, e: Edge): void {
  const before = e.prevSub!;
  const after = e.nextSub;

  if (s.bound === e) s.bound = after;
  if (e === s.firstSub) s.firstSub = after;
  else before.nextSub = after;
  if (after !== null) after.prevSub = before;
  else if (s.firstSub !== null) s.firstSub.prevSub = before;
}

/** News may come through a shut edge again. */
export function hear(e: Edge): void {
  const s = e.from;

  e.pos &= ~Bit.Shut;
  if (s.bound === null) return;
  if (s.bound === e) {
    s.bound = e.nextSub;
    return;
  }
  if (__STATS__) stats.moved++;
  takeSub(s, e);
  putSub(s, e, s.bound);
}

/** Not any more: one edge alone. */
export function shut(e: Edge): void {
  const s = e.from;

  if ((e.pos & Bit.Shut) !== 0) return;
  e.pos |= Bit.Shut;
  if (s.bound === null) return;
  if (e.nextSub !== s.bound) {
    if (__STATS__) stats.moved++;
    takeSub(s, e);
    putSub(s, e, s.bound);
  }
  s.bound = e;
}

// ------------------------------------------------------- the sources of a reader
//
// Places never fall along a list. An edge that comes between two others takes the place of the one before it, and one that goes
// to the end gets a place of its own. So whatever stands on a place behind the cursor's is unread, and whatever stands on one before
// it is read. Only a question which of two sources comes first needs all places to differ, and it is rare: it puts the list in
// order when it comes (`order`), at most once for every run that has left it loose.

/** Places of their own from `e` on, behind `place`. The last of them. */
export function number(e: Edge | null, place: number): number {
  if (__STATS__) stats.sweeps++;

  for (; e !== null; e = e.nextDep) {
    if (__STATS__) stats.indexed++;
    place += Bit.Unit;
    e.pos = place | (e.pos & Bit.All);
  }
  return place;
}

/** To every source a place of its own. The last of them. */
export function order(c: Node): number {
  c.flags &= ~Flag.Loose;
  return number(c.firstDep, 0);
}

/** The place behind `last`, the last edge of `c`. */
export function behind(c: Node, last: Edge | null): number {
  if (last === null) return Bit.Unit;
  if (last.pos >= Bit.Max) order(c);
  return (last.pos & Bit.Place) + Bit.Unit;
}

export function takeDep(c: Node, e: Edge): void {
  const before = e.prevDep;
  const after = e.nextDep;

  if (before !== null) before.nextDep = after;
  else c.firstDep = after;
  if (after !== null) after.prevDep = before;
  else c.lastDep = before;
}

/** `e`, somewhere behind `next`, comes between `last` and it. */
export function moveDep(c: Node, e: Edge, last: Edge | null, next: Edge): void {
  const before = e.prevDep!;
  const after = e.nextDep;

  before.nextDep = after;
  if (after !== null) after.prevDep = before;
  else c.lastDep = before;

  e.prevDep = last;
  e.nextDep = next;
  next.prevDep = e;
  if (last !== null) {
    last.nextDep = e;
    e.pos = (last.pos & Bit.Place) | (e.pos & Bit.All);
  } else {
    c.firstDep = e;
    e.pos &= Bit.All;
  }
  c.flags |= Flag.Loose;
}

/** The first unread edge, not the only one, goes to the end. */
export function deferDep(c: Node, next: Edge): void {
  takeDep(c, next);
  const tail = c.lastDep!;

  next.pos = behind(c, tail) | (next.pos & Bit.All);
  next.prevDep = tail;
  next.nextDep = null;
  tail.nextDep = next;
  c.lastDep = next;
}

/** Out of the source's list. */
export function unlinkSub(e: Edge): void {
  if (__STATS__) stats.unlinks++;
  takeSub(e.from, e);
  if (e.to.cause === e) e.to.cause = null;
  // Old garbage must not keep newer edges alive.
  e.prevSub = e.nextSub = null;
}

/** Every edge of `c` after `last` (all of them when null). */
export function cutDeps(c: Node, last: Edge | null): void {
  let e = last === null ? c.firstDep : last.nextDep;

  if (e === null) return;
  if (last === null) c.firstDep = null;
  else last.nextDep = null;
  c.lastDep = last;
  e.prevDep = null;

  for (; e !== null; e = e.nextDep) unlinkSub(e);
}
