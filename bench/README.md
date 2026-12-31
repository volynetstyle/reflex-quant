# Benchmark methodology

These are Quant's own targeted workloads, not a general ranking of reactive
libraries. The runtime contract remains in `CONTRACT.md`; benchmark results do
not add semantic obligations or admit mechanisms into the core.

## Layers

Each workload is evidence of one kind. Every suite is checked from up to
three sides: a verification trace that all runtimes must agree on
(results and callback work, machine-independent), Quant's structural
counters per step (`bench/structure.mjs`, machine-independent), and timing
(CI only).

| layer | question it answers | where | in CI |
|---|---|---|---|
| gate | Is the harness itself sound? Protocol, statistics, reports, engine budgets. | `protocol.test.mjs`, `inlining.test.mjs`, `consumers.test.mjs` (`npm run test:bench`, after a build) | every push |
| comparison | How does Quant compare with Reflex and alien-signals on graph shapes? The published set. | `scenarios.mjs` | scenario shards |
| growth | How does cost per step grow with N? The slope, not the level. | `scaling.mjs`, `scaling-report.mjs` | one job per family |
| mechanism | Which mechanism costs what, one at a time? | `mechanisms.mjs` | one job per mechanism |
| cost model | Where does the CPU bill a pass? Internals, layout, lower-bound and candidate variants. | `cost/` | one job per probe |
| trade-off | Does a cost that was accepted (LOG 47–49, repeated failures) stay constant along its load axis? | `tradeoffs.mjs` | verified only |
| application | Application shapes against the causal certificate. | `topologies.mjs` | two shards and an A/A |
| isolated probe | One data-structure cost with no runtime around it. | `edge-churn.mjs` | one job |
| tools | Diagnostics: JIT traces, retention, CI history, the historical adapter A/B. No evidence of their own. | `tools/` | no |

`npm run check:bench` builds every bundle and verifies every suite and every
cost cell without timing; `--smoke` keeps one cell per suite. Verification
runs in fresh processes, `--jobs` of them at a time (default: available
parallelism); timing always runs one process at a time.

### Removing or merging a workload

A workload may go only when another one dominates it:

- the same program with the same parameters, so the same quantity is
  measured: equal verification traces, not just equal counters (the
  counters do not see list positions, allocation or value semantics);
- the other one is timed in CI against the same runtimes;
- it is not a same-runner reference for a paired ratio (the `lb.*` and
  `regime.*` cells re-time scaling programs on purpose);
- its id is not a published series: `scenarios` and `scaling` ids feed the
  site, `tools/history.mjs` and the Rust port in `alien-rs/`.

A program another suite already defines is imported from there, not copied.
Before and after a change, compare the verification digests of every kept
id on every runtime and the structural counters; both must be unchanged.

### Names

Ids are cited in `research/` notes and published reports. Keep them stable;
a removed id is recorded in `research/LOG.md` with the id that replaces it.

## Reproduction

Use the repository's development Node version and locked dependencies:

```sh
npm ci
npm run test:bench
npm run check:bench
node bench/run.mjs --suite scenarios --rounds 9 --seed 625341585 --out .cache/bench/scenarios.json
node bench/run.mjs --suite mechanisms --rounds 9 --out .cache/bench/mechanisms.json
node bench/run.mjs --suite scaling --only '^shuffle@' --rounds 9 --out .cache/bench/scaling-shuffle.json
node bench/scaling-report.mjs .cache/bench/scaling-shuffle.json
```

`check:bench` builds the bundles and verifies every suite and all seven cost
probes without timing (see Layers). To compare
a candidate with another checkout, build with
`node bench/build.mjs --main /path/to/main` and run the same commands. Candidate
and main use the same adapter, compiler settings and worker, and run adjacently
with alternating order. Run timing without competing builds or tests. Local
runs are diagnostics; only CI runs are published as performance evidence.

## A step of an A/B series

One change to a branch, measured against a fixed commit, in CI only:

