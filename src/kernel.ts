// The machine: propagation, validation, runs and tracking.
//
// Every question to a node, a run or a validation, has a place: the last source it has read or asked. News is
// for the readers of the node if it came up to that place. While the question is in progress news is only recorded
// (STALE, LOST), and its end looks at what is left; so a node in progress has its place on the stack and no field for it.
// A question that has failed keeps its place: the edge a validation stands at (HALTED), or the edges a run
// had read (FELL, Bit.Ground). This is all there is to P5, D6, D7 and D8.
import {
  Bit,
  Edge,
  Flag,
  KEEP,
  SCAN,
  TAIL,
  TRIM,
  Way,
  born,
  cutDeps,
  deferDep,
  hear,
  moveDep,
  number,
  order,
  putSub,
  shut,
  takeDep,
  unlinkSub,
} from "./graph";
import type { Flags, Node } from "./graph";
import { stats } from "./instrumentation";

export { createNode } from "./graph";
export { stats } from "./instrumentation";

let active: Node | null = null;
/** The place of the run in progress. */
let cursor: Edge | null = null;
/** Edges to go on with (mark, rearm), and cells that others have displaced from the slots: indexed runs, on top of a null each, and validations. */
const stack: (Edge | null)[] = new Array<Edge | null>(KEEP).fill(null);
let top = 0;
let peak = 0;
/** Of the runs in progress: the edges whose read threw. */
const missed: (Edge | null)[] = new Array<Edge | null>(16).fill(null);
let misses = 0;
let wake: (w: Node) => void = () => {};

export function onWake(fn: (w: Node) => void): void {
  wake = fn;
}
export function idle(): boolean {
  return active === null && top === 0 && misses === 0;
}
export function stackHighWater(): number {
  return stack.length > peak ? stack.length : peak;
}
export function stackLength(): number {
  return stack.length;
}
export function missedLength(): number {
  return missed.length;
}
function trim(): void {
  if (stack.length > TRIM && top === 0) {
    if (__STATS__ && stack.length > peak) peak = stack.length;
    stack.length = KEEP;
  }
}

// ---------------------------------------------------------------- news

export function write(s: Node, value: unknown): boolean {
  const old = s.value;

  // Object.is, spelled out (P1).
  if (
    old === value
      ? value !== 0 || 1 / (old as number) === 1 / (value as number)
      : old !== old && value !== value
  )
    return false;

  s.value = value;

  let e = s.firstSub;

  if (e === null) return false;

  let way = s.bound === null ? 0 : line(s, e);

  if (way < 0) return true;

  for (; e !== null; e = e.nextSub) {
    const n: Node = e.to;
    const f = n.flags;

    if (f < Flag.Stale) {
      if (__STATS__) stats.marks++;
      n.flags = f | Flag.Stale | Flag.Due;
      if (n.cause !== e) n.cause = e;
      if (way >= Way.Drawn) e.pos |= Bit.Live;
    } else if ((way = more(n, e, f, way, Bit.Live)) >= 0) {
      if (way === Way.End) break;
      continue;
    } else way = ~way;

    if ((f & Flag.Watch) !== 0) wake(n);
    else tell(n);
  }
  return true;
}

/**
 * News through `e` to a node that has some already, or is asked. `news`: what an edge says that is shut, Bit.Live for a signal's.
 * What the push knows of its list from here on, or the complement of that: then it is for the readers of `n` too.
 */
function more(n: Node, e: Edge, f: Flags, way: number, news: number): number {
  const p = e.pos;

  if ((p & Bit.Shut) !== 0 || (f < Flag.Dirty && n.cause === e))
    return pass(e, way, news);
  if (__STATS__) stats.marks++;
  e.pos = p | news;
  return second(n, e, p, f, news) ? ~way : way;
}

/** Is it for the readers of `n` too? `p`: the bits of `e` before. */
function second(n: Node, e: Edge, p: number, f: Flags, news: number): boolean {
  if ((f & Flag.Quiet) !== 0 && ((f & Flag.Due) === 0 || news === Bit.Live))
    return false;
  if (f < Flag.Dirty) {
    spell(n, f);
    // The readers have heard of the first cause. Two signals: whichever comes first, it decides. Few sources (see `name`): they
    // are looked through.
    if (
      (f & Flag.Due) !== 0
        ? news === Bit.Live
        : (f & ~Flag.Odd) === Flag.Stale && n.lastDep!.pos < 2 * Bit.Crowd
    ) {
      n.flags = f | Flag.Lost | Flag.Quiet;
      return false;
    }
  }
  return heard(n, e, p, f);
}

/** Until now only `n` knows its one cause. The edge says it too from here on. */
function spell(n: Node, f: Flags): void {
  (n.cause as Edge).pos |=
    (f & Flag.Due) !== 0 ? Bit.Live : Bit.News | Bit.Shut;
}

/**
 * A push passes `e` by, which is shut. Where they are many the line is drawn, before the first: at the end all of them are
 * shut. The edges of a list with a line say so themselves.
 */
function pass(e: Edge, way: number, news: number): number {
  if (__STATS__) stats.passed++;

  if (way === Way.Lined) return Way.End;
  if (way < SCAN) return way + 1;
  if (way === SCAN) {
    const s = e.from;

    s.bound = s.firstSub;
    for (let x = s.firstSub!; x !== e; x = x.nextSub!) x.pos |= news;
  }
  e.pos |= news;
  return Way.Drawn;
}

/** `n` has news: its open edges carry it on, and are shut. */
function tell(n: Node): void {
  const e = n.firstSub;

  if (e === null) return;

  const way = n.bound === null ? 0 : line(n, e);

  if (way >= 0) mark(e, way);
}

