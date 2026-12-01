# Benchmark methodology

These are Quant's own targeted workloads, not a general ranking of reactive
libraries. The runtime contract remains in `CONTRACT.md`; benchmark results do
not add semantic obligations or admit mechanisms into the core.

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

`check:bench` builds the bundles and verifies all three public suites and all
seven cost probes without timing. `--smoke` selects a small preflight. To compare
a candidate with another checkout, build with
`node bench/build.mjs --main /path/to/main` and run the same commands. Candidate
and main use the same adapter, compiler settings and worker, and run adjacently
with alternating order. Run timing without competing builds or tests. Local
runs are diagnostics; only CI runs are published as performance evidence.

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

`adapter-ab.mjs` is a separate historical whole-program experiment. It loads
the chosen baseline's workload and worker as well as its adapters; it cannot
attribute the whole difference to adapter calls alone. The standalone fireflies
lab also has its own pinned versions and method, documented in its README.