```sh
gh workflow run benchmark.yml --ref <branch> -f core_only=true -f baseline=<commit>
```

The two Quant builds are timed next to each other in every round; the other
runtimes are verified and not timed (`run.mjs --pair`). The job `verdict` judges
every row by its nine ratios (`verdict` in `protocol.mjs`):

| verdict | more than 3 % slower | what follows |
|---|---|---|
| regression | in every round | the step is not accepted |
| likely regression | in 7 or 8 rounds of 9 | the row is measured again |
| unclear | in fewer, but the median is over 3 % | the row is measured again |
| slower | in no more than that, and slower at all in every round | recorded |
| parity | the median is within 3 % and no side is steady | nothing |

Gains mirror this. A row is measured again with another seed and on another
runner, and then the rounds of both runs are judged together:

```sh
gh workflow run benchmark.yml --ref <branch> -f baseline=<commit> -f seed=7 -f rows='^replace-half'
```

### What a row is worth

Correctness has no price. Time counts by how often a program spends it
([ARCHITECTURE.md](../ARCHITECTURE.md), "Exceptional paths"):

| operation | how often | what is asked of it |
|---|---|---|
| read, write, tracking that does not change | all the time | the fewest instructions, no allocation, no row worse |
| validation, dependencies that change | often | the same rule for every row |
| the first error | seldom | no cost while nothing fails |
| the same error again and again, recovery | very seldom | right, and bounded in time and in memory |

So the `retry-*` families have no threshold (`DIAGNOSTIC` in `protocol.mjs`): the
verdict lists their absolute cost and does not judge it. Growth is held by
counters (`test/structural/held-edges.test.ts`: a failed run looks at no more
than failed runs have read) and memory by `bench/tools/memory.mjs`. A change
that makes repeated failures faster and adds an instruction to the usual read is
not taken.

`node_flags` adds engine flags to the timed processes, several sets separated by
`;`. It asks what a loss is made of (for example, whether it is still there
without inlining), and its timings are no evidence for a step.

The job `structural counters` also prints the bytes of bytecode of every function
of both builds, the measure of V8's inlining budgets.

Every checkout is bundled the way its own release is (`bench/bundler.mjs`): with
its `scripts/bundle.mjs` if it has one, with esbuild alone if not. So dispatch a
run on a branch that has `bench/bundler.mjs`; an older branch builds the newer
ones without their constants, and its numbers say nothing about them.

Three inputs replace timing with counting. `instructions` runs a list of refs
under a counter of executed instructions, loads and stores
(`bench/tools/counted.mjs`; with `machine`, also the optimized code of a few
rows). The counts repeat to a fraction of a percent, so they say what a step
costs in work, and only timing says what the work costs. `memory` weighs the
graph (`bench/tools/memory.mjs`): bytes held by a node and a relation, bytes
allocated by an event, the collector's share, what is left after a deep walk
and after repeated failures. `fresh` runs a small application in 120 fresh
processes a build, on two architectures and three versions of Node, and counts
those in which a read or a write stays slow for good (`bench/tools/fresh.mjs`).
What V8 inlines depends on what the application has done before, so a median of a
few processes does not show it, and neither does a suite that runs one workload in
a process of its own.

```sh
gh workflow run benchmark.yml --ref <branch> -f core_only=true -f instructions='v1.5.1 <branch>'
gh workflow run benchmark.yml --ref <branch> -f core_only=true -f memory='v1.5.1 <branch>'
gh workflow run benchmark.yml --ref <branch> -f core_only=true -f fresh='v1.6.0 <branch>'
```

## Correctness before timing

Protocol `isolated-blocks-v2` verifies each runtime in a fresh process. A SHA-256
trace covers every step's complete IEEE-754 numeric result and the number of
computed/effect callbacks executed in that step. It distinguishes fractional
values, signed zero and skipped callbacks even when the returned sum stays
constant. Results must be finite numbers. The trace covers at least 512 steps;
wide source cycles use at least two full cycles. Mismatches stop the comparison
before timing or report generation. The old 64-step integer checksum remains
only for historical adapter tooling and the uninstrumented timing smoke check.

