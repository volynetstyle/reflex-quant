import { Edge, Flag, Seen } from "../../src/graph";
// Structural checks over the quant graph. Failures throw plain Errors with
// indices and counts only: never hand a node or edge to an assertion library
// (inspecting one walks the whole cyclic graph).
import { index, stats } from "../../src/kernel";
import type { Node } from "../../src/graph";

/** The node's slot: its witness when that is an outward edge. */
export function slotOf(n: Node): Edge | null {
  // Main's separate field, for running these tests against QUANT_SRC=main.
  if ("slot" in n) return (n as unknown as { slot: Edge | null }).slot;
  const w = n.witness;
  return w !== null && w.from === n ? w : null;
}

export function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export function deps(n: Node): Node[] {
  const out: Node[] = [];
  for (let e = n.firstDep; e !== null; e = e.nextDep) out.push(e.from);
  return out;
}

const touched = () => {
  throw new Error("the context of a watcher was used as an edge");
};
/**
 * A context that nothing can look into: any operation on it but passing it on
 * and comparing its identity throws.
 */
export const SEALED: object = new Proxy(
  {},
  {
    get: touched,
    set: touched,
    has: touched,
    ownKeys: touched,
    getPrototypeOf: touched,
    getOwnPropertyDescriptor: touched,
    defineProperty: touched,
    deleteProperty: touched,
  },
);

/** Force indexing after an accepted read without exposing execution registers. */
export function indexAfter(c: Node, s: Node): Edge {
  for (let e = c.firstDep; e !== null; e = e.nextDep) {
    if (e.from !== s) continue;
    if (slotOf(s) !== e) index(c, e.nextDep);
    return e;
  }
  throw new Error("indexAfter requires an accepted source read");
}

/** Which relations of `n` only failed runs have read, in read order. */
export function tentative(n: Node): boolean[] {
  const out: boolean[] = [];
  for (let e = n.firstDep; e !== null; e = e.nextDep)
    out.push(e.ver <= Seen.Tentative);
  return out;
}

/** The first subscriber edge. A watcher has none: it keeps its context there. */
function firstSubOf(n: Node): Edge | null {
  return (n.flags & Flag.Watch) !== 0 ? null : n.firstSub;
}

export function subs(n: Node): Node[] {
  const out: Node[] = [];
  for (let e = firstSubOf(n); e !== null; e = e.nextSub) out.push(e.to);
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
 * - firstSub is an edge or null, except on a watcher: nothing subscribes to one,
 *   it keeps its context there, and a stopped one keeps nothing;
 * - no pass is running, no slot cell is left behind;
 * - freshness: a live node that is neither STALE nor DIRTY has only clean
 *   sources, and every relation carries its source's current version, so a
 *   read at rest cannot return a value its sources have moved past (P3).
 *   It holds for a program that keeps the preconditions (C1, SPEC);
 * - a node is BARE if it has a tentative relation, and only after a failure;
 *   the last such relation in read order, and no other, says that it is.
 */
export function checkGraph(nodes: readonly Node[], label = "graph"): void {
  const all = new Set<Node>();
  const visit = (n: Node) => {
    if (all.has(n)) return;
    all.add(n);
    for (let e = n.firstDep; e !== null; e = e.nextDep) visit(e.from);
    for (let e = firstSubOf(n); e !== null; e = e.nextSub) visit(e.to);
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
      slotOf(n) === null,
      `${label}: node ${id(n)} has a slot cell at rest`,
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
        (e.from.flags & Flag.Watch) === 0,
        `${label}: ${id(n)} subscribes to a watcher`,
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
    const first = firstSubOf(n);
    check(
      first === null || first instanceof Edge,
      `${label}: firstSub of ${id(n)} is no edge`,
    );
    check(
      (n.flags & Flag.Watch) === 0 || n.fn !== null || n.firstSub === null,
      `${label}: stopped watcher ${id(n)} keeps its context`,
    );
    for (let e = first; e !== null; e = e.nextSub) {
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
      first === null || first.prevSub === prev,
      `${label}: first subscriber of ${id(n)} does not point at its last one`,
    );
    check(
      tentative(n).some((is) => is) === ((n.flags & Flag.Bare) !== 0),
      `${label}: BARE of node ${id(n)} disagrees with its tentative relations`,
    );
    const tags: number[] = [];
    for (let e = n.firstDep; e !== null; e = e.nextDep)
      if (e.ver <= Seen.Tentative) tags.push(e.ver);
    check(
      tags.every(
        (tag, i) =>
          (tag === Seen.LastTentative) === (i === tags.length - 1),
      ),
      `${label}: the tags of node ${id(n)} do not end at its last tentative relation`,
    );
    check(
      (n.flags & (Flag.Busy | Flag.Indexed)) !== Flag.Indexed,
      `${label}: node ${id(n)} is INDEXED outside a run`,
    );
    check(
      (n.flags & Flag.Bare) === 0 || (n.flags & Flag.Fell) !== 0,
      `${label}: node ${id(n)} has a tentative relation after a success`,
    );
    if (n.fn !== null && (n.flags & Flag.Pending) === 0) {
      for (let e = n.firstDep; e !== null; e = e.nextDep) {
        const f = e.from.flags;
        check(
          (f & Flag.Pending) === 0,
          `${label}: clean node ${id(n)} has an invalidated source ${id(e.from)}`,
        );
        check(
          (e.ver & Seen.Version) === e.from.ver,
          `${label}: clean node ${id(n)} holds a stale version of source ${id(e.from)}`,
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
