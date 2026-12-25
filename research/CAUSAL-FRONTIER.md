# Causal frontier: validation bounded by the marked cone

Status: research branch, not a candidate for merge. Question: the
certificate of 1.4 proves a node clean in O(1) checks when one edge marked
it, and falls back to the Θ(d) walk at two (APP-TOPOLOGIES.md, "T(d, k) is a
step"). Is there a representation in which the proof costs what the marks
cost, and nodes with at most one cause pay nothing for it?

## 1. The object

Fix a wave: the marks between two settlements. Let C = (V, E) be the marked
cone: V the STALE computeds, E the edges a mark crossed into them. For a
node n let D(n) be its d committed dependencies in read order, F(n) ⊆ D(n)
the edges of E that enter n, and k = |F(n)|.

**Forest and coforest.** The first mark of n picks one edge of F(n),
`witness`. One edge per node, each from an earlier marked node: these edges
form a spanning forest of C. So 1.4 already stores a forest, and
UNCERTIFIED marks the nodes where the forest is not all of E. What is
missing for an exact F at every node is the coforest, and nothing else:

    Σ (k − 1) over V  =  |E| − |V|

The forest is directed: one tree per written source, one entering edge per
node. With the R written sources counted as vertices too, the excess is
m − n + R, not the cyclomatic number m − n + c over components: two signals
that meet at one node close no undirected cycle, and the node still has two
causes (row Y). The two agree once the batch itself is a vertex with an edge
to every source it writes. Chains, out-trees and every node with one cause
have an empty coforest. The extra evidence of a wave is measured by its
joins, not by its size.

**Chart.** A chart of n is a map ρ from D(n) to integers, strictly increasing
in read order. It is evidence about order alone: a wave does not touch it.

**Certificate.** The pair (F, ρ). Its claim: every edge of D(n) outside F is
settled at its observed version. The two halves decay separately. F shrinks
as causes are discharged and dies when n settles; ρ dies when n runs.

## 2. What the contract fixes

- **Order is semantic.** D1 stops at the first changed source in read order,
  and P4 pulls in the same order. A frontier that is only a set is unsound:
  the ablation that resolves causes in arrival order diverges.
- **Only computed sources count.** A changed signal makes its reader DIRTY,
  so it runs and validates nothing. F holds computed sources.
- **A validation does not reopen what it passed** (D6, P3). A cause that
  arrives behind the walk belongs to the next demand; one that arrives ahead
  of it is judged by this one. A watcher restarts its pass instead (P4).
- **After a failed run there is no frontier.** The node is DIRTY and runs
  (F1, D2).

## 3. Bounds

**B1. Order needs evidence at rest.** With k = 2 and no information about
place, deciding which cause comes first takes Ω(d) edge probes in the worst
case. *Proof.* Put the causes at positions d/3 and 2d/3 of a list whose
edges were all born in one run and whose sources have no other reader. Every
field but the neighbour pointers is then the same up to renaming. An
algorithm that has probed fewer than d/3 − 1 edges has seen neighbourhoods
of the two causes and of the two ends that do not meet, and swapping the two
causes' neighbourhoods gives a list with the opposite answer and the same
view. The order cannot be skipped: let the first cause change and the second
throw. ∎ So "no new information per edge" and "o(d) for k = 2" exclude each
other. Marks cannot supply it either: a mark has O(1) probes.

**B2. An online partition is a sort.** Suppose settled regions are split at
a cause in O(1) and boundaries are listed in read order in O(k). Then k
arbitrary places are sorted with O(k) comparisons. So a partition of the
dependency list that is kept ordered while marks arrive costs Ω(k log k)
comparisons, and nobody reads that order before a validation. The set can
stay unordered until then.

**B3. A chart per run is within a constant.** Only a run of n changes the
order of D(n), and a run that commits d edges has read them. So drawing a new
chart at most once per run multiplies the cost of the runs by a constant at
most. Keeping more of the old one alive can win a constant factor and no more
(section 7 has the price of trying).

## 4. The representation

- **Place.** `edge.gen` answers one question, "born since the last
  success?". A chart is drawn over a list that a successful run has
  committed, so for its edges the answer is known, and `gen` is free: a
  negative `gen` is a place, `gen + 2^30`. A generation is never negative, so
  every other reader of `gen` is unchanged, also when the chart is gone and
  the places are still there.
- **Lifetime.** The places hold while `node.gen` is negative. Every reader of
  a generation takes `gen + 1` modulo 2^30, which the sign does not change, so
  a chart leaves tracking alone, and the commit of the next run stores a
  non-negative `gen` with the instruction it always had. A run drops the chart
  for free, and tracking, moves, `attach`, `check`, `exec` and `fail` are
  main's code. The flag CHARTED is only a hint that keeps `mark` from loading
  `gen` for other nodes.
- **Coforest.** A second cause of a charted node turns `witness` into a list
  of cells, one per cause. A cell has the shape of an Edge, so `witness`
  stays monomorphic. Its `ver` is below every version and marker, so it tells
  a list from a single cause and never reads as settled.
- **Order on demand.** Cells are kept in arrival order. The first `advance`
  that needs them runs a natural merge sort in place and drops repeats.
- **Decay.** Settled causes leave from the front. One left is an inline
  witness again; none left is null.
- **Who pays.** A walk is long when it crosses 32 settled sources in one go.
  The first long uncertified walk since a run only leaves a stamp, the
  complement of the node's generation, on the first edge; the second one draws
  the chart. A node that runs after every such wave is never charted (rows Q,
  Q2).
- **Everybody else.** A node with one cause is marked and run by main's
  instructions, and its validation has one comparison more, a cause against a
  list. A further cause has one comparison more in `mark`. An uncertified walk
  counts its steps. A run that cuts edges tests the flag.
- **Dense waves.** Past d/16 causes the cells are dropped and the node takes
  the ordered walk. Places end below 2^30, so (d/16) · log2(d/16) stays
  below 2d. The width is the last edge's place.

## 5. What follows

**P1. Soundness.** While n is STALE and not UNCERTIFIED, every edge outside
F is settled. The argument is the one for a single cause: n was settled when
the wave began, a source cannot become pending or change without a mark
through its edge, and every such mark is in F, or has set UNCERTIFIED.

Places are true while `gen` is negative and no run of n is in progress: only
a run of n or its disposal changes D(n), and a successful run commits a
non-negative `gen`. A run in progress may already have moved edges, so a node
that is BUSY joins no causes (a failed run leaves it DIRTY, and that joins
none either).

*This uses C1, as 1.4 does.* A computed that reads a source while the source
runs keeps an observation that no mark corrects. The next wave then answers
it one way with one cause and another way with two, on main too.

**P2. Cost of a node.** With k causes that arrived in r ascending runs, a
validation of n makes O(min(k log r, d)) steps besides what its causes cost.
If the d sources were first evaluated by n and share a source, r = 1: their
subscriber order is read order.

**P3. Cost of a wave.** On charted nodes, the validation steps of a wave sum
to O(|E| log r): proving is bounded by marking, up to the sort. In 1.4 the
sum is Σ d over the joins, which no function of |E| bounds: two causes and
any d.

**P4. What a run pays for.** Between two successful runs of n there are at
most two long walks and one chart, each at most d steps, and the run that
committed those d edges read them. (A failed run leaves the node DIRTY, so a
successful one comes before any validation.) A walk that is not long has
d ≤ 32(k + 1), so it is already O(k). Over any history, then, and outside
section 6, validating n costs O(d) per run of n, which only multiplies the
price of the run, and O(k log r) per wave. In 1.4 it is d per wave with two
causes.

Charting at the second long walk and not at the first is the usual
rent-or-buy rule: it never pays for a chart that no wave has yet asked for,
and it loses at most one more walk.

**P5. Space.** A wave without repeated edges makes at most 2(|E| − |V|)
cells: a join of k causes makes k. An edge repeats when another demand
settles its source and a later write marks it again; repeats are dropped in
the sort, so a node never holds more than d/16 + 2 cells, however long the
wave. No cell is reachable except from its node, so an abandoned graph takes
its frontier with it.

## 6. Not covered

P3 needs four more cases (rows I, K, S and W of the ladder). All four are
correct today and cost Θ(d).

- **A write during the validation** (I). A mark on a node being validated
  starts the next interval in the same `witness`, so the rest of the walk is
  ordered.
- **An interrupted validation** (K). `reopen` drops the frontier, though what
  is left of it is exact; every retry walks d edges.
- **An indexed run of a reader** (S). While a reader resolves its list
  through slots, `witness` of each of its sources is that slot. A source
  validated inside such a run has no certificate, also with one cause on
  main.
- **Watchers** (W). `check` walks every committed source and has no
  certificate at all, also with one cause.

Locality is three requirements. Causes meet two of them, the chart none, and
B3 says that this is a constant.

| requirement | order (chart) | causes (frontier) |
| --- | --- | --- |
| local invalidation | **no**: a run drops all of it | yes: a cause leaves alone |
| local reconstruction | **no**: a full pass | yes: a mark adds one cell |
| local retirement | nothing to retire | **no**: cells outlive a run |

- **Invalidation and reconstruction.** A node that runs between any two waves
  is validated as in 1.4 (Q, Q2: 1025 checks in both, nothing charted). With
  four waves per run it takes half the checks and one chart (Q3).
- **Retirement.** A validation that ends in a run leaves its frontier on the
  node until the next mark, or until a run cuts an edge: at most d/16 + 2
  cells, no growth between waves, not zero at rest. The cut matters for
  memory only: without its line no answer changes (1.1 million programs), but
  a dropped source stays reachable.
- **Dense waves on a charted node.** The ordered walk is the same, but the
  node first makes d/16 + 2 cells and orders them once: 66 cells and 65 to
  719 comparisons at d = 1024, on every such wave (rows T2, T3). A node that
  was never charted pays nothing (T).

## 7. What timing changed

Every version met the targets. Two of them taxed programs with nothing to
gain, and the tax was in the place each time.

**Version 1: a place beside the generation** (13 and 17 bits of `gen`). Rows
with nothing to gain leaned 1 to 4% slower (run 51626125918,
`keyed-projection-hub` 1.039 [1.028, 1.048]).

- `check` masked every generation it compared, once per pending source.
- Edges had to be restamped every 4096 commits instead of 2^29. A p99 does
  not show one commit in 4096, so commits were folded by phase. Laptop, Node
  22, ns per commit of a computed with d signals:

  | d | typical commit | the restamping commit |
  | ---: | ---: | ---: |
  | 8 | 100 | 400 |
  | 64 | 300 | 1800 |
  | 1024 | 3300 | 6300 |
  | 8192 | 31500 | 45500 |

- On main that branch of `exec` is never taken, so V8 compiles its call to a
  deoptimization. Here the first restamp deoptimized `exec` and `verify`, and
  both were compiled again with the call in them (Node 22, `--trace-deopt`).

**Version 2: a negative generation is a place.** All three were gone. The
chart survived runs, because a moved edge gave its place back: one test in
`moveDep`. Damage was local, and the test was not free.

- Laptop, `long-reorder.256`: 1.070 [1.049, 1.083], and 1.005 without that
  line. V8 inlines the same functions in both.
- Server (run 51632025710): `reverse@4096` 1.034 [1.017, 1.046],
  `move-earlier@16` 1.015 [1.007, 1.018], `swaps@256` 1.009 [1.004, 1.013],
  with an A/A of 0.999 to 1.001 on the same rows.

**Version 3: the chart dies with the run.** The store that opens a run
already clears bits, so one more bit in its mask drops the chart, and B3 says
that redrawing it costs a constant. `long-reorder.256` is 1.006 [0.994,
1.017] on the laptop. It still failed the rule of section 8, on a server CPU
(Xeon 8370C, both seeds): `store-selectors` 1.044 [1.027, 1.056] and 1.039
[1.027, 1.047]. Four causes, none of them visible in the counts of section 8:

- V8 inlines `write` into `set` only below a bytecode budget, and main uses
  902 of 920. A `mark` 37 bytes longer lost the inlining in every process.
- An exported `const` number is a variable in the bundle: V8 loads and checks
  it on every use. A `const enum` is a literal.
- The counter of the uncertified walk was a second loop variable, and it cost
  a stack slot.
- A flag above bit 7 made the mask of `exec` a wide immediate. Instructions
  per step were equal, and the shifted code alone measured 1 to 2.5% slower.

**The version here** has main's `exec`, a `mark` 11 bytes longer than main's,
and the encodings of section 4. Both registered runs passed the rule:

| row | run 1 | A/A | run 2 | A/A |
| --- | --- | --- | --- | --- |
| `kd.cutoff-k2` | 0.017 | 1.007 | 0.016 | 0.998 |
| `kd.cutoff-k16` | 0.094 | 1.027 | 0.092 | 1.001 |
| `kd.cutoff-k1` | 1.003 [0.954, 1.095] | 1.043 | 1.043 [0.973, 1.131] | 1.023 |
| `kd.cutoff-k4096` | 1.004 [0.909, 1.338] | 0.986 | 0.960 [0.947, 0.989] | 0.979 |
| `diamonds-256` | 0.968 [0.955, 1.013] | 0.957 | 0.995 [0.970, 1.027] | 1.005 |
| `store-selectors` | 1.018 [0.996, 1.027] | 1.012 | 0.987 [0.890, 1.021] | 0.966 |
| `viewport-resize` | 0.990 [0.963, 1.023] | 0.995 | 0.994 [0.963, 1.009] | 1.014 |
| `clock-frame` | 0.990 [0.916, 1.192] | 1.002 | 0.996 [0.849, 1.076] | 1.021 |

These intervals are wide. Instructions per step (valgrind, one thread, fixed
seeds) repeat to 0.04%:

| row | main | here | ratio |
| --- | ---: | ---: | ---: |
| `store-selectors` | 414212 | 413559 | 0.998 |
| `diamonds-256` | 199744 | 198649 | 0.995 |
| `viewport-resize` | 255937 | 255788 | 0.999 |
| `clock-frame` | 280446 | 280428 | 1.000 |
| `kd.cutoff-k4096` | 2253615 | 2258274 | 1.002 |
| `two-causes@16` | 1593 | 1598 | 1.003 |
| `kd.cutoff-k1` | 1458 | 1487 | **1.020** |
| `form-typing` | 1698 | 1732 | **1.020** |

The last two are the single cause that 1.4 already proves in O(1), and it
pays about 30 instructions per step. The comparison of section 4 explains two
or three of them. The rest is open, and timing did not resolve it. On the
laptop `k16` stays at 0.116, above the target.

The finer the damage, the more of the kernel has to report it. A move is the
hottest place where a chart can be damaged, and a run is the coldest.

## 8. Evidence

- `node research/causal-frontier.mjs --main <src>`: the ladder, counted.
- `node research/causal-frontier-fuzz.mjs --main <src> --variant <n>`:
  differential programs with cutoffs, failures, dynamic order and writes in
  computeds, against main. 5930d49 in CI: 4.2 million programs, no
  divergence; this version so far 300 thousand on a laptop, none.
  Three ablations must diverge and do: causes in arrival order and a chart
  that survives a run, once in 15 programs, and a node that joins causes while
  it runs, once in 25 thousand.
  - Programs that break C1 are refereed by main's development build. A
    difference is excused only if the build reports a cycle before it.
- `test/witness/causal-frontier.test.ts`, and one test each for the bound and
  for retention in `test/structural`. Six mutants fail them
  (`research/mutants.mjs`: `frontier-arrival-order`, `run-keeps-chart`,
  `running-node-joins`, `cut-keeps-cells`, `no-frontier`, `chart-at-once`).
- `node research/causal-frontier-timing.mjs --main <checkout>`: the benchmark's
  worker and scenarios, with a copy of this kernel as a third contestant in
  the same rounds. An A/A from another job can come from another CPU: in run
  51626125918 it did.
- `node research/causal-frontier-tail.mjs`: commits folded by phase.
- `.github/workflows/causal-frontier.yml` runs the tests, the ladder and the
  fuzz on this branch, and the timing when a commit message says `[timing]`.

Preregistered for timing. The study fails if `kd.cutoff-k2` and `k16` do not
drop below 0.1, or if the controls with nothing to gain (diamonds, viewport,
clock, store-selectors, `k1`, `k4096`) leave the A/A spread in two runs.