/** There is a line, and the open edges stand before it: all of them will be shut now. Below zero: there are none. */
function line(n: Node, first: Edge): number {
  if ((first.pos & Bit.Shut) !== 0) return -1;
  n.bound = first;
  return Way.Lined;
}

/**
 * News through the open edges from `first` on, and on from their readers, depth first. In a list without a line the shut
 * ones are passed by (`pass`). An edge to go on from waits on the stack.
 */
function mark(first: Edge, way: number): void {
  const base = top;
  let e: Edge | null = first;

  for (;;) {
    while (e !== null) {
      const n: Node = e.to;
      const f = n.flags;

      if (f < Flag.Stale) {
        // Its one cause: that is said here, and not on the edge.
        if (__STATS__) stats.marks++;
        n.flags = f | Flag.Stale;
        if (n.cause !== e) n.cause = e;
        if (way >= Way.Drawn) e.pos |= Bit.News | Bit.Shut;
      } else if ((way = more(n, e, f, way, Bit.News | Bit.Shut)) >= 0) {
        if (way === Way.End) break;
        e = e.nextSub;
        continue;
      } else way = ~way;

      if ((f & Flag.Watch) !== 0) wake(n);
      else {
        const subs: Edge | null = n.firstSub;

        if (subs !== null) {
          const below = n.bound === null ? 0 : line(n, subs);

          if (below >= 0) {
            const next: Edge | null = e.nextSub;

            if (next !== null) {
              stack[top++] = next;
              if (way >= Way.Drawn) keep(way);
            }
            way = below;
            e = subs;
            continue;
          }
        }
      }
      e = e.nextSub;
    }

    if (top === base) return trim();
    e = stack[--top] as Edge | null;
    way = 0;
    if (e === null) {
      way = kept();
      e = stack[--top] as Edge;
    }
    stack[top] = null;
  }
}

/**
 * What the push knows of a list it leaves for a while: one null on top of the edge to go on from where the line was drawn on
 * the way, two where it was there.
 */
function keep(way: number): void {
  stack[top++] = null;
  if (way === Way.Lined) stack[top++] = null;
}

/** One of them has been taken. */
function kept(): number {
  if (stack[top - 1] !== null) return Way.Drawn;
  top--;
  return Way.Lined;
}

/** News through `e` to a node that is not at rest. Is it for its readers too? `p`: the bits before. */
function heard(n: Node, e: Edge, p: number, f: Flags): boolean {
  if (n.fn === null) return false;
  if ((f & Flag.Active) !== 0) {
    arrive(n);
    return false;
  }
  if ((f & Flag.Due) !== 0) {
    // The causes so far have no names if there are two.
    n.flags = f = f & ~Flag.Due;
    if ((f & Flag.Quiet) !== 0) return false;
  }
  if ((p & Bit.News) === 0) name(n, e);
  f = n.flags;
  if (!rests(n, f, e)) return false;
  if ((f & Flag.Watch) === 0) {
    if ((f & (Flag.Stale | Flag.Ajar)) === Flag.Stale) {
      // Its readers have heard of the first cause.
      if ((f & Flag.Lost) !== 0) n.flags = f | Flag.Quiet;
      return false;
    }
  } else if (
    (f & (Flag.Stale | Flag.Lost | Flag.Halted | Flag.Fell)) ===
    (Flag.Stale | Flag.Lost)
  )
    f |= Flag.Quiet;
  n.flags = (f & ~Flag.Ajar) | Flag.Stale;
  return true;
}

/** News during a question is only recorded: its end looks at what is left (`rest`, `fail`, `halt`). */
function arrive(n: Node): void {
  n.flags |= Flag.Stale | Flag.Lost | Flag.Quiet;
}

/** Does `e` stand up to the place where the question to `n` has stopped? A watcher asks all of them (P4), so there only that place counts. */
function rests(n: Node, f: Flags, e: Edge): boolean {
  if ((f & (Flag.Halted | Flag.Fell)) === 0) return true;
  if ((f & Flag.Halted) !== 0) {
    const at =
      (f & Flag.Many) !== 0 ? (n.cause as Edge[])[0]! : (n.cause as Edge);

    return e === at || ((f & Flag.Watch) === 0 && e.pos < at.pos);
  }
  return (f & Flag.Void) !== 0
    ? (e.pos & born(f)) === 0
    : (e.pos & Bit.Ground) !== 0;
}

/** What is left of the news that came during a question is news for everybody now. */
function onward(n: Node): void {
  n.flags |= Flag.Stale;
  if ((n.flags & Flag.Watch) !== 0) wake(n);
  else tell(n);
}

/** `e` is heard again, and its source stays as unsettled as it is. */
function reopen(e: Edge): void {
  const s = e.from;
  const f = s.flags;

  if ((e.pos & Bit.Shut) !== 0) hear(e);
  if (s.fn === null || !unsettled(s)) return;
  if (f < Flag.Dirty) spell(s, f);
  s.flags = (f & ~(Flag.Quiet | Flag.Due)) | Flag.Ajar;
}

// -------------------------------------------------------------- causes

interface Names extends Array<Edge> {
  /** At most so many of them may be answered or cut. */
  waste?: number;
}

/**
 * One more cause. Where they are many for so few sources they lose their names: the sources are looked through. The last place
 * says how many sources there are if the list is in order, and a list with an array of names always is.
 */
