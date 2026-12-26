// Node, edge and the intrusive lists.
// Nine fields a node, seven an edge. No versions and no clock: a source that changes says so on itself, or on the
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
  /** While a reader indexes its sources: this source's edge to it. */
  slot: Edge | null;
}

export interface Edge {
  readonly from: Node;
  /** Place in the reader's list, strictly increasing along it, and the bits. */
  pos: number;
  nextDep: Edge | null;
  readonly to: Node;
  nextSub: Edge | null;
  prevDep: Edge | null;
  prevSub: Edge | null;
}

export const enum Bit {
  /** The source has news, and the question about it has no answer yet. */
  News = 1,
  /** The source has changed since its reader read it (see also Flag.Fresh). */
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
  /** Unread, and skipped once in this run (a hint: where to look for it). */
  Skipped = 64,
  All = 127,
  /** The least distance between two places. */
  Unit = 128,
  Place = ~127,
  /** The distance an appended edge gets. */
  Step = 8 * Unit,
  /** How far the unread edges go when there is no room before them. */
  Far = (1 << 18) * Unit,
  Max = 0x3fffffff & ~127,
  /**
   * Causes get names as long as there are more places than this to every one of them: else the list is looked through. A place
   * says how long a list is: one with `d` edges ends between d and, if nobody has moved them, 8 d units.
   */
  Crowd = 16 * Step,
}

export const enum Flag {
  // What a node at rest may have: `flags < Stale` says that nothing is to be done.
  Watch = 1 << 0,
  Auto = 1 << 1,
  Queued = 1 << 2,
  /** Turned over by every run that goes well: see Bit.Even. */
  Odd = 1 << 3,
  Kind = Watch | Auto | Queued | Odd,
  /**
   * The last run of a computed has changed its value, and there has been no news since: every edge that still has news belongs
   * to a reader of the old value. The next news writes this on those edges (`pass`, `line`), since from then on all have some.
   */
  Fresh = 1 << 4,
  Rest = Kind | Fresh,
  /**
   * There is a cause to look at. While a question to the node is in progress: news has come during it. On a node
   * whose question has failed: news of what the failure rests on (D7, D8).
   */
  Stale = 1 << 5,
  /** A run is owed, whatever the sources say (F1, F4). */
  Dirty = 1 << 6,
  /** A run is on the stack. */
  Busy = 1 << 7,
  /** A validation is on the stack. */
  Asked = 1 << 8,
  /** The last validation has failed, and stands where it did. */
  Halted = 1 << 9,
  /** The last run has failed. */
  Fell = 1 << 10,
  /** It had read nothing: it rests on the sources of the last run that went well. */
  Void = 1 << 18,
  /** `cause` is an array. */
  Many = 1 << 11,
  /** The causes have no names: look through the sources. */
  Lost = 1 << 12,
  /** The run in progress has put its sources' edges into their slots. */
  Indexed = 1 << 13,
  /** Every cause is a signal that was written: whichever is first in read order, it decides (D1). */
  Due = 1 << 14,
  /** Everybody has heard, and causes get no names: more news changes nothing here. */
  Quiet = 1 << 15,
  /** Reads of the run in progress are out of order: ask the sources first which edge it is. */
  Mixed = 1 << 17,
  /** A reader hears of the node again although it is unsettled (`reopen`). */
  Ajar = 1 << 16,
  Active = Busy | Asked,
  Pending = Stale | Dirty | Halted,
  Pull = Pending | Active,
  /** What the beginning of a question takes off. */
  Before = Fresh | Stale | Halted | Due | Quiet | Ajar,
  AutoQueued = Auto | Queued,
}

export const KEEP = 256;
export const TRIM = 512;
/** Budget of every bounded search. */
export const SCAN = 8;
/** Budget of the search from the end of a reader's list. */
export const TAIL = 2;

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

/** The place between `last` and `next`, two neighbours. */
export function placeAfter(
  c: Node,
  last: Edge | null,
  next: Edge | null,
): number {
  const low = last === null ? 0 : last.pos & Bit.Place;

  if (next === null)
    return low <= Bit.Max - Bit.Step ? low + Bit.Step : compact(c, last);

  const room = (next.pos & Bit.Place) - low;

  if (room >= 2 * Bit.Step) return low + Bit.Step;
  if (room > Bit.Unit) return low + Bit.Unit;
  return respace(c, last, next, low);
}

