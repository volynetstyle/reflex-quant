// Public API: signal, computed, effect, read, compute, peek, set, update, dispose,
// batch, untracked, typeOf. A handle is the node itself: nothing is allocated besides
// the node, and handle <-> node conversions are type assertions only (no
// runtime wrapper). Every operation here exposes existing kernel and host
// semantics; none adds state.
import { Flag } from "./graph";
import { drainNow, hold, size, start, stop, watcher } from "./host";
import {
  dispose as detach,
  createNode,
  peek as refresh,
  read as readComputed,
  track,
  untracked,
  write,
} from "./kernel";
import type { Node, NodeFn } from "./graph";

export { batch } from "./host";
export { untracked } from "./kernel";

// Public handles: compile-time brands over the node, which is the runtime
// handle. Variance is explicit: reading is covariant, a signal is also
// written, so it is invariant.
declare const READ: unique symbol;
declare const WRITE: unique symbol;
declare const COMPUTED: unique symbol;
declare const EFFECT: unique symbol;

/** Anything `peek` accepts: a signal or a computed. */
export interface Readable<out T> {
  readonly [READ]: T;
}

export interface Signal<in out T> extends Readable<T> {
  readonly [WRITE]: (value: T) => void;
}

export interface Computed<out T> extends Readable<T> {
  readonly [COMPUTED]: true;
}

export interface Effect {
  readonly [EFFECT]: true;
}

/**
 * Identify a live handle without evaluating it. A disposed computed is no
 * longer distinguishable from a signal; passing one is invalid.
 */
export function typeOf<T>(target: Signal<T>): "signal";
export function typeOf(target: Computed<unknown>): "computed";
export function typeOf(target: Effect): "effect";
export function typeOf(
  target: Readable<unknown> | Effect,
): "signal" | "computed" | "effect";
export function typeOf(target: unknown): "signal" | "computed" | "effect" {
  const node = target as Node;

  if ((node.flags & Flag.Watch) !== 0) return "effect";
  return node.fn === null ? "signal" : "computed";
}

export function signal<T>(value: T): Signal<T> {
  return createNode(null, value, 0) as unknown as Signal<T>;
}

/**
 * `fn` receives `prev`, the last successfully committed value: `initial`
 * (or undefined) before the first commit, unchanged by a failed run.
 * Returning `prev` itself is a cutoff: consumers do not rerun, so custom
 * equality is `(prev) => (equal(prev, next) ? prev : next)`.
 */
export function computed<T>(fn: (prev: T | undefined) => T): Computed<T>;
export function computed<T>(fn: (prev: T) => T, initial: T): Computed<T>;
export function computed<T>(
  fn: (prev: T | undefined) => T,
  initial?: T,
): Computed<T> {
  return createNode(
    fn as NodeFn,
    initial,
    Flag.Dirty,
  ) as unknown as Computed<T>;
}

/** Runs now (or when the enclosing batch or drain ends), then on every change it read. */
export function effect(fn: () => void | (() => void)): Effect {
  const effectNode = watcher(fn, true);

  try {
    start(effectNode);
  } catch (error) {
    // W5: roll the unpublished watcher back. The rollback detaches before it
    // runs the cleanup, so a throwing cleanup still leaves nothing live, and
    // its error does not replace the run's (F5).
    try {
      stop(effectNode);
    } catch {
      /** F5 */
    }
    throw error;
  }

  return effectNode as unknown as Effect;
}

/**
 * Read a signal and, inside a computed or effect, depend on it. Kernel
 * `track` itself under the public type: a signal never needs a pull, so this
 * entry has no path into user code, and a caller that inlines it keeps its
 * own loop values in registers (one entry for both kinds did not: the
 * computed path's call spilled them).
 */
export const read: <T>(source: Signal<T>) => T = (
  __DEV__ ? checkedRead : track
) as never;

/**
 * Development only: a computed passed to `read` (past the types, from JS or
 * a cast) would not be brought up to date, and the read would return its
 * last value, or undefined before its first run, with no error.
 */
function checkedRead(n: Node): unknown {
  if (n.fn !== null)
    throw new TypeError("read() takes a signal; read a computed with compute()");
  return track(n);
}

/** Read a computed, bringing it up to date first, and depend on it. Kernel `read` itself. */
export const compute: <T>(source: Computed<T>) => T = readComputed as never;

/** A read without observation: up to date, but the running consumer does not depend on it. */
export const peek: <T>(source: Readable<T>) => T = refresh as never;

/**
 * Writes, then runs what the write scheduled. A write that reached no
 * subscriber scheduled nothing, and outside a batch or drain the queue is
 * already empty (every drain runs until it is), so it skips the host test.
 */
export function set<T>(source: Signal<T>, value: T): void {
  if (write(source as unknown as Node, value) && size !== 0 && hold === 0)
    drainNow();
}

/**
 * `set(source, fn(current))`. An update is a write, not an observation:
 * `fn` runs untracked, so neither `source` nor what `fn` reads becomes a
 * dependency of the running consumer. If `fn` throws, nothing is written.
 */
export function update<T>(source: Signal<T>, fn: (value: T) => T): void {
  set(
    source,
    untracked(() => fn((source as unknown as Node).value as T)),
  );
}

export function dispose(target: Computed<unknown> | Effect): void {
  const targetNode = target as unknown as Node;

  if ((targetNode.flags & Flag.Watch) !== 0) stop(targetNode);
  else detach(targetNode);
}