function name(n: Node, e: Edge): void {
  let f = n.flags;
  const c = n.cause;

  if ((f & Flag.Lost) !== 0) return;
  if ((f & Flag.Many) === 0) {
    if (c === null || c === e || ((c as Edge).pos & Bit.News) === 0) {
      n.cause = e;
      return;
    }
    if ((f & Flag.Loose) !== 0) {
      order(n);
      f ^= Flag.Loose;
    }
    if (n.lastDep!.pos < 2 * Bit.Crowd) n.flags = f | Flag.Lost;
    else {
      n.cause = [c as Edge, e];
      n.flags = f | Flag.Many;
    }
  } else if (n.lastDep!.pos >= (c as Edge[]).length * Bit.Crowd)
    (c as Edge[]).push(e);
  else {
    n.cause = (f & Flag.Halted) !== 0 ? (c as Edge[])[0]! : null;
    n.flags = f ^ (Flag.Many | Flag.Lost);
  }
}

/** A run that failed has answered some of the names, or cut their edges: drop them once they may be half of all. */
function sweep(names: Names, waste: number): void {
  if ((names.waste = (names.waste ?? 0) + waste) << 1 < names.length) return;

  let k = 0;

  for (const e of names)
    if ((e.pos & Bit.News) !== 0) {
      e.pos &= ~Bit.News; // once, if it is there twice
      names[k++] = e;
    }
  names.length = k;
  for (const e of names) e.pos |= Bit.News;
  names.waste = 0;
}

const later = (a: Edge, b: Edge): number => b.pos - a.pos;

/** The first in read order comes last. Where they are few the engine's sort costs more than the whole question. */
function arrange(names: Names): void {
  if (names.length > SCAN) {
    names.sort(later);
    return;
  }
  for (let i = 1; i < names.length; i++) {
    const e = names[i]!;
    let k = i;

    for (; k !== 0 && names[k - 1]!.pos < e.pos; k--) names[k] = names[k - 1]!;
    names[k] = e;
  }
}

/** A validation of `n` begins: the first cause in read order. */
function begin(n: Node): Edge | null {
  let f = n.flags;

  if ((f & Flag.Many) !== 0) {
    const names = n.cause as Edge[];

    if ((f & Flag.Halted) !== 0) shut(names[0]!);
    if (names.length > SCAN && few(n, names.length << 2)) {
      n.cause = null;
      f ^= Flag.Many | Flag.Lost;
    } else arrange(names);
  } else if ((f & Flag.Halted) !== 0) shut(n.cause as Edge);
  n.flags = (f & ~Flag.Before) | Flag.Asked;

  if ((f & (Flag.Many | Flag.Lost)) !== 0) return proceed(n, null);

  const c = n.cause as Edge | null;

  return c !== null && (c.pos & Bit.News) !== 0 ? c : null;
}

function few(n: Node, budget: number): boolean {
  let e = n.firstDep;

  while (e !== null && --budget !== 0) e = e.nextDep;
  return e === null;
}

/** The first source with news from `e` on. */
function scan(e: Edge | null): Edge | null {
  while (e !== null && (e.pos & Bit.News) === 0) {
    if (__STATS__) stats.checks++;
    e = e.nextDep;
  }
  return e;
}

/** The next cause after the place `e`. News that came during the validation is among them if it is behind the place (D6). */
function proceed(n: Node, e: Edge | null): Edge | null {
  const f = n.flags;

  if ((f & Flag.Lost) !== 0) return scan(e === null ? n.firstDep : e.nextDep);
  if ((f & Flag.Many) !== 0) {
    const names = n.cause as Edge[];

    while (names.length !== 0) {
      const x = names.pop()!;

      if ((x.pos & Bit.News) !== 0) return x;
    }
  }
  return null;
}

/** `e` has its answer: news may come through it again. Without a line that is one store. */
function open(e: Edge): void {
  if (e.from.bound === null) e.pos &= ~Bit.Live;
  else unbar(e);
}

function unbar(e: Edge): void {
  const p = e.pos;

  e.pos = p & ~(Bit.News | Bit.Changed);
  if ((p & Bit.Shut) !== 0) hear(e);
}

/**
 * The source of `e` has settled unchanged, or it has written above itself on the way: news for the next question. Then it has
 * told its readers at the end of its own, and `e` says so.
 */
function answer(n: Node, e: Edge): void {
  if (unsettled(e.from)) n.flags |= Flag.Stale | Flag.Lost;
  else if ((e.pos & Bit.Live) !== 0) open(e);
}

function unsettled(s: Node): boolean {
  const f = s.flags;

  return f >= Flag.Stale && (f & Flag.Active) === 0;
}

/** The end of a question that went well. `f`: the flags of `n` in it. */
function rest(n: Node, f: Flags): void {
  let left = false;

  n.cause = null;
  if ((f & Flag.Stale) !== 0)
    for (let e = n.firstDep; e !== null; e = e.nextDep) {
      if (__STATS__) stats.checks++;
      if ((e.pos & Bit.News) !== 0) {
        name(n, e);
        left = true;
      }
    }
  if (left) onward(n);
}

// ---------------------------------------------------------- validation

export function peek(n: Node): unknown {
  if (n.flags >= Flag.Stale) pull(n);
  return n.value;
}

function pull(n: Node): void {
  const f = n.flags;

  if ((f & Flag.Active) !== 0) {
    if (__DEV__) throw new Error("Cycle detected");
    return;
  }
  if ((f & Flag.Owed) === 0) {
    if (f >= Flag.Dirty || (n.cause as Edge).from.flags >= Flag.Stale)
      return verify(n);

    // It has one cause, and that has settled: there is nothing to walk.
    const c = n.cause as Edge;
    const p = c.pos;

    if ((p & Bit.Live) !== 0) open(c);
    if ((p & Bit.Changed) === 0) {
      n.flags = f ^ Flag.Stale;
      return;
    }
  }
  exec(n);
}