Callback counts are a comparability check for these specific workloads, not a
claim that different runtimes must execute identical internals. This finite
trace is not a proof of semantic equivalence. Quant's contract, structural and
differential tests remain separate; CI requires both development and production
semantics and the release check before timing jobs become eligible. Cost-model
ablations in `lower-bound` may fail the trace: they are listed as excluded and
are never timed. Other probes fail on a disagreement.

## Measurement and uncertainty

- Every runtime/scenario/round uses a fresh Node process. Scenario blocks are
  shuffled with the recorded seed; all runtimes of a scenario run consecutively.
  Runtime positions rotate every round and reverse in the next cycle. For three
  runtimes, nine rounds give each runtime each position three times. An optional
  main build remains next to the candidate inside its block.
- Setup and order generation are outside timing. Lifecycle scenarios explicitly
  put creation and disposal inside the step. Warm-up lasts at least 300 ms and
  2,000 steps; it does not promise a particular JIT tier. Batches are calibrated
  to approximately 10 ms, followed by a full GC before sampling. GC inside the
  sampled work is included. Each process records 21 batches and their median.
- Reported time is the median of process medians. A comparison is the median of
  candidate/reference ratios **within the same round**, not a ratio of medians.
  The 95% percentile bootstrap interval resamples 4,000 whole process rounds;
  correlated batches are not treated as independent experiments. Fewer than five
  rounds produce no interval. Small samples and a shared hosted runner limit
  inference; an interval does not describe other CPUs or a population of users.
- JSON retains chronological batch samples, process medians, calibration sizes,
  warm-up work, verification traces, round order, seed, Node/V8/CPU/OS, revisions,
  modified-source status and SHA-256 bundle/harness hashes. The runner rejects
  stale bundles or a changed harness. Historical `quantVs*` fields retain their
  old ratio-of-medians definition; new reports use `comparisons` instead.
- Cost probes report descriptive ratios of medians and keep raw process samples
  too. GC cost share uses total sampled elapsed time. Scaling exponents fit each
  family within one runner/file; merging sizes of a family from different files
  is rejected. Merged reports identify each runner, and CI requires all shards.

## Builds, scope and limitations

Quant is built from the checked-out source with development diagnostics and
research counters compiled out, using esbuild. This is a benchmark bundle,
not the exact published package artifact (whose property mangling and layout
can differ). Reflex is the frozen production oracle at
`bf718774a5bf9c15cda769712d226d9fc4d4da23`, with its explicitly implemented
synchronous host. Alien Signals is the pinned `3.2.1` dependency, bundled with
esbuild. The manifest identifies the exact measured bytes. Production build
pipelines and public APIs differ; equal worker conditions do not erase those
differences.

The neutral API uses native handles and operations. Alien's callable handles and
Reflex's host need adapter functions; their costs are included. Very small
operations can be dominated by adapter, call and loop overhead. No noisy empty
loop estimate is subtracted. Structural counters run in separate instrumented
bundles and never contribute to timing.

Permutations and rank orders are fixed seeded inputs. `value-sort` measures
reading precomputed rank orders with fixed values; it does not measure sorting.
Leaf write inputs stay in a bounded integer range so faster implementations do
not move into a different numeric regime simply by completing more steps.

The full selected scenario set is reported with both rivals, without selecting
an aggregate winner. A result applies to that version, protocol, runner and
workload. Historical snapshots on the site retain their original numbers and
methodology; they do not measure the current release or this new protocol.

`tools/adapter-ab.mjs` is a separate historical whole-program experiment. It loads
the chosen baseline's workload and worker as well as its adapters; it cannot
attribute the whole difference to adapter calls alone. The standalone fireflies
lab also has its own pinned versions and method, documented in its README.
So does `failure-matrix/`, which times nothing: it records what four libraries
do after a callback throws and when dependencies are only reordered.
