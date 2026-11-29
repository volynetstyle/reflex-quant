// Quant internals for the cost probes (bench/cost): the public API with raw
// handles (a handle is the node), the kernel and graph primitives the probes
// time in isolation, and replicas of the private steps they need. Research
// only; never part of a release.
import { CounterLimit, Flag } from "../../src/graph.ts";
import type { Node } from "../../src/graph.ts";

export { batch, computed, dispose, effect, get, peek, set, signal, untracked, update } from "../../src/index.ts";
export { index, read, write } from "../../src/kernel.ts";
export { moveDep as move } from "../../src/graph.ts";

export const name = "quant-internals";

/** The flags `read` tests before it pulls. */
export const PULL_FLAGS: number = Flag.Pending | Flag.Busy;
/** The flags `verify` tests to tell a settled source from one it must pull. */
export const PENDING_FLAGS: number = Flag.Pending;
export { UNREAD } from "../../src/graph.ts";
export const VERSION_MASK: number = CounterLimit.Mask;

/**
 * Replica of the kernel's private `unindex` for a consumer whose index
 * displaced nothing: clear the slots. It also restores the
 * versions `index` set to UNREAD, which a real pass does through its reads.
 */
export function clearIndex(c: Node): void {
  for (let e = c.firstDep; e !== null; e = e.nextDep) {
    e.from.slot = null;
    e.ver = e.from.ver;
  }
}