/**
 * The causes of `root` in read order, each settled before the next; the first that has changed decides (D1). The way back up
 * is in the nodes: every one but `root` has in its slot the edge the walk has come down by. A node is on one way at most
 * (C1), and what it had in the slot, the edge to an indexed run above, comes back when the walk leaves it.
 */
function verify(root: Node): void {
  const base = top;
  let n = root;
  let e = ask(n);

  try {
    for (;;) {
      if (e !== null) {
        const s: Node = e.from;
        const f = s.flags;

        if (__STATS__) stats.checks++;
        // A source that has changed and has news again is asked first too: it may throw (D1).
        if (f >= Flag.Stale) {
          if ((f & Flag.Active) !== 0) {
            if (__DEV__ && (e.pos & Bit.Changed) === 0)
              throw new Error("Cycle detected");
          } else if ((f & Flag.Owed) !== 0) exec(s);
          else {
            if (s.slot !== null) displace(s);
            s.slot = e;
            n = s;
            e = ask(n);
            continue;
          }
        }
      } else {
        // `n` has its answer, and so has the question it was asked for.
        if (n === root) return;
        e = n.slot as Edge;
        n.slot = top === base ? null : replaced(n);
        n = e.to;
      }
      e = after(n, e);
    }
  } catch (error) {
    unwind(root, n, e as Edge, base);
    throw error;
  }
}

/** A computed is asked: its first cause in read order. None is left: it has its answer. */
function ask(n: Node): Edge | null {
  const f = n.flags;

  if (f < Flag.Dirty) {
    // One cause, and nothing else.
    n.flags = f ^ (Flag.Stale | Flag.Asked);
    return n.cause as Edge;
  }
  const e = begin(n);

  if (e === null) settle(n);
  return e;
}

/** The source of `e` has been asked: the next cause of `n`. None is left, or this one has changed: `n` has its answer. */
function after(n: Node, e: Edge): Edge | null {
  if ((e.pos & Bit.Changed) !== 0) {
    decided(n, e);
    return null;
  }
  answer(n, e);

  const f = n.flags;

  if ((f & ~Flag.Kind) === Flag.Asked) {
    // It was the only one, and nothing has come meanwhile.
    n.flags = f & Flag.Kind;
    return null;
  }
  const next = proceed(n, e);

  if (next === null) settle(n);
  return next;
}

/** The validation has failed at `e`, a source of `n`: every node on the way down stands where it did. */
function unwind(root: Node, n: Node, e: Edge, base: number): void {
  for (;;) {
    // A node whose run has failed is not asked any more: `fail` has seen to it.
    if ((n.flags & Flag.Asked) !== 0) halt(n, e);
    if (n === root) return;
    e = n.slot as Edge;
    n.slot = top === base ? null : replaced(n);
    n = e.to;
  }
}

/** The slot of `s` is needed for a while. What is in it goes to the stack: `replaced`, or the end of the run that is indexed, brings it back. */
function displace(s: Node): void {
  stack[top++] = s.slot;
}

/** What the slot of `n` had before the walk has come down to it, if anything: it is the last on the stack then. */
function replaced(n: Node): Edge | null {
  const cell = stack[top - 1] as Edge;

  if (cell.from !== n) return null;
  stack[--top] = null;
  return cell;
}

/**
 * The source of `e` has changed, and that is answered by a run, whether it reads `e` or not. The source may have news again
 * already, from its own run: then `e` stays a cause, for a run that fails before it reads anything (`rearm`).
 */
function decided(n: Node, e: Edge): void {
  if (n.fn === null) return gone(n);
  answer(n, e);
  exec(n);
}

function settle(n: Node): void {
  const f = n.flags;

  if (n.fn === null) return gone(n);
  n.flags = f & Flag.Kind;
  if ((f & (Flag.Stale | Flag.Many)) !== 0) rest(n, f);
}

/**
 * `s` has thrown. Has the error lost its ground already? Only a question that was asked can fail: where the stack was
 * too short even for that, the news of `s` is from before, and to try again at once would go on forever.
 */
function outdated(s: Node): boolean {
  const f = s.flags;

  return (
    s.fn === null ||
    ((f & (Flag.Stale | Flag.Active)) === Flag.Stale &&
      (f & (Flag.Halted | Flag.Fell)) !== 0)
  );
}

/** The validation of `n` has failed at `e`, and stands there. If what it rests on has news by now, nobody waits. */
function halt(n: Node, e: Edge): void {
  if (n.fn === null) return gone(n);

  let f = n.flags;
  let over = outdated(e.from);

  e.pos |= Bit.News;

  // News will ask which sources stand before `e` (`rests`).
  if ((f & Flag.Loose) !== 0) {
    order(n);
    f ^= Flag.Loose;
  }
  if ((f & (Flag.Lost | Flag.Many)) === Flag.Many) {
    const names = n.cause as Edge[];

    names.push(e);
    names[names.length - 1] = names[0]!;
    names[0] = e;
  } else {
    n.cause = e;
    f &= ~Flag.Many;
  }
  if (!over && (f & (Flag.Stale | Flag.Watch)) === Flag.Stale)
    for (let x = n.firstDep!; x !== e && !over; x = x.nextDep!)
      over = (x.pos & Bit.News) !== 0;

  n.flags = (f & ~(Flag.Asked | Flag.Stale | Flag.Quiet)) | Flag.Halted;
  if (over) {
    shut(e);
    onward(n);
  } else if ((e.pos & Bit.Shut) !== 0) hear(e);
}

