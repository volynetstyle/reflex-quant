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
order of D(n), and a run that commits d edges has read them. So a chart that
dies with every run and is drawn at most once after it costs less than the
runs do. Keeping more of it alive can win a constant factor and no more
(section 7 has the price of trying).

## 4. The representation

- **Place.** `edge.gen` answers one question, "born since the last
  success?". A chart is drawn over a list that a successful run has
  committed, so for its edges the answer is known, and `gen` is free: a
  negative `gen` is a place, `gen + 2^30`. A generation is never negative, so
  every other reader of `gen` is unchanged, also when the chart is gone and
  the places are still there.
- **Lifetime.** CHARTED on the node says that the places hold. `exec` opens a
  run with a store that clears the pending bits, and the same mask clears
  CHARTED. So a run drops the chart for free, and tracking, moves, `attach`,
  `check` and `fail` are main's code.
- **Coforest.** A second cause of a charted node turns `witness` into a list
  of cells, one per cause. A cell has the shape of an Edge, so `witness`
  stays monomorphic. A flag says that `witness` is a list: FRONTIER, the bit
  that QUEUED takes on watchers.
- **Order on demand.** Cells are kept in arrival order. The first `advance`
  that needs them runs a natural merge sort in place and drops repeats.
- **Decay.** Settled causes leave from the front. One left is an inline
  witness again; none left is null.
- **Who pays.** A walk is long when it crosses 32 settled sources in one go.
  The first long uncertified walk since a run only leaves a bit (WALKED); the
  second one draws the chart. A node that runs after every such wave is never
  charted (rows Q, Q2).
- **Everybody else.** While no node has two causes in a wave, the kernel
  executes main's instructions with other constants in four masks, and one
  flag test more per run that cuts edges. A second cause on an uncharted node
  sets UNCERTIFIED, as in 1.4, after a test of a flag that is already loaded.
- **Dense waves.** Past d/16 causes the cells are dropped and the node takes
  the ordered walk. Places end below 2^30, so (d/16) · log2(d/16) stays
  below 2d. The width is the last edge's place.

## 5. What follows

**P1. Soundness.** While n is STALE and not UNCERTIFIED, every edge outside
F is settled. The argument is the one for a single cause: n was settled when
the wave began, a source cannot become pending or change without a mark
through its edge, and every such mark is in F, or has set UNCERTIFIED.

Places are true while CHARTED is set: only a run of n or its disposal
changes D(n), and a run clears the bit before its first read. For the same
reason no frontier is built while n runs: a second cause then finds the node
uncharted.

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
d ≤ 32(k + 1), so it is already O(k). Over any history, then, validating n
costs O(d) per run of n, which only multiplies the price of the run, and
O(k log r) per wave. In 1.4 it is d per wave with two causes.

Charting at the second long walk and not at the first is the usual
rent-or-buy rule: it never pays for a chart that no wave has yet asked for,
and it loses at most one more walk.

**P5. Space.** A wave without repeated edges makes at most 2(|E| − |V|)
cells: a join of k causes makes k. An edge repeats when another demand
settles its source and a later write marks it again; repeats are dropped in
the sort, so a node never holds more than d/16 + 3 cells, however long the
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
  node until the next mark, or until a run cuts an edge: at most d/16 + 3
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

**Version 3, this one: the chart dies with the run.** The store that opens a
run already clears bits, so dropping the chart costs no instruction, and B3
says that redrawing it costs a constant. `long-reorder.256` is 1.006
[0.994, 1.017] on the laptop.

The finer the damage, the more of the kernel has to report it. A move is the
hottest place where a chart can be damaged, and a run is the coldest.

## 8. Evidence

- `node research/causal-frontier.mjs --main <src>`: the ladder, counted.
- `node research/causal-frontier-fuzz.mjs --main <src> --variant <n>`:
  differential programs with cutoffs, failures, dynamic order and writes in
  computeds, against main. CI, 5930d49: 4.2 million programs, no divergence.
  Two ablations must diverge and do, once in 17 programs: causes in arrival
  order, and a chart that survives a run.
  - Programs that break C1 are refereed by main's development build. A
    difference is excused only if the build reports a cycle before it.
- `test/witness/causal-frontier.test.ts`, and one test each for the bound and
  for retention in `test/structural`. Five mutants fail them
  (`research/mutants.mjs`: `frontier-arrival-order`, `run-keeps-chart`,
  `cut-keeps-cells`, `no-frontier`, `chart-at-once`).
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
