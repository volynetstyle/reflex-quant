// Public API with callable handles: signal, computed, effect, read (get),
// readSignal, compute, peek, set, update, dispose, batch, untracked, typeOf.
// A signal or computed handle is a function that reads its node: `count()`
// is `readSignal(count)`, `total()` is `compute(total)`. An effect handle is
// the node itself.
//
// This layer is built only on the public API of ./core, whose handles are the
// nodes; in dist it imports core at runtime and carries no kernel, so a
// program importing both entries has one graph. Its cost is a second heap
// object per signal and computed (src/handle.ts; README, "Handle cost").
// Named imports: a namespace import would make each CommonJS access a getter call.
import {
  computed as coreComputed,
  dispose as coreDispose,
  effect as coreEffect,
  peek as corePeek,
  read as coreRead,
  readSignal as coreReadSignal,
  set as coreSet,
  signal as coreSignal,
  typeOf as coreTypeOf,
  update as coreUpdate,
} from "./core";
import { NODE, nodeOf, type Handle } from "./handle";

export { batch, untracked } from "./core";

// Compile-time brands, distinct from core's: a core handle is not callable,
// so the two kinds of handles do not mix.
declare const READ: unique symbol;
declare const WRITE: unique symbol;
declare const COMPUTED: unique symbol;
declare const EFFECT: unique symbol;

/** A signal or a computed: calling it reads it and, inside a computed or effect, depends on it. */
export interface Readable<out T> {
  (): T;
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

/** A core node behind a handle: a handle's node, or an effect itself. */
const targetOf = (target: unknown): never =>
  (typeof target === "function" ? nodeOf(target) : target) as never;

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
  return coreTypeOf(targetOf(target));
}

export function signal<T>(value: T): Signal<T> {
  const node = coreSignal(value);
  // Named, so the handle reaches itself without a context per handle.
  const handle = function readSignal(): unknown {
    return coreReadSignal(nodeOf(readSignal));
  } as Handle;
  handle[NODE] = node;
  return handle as unknown as Signal<T>;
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
  const node = coreComputed(fn, initial);
  const handle = function compute(): unknown {
    return coreRead(nodeOf(compute));
  } as Handle;
  handle[NODE] = node;
  return handle as unknown as Computed<T>;
}

/**
 * Runs before it returns, also inside another effect's run (W6), then on
 * every change it read. Only an open batch defers the first run: to the end
 * of the batch, or of the drain the batch was opened in.
 */
export function effect(fn: () => void | (() => void)): Effect {
  return coreEffect(fn) as unknown as Effect;
}

/** Read a signal or a computed, as calling it does. `get` is the same function. */
export function read<T>(source: Readable<T>): T {
  return coreRead(nodeOf(source));
}

/** The 1.x name of `read`: the same function. */
export const get: <T>(source: Readable<T>) => T = read;

/** `read` for a signal only, as calling a signal does. Development builds reject a computed. */
export function readSignal<T>(source: Signal<T>): T {
  return coreReadSignal(nodeOf(source));
}

/** `read` for a computed only: the same function, narrowed by type. */
export const compute: <T>(source: Computed<T>) => T = read;

/** A read without observation: up to date, but the running consumer does not depend on it. */
export function peek<T>(source: Readable<T>): T {
  return corePeek(nodeOf(source));
}

/** Writes, then runs what the write scheduled. */
export function set<T>(source: Signal<T>, value: T): void {
  coreSet(nodeOf(source), value);
}

/**
 * `set(source, fn(current))`. An update is a write, not an observation:
 * `fn` runs untracked, so neither `source` nor what `fn` reads becomes a
 * dependency of the running consumer. If `fn` throws, nothing is written.
 */
export function update<T>(source: Signal<T>, fn: (value: T) => T): void {
  coreUpdate(nodeOf(source), fn);
}

export function dispose(target: Computed<unknown> | Effect): void {
  coreDispose(targetOf(target));
}