/** A watcher that has news is asked before it runs. `before`: its flags. */
export function check(w: Node, before: Flags): Flags {
  if (before >= Flag.Dirty) return survey(w, begin(w));

  // One cause, and nothing else.
  const e = w.cause as Edge;
  const s = e.from;

  if (__STATS__) stats.checks++;
  if (s.flags >= Flag.Stale) {
    w.flags = before | Flag.Asked;

    try {
      pull(s);
    } catch (error) {
      if (w.fn !== null) halt(w, e);
      throw error;
    }
    if (w.fn === null) return 0;
    if (w.flags !== (before | Flag.Asked) || unsettled(s)) {
      // News has come meanwhile.
      if ((e.pos & Bit.Changed) !== 0) w.flags |= Flag.Dirty;
      answer(w, e);
      return survey(w, proceed(w, e));
    }
  }
  const p = e.pos;

  if ((p & Bit.Live) !== 0) open(e);
  return (w.flags =
    (before & Flag.Kind) |
    ((before & Flag.Due) !== 0 || (p & Bit.Changed) !== 0 ? Flag.Dirty : 0));
}

/** Every committed source of a watcher that has news is asked, whatever the others have said (P4). `e`: the first of them. */
function survey(w: Node, e: Edge | null): Flags {
  for (;;) {
    try {
      while (e !== null) {
        if (__STATS__) stats.checks++;
        if ((e.pos & born(w.flags)) !== 0) {
          e.pos &= ~(Bit.News | Bit.Changed);
          reopen(e);
          e = proceed(w, e);
          continue;
        }
        const s: Node = e.from;

        if (s.flags >= Flag.Stale) {
          pull(s);
          if (w.fn === null) return 0;
        }
        if ((e.pos & Bit.Changed) !== 0) w.flags |= Flag.Dirty;
        answer(w, e);
        e = proceed(w, e);
      }
    } catch (error) {
      if (w.fn !== null) halt(w, e as Edge);
      throw error;
    }
    const f = w.flags;

    if ((f & Flag.Many) !== 0) w.cause = null;
    w.flags =
      f & ~(Flag.Asked | Flag.Many | Flag.Lost | Flag.Stale | Flag.Quiet);
    if ((f & Flag.Stale) === 0) return w.flags;
    w.flags |= Flag.Lost;
    e = begin(w);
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
export function untrackedCall<A, T>(fn: (arg: A) => T, arg: A): T {
  const prev = active;
  active = null;

  try {
    return fn(arg);
  } finally {
    active = prev;
  }
}

// ---------------------------------------------------------------- runs

export function exec(n: Node): void {
  const prev = active;
  const prevCursor = cursor;

  if (__STATS__) stats.runs++;
  n.flags = (n.flags & ~(Flag.Before | Flag.Dirty | Flag.Asked)) | Flag.Busy;
  active = n;
  cursor = null;
  let value: unknown;

  try {
    value = n.fn!(n.value);
  } catch (error) {
    const last = cursor as Edge | null;

    active = prev;
    cursor = prevCursor;
    fail(n, last);
    throw error;
  }
  const last = cursor as Edge | null;

  active = prev;
  cursor = prevCursor;

  const f = n.flags;

  // One question for all that is rare (`finish`), and nothing of it is kept in a register during the run.
  if ((f & Flag.After) !== 0 || n.fn === null) return finish(n, value, last);
  if ((last === null ? n.firstDep : last.nextDep) !== null) cutDeps(n, last);
  n.flags = (f & Flag.Kind) ^ Flag.Odd;
  if (!Object.is(value, n.value)) commit(n, value);
}

/** The new value, and to every reader of the old one: it has changed. */
function commit(n: Node, value: unknown): void {
  n.value = value;

  for (let e = n.firstSub; e !== null; e = e.nextSub) {
    if (__STATS__) stats.touched++;
    e.pos |= Bit.Changed;
  }
}

/** The end of a run that went well, and has indexed its sources, had a read that threw, got news, or was the last one. */
function finish(n: Node, value: unknown, last: Edge | null): void {
  const f = n.flags;
  const live = n.fn !== null;

  if ((f & Flag.Indexed) !== 0) unindex(n);
  if ((f & Flag.Missed) !== 0) forget(n);
  if (live) {
    if ((last === null ? n.firstDep : last.nextDep) !== null) cutDeps(n, last);
    n.flags = (f & Flag.Kind) ^ Flag.Odd;
  } else gone(n);
  // A watcher disposed in its own run: the cleanup it returned is dropped (W3).
  if ((live || (f & Flag.Watch) === 0) && !Object.is(value, n.value))
    commit(n, value);
  if (live && (f & (Flag.Stale | Flag.Many)) !== 0) rest(n, f);
}

/** The reads of `n` that threw are the last ones in `missed`: a run inside has taken its own away. */
function forget(n: Node): void {
  while (misses !== 0 && missed[misses - 1]!.to === n) missed[--misses] = null;
  if (misses === 0 && missed.length > TRIM) missed.length = KEEP;
}

/**
 * The run stays as it stopped. What it rests on: the sources it has read, a read that threw included; if it had read
 * none, those of the last run that went well. Only from the end of the failure on: what came before is no reason to try again.
 */
function fail(n: Node, last: Edge | null): void {
  if ((n.flags & Flag.Indexed) !== 0) unindex(n);
  if (n.fn === null) {
    forget(n);
    return gone(n);
  }
  const was = n.flags;
  const bare = born(was);
  let waste = 0;
  let over = false;
  let mine = misses;

  while (mine !== 0 && missed[mine - 1]!.to === n) mine--;
  for (let i = mine; i < misses; i++) {
    const e = missed[i]!;
    const next = last === null ? n.firstDep : last.nextDep;

    if (passed(n, e, last, next)) continue; // read again, and well
    if (e !== next) moveDep(n, e, last, next!);
    e.pos &= ~Bit.Skipped;
    last = e;
    // It has news by now, or the next validation of a watcher has to ask for it (P4).
    if (
      (e.pos & Bit.Shut) !== 0 ||
      ((was & Flag.Watch) !== 0 && (e.pos & bare) === 0)
    ) {
      e.pos |= Bit.News;
      name(n, e);
    }
  }
  forget(n);

  // What the attempt before had read, and this one has not.
  for (
    let e = last === null ? n.firstDep : last.nextDep;
    e !== null && (e.pos & Bit.Ground) !== 0;
  ) {
    const after: Edge | null = e.nextDep;

    if ((e.pos & bare) !== 0) {
      waste++;
      takeDep(n, e);
      unlinkSub(e);
      e.pos = 0; // it may be among the names, and says nothing there
      e.prevDep = e.nextDep = null;
    } else e.pos &= ~Bit.Ground;
    e = after;
  }
  if (last !== null) {
    for (let e = n.firstDep!; ; e = e.nextDep!) {
      waste++;
      if ((e.pos & Bit.Shut) !== 0) over = true;
      e.pos |= Bit.Ground;
      if (e === last) break;
    }
  }
  if ((n.flags & Flag.Loose) !== 0) tidy(n, last, was);

  let f = n.flags;

  if ((f & Flag.Many) !== 0) {
    if ((f & Flag.Lost) !== 0) {
      n.cause = null;
      f ^= Flag.Many;
    } else if (waste !== 0) sweep(n.cause as Edge[], waste);
  }
  n.flags =
    (f &
      ~(
        Flag.Busy |
        Flag.Stale |
        Flag.Void |
        Flag.Quiet |
        Flag.Mixed |
        Flag.Missed
      )) |
    Flag.Dirty |
    Flag.Fell |
    (last === null ? Flag.Void : 0);
  if (last === null) rearm(n);
  if (over) onward(n);
}

/**
 * After a failed run the list is in order. If the run before had failed too the unread edges are, and what has been read goes right
 * before them. Else, or where there is no room left, all of them get new places, with as much room before them as they take. So a
 * reader of many sources that fails early, again and again, does not walk through all of them every time.
 */
function tidy(n: Node, last: Edge | null, was: Flags): void {
  const next = last === null ? n.firstDep : last.nextDep;

  if (next !== null) {
    let place = (was & Flag.Fell) === 0 ? 0 : next.pos & Bit.Place;

    for (let e = last; e !== null && place > 0; e = e.prevDep) {
      if (__STATS__) stats.indexed++;
      place -= Bit.Unit;
      e.pos = place | (e.pos & Bit.All);
    }
    if (place > 0) {
      n.flags &= ~Flag.Loose;
      return;
    }
    if (number(n.firstDep, order(n)) <= Bit.Max) return;
  }
  order(n);
}

/**
 * A run has failed before it read anything. It rests on the sources of the last run that went well, and has to hear
 * of them again: every shut edge on the way up is opened, once for the news that shut it, and stays a cause.
 */
function rearm(root: Node): void {
  const base = top;
  let n = root;

  for (;;) {
    const f = n.flags;
    const c = n.cause;

    if ((f & Flag.Lost) !== 0)
      for (let e = n.firstDep; e !== null; e = e.nextDep) again(n, f, e);
    else if ((f & Flag.Many) !== 0) for (const e of c as Edge[]) again(n, f, e);
    else if (c !== null) again(n, f, c as Edge);

    if (top === base) return trim();
    n = (stack[--top] as Edge).from;
    stack[top] = null;
  }
}

function again(n: Node, f: Flags, e: Edge): void {
  if ((e.pos & Bit.Shut) === 0 || !rests(n, f, e)) return;
  if (__STATS__) stats.rearmed++;
  reopen(e);
  if (e.from.fn !== null && unsettled(e.from)) stack[top++] = e;
}

export function dispose(n: Node): void {
  if (n.fn === null) return;

  const f = n.flags;

  n.fn = null;
  // The last value of a computed that has failed answers again (W3).
  if (
    (f & (Flag.Watch | Flag.Active)) === 0 &&
    (f & (Flag.Halted | Flag.Fell)) !== 0
  )
    tell(n);
  if (
    (f & Flag.Active) === 0 ||
    (f & (Flag.Watch | Flag.Asked)) === (Flag.Watch | Flag.Asked)
  )
    gone(n);
  // The question goes on, and its end sees to the rest, as it does for news.
  else arrive(n);
}

/** Disposed, and no question to it is in progress. */
function gone(n: Node): void {
  cutDeps(n, null);
  n.cause = null;
  n.flags &= Flag.Kind;
}

// --------------------------------------------------------------- reads
//
// The usual read is put into the function that reads, and what comes with it decides whether there is room for it. So each
// outcome returns its own value, and nothing of a read is kept for after a call (LOG, R3): what is rare is a call at the end.

export function read(n: Node): unknown {
  if (n.flags >= Flag.Stale) demand(n);

  const c = active;

  if (c === null) return n.value;
  if (__STATS__) stats.reads++;

  const last = cursor;
  const next = last === null ? c.firstDep : last.nextDep;

  if (next !== null && next.from === n) {
    if (__STATS__) stats.hits++;
    if ((next.pos & Bit.All) !== 0) return accept(c, next);
    cursor = next;
    return n.value;
  }
  if (last !== null && last.from === n) {
    if (__STATS__) stats.repeats++;
    return n.value;
  }
  return miss(c, n, last, next);
}

/** `read` for a signal: its own copy, without a call that leads into user code. */
export function track(n: Node): unknown {
  const c = active;

  if (c === null) return n.value;
  if (__STATS__) stats.reads++;

  const last = cursor;
  const next = last === null ? c.firstDep : last.nextDep;

  if (next !== null && next.from === n) {
    if (__STATS__) stats.hits++;
    if ((next.pos & Bit.All) !== 0) return accept(c, next);
    cursor = next;
    return n.value;
  }
  if (last !== null && last.from === n) {
    if (__STATS__) stats.repeats++;
    return n.value;
  }
  return miss(c, n, last, next);
}

function demand(n: Node): void {
  const c = active;

  if (c === null) return pull(n);

  try {
    pull(n);
  } catch (error) {
    lose(c, n);
    throw error;
  }
}

/** The read of `s` threw. No observation (F2), but if the run fails, this is a part of what it rests on. */
function lose(c: Node, s: Node): void {
  const last = cursor;
  const next = last === null ? c.firstDep : last.nextDep;
  let e = locate(c, s, next);

  // A new edge goes to the end, out of the way.
  if (e === null) {
    e = link(c, s, c.lastDep, null);
    if ((c.flags & Flag.Indexed) !== 0) claim(s, e);
  } else if (passed(c, e, last, next)) return;
  if (outdated(s)) {
    e.pos |= Bit.News;
    shut(e);
  } else open(e);
  missed[misses++] = e;
  c.flags |= Flag.Missed;
}

/** The read of `e`, whose bits say what was before. */
function accept(c: Node, e: Edge): unknown {
  const s = e.from;
  const p = e.pos;

  if (unsettled(s)) late(c, e);
  else {
    // The mark of an attempt stays until a run goes well.
    e.pos =
      p &
      ((p & (Bit.Even | Bit.Odd)) === 0
        ? Bit.Place
        : Bit.Place | born(c.flags));
    if ((p & Bit.Shut) !== 0 && s.bound !== null) hear(e);
  }
  // Last: a read that could not finish has read nothing.
  cursor = e;
  return s.value;
}

/** `e` is read, and its source has written above itself: news this read has not seen (P5). */
function late(c: Node, e: Edge): void {
  e.pos = (e.pos & (Bit.Place | Bit.Shut | born(c.flags))) | Bit.News;
  shut(e);
  arrive(c);
}

/** A new edge, not read yet. */
function link(c: Node, s: Node, last: Edge | null, next: Edge | null): Edge {
  if (__STATS__) stats.links++;

  let place = last === null ? 0 : last.pos & Bit.Place;

  if (next !== null) c.flags |= Flag.Loose;
  else {
    if (place >= Bit.Max) place = order(c);
    place += Bit.Unit;
  }
  const first = s.firstSub;
  const tail = first === null ? null : first.prevSub;
  const e = new Edge(s, place | born(c.flags), next, c, null, last, tail);

  if (last !== null) last.nextDep = e;
  else c.firstDep = e;
  if (next !== null) next.prevDep = e;
  else c.lastDep = e;

  if (first === null) {
    s.firstSub = e;
    e.prevSub = e;
  } else if (s.bound === null) {
    tail!.nextSub = e;
    first.prevSub = e;
  } else putSub(s, e, s.bound);
  return e;
}

/** The read of a source there is no edge to. */
function attach(
  c: Node,
  s: Node,
  last: Edge | null,
  next: Edge | null,
): unknown {
  const e = link(c, s, last, next);

  // An indexed run looks there if it reads `s` again.
  if ((c.flags & Flag.Indexed) !== 0) claim(s, e);
  if (unsettled(s)) late(c, e);
  cursor = e;
  return s.value;
}

/** Which edge is it? What a run whose reads have moved asks each time: the next but one, the last ones, or the source (LOG 29, 47). */
function miss(c: Node, s: Node, last: Edge | null, next: Edge | null): unknown {
  if (next !== null && s.firstSub !== null) {
    if ((c.flags & (Flag.Indexed | Flag.Mixed)) !== 0)
      return resolve(c, s, last, next);

    let e = next.nextDep;

    if (e !== null && e.from === s) {
      if (__STATS__) stats.scans++;
      return skip(c, last, next, e);
    }
    let budget = TAIL;

    e = c.lastDep!;
    while (e !== next && e.from !== s && --budget !== 0) e = e.prevDep!;
    if (e.from === s) {
      if (__STATS__) stats.tails++;
      return take(c, last, next, e);
    }
  }
  return search(c, s, last, next);
}

/** The reads are out of order: the source knows its edge. */
function resolve(c: Node, s: Node, last: Edge | null, next: Edge): unknown {
  const found = locate(c, s, next);

  if (found === null) return attach(c, s, last, next);
  // An edge skipped before is unread.
  if ((found.pos & Bit.Skipped) === 0) {
    if (last !== null && found.pos <= (last.pos | Bit.All)) {
      if (__STATS__) stats.dups++;
      return s.value;
    }
  }
  if (__STATS__) stats.moves++;
  return take(c, last, next, found);
}

/**
 * Is there an edge at all, and where? Cheapest first. It is one function because that makes it too long to be put into the one
 * that reads. The first run of a reader comes here for every source, and so would leave no room there for the usual read
 * (bench/inlining.test.mjs).
 */
function search(
  c: Node,
  s: Node,
  last: Edge | null,
  next: Edge | null,
): unknown {
  const first = s.firstSub;

  // Nobody reads this source, or this run has no edge yet.
  if (first === null || last === next) return attach(c, s, last, next);

  if ((c.flags & (Flag.Indexed | Flag.Mixed)) === 0) {
    const tail = first.prevSub!;

    // It has two readers at most, and they are others.
    if (
      first.to !== c &&
      tail.to !== c &&
      (tail === first || first.nextSub === tail)
    )
      return attach(c, s, last, next);

    let budget = SCAN;
    let e: Edge | null = null;

    if (next !== null) {
      e = next.nextDep;
      while (e !== null && e.from !== s && --budget !== 0) e = e.nextDep;
      if (e !== null && e.from === s) {
        if (__STATS__) stats.scans++;
        return skip(c, last, next, e);
      }
    }
    let p = last !== null ? last.prevDep : null;

    budget = SCAN;
    while (p !== null && p.from !== s && --budget !== 0) p = p.prevDep;
    if (p !== null && p.from === s) {
      if (__STATS__) stats.dups++;
      return s.value;
    }
    if (e === null && p === null) return attach(c, s, last, next);
  }

  // The source knows: its first readers, or its slot.
  const found = locate(c, s, next);

  if (found === null) return attach(c, s, last, next);
  // An edge skipped before is unread, and no sign of another order: most reads still find theirs next.
  if ((found.pos & Bit.Skipped) === 0) {
    if ((c.flags & (Flag.Mixed | Flag.Indexed)) === 0)
      stray(c, found, last, next);
    if (last !== null && found.pos <= (last.pos | Bit.All)) {
      if (__STATS__) stats.dups++;
      return s.value;
    }
  }
  if (__STATS__) stats.moves++;
  if (found !== next) moveDep(c, found, last, next!);
  return accept(c, found);
}

/**
 * The first read of a run that finds its edge only through the source. From here on the sources are asked first, and the unread
 * edges have places of their own, so one comparison tells whether an edge has been read. Where other readers stand before this one
 * the slots spare the reads to come the way past them, and the walk for the slots gives the places too (LOG 28, 29).
 * After a failed run the list is in order (`tidy`), and this one may fail as early again: it walks through nothing.
 */
function stray(c: Node, e: Edge, last: Edge | null, next: Edge | null): void {
  const f = c.flags;

  if ((f & Flag.Fell) === 0 && e !== e.from.firstSub) return index(c, next);
  c.flags = f | Flag.Mixed;
  if ((f & Flag.Fell) === 0) spread(c, last, next);
}

/** The unread edges get places of their own, behind the cursor's. */
function spread(c: Node, last: Edge | null, next: Edge | null): void {
  if (number(next, last === null ? 0 : last.pos & Bit.Place) > Bit.Max)
    order(c);
}

/** The edge of the pair, if there is one. Past the budget the run indexes its sources. */
function locate(c: Node, s: Node, next: Edge | null): Edge | null {
  if (__STATS__) stats.lookups++;

  if ((c.flags & Flag.Indexed) === 0) {
    let budget = SCAN;

    for (let e = s.firstSub; ; e = e.nextSub) {
      if (e === null || e.to === c) return e;
      if (--budget === 0) break;
    }
    index(c, next);
  }
  const cell = s.slot;

  return cell !== null && cell.to === c ? cell : null;
}

/**
 * `e` belongs to a read that threw. Has the run read it as well? It has if its place is not behind the cursor's (CONTRACT.md,
 * "Implementation lemma for places"). Mostly it is the next one, and then nothing has to be compared: a reader of many sources that
 * fails early does not walk through the rest.
 */
function passed(
  c: Node,
  e: Edge,
  last: Edge | null,
  next: Edge | null,
): boolean {
  if (last === null || e === next || (e.pos & Bit.Skipped) !== 0) return false;
  if (e === last || next === null) return true;
  if (next.pos <= (last.pos | Bit.All)) spread(c, last, next);
  return e.pos <= (last.pos | Bit.All);
}

/** An unread edge behind `next` is read now. */
function take(c: Node, last: Edge | null, next: Edge, e: Edge): unknown {
  if (e !== next) moveDep(c, e, last, next);
  return accept(c, e);
}

/**
 * `next` is skipped. The first time it is most likely read next. The second time it is read much later or never, and goes to
 * the end; not in a run after a failed one, whose sources stay together (`fail`).
 */
function skip(c: Node, last: Edge | null, next: Edge, e: Edge): unknown {
  if ((next.pos & Bit.Skipped) !== 0 && (c.flags & Flag.Fell) === 0) {
    deferDep(c, next);
    next = last === null ? c.firstDep! : last.nextDep!;
  } else next.pos |= Bit.Skipped;
  return take(c, last, next, e);
}

/** Every edge of `c` into its source's slot. The unread ones, from `next` on, get places of their own on the way. */
export function index(c: Node, next: Edge | null): void {
  if (__STATS__) stats.indexes++;
  c.flags |= Flag.Indexed;
  stack[top++] = null;

  let place = 0;
  let e = c.firstDep;

  for (; e !== next; e = e!.nextDep) {
    if (__STATS__) stats.indexed++;
    place = e!.pos & Bit.Place;
    claim(e!.from, e!);
  }
  for (; e !== null; e = e.nextDep) {
    if (__STATS__) stats.indexed++;
    place += Bit.Unit;
    e.pos = place | (e.pos & Bit.All);
    claim(e.from, e);
  }
  if (place > Bit.Max) order(c);
}

function claim(s: Node, e: Edge): void {
  if (s.slot !== null) displace(s);
  s.slot = e;
}

export function unindex(n: Node): void {
  n.flags &= ~Flag.Indexed;
  for (let e = n.firstDep; e !== null; e = e.nextDep) e.from.slot = null;

  // The cells it has displaced, down to the null of `index`.
  for (;;) {
    const cell = stack[--top];

    if (cell === null) return trim();
    stack[top] = null;
    cell!.from.slot = cell!;
  }
}
