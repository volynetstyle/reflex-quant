# Traced topologies of the example applications (T3)

APP-TOPOLOGIES.md classified application shapes from models. This file
measures the graphs that real application code builds: the example apps of
the Reflex monorepo, run unmodified, with Quant's push rules replayed on
their live graph.

## Method

- **Apps.** `packages/reflex/examples/mini-app` (reflex + reflex-dom +
  reflex-store selectors and projections, rendered in jsdom) and
  `packages/reflex-store/examples/task-board` (reflex-store with its
  compile-time `createStore` transform). `reflex-framework/examples/build-dashboard`
  has no reactive graph: it re-renders plain mutable objects every 100 ms
  through an immediate-mode terminal renderer. There is nothing to trace.
- **Runtime.** The apps run on `@volynets/reflex-runtime`, bundled from
  source in development mode. Its dev hooks (`devRecordWriteProducer`,
  `devRecordRecompute`, `devRecordReadConsumer`) are forwarded to a tracer
  in the bundle only. The monorepo is not modified.
- **Replay.** `research/app-traces/tracer.mjs` keeps Quant's state for every
  computed. At each committed producer write it walks the live graph as
  Quant's `write` and `mark` would: direct consumers become DIRTY, the rest
  of the cone STALE with a cause, and a second distinct edge adds a cause.
  STALE survives until the node is demanded (recompute or consumer read),
  as in Quant. A cause counts as changed if its source recomputed to a new
  value between the mark and the demand.
- **What comes from reflex-runtime** is only the graph and the value
  outcomes. Its own algorithm is not measured. The graph is the one these
  libraries (reflex-store, reflex-dom) build for this code; a port to Quant
  with the same library design would build the same graph.
- **Interactions** are the model calls the UI handlers make: select a row,
  filter, search keystrokes, editor keystrokes, cycle status, the batch
  scenario, heartbeat, insight refetch, save (optimistic + transition). The
  demo queues effects until its explicit flush control, so one interaction
  is the action plus that flush. Data size: as shipped (4 tasks, 3 tasks)
  and lengthened to 200 rows. That changes the amount of data, not the code.
- **Loads** are the validation loads Quant would spend per demanded STALE
  computed: `base` is the ordered walk to the first changed cause, or d;
  `cert` is O(1) with one cause, else `base`.

```sh
node research/app-traces/run.mjs --app mini-app --n 200 --out research/app-traces/data/mini-app-200.json
node research/app-traces/report.mjs research/app-traces/data/mini-app-200.json
```

Raw data and per-interaction tables: `research/app-traces/data/`.

## Census of the graphs

| app, rows | producers | computeds by in-degree | watchers by in-degree | max height | widest fan-out |
| --- | ---: | --- | --- | ---: | ---: |
| mini-app, 4 | 30 | 1: 26, 2: 7, 3: 1, 4: 1 | 1: 33, 2: 3 | 5 | 7 |
| mini-app, 200 | 80 | 1: 418, 2: 7, 3: 1, 4: 1 | 1: 82, 2: 52 | 5 | 201 (two hubs) |
| task-board, 3 or 200 | 4 | 1: 4, 5: 1 | (one effect, in-degree 4) | 2 | 4 |

- **No computed reads more than 5 sources.** Fan-in is narrow everywhere.
  Data scale adds rows, i.e. more nodes of in-degree 1, never wider ones.
- **task-board does not grow with data at all.** The `reactiveMap` is read
  through one collection version and `summary` is one derive (d = 5) with
  four field computeds (d = 1). 200 tasks give the same 9 nodes.
- **Fan-out does grow.** In mini-app at 200 rows two computeds have 201
  subscribers each. They are the `sourceValue` hubs inside
  `createKeyedProjection` (`spotlightTitleById`, `spotlightMetaById`): one
  computed per key reads the hub and compares the key.

## Demanded STALE computeds, by (d, k)

Over all interactions of a run (DIRTY computeds run without a proof and
are not counted):

