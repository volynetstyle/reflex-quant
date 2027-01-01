// A write: the public `set`, and the kernel's `write` behind it. They have a
// module of their own because `set` needs the host and is the only caller of
// `write`, and a minifier may move a function into its only caller, as a
// closure made at every call, unless that caller stands first
// (`bench/consumers.test.mjs`).
import { Flag } from "./graph";
import type { Node } from "./graph";
import { drain, hold, size } from "./host";
import { stats } from "./instrumentation";
import { bump, mark, wake, woken, written } from "./kernel";

/**
 * The public `set`: store, then run what the write scheduled, unless a batch or
 * a drain is open. It is small, so V8 inlines it at every call, also where its
 * budget has no room for another `write` (research/LOG.md, "What an application's
 * minifier does to a write").
 */
export function set(s: Node, value: unknown): void {
  if (write(s, value) && size !== 0 && hold === 0) drain(null);
}

/**
 * Store a changed value and tell its readers; whether there were any. A source
 * without subscribers keeps its version: only an edge holds an observation, and
 * an edge attached later records the version current then. Skipping the bump
 * also keeps the version out of a loop-carried read-modify-write.
 */
export function write(s: Node, value: unknown): boolean {
  const old = s.value;

  // `compare` (P1), spelled out here: V8 compiles Object.is on untyped
  // values to a SameValue builtin call, while this site's `===` keeps the
  // feedback of what is written. Equal operands differ only as +0 and -0,
  // unequal ones are the same only as two NaNs. Only numbers are asked for
  // that: a minifier writes `value != value`, which means the same and which V8
  // compiles to a call once it has seen values of several types. The commit in
  // `exec` keeps Object.is: it sees `undefined` first and watchers' cleanups,
  // and the spelled form measured slower there.
  if (
    old === value
      ? value !== 0 || 1 / (old as number) === 1 / (value as number)
      : typeof value === "number" && value !== value && old !== old
  )
    return false;

  s.value = value;

  let e = s.firstSub;

  if (e === null) return false;

  // Readers that pass nothing on: watchers, and computeds that have no readers
  // or have told them already. The first other one takes the rest of the list
  // along.
  do {
    const n = e.to;
    const f = n.flags;

    if ((f & Flag.Watch) !== 0) {
      if (__STATS__) stats.marks++;

      n.flags = woken(f);
      wake(n);
    } else {
      if ((f & Flag.Stale) === 0 && n.firstSub !== null) {
        mark(s, e);
        return true;
      }
      if (__STATS__) stats.marks++;

      n.flags = written(f);
    }
    e = e.nextSub;
  } while (e !== null);
  bump(s);
  return true;
}
