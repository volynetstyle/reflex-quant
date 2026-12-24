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

**Chart.** A chart of n is a partial map ρ from D(n) to integers, strictly
increasing in read order on its domain. An edge without a value has no
place. A chart is evidence about order alone: a wave does not touch it.

**Certificate.** The pair (F, ρ) with F ⊆ dom ρ. Its claim: every edge of
D(n) outside F is settled at its observed version. The two halves decay
separately. F shrinks as causes are discharged and dies when n settles; ρ
loses exactly the edges that tracking moves.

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

**B3. Damage is local.** If ρ is a chart and an edge x is moved, inserted or
cut, then ρ without x is a chart. *Proof.* The operation changes only pairs
that contain x. ∎ A run that moves m edges costs the chart at most 2m
places (`skipDep` moves two).

## 4. The representation

- **Place.** `edge.gen` used 30 bits to answer one question, "born since the
  last success?". It now holds the birth generation in 13 bits and the place
  in 17. No field is added. SETTLE restamps every 4096 commits, a walk of d
  edges charged to runs that read them.
- **Moves.** `moveDep` and `skipDep` clear the place of the edge they move;
  a new edge is born without one. The stable read path is untouched.
- **Coforest.** A second cause with a place turns `witness` into a list of
  cells, one per cause. A cell has the shape of an Edge, so `witness` stays
  monomorphic; `prevSub === null` tells a cell from a live edge.
- **Order on demand.** Cells are kept in arrival order. The first `advance`
  that needs them runs a natural merge sort in place and drops repeats.
- **Decay.** Settled causes leave from the front. One left is an inline
  witness again; none left is null.
- **Who pays.** A node gets a chart only when an uncertified walk crossed 32
  settled sources in one go. Until then the second cause sets UNCERTIFIED,
  as in 1.4, after one test of a field already in hand.
- **Dense waves.** Past d/16 causes the cells are dropped and the node takes
  the ordered walk. d ≤ 2^17 keeps (d/16) · log2(d/16) below d.

## 5. What follows

**P1. Soundness.** While n is STALE and not UNCERTIFIED, every edge outside
F is settled. The argument is the one for a single cause: n was settled when
the wave began, a source cannot become pending or change without a mark
through its edge, and every such mark is in F, or has set UNCERTIFIED. Edges
in F do not move while F has authority, because only a run of n moves them,
and a frontier is never built during a run.

**P2. Cost of a node.** With k causes that arrived in r ascending runs, a
validation of n makes O(min(k log r, d)) steps besides what its causes cost.
If the d sources were first evaluated by n and share a source, r = 1: their
subscriber order is read order.

**P3. Cost of a wave.** On charted nodes, the validation steps of a wave sum
to O(|E| log r): proving is bounded by marking, up to the sort. In 1.4 the
sum is Σ d over the joins, which no function of |E| bounds: two causes and
any d.

**P4. Charts are paid by runs.** Only a run of n takes places away, and a run
that commits d edges has read them. The next uncertified walk that
crosses 32 settled sources in one go charts the node in one pass over d
edges, and then every edge has a place (for d < 2^17). A walk that never crosses 32
has d ≤ 32(k + 1), so it is already O(k).

**P5. Space.** A wave without repeated edges makes at most 2(|E| − |V|)
cells: a join of k causes makes k. An edge repeats when another demand
settles its source and a later write marks it again; repeats are dropped in
the sort, so a node never holds more than d/16 + 3 cells, however long the
wave. No cell is reachable except
from its node, so an abandoned graph takes its frontier with it.

## 6. Not covered

P3 needs three more cases (rows I, K and W of the ladder). All three are
correct today and cost Θ(d).

- **A write during the validation** (I). A mark on a node being validated
  starts the next interval in the same `witness`, so the rest of the walk is
  ordered.
- **An interrupted validation** (K). `reopen` drops the frontier, though what
  is left of it is exact; every retry walks d edges.
- **Watchers** (W). `check` walks every committed source and has no
  certificate at all, also with one cause.

Damage to a chart is local; its repair is not. A moved edge gets a place
again only from a full pass. The pass is paid by the run that moved the edge,
but when that edge is a cause in every wave, each wave walks d edges and
charts d more (row Q2: 1025 checks in 1.4, 1025 and 1025 charted here). Four
waves per run already repay it (Q3). A node wider than 2^17 is charted again
on every uncertified walk whose cause lies past the last place; it must
refuse the chart instead. SETTLE is a full pass as well, once per 4096
commits instead of once per 2^29.

A frontier left over by a validation that ended in a run stays on the node
until its next mark, or until a run cuts an edge: at most d/16 + 2 cells, no
growth between waves, but not zero at rest.

## 7. Evidence

- `node research/causal-frontier.mjs --main <src>`: the ladder, counted.
- `node research/causal-frontier-fuzz.mjs --main <src> --variant <n>`:
  differential programs with cutoffs, failures, dynamic order and writes in
  computeds, against main. Three ablations must diverge: arrival order, a
  moved edge that keeps its place, a frontier built during a run.
- `.github/workflows/causal-frontier.yml` runs both on this branch.
- Timing: `benchmark.yml`, `topologies_only`, against main.

Preregistered for timing. The study fails if `kd.cutoff-k2` and `k16` do not
drop below 0.1, or if the controls with nothing to gain (diamonds, viewport,
clock, store-selectors, `k1`, `k4096`) leave the A/A spread in two runs.