/** No room before `next`. The first few edges with room for more among them are spread evenly; if there are none, all unread ones go. */
function respace(c: Node, last: Edge | null, next: Edge, low: number): number {
  let e: Edge | null = next.nextDep;

  for (let j = 2; j <= SCAN; j++) {
    const room = (e === null ? Bit.Max : e.pos & Bit.Place) - low;

    if (room >= j * (4 * Bit.Unit)) {
      const even = ((room / j) | 0) & Bit.Place;
      const step = even < Bit.Step ? even : Bit.Step;
      let k = low;

      for (let x: Edge | null = next; x !== e; x = x!.nextDep) {
        if (__STATS__) stats.indexed++;
        k += step;
        x!.pos = k | (x!.pos & Bit.All);
      }
      return low + Bit.Unit;
    }
    if (e === null) break;
    e = e.nextDep;
  }
  return farther(c, last, next, low, false);
}

/** Every unread edge goes far off, and, if asked for, into its source's slot: one walk for both. */
export function farther(
  c: Node,
  last: Edge | null,
  next: Edge,
  low: number,
  claim: ((s: Node, e: Edge) => void) | false,
): number {
  let k = low + Bit.Far;

  if (__STATS__ && claim === false) stats.sweeps++;
  for (let x: Edge | null = next; x !== null; x = x.nextDep) {
    if (__STATS__) stats.indexed++;
    if (claim !== false) claim(x.from, x);
    if (k < Bit.Max - Bit.Step) k += Bit.Step;
    x.pos = k | (x.pos & Bit.All);
  }
  return k < Bit.Max - Bit.Step ? low + Bit.Step : compact(c, last);
}

/** The places have run out: the whole list again, the unread ones far off if that leaves room for them. */
function compact(c: Node, last: Edge | null): number {
  let d = 4;

  for (let e = c.firstDep; e !== null; e = e.nextDep) d++;
  // Half of them stay free, so that this does not come again before many more edges have.
  const step = Math.max(
    Bit.Unit,
    Math.min(Bit.Step, (((Bit.Max - Bit.Far) / d) | 0) >> 1) & Bit.Place,
  );
  let k = 0;
  let place = Bit.Unit;

  if (last === null) k = Bit.Far;
  for (let e = c.firstDep; e !== null; e = e.nextDep) {
    if (__STATS__) stats.indexed++;
    k += step;
    e.pos = k | (e.pos & Bit.All);
    if (e === last) {
      place = k + Bit.Unit;
      if (e.nextDep === null) place = k + step;
      k += Bit.Far;
    }
  }
  return place;
}

export function putDep(
  c: Node,
  e: Edge,
  last: Edge | null,
  next: Edge | null,
): void {
  e.prevDep = last;
  e.nextDep = next;
  if (last !== null) last.nextDep = e;
  else c.firstDep = e;
  if (next !== null) next.prevDep = e;
  else c.lastDep = e;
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

  e.pos = placeAfter(c, last, next) | (e.pos & Bit.All);
  e.prevDep = last;
  e.nextDep = next;
  if (last !== null) last.nextDep = e;
  else c.firstDep = e;
  next.prevDep = e;
}

/** The first unread edge goes to the end. */
export function deferDep(c: Node, next: Edge): void {
  takeDep(c, next);
  const tail = c.lastDep;
  const place = placeAfter(c, tail, null);
  putDep(c, next, tail, null);
  next.pos = place | (next.pos & Bit.All);
}

/** Out of the source's list. An edge that is gone has no bits, so that its name says nothing. */
export function unlinkSub(e: Edge): void {
  if (__STATS__) stats.unlinks++;
  takeSub(e.from, e);
  e.pos &= Bit.Place;
  if (e.to.cause === e) e.to.cause = null;
  // Old garbage must not keep newer edges alive.
  e.prevSub = e.nextSub = null;
}

/** Every edge of `c` after `last` (all of them when null). */
export function cutDeps(c: Node, last: Edge | null): void {
  let e = last === null ? c.firstDep : last.nextDep;

  if (e === null) return;
  if (last === null) c.firstDep = null;
  else {
    last.nextDep = null;
    // A source that changes places with the one cut in every run needs room for the next one.
    const place =
      last.prevDep === null
        ? Bit.Step
        : (last.prevDep.pos & Bit.Place) + Bit.Step;

    if (place < Bit.Max) last.pos = place | (last.pos & Bit.All);
  }
  c.lastDep = last;
  e.prevDep = null;

  for (; e !== null; e = e.nextDep) unlinkSub(e);
}
