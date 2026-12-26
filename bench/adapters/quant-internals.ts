// Quant internals for the cost probes (bench/cost): the public API with raw
// handles (a handle is the node), the kernel and graph primitives the probes
// time in isolation, and replicas of the private steps they need. Research
// only; never part of a release.
import { Bit, Flag } from "../../src/graph.ts";
import type { Node } from "../../src/graph.ts";

// `get` is the public signal read, `readSignal` (`read` names the kernel read here).
export { batch, compute, computed, dispose, effect, readSignal as get, peek, set, signal, untracked, update } from "../../src/index.ts";
export { index, read, write } from "../../src/kernel.ts";
export { moveDep as move } from "../../src/graph.ts";

export const name = "quant-internals";

/** `read` pulls a node whose flags are not below this. */
export const PULL_FROM: number = Flag.Stale;
/** What an accepted read leaves of an edge's `pos`: its place and the parity mark. */
export const ACCEPT_MASK: number = Bit.Place | Bit.Even | Bit.Odd;
/** The least distance between two places. */
export const UNIT: number = Bit.Unit;

/**
 * Replica of the kernel's private `unindex` for a consumer whose index
 * displaced nothing: clear the slots. It also puts the places back, which a
 * real pass does through its moves.
 */
export function clearIndex(c: Node): void {
  let place = 0;

  c.flags &= ~Flag.Indexed;
  for (let e = c.firstDep; e !== null; e = e.nextDep) {
    e.from.slot = null;
    e.pos = (place += Bit.Step) | (e.pos & ~Bit.Place);
  }
}
