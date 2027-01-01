// Quant internals for the cost probes (bench/cost): the public API with raw
// handles (a handle is the node), the kernel and graph primitives the probes
// time in isolation, and replicas of the private steps they need. Research
// only; never part of a release.
import { CounterLimit, Flag, Seen } from "../../src/graph.ts";
import type { Node } from "../../src/graph.ts";

// `get` is the public signal read, `readSignal` (`read` names the kernel read here).
export { batch, compute, computed, dispose, effect, readSignal as get, peek, set, signal, untracked, update } from "../../src/index.ts";
export { index, read } from "../../src/kernel.ts";
export { write } from "../../src/write.ts";
export { moveDep as move } from "../../src/graph.ts";

export const name = "quant-internals";

/** The flags `read` tests before it pulls. */
export const PULL_FLAGS: number = Flag.Pending | Flag.Busy;
export const UNREAD: number = Seen.Unread;
export const VERSION_MASK: number = CounterLimit.Mask;
export const VERSION_UNIT: number = CounterLimit.Unit;

/**
 * Replica of the kernel's private `unindex` for a consumer whose index
 * displaced nothing: clear the slots. It also restores the
 * versions `index` set to UNREAD, which a real pass does through its reads.
 */
export function clearIndex(c: Node): void {
  for (let e = c.firstDep; e !== null; e = e.nextDep) {
    e.from.witness = null;
    e.ver = e.from.ver;
  }
}