| app, rows | demanded | (1,1) | (2,1) | (2,2) | (4,1) | (4,4) | k = 1 | k = 1 and cause cut off | loads saved by the certificate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| mini-app, 4 | 477 | 430 | 15 | 14 | 12 | 6 | 96% | 2% | 0 of 494 |
| mini-app, 200 | 4165 | 4108 | 19 | 18 | 14 | 6 | 99% | 0% | 0 of 4184 |
| task-board, 3 | 44 | 44 | | | | | 100% | 0% | 0 of 44 |
| task-board, 200 | 56 | 56 | | | | | 100% | 0% | 0 of 56 |

- **The certificate's region is empty in these apps.** It needs d ≥ 2, one
  cause, and that cause cut off. The few computeds with d ≥ 2 had a changed
  cause, or the cause in first position, so it saves no load at all.
- **Joins (k ≥ 2) are rare and always fully marked:** k = d (2 of 2, 4 of 4).
  They are diamonds over one upstream value (`tasks`, `selectedTask`). The
  ordered walk there costs d ≤ 4, so ambiguity loses nothing either.
- **90–100% of the computeds Quant marks have in-degree 1.** Every one of
  them pays the cause check in `mark` (a load of `witness` and its
  comparisons; the store itself is rare, since a repeated cause is not
  stored again) and none can use it. That makes T1 (skip the check when
  the node has one dependency) the mechanism change these traces argue
  for.

## Per interaction

mini-app, means per interaction (from `data/mini-app-*.md`):

| interaction | marks, 4 rows | marks, 200 rows | woken watchers, 4 → 200 | demanded STALE, 4 → 200 |
| --- | ---: | ---: | ---: | ---: |
| select row | 82 | 739 | 32 → 361 | 25 → 354 |
| cycle status | 105 | 889 | 42 → 434 | 31 → 423 |
| batch scenario | 113 | 897 | 46 → 438 | 18 → 18 |
| filter | 55 | 55 | 21 → 21 | 15 → 15 |
| search keystroke | 59 | 59 | 26 → 26 | 15 → 15 |
| heartbeat ping | 33 | 33 | 11 → 11 | 8 → 8 |

- **The cost that grows with data is broadcast, not validation.** Selecting
  a row or cycling a status grows Θ(rows): the two keyed-projection hubs
  change, so all 200 per-key computeds rerun and cut off except two, and
  their row bindings wake. This is the catalogue's broadcast class
  (`select-naive`), here inside a library primitive. The same library's
  `createSelector` already avoids it (two producer writes per change).
  Making `createKeyedProjection` keyed in the same way would turn the row's
  cost into O(1). That is a reflex-store change, not a Quant one.
- **Filter and search do not grow**, because the filter is a single
  computed over the `tasks` array. Row mount/unmount under `For` is creation
  work, which this trace does not count.
- **About 40 producer writes per interaction are plumbing:** the flush
  counter, event buses, `scan` and `hold` state. They mark small cones.
- **Unobserved STALE at the end:** 14 nodes (4 rows) and 308 (200 rows),
  marked and never demanded. In Quant they cost their marks and nothing
  else.

## What this answers

| question | answer from the traces |
| --- | --- |
| Do real apps hit the certificate's strength (wide d, one cut-off cause)? | Not these apps: max d is 5, and no demanded node saves a load. |
| Is the k ≥ 2 cliff a risk? | No: joins are rare, fully marked, d ≤ 4. |
| Where does an interaction's cost grow? | Fan-out from projection hubs and the coarse `tasks` array: Θ(rows) marks, runs and woken watchers. |
| Who pays the certificate's tax? | 90–100% of marked computeds, all of in-degree 1, for no return (the cause check in `mark`). |

**Limits.**
- Three apps by one author, two of them demos, at most a few hundred nodes.
  This is real code, not a sample of applications.
- The graph shape follows these libraries' design (reflex-store
  projections, reflex-dom bindings).
- The flush-driven demo merges each action's writes into one window, so k
  can only be over-counted relative to per-write delivery.

The certificate's measured strength (form validity, alert counts) is the
wide predicate aggregate. None of these apps contains one. The traces
neither confirm nor refute how common it is elsewhere.
