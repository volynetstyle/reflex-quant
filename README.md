<div align="center">

# ⚛ reflex-quant

**A small, contract-driven signals library for JavaScript and TypeScript.**

[![npm](https://img.shields.io/npm/v/reflex-quant?color=cb3837&label=npm)](https://www.npmjs.com/package/reflex-quant)
[![CI](https://github.com/volynetstyle/reflex-quant/actions/workflows/ci.yml/badge.svg)](https://github.com/volynetstyle/reflex-quant/actions/workflows/ci.yml)
[![types](https://img.shields.io/badge/types-included-3178c6)](#api)
[![license](https://img.shields.io/npm/l/reflex-quant?color=blue)](https://github.com/volynetstyle/reflex-quant/blob/main/LICENSE)

[Website & live examples](https://volynetstyle.github.io/reflex-quant/) ·
[How it works](https://volynetstyle.github.io/reflex-quant/reactive-runtime-anatomy/) ·
[Benchmarks](https://volynetstyle.github.io/reflex-quant/benchmarks/)

</div>

Reflex Quant provides signals, computed values and effects without a framework.
It tracks dependencies dynamically, propagates changes without glitches, and
defines how the graph behaves when callbacks fail. Its graph walks are
stack-safe, and unchanged computed values stop downstream propagation.

Quant has no runtime dependencies. The production ESM build is 3,437 bytes gzip,
including banners: 2,974 bytes of runtime and 463 bytes of callable handles. The
package includes ESM, CommonJS and TypeScript declarations, and supports
Node.js 18+ and modern browsers.

## Install

```sh
npm install reflex-quant
```

## Quick start

```ts
import { signal, computed, effect, set, dispose } from "reflex-quant";

const count = signal(0);
const doubled = computed(() => count() * 2);

const logger = effect(() => {
  console.log("count:", count(), "doubled:", doubled());
});
// count: 0 doubled: 0

set(count, 1); // count: 1 doubled: 2
set(count, 2); // count: 2 doubled: 4

dispose(logger);
set(count, 3); // no log
```

A **signal** holds a writable value. A **computed** derives a cached value and
runs lazily when it is needed. An **effect** reacts to the values it reads.
Quant records the reads, so there are no dependency arrays to maintain.

Call a signal or computed to read it: `count()`. Writes go through `set` and
`update`. Callable handles cost memory; for very large graphs see
[Handle cost](#handle-cost).

## Working with values

### Dynamic dependencies

Each successful computation tracks the signals and computeds it actually read.
When a branch changes, dependencies from the previous branch are removed.

```ts
import { signal, computed, effect, set } from "reflex-quant";

const showLast = signal(false);
const first = signal("Ada");
const last = signal("Lovelace");

const name = computed(() => (showLast() ? first() + " " + last() : first()));

effect(() => console.log(name())); // Ada

set(last, "Byron"); // no log: last is not a dependency yet
set(showLast, true); // Ada Byron
set(showLast, false); // Ada
set(last, "King"); // no log: the dependency was removed
```

### Equality and previous values

Signals and computed results are compared with `Object.is`. Setting a signal to
the same value is a no-op. When a computed produces the same value as before,
its dependents do not rerun because of that computed.

For arrays and objects, replace the value rather than mutating it in place:

```ts
import { signal, update } from "reflex-quant";

const todos = signal(["Read the contract"]);

update(todos, (list) => [...list, "Build something"]); // new array
```

A computed receives its last successfully committed value as `prev`. Before
the first successful run it receives the optional initial value, or `undefined`.
Returning `prev` lets you preserve object identity when a derived value is
equivalent:

```ts
import { signal, computed, effect, set } from "reflex-quant";

type Cell = { col: number; row: number };
const mouse = signal({ x: 0, y: 0 });

const cell = computed((prev: Cell | undefined) => {
  const { x, y } = mouse();
  const next = { col: Math.floor(x / 100), row: Math.floor(y / 100) };
  return prev && prev.col === next.col && prev.row === next.row ? prev : next;
});

effect(() => console.log(cell())); // { col: 0, row: 0 }
set(mouse, { x: 10, y: 20 }); // no log: same cell
set(mouse, { x: 150, y: 20 }); // { col: 1, row: 0 }
```

Because computeds are lazy, `prev` advances once per successful computation,
not once per signal write. It is not a log of every intermediate value.

### Effects and cleanup

An effect normally runs immediately. On a later change, Quant validates its
dependencies and reruns it when needed. The previous cleanup runs before the
rerun and on disposal.

```ts
import { signal, effect, set, dispose } from "reflex-quant";

const room = signal("general");

const connection = effect(() => {
  const current = room();
  console.log("join", current);
  return () => console.log("leave", current);
});
// join general

set(room, "random");
// leave general
// join random

dispose(connection);
// leave random
```

Effects are delivered synchronously. `effect()` runs its callback before it
returns, also when it is called inside another effect. Only an open `batch`
defers that first run, until the batch ends or, for a batch inside a running
effect, until that effect has returned. Later runs never interrupt a running
effect. Reads are tracked only while the callback runs: read values before
scheduling a timer or promise if the effect should depend on them. The effect
callback may return a cleanup function synchronously.

Disposal is terminal. Dispose effects when they are no longer needed; Quant does
not automatically own or dispose effects created by other effects. A disposed
computed never runs again, and its last committed value remains readable.
Disposing a node during its own run is safe: the run finishes before it
detaches. A computed that returns in that run commits its result; an effect
disposed during its run discards the cleanup returned by that run.

### Batch writes

`batch` defers effect delivery until the outermost batch ends. Writes commit
immediately, so reads and later writes inside the batch see the new values.

```ts
import { signal, effect, set, batch } from "reflex-quant";

const x = signal(0);
const y = signal(0);
effect(() => console.log(x(), y())); // 0 0

batch(() => {
  set(x, 10);
  console.log(x()); // 10
  set(y, 20);
}); // 10 20, from the effect
```

A batch is synchronous and is not a transaction: it does not roll writes back,
even if its callback throws. Its scope ends when the callback returns; work
after an `await` is outside that scope. A write from A to B and back to A still
commits two changes, so an effect depending directly on that signal can rerun.

### Read without tracking

`peek` reads one signal or computed without subscribing the current computation.
`untracked` does the same for the synchronous reads in a callback.

```ts
import { signal, effect, peek, untracked, set } from "reflex-quant";

const query = signal("cats");
const page = signal(1);
const locale = signal("en");

effect(() => {
  const currentQuery = query();
  const currentPage = peek(page);
  const currentLocale = untracked(() => locale());
  console.log(currentQuery, currentPage, currentLocale);
});
// cats 1 en

set(page, 2); // no log
set(locale, "uk"); // no log
set(query, "dogs"); // dogs 2 uk
```

## API

| Function                 | Description                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `handle()`               | Read and track a signal or computed by calling its handle; the same as `read(handle)`.  |
| `signal(value)`          | Create a writable signal.                                                               |
| `computed(fn, initial?)` | Create a lazy computed. `fn(prev)` receives the last committed value.                   |
| `effect(fn)`             | Create an effect and return its handle. `fn` may return a cleanup.                      |
| `read(value)`            | Read and track a signal or computed. `get` is an alias for the same function.           |
| `readSignal(signal)`     | Read and track a signal without the computed path. It accepts signals only.             |
| `compute(computed)`      | Read and track a computed; the same function as `read` with a narrower type.            |
| `peek(value)`            | Read an up-to-date value without tracking it.                                           |
| `set(signal, value)`     | Write a value, unless it is `Object.is`-equal to the current value.                     |
| `update(signal, fn)`     | Write `fn(current)`. The callback runs untracked; if it throws, no value is written.    |
| `batch(fn)`              | Defer effect delivery through the synchronous callback. Return its result.              |
| `untracked(fn)`          | Run the synchronous callback without tracking its reads. Return its result.             |
| `dispose(value)`         | Stop an effect or detach a computed.                                                    |
| `typeOf(value)`          | Identify a live handle as `"signal"`, `"computed"` or `"effect"` without evaluating it. |

The exported `Signal<T>`, `Computed<T>`, `Readable<T>` and `Effect` types keep
writable signals distinct from computed values. A signal or computed handle is
a function; an effect handle is not callable. Handles are opaque: call them or
pass them to the functions above, and do not attach or read properties on them.
Use `typeOf` only with live handles: a disposed computed can no longer be
distinguished from a signal.

`readSignal` is a specialized entry point for signal-heavy paths. TypeScript
rejects a computed passed to it; the development build also checks this at
runtime. Use `read` or `compute` for computeds.

## Errors and evaluation

A failing computed commits no value and, unless disposed, runs again on its
next demand; its previous successful value remains available as `prev`. If an
established effect fails, it can be reached again through its committed
dependencies and the dependencies read during the failed attempt. External side
effects are not rolled back.

If a computed throws while an effect is validating its dependencies, that
delivery stops before the effect's cleanup or rerun. The failure alone does
not schedule a retry. A later delivered invalidation can retry validation;
changes already coalesced into the failed delivery do not independently do so.

If `effect()` throws before returning a handle, it rolls back the new effect.
At top level, already scheduled work in the same drain can still run before
rollback, so any side effects it performed remain. Inside another effect the
new effect is rolled back at once and the error is thrown from the inner
`effect()` call, where the outer effect can catch it. A first run deferred by a
batch happens after the handle was returned: that effect is established and
follows the recovery rule above.
When a batch or drain encounters multiple errors, the first error is preserved
while required deferred deliveries are processed.

A write made during a computation or validation is a new change. A pass in
progress keeps what it has already observed: it sees the write only through a
source it reaches afterwards, and otherwise subsequent work observes it. See the [contract](https://github.com/volynetstyle/reflex-quant/blob/main/CONTRACT.md)
for the precise failure and in-pass invalidation rules.

A computation must not demand a node whose execution or validation is already
in progress. This includes reactive cycles, and an effect created inside a
computed that reads that computed in its first run. The development build diagnoses
such demands; for example, enable it in Node with
`--conditions=development`. The production build does not diagnose such
demands.

Quant's stack-safety guarantee applies to its own graph walks. It does not
cover unbounded synchronous nesting of user callbacks that demand one another or
create effects inside effects.

## Scope

Quant is a reactive core. It does not include deep reactive proxies, async
resources, component lifecycles, ownership scopes or a renderer. Those can be
provided by an integration or framework when needed.

## Performance

The [benchmark page](https://volynetstyle.github.io/reflex-quant/benchmarks/)
contains per-scenario results from the project's CI suite, comparing Quant with
Reflex and alien-signals on the same runners. The suite measures
`reflex-quant/core`; callable handles add the costs listed under
[Handle cost](#handle-cost). The
[performance history](https://github.com/volynetstyle/reflex-quant/blob/main/research/HISTORY.md)
records changes across runs.

The [benchmark methodology](https://github.com/volynetstyle/reflex-quant/blob/main/bench/README.md) describes verification, native API
adapters, process isolation, balanced execution order, paired ratios and their
uncertainty. Reports retain raw samples and build hashes. Published historical
snapshots use their original protocol and do not measure the current release.

The broader [JS Reactivity Benchmark](https://volynetstyle.github.io/js-reactivity-benchmark/),
maintained by Quant's author, compares a larger set of runtimes. Its
[November 10, 2026 snapshot](https://github.com/volynetstyle/js-reactivity-benchmark/blob/9a26a3bee200fe9610e19cc21e0b8e02730b5459/index.html)
ranked Quant 1.1.2 first on its family-balanced core score. This is a historical
result for that version and workload set, not a claim about every workload or
the current release.

## Handle cost

> [!WARNING]
> A callable handle is a second heap object. Each signal and computed from
> `reflex-quant` is a graph node plus a function that reads it, about 104 extra
> bytes per handle on 64-bit Node.js. For a graph of plain signals, that
> roughly doubles memory.

|                              | `reflex-quant` | `reflex-quant/core` |
| ---------------------------- | -------------- | ------------------- |
| Signal                       | 200 B          | 96 B                |
| Computed with one dependency | 288 B          | 184 B               |
| Creating signals             | 1.65–1.80×     | 1×                  |
| Creating computeds           | 1.26–1.34×     | 1×                  |
| Reading through the handle   | 1.05–1.22×     | 1×                  |

Bytes were measured on the release build, Node.js 25 on x64, without the
computed's own function. The time ratios come from the
[callable-handle probe](https://github.com/volynetstyle/reflex-quant/blob/main/research/OPEN.md)
on Node.js 22 CI runners. Other engines and pointer-compressed builds such as
Chrome have different absolute sizes.

`reflex-quant/core` is the same runtime with the same functions, but its
handles are the graph nodes themselves, read with `read`, `readSignal` or
`compute`:

```ts
import { signal, readSignal, set } from "reflex-quant/core";

const count = signal(0);
readSignal(count); // 0
set(count, 1);
```

Use it for very large graphs, memory-sensitive code and benchmarks. Both
entries share one runtime, so they can live in one program. Their handles do
not mix, though: a core handle is not callable, and TypeScript rejects passing
one kind of handle where the other is expected.

## Design and correctness

Quant is an experiment in deriving a minimal runtime from a written
[contract](https://github.com/volynetstyle/reflex-quant/blob/main/CONTRACT.md).
Core semantic and structural mechanisms are admitted only when their absence
violates an invariant or a declared structural bound; optimizations remain
possible within those obligations. The contract is Quant's own, with its
provenance recorded separately.

The test suite checks observable semantics, graph integrity and structural
bounds, including differential programs and failure recovery. Ablations test
what happens when mechanisms are removed from this implementation; they do not
prove that every possible implementation needs the same mechanisms.

The same invariants helped uncover a
[lost update](https://github.com/vuejs/core/issues/16174) and
[generational-GC retention](https://github.com/vuejs/core/issues/16176) in
Vue's reactivity implementation. For the evidence and limitations, see the
[research report](https://github.com/volynetstyle/reflex-quant/blob/main/research/REPORT.md),
[design log](https://github.com/volynetstyle/reflex-quant/blob/main/research/LOG.md)
and [architecture](https://github.com/volynetstyle/reflex-quant/blob/main/ARCHITECTURE.md).

## Development

The repository uses Node.js 22.23.4 (see `.nvmrc`) or 24+ and npm. The
published library supports Node.js 18+. The Reflex reference sources and
fixtures are included in `reference/reflex`.

```sh
npm ci
npm run typecheck
npm run lint
npm run format:check
npm run build
npm run check
npm test
npm run test:production
```

To verify the benchmark scenarios without collecting timings:

```sh
npm run test:bench
npm run check:bench
```

See the [research guide](https://github.com/volynetstyle/reflex-quant/blob/main/research/README.md)
for ablations and further experiments. Before proposing a runtime change, read
[AGENTS.md](https://github.com/volynetstyle/reflex-quant/blob/main/AGENTS.md)
and [ARCHITECTURE.md](https://github.com/volynetstyle/reflex-quant/blob/main/ARCHITECTURE.md).

## License

[MIT](https://github.com/volynetstyle/reflex-quant/blob/main/LICENSE) © Andrii Volynets
