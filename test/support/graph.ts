import { Bit, Flag } from "../../src/graph";
// Structural checks over the quant graph. Failures throw plain Errors with
// indices and counts only: never hand a node or edge to an assertion library
// (inspecting one walks the whole cyclic graph).
import { index, stats } from "../../src/kernel";
import type { Edge, Node } from "../../src/graph";

/** The node's slot: its edge to the reader that has indexed its sources. */
export function slotOf(n: Node): Edge | null {
  return n.slot;
}

export function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export function deps(n: Node): Node[] {
  const out: Node[] = [];
  for (let e = n.firstDep; e !== null; e = e.nextDep) out.push(e.from);
  return out;
}

/** Force indexing after an accepted read without exposing execution registers. */
export function indexAfter(c: Node, s: Node): Edge {
  for (let e = c.firstDep; e !== null; e = e.nextDep) {
    if (e.from !== s) continue;
    if (slotOf(s) !== e) index(c, e.nextDep);
    return e;
  }
  throw new Error("indexAfter requires an accepted source read");
}

export function subs(n: Node): Node[] {
  const out: Node[] = [];
  for (let e = n.firstSub; e !== null; e = e.nextSub) out.push(e.to);
  return out;
}

/** Positions of `nodes` in `pool`, for assertions that never print nodes. */
export function indices(
  nodes: readonly Node[],
  pool: readonly Node[],
): number[] {
  return nodes.map((n) => pool.indexOf(n));
}

export function edgeCount(nodes: readonly Node[]): number {
  let count = 0;
  for (const n of nodes)
    for (let e = n.firstDep; e !== null; e = e.nextDep) count++;
  return count;
}

/**
 * Integrity of the whole graph reachable from `nodes` at rest:
 * - both lists are consistent doubly linked lists;
 * - every edge is in exactly one deps list and one subs list, of its own ends;
 * - one relation per (source, consumer) pair;
 * - no pass is running, no slot cell is left behind;
 * - `flags < Stale` is the same as having none of `Pull`;
 * - places never fall along the list of sources, and grow at every edge of a
 *   list that is not loose, as one with an array of causes never is;
 * - the shut edges of a list of subscribers with a line stand behind it;
 * - a node with one cause and nothing else to be done (`flags < Dirty`) has it
 *   in `cause`, and no other source has news: the validation asks for no more;
 * - a disposed node has no sources;
 * - freshness: a live node that is neither STALE nor DIRTY has only clean
 *   sources, and no relation says that its source has news or has changed, so
 *   a read at rest cannot return a value its sources have moved past (P3).
 *   It holds for a program that keeps the preconditions (C1, SPEC).
 */
export function checkGraph(nodes: readonly Node[], label = "graph"): void {
  const all = new Set<Node>();
  const visit = (n: Node) => {
    if (all.has(n)) return;
    all.add(n);
    for (let e = n.firstDep; e !== null; e = e.nextDep) visit(e.from);
    for (let e = n.firstSub; e !== null; e = e.nextSub) visit(e.to);
  };
  nodes.forEach(visit);
  const list = [...all];
  const id = (n: Node) => list.indexOf(n);
  const inDeps = new Set<Edge>();
  const inSubs = new Set<Edge>();
  for (const n of list) {
    check(
      (n.flags & Flag.Busy) === 0,
      `${label}: node ${id(n)} still Flag.Busy`,
    );
    check(
      n.flags >= Flag.Stale === ((n.flags & Flag.Pull) !== 0),
      `${label}: node ${id(n)} has flags that say something is to be done, and nothing is`,
    );
    check(
      slotOf(n) === null,
      `${label}: node ${id(n)} has a slot cell at rest`,
    );
    if (n.flags >= Flag.Stale && n.flags < Flag.Dirty) {
      const cause = n.cause;
      check(
        cause !== null && !Array.isArray(cause) && cause.to === n,
        `${label}: node ${id(n)} has one cause, and it is not at hand`,
      );
      for (let e = n.firstDep; e !== null; e = e.nextDep)
        check(
          e === cause || (e.pos & Bit.News) === 0,
          `${label}: node ${id(n)} has one cause, and news of source ${id(e.from)} too`,
        );
    }
    check(
      n.fn !== null || n.firstDep === null,
      `${label}: node ${id(n)} is disposed and has sources`,
    );
    const loose = (n.flags & Flag.Loose) !== 0;
    check(
      !loose || (n.flags & Flag.Many) === 0,
      `${label}: node ${id(n)} has an array of causes and a loose list`,
    );
    const seen = new Set<Node>();
    let prev: Edge | null = null;
    for (let e = n.firstDep; e !== null; e = e.nextDep) {
      check(
        e.to === n,
        `${label}: deps edge of ${id(n)} points to ${id(e.to)}`,
      );
      check(e.prevDep === prev, `${label}: broken prevDep in ${id(n)}`);
      check(
        !seen.has(e.from),
        `${label}: duplicate relation ${id(e.from)} -> ${id(n)}`,
      );
      check(!inDeps.has(e), `${label}: edge in two deps lists`);
      check(
        prev === null ||
          (prev.pos & Bit.Place) < (e.pos & Bit.Place) + (loose ? Bit.Unit : 0),
        `${label}: places of ${id(n)} ${loose ? "fall" : "do not grow"}`,
      );
      check(
        e.pos >= 0 && (e.pos & Bit.Place) <= Bit.Max,
        `${label}: a place of ${id(n)} is out of range`,
      );
      seen.add(e.from);
      inDeps.add(e);
      prev = e;
    }
    check(
      n.lastDep === prev,
      `${label}: lastDep of ${id(n)} is not its last edge`,
    );
    prev = null;
    let shut = false;
    for (let e = n.firstSub; e !== null; e = e.nextSub) {
      if (e === n.bound) shut = true;
      if (n.bound !== null)
        check(
          ((e.pos & Bit.Shut) !== 0) === shut,
          `${label}: the line of ${id(n)} is not where its shut edges begin`,
        );
      check(
        e.from === n,
        `${label}: subs edge of ${id(n)} comes from ${id(e.from)}`,
      );
      if (prev !== null)
        check(e.prevSub === prev, `${label}: broken prevSub in ${id(n)}`);
      check(!inSubs.has(e), `${label}: edge in two subs lists`);
      inSubs.add(e);
      prev = e;
    }
    check(
      n.firstSub === null || n.firstSub.prevSub === prev,
      `${label}: first subscriber of ${id(n)} does not point at its last one`,
    );
    check(
      n.bound === null || shut,
      `${label}: the line of ${id(n)} is not in its list`,
    );
    if (n.fn !== null && (n.flags & Flag.Pending) === 0) {
      for (let e = n.firstDep; e !== null; e = e.nextDep) {
        const f = e.from.flags;
        check(
          (f & Flag.Pending) === 0,
          `${label}: clean node ${id(n)} has an invalidated source ${id(e.from)}`,
        );
        check(
          (e.pos & Bit.Live) === 0,
          `${label}: clean node ${id(n)} has news of source ${id(e.from)}`,
        );
      }
    }
  }
  check(
    inDeps.size === inSubs.size,
    `${label}: ${inDeps.size} deps edges vs ${inSubs.size} subs edges`,
  );
  for (const e of inDeps)
    check(
      inSubs.has(e),
      `${label}: edge ${id(e.from)} -> ${id(e.to)} missing from subs`,
    );
}

export function resetStats(): void {
  for (const key of Object.keys(stats) as (keyof typeof stats)[])
    stats[key] = 0;
}

export function snapshotStats(): typeof stats {
  return { ...stats };
}
