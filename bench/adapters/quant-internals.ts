// Quant internals for the cost probes (bench/cost): the public API with raw
// handles (a handle is the node), and the kernel and graph primitives the
// probes time in isolation. Research only; never part of a release.
import { Bit, Flag } from "../../src/graph.ts";

// `get` is the public signal read, `readSignal` (`read` names the kernel read here).
export { batch, compute, computed, dispose, effect, readSignal as get, peek, set, signal, untracked, update } from "../../src/index.ts";
export { index, read, unindex, write } from "../../src/kernel.ts";
export { moveDep as move } from "../../src/graph.ts";

export const name = "quant-internals";

/** `read` pulls a node whose flags are not below this. */
export const PULL_FROM: number = Flag.Stale;
/** What an accepted read leaves of an edge's `pos`: its place and the parity mark. */
export const ACCEPT_MASK: number = Bit.Place | Bit.Even | Bit.Odd;
/** One place. */
export const UNIT: number = Bit.Unit;
