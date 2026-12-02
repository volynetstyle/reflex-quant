# How many getter calls one retained run allows

**Subject:** stackblitz/alien-signals, branch
`cursor/near-optimal-signal-redesign-6a0e` at
`d5e55416566b9fcd6b7a029d1fd2b2160ee8cdff`. Two files are in scope:

- `next/index.ts`: "a getter or an effect is called again only when a value
  it read during its last call is different now".
- `next/tests/bound.spec.ts`: the `trace` model "remembers what its last run
  read, and runs again exactly when one of those values is different. No
  implementation that keeps one run per node can call fewer functions without
  knowing more about them, so this is the target." The `memo` model keeps
  every run and is "only here to show how far the target is from the absolute
  floor".

**Question:** how many getter calls does a node need for a given amount of
retained execution history? No reactive runtime, engine, or memory
representation takes part. Costs of validation, graph traversal and
retention are a later phase (H_C) and are not treated here.

**Evidence:** `research/alien-trace-bound.mjs` (bridge, A2, layer 2) and
`research/alien-trace-compose.mjs` (A3). Both are self-checking: every claim
marked *checked* below is an assertion that stops the script.
`ALIEN-TRACE-BOUND-RESULTS.json` holds the full run of both (Node 25.2.0).

    node research/alien-trace-bound.mjs [--quick] [--write]
    node research/alien-trace-compose.mjs [--quick] [--write]   # after the first

## Model

A getter is a deterministic black box. It reads values in an order that
depends on what it has read so far, then returns a result. A *run* is its
trace, the sequence of (dependency, value) pairs, together with the result.
A node is *demanded* at a sequence of states fixed from outside. On each
demand it either answers from retained runs or calls the getter: a miss.

A *one-run policy* retains at most one run per node. On a miss it may either
keep its old run (bypass) or replace it with the new one. `LAST1`, Alien's
`trace` model, always replaces. `OPT1` is the best one-run policy, computed
offline.

## Results

### A1: the decision rule is optimal for the run it retains (proved)

If the retained run's trace is valid at the current state, the result is the
retained one. A deterministic getter that sees the same values reads the same
dependencies in the same order and returns the same result.

If some recorded value differs, no rule may skip the call. Proof: take two
getters f and g that agree on everything read before that value and branch
on it to different results. Both produce the retained run and are
indistinguishable to the runtime, yet they need different answers now.

Checking in read order costs no extra calls: a rerun reads the same prefix up
to the first difference anyway. This is the part of Alien's claim that holds
as stated.

### Bridge: trace validation is run identity (proved; checked)

Since the getter is deterministic, exactly one run is valid at a state:
the one it would make there. So a retained run is valid at a state if and
only if it *is* that state's run. Different states can share a run (when a
branch never reads a variable), and validity is coarser than state equality.
But it is exactly equality of run identities.

Two consequences:

- a cache of runs that checks validity behaves as a cache keyed by run
  identity;
- at most one retained run can be valid at any time.

*Checked:* both properties on all 302 decision trees over 3 variables with
domain 2 and depth ≤ 2, on every pair of states. They also hold on 20,000
random trees over 3–5 variables with domain 2–3 and depth ≤ 4. For each tree,
a validation-based LAST1, LRU-2, LRU-4 and MEMO∞ cache over a random state
walk misses exactly as the identity model.

From here on a demand sequence is a sequence of run identities, and the
question is a caching problem.

### A2: LAST1 is not optimal among one-run policies; it is exactly 2-competitive (proved; checked)

**Counterexample to the literal claim.** Take the demand sequence
`A B A B A B …`. LAST1 misses every time. A one-run policy that keeps A
and bypasses B misses only on B. At n = 10,000 that is 10,000 calls against
5,001.

**Theorem.** For every demand sequence, M(LAST1) ≤ 2·M(OPT1) − 1. Equality
holds on the toggle sequence of every odd length.

**Proof.** M(LAST1) = 1 + T, where T counts the positions t ≥ 2 with
r(t−1) ≠ r(t), the transitions. A one-run policy changes its slot only on a
miss, so it cannot hit at both ends of a transition. Every transition
(t−1, t) therefore lies next to a miss of OPT1 at t−1 or at t.

The miss at position 1 is forced (the cache starts empty). The transition
(1, 2), if there is one, is also covered by a miss at 2. After position 1 the
slot holds r(1) or nothing, so it cannot hit r(2) ≠ r(1). Every transition is
therefore next to a miss at some position p ≥ 2. Each such miss is next to
at most two transitions, (p−1, p) and (p, p+1). Hence

    T ≤ 2·(M(OPT1) − 1)
    M(LAST1) ≤ 2·M(OPT1) − 1

On the toggle sequence of length 2m+1, LAST1 misses 2m+1 times and OPT1
(keep A) misses m+1 times. ∎

*Checked* exhaustively on every sequence over 2, 3 and 4 run identities of
lengths 1–10 (1,488,718 sequences). The bound holds everywhere. The largest
ratio is 9/5 at `010101010`, which is 2·5 − 1. OPT-k is computed two ways:
exactly, by dynamic programming over cache contents, and by Belady with
bypass (of cache ∪ {current}, keep the k used soonest). The two agree on
every sequence for k = 1, 2, 3, so the Belady form is used beyond this range.

So the precise statement is:

> Last-run validation is decision-optimal for its retained trace, but
> retaining the most recent run is not optimal among one-run caches. It is
> 2-competitive against an offline one-slot cache with bypass
> (M ≤ 2·OPT − 1), and this is tight. The bound composes over any graph
> (LAST ≤ 2·OPT − m, section A3).

LAST1 is still a reasonable online choice. A2 bounds what any one-run
policy, even an offline one, can save. But Alien's sentence "no
implementation that keeps one run per node can call fewer functions" is
false as written.

### A3: the bound composes over a graph (proved; checked)

**The worry.** A2 assumes demands are fixed from outside. In a graph, a
parent's retained run decides how the parent is served, and that could
change which children are demanded. If it did, the children's demand
sequences would depend on the parents' policies, and the local bounds would
not simply add up.

**Model.** Signals hold the state. Each computed retains at most one run and
validates it in read order, stopping at the first mismatch, as Alien's
`checkDirty` does. Within one root request, a computed's answer is memoized
for that request only, as in Alien's `checked[i] === epoch`. Nothing outlives
the request. Cost is getter calls over the graph.

**Lemma (demand does not depend on policy).** Within a request at state s, the
computeds demanded are exactly P(s): those on the current runs' paths from
the root. This holds whatever every slot holds.

**Proof.** By induction from the root. Take a demanded computed.
- **Valid slot.** Its trace is its current run (bridge). Validation demands
  exactly that run's dependencies.
- **Invalid slot.** Validation demands the prefix up to the first mismatch.
  Every earlier value agrees, so the current run reads those same
  dependencies in that order. Execution then demands the rest of the current
  run's dependencies.
- **Empty slot.** It executes, which demands the current run's dependencies.

In every case the demanded dependencies are exactly the current run's. ∎

**Theorem.** Let σᵢ be computed i's sequence of run identities at the states
where i ∈ P(s), and let m be the number of computeds demanded at least once.
Each σᵢ is fixed by the state sequence alone (lemma). A computed's calls
depend only on its own slot and its own σᵢ. Therefore

    OPT  = Σᵢ OPT1(σᵢ)
    LAST = Σᵢ LAST1(σᵢ) ≤ Σᵢ (2·OPT1(σᵢ) − 1) = 2·OPT − m

The factor stays 2 at any depth and in any DAG; there is no 2^h.

**The lower bound covers other validation orders.** A validation in any other
order, or a rule that demands more, still has to demand P(s): an exact
answer needs every value on the current path. Extra demands can only add
calls to a node's sequence. So the bound holds against any exact one-run
policy, whatever its validation order.

**The memo is not needed for the bound.** Without the in-request memo, a
second demand of a node at the same state is adjacent to the first in that
node's sequence, with the same identity. LAST1 hits it, and the extra demand
can only raise OPT1.

**Checked** by `research/alien-trace-compose.mjs`. Every case asserts three
things:
- LAST = Σ LAST1 per node;
- LAST ≤ 2·OPT − m;
- on every 13th case, spread evenly over the corpus: the joint exact DP over
  all slots and every admit/bypass choice equals Σ OPT1, and every policy
  demands exactly P(s).

| shape | computeds | trees | cases | with joint DP | max LAST/OPT |
| --- | ---: | --- | ---: | ---: | --- |
| depth-1 | 1 | all 74, depth ≤ 2 | 6,466,490 | 497,423 | 11/6 |
| chain-2 | 2 | all 22,348 pairs, depth ≤ 2 | 7,710,060 | 593,082 | 11/6 |
| chain-3 | 3 | 20,000 random, depth ≤ 3 | 6,900,000 | 530,770 | 33/18 (m = 3) |
| diamond | 3 | 20,000 random, depth ≤ 3 | 6,900,000 | 530,770 | 33/18 (m = 3) |
| shared-3 | 3, 3 signals | 20,000 random, depth ≤ 3 | 11,780,000 | 906,154 | 33/18 (m = 3) |

Each shape is checked on every state sequence of length ≤ 4 (≤ 8 for
depth-1, ≤ 3 with three signals), plus four random sequences of length 12
and one alternation of length 11 per tree set. The maxima sit exactly on
the bound: 11 = 2·6 − 1 and 33 = 2·18 − 3.

**What the proof rests on.**
1. Read-order validation that stops at the first mismatch. This is the A1
   property again.
2. Deterministic getters.
3. Demands fixed by the state sequence.

Writes made from inside getters, and effects whose scheduling depends on
earlier runs, are outside the model.

### Layer 2: memory budget × policy × recurrence (measured on synthetic workloads)

R = LAST1 misses / policy misses, over 20,000 demands per workload. OPT-k is
Belady with bypass. LRU-k admits every miss. MEMO∞ misses once per distinct
run.

| workload | distinct | LAST1 calls/demand | OPT1 | LRU2 | OPT2 | LRU4 | OPT4 | LRU8 | OPT8 | MEMO∞ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| toggle-2 | 2 | 1.000 | 2.00 | 10000 | 10000 | 10000 | 10000 | 10000 | 10000 | 10000 |
| cycle-3 | 3 | 1.000 | 1.50 | 1.00 | 3.00 | 6667 | 6667 | 6667 | 6667 | 6667 |
| cycle-4 | 4 | 1.000 | 1.33 | 1.00 | 2.00 | 5000 | 5000 | 5000 | 5000 | 5000 |
| cycle-5 | 5 | 1.000 | 1.25 | 1.00 | 1.67 | 1.00 | 5.00 | 4000 | 4000 | 4000 |
| cycle-9 | 9 | 1.000 | 1.12 | 1.00 | 1.29 | 1.00 | 1.80 | 1.00 | 8.97 | 2222 |
| uniform-8 | 8 | 0.876 | 1.27 | 1.16 | 1.73 | 1.75 | 3.33 | 2191 | 2191 | 2191 |
| uniform-32 | 32 | 0.971 | 1.14 | 1.03 | 1.28 | 1.10 | 1.55 | 1.29 | 2.18 | 607 |
| zipf-32 | 32 | 0.859 | 1.32 | 1.16 | 1.72 | 1.51 | 2.51 | 2.34 | 4.33 | 537 |
| hot-cold | 32 | 0.589 | 1.49 | 2.62 | 5.83 | 6.01 | 7.77 | 7.29 | 11.35 | 368 |
| bursty | 16 | 0.119 | 1.01 | 1.07 | 1.29 | 1.24 | 1.85 | 1.87 | 3.67 | 149 |
| markov-16 | 16 | 0.492 | 1.18 | 1.54 | 1.74 | 1.97 | 2.67 | 2.91 | 5.39 | 615 |
| branch-return | 9 | 1.000 | 2.00 | 2.30 | 2.89 | 3.18 | 5.35 | 14.90 | 40.98 | 2222 |
| dynamic-trace | 14 | 0.235 | 1.10 | 1.27 | 1.59 | 1.71 | 2.60 | 3.09 | 6.30 | 335 |

Workloads (seeded):

- **cycle-p:** p runs in rotation; toggle-2 is cycle-2.
- **zipf-32:** exponent 1.2.
- **hot-cold:** 90% of demands from 2 runs, 10% from 30.
- **bursty:** runs of one identity, mean length 8, over 16 identities.
- **markov-16:** stay 0.5, move to a neighbour 0.4, jump 0.1.
- **branch-return:** a home run between excursions to 8 others.
- **dynamic-trace:** run identities of a random decision tree over 6
  variables, on a state walk where one variable changes per step.

Readings:

- **Whether "near" is earned depends on the workload, and the gap is
  unbounded.** Two retained runs make the getter calls O(1) on toggle-2
  (R = 10,000 here, growing with n). The same holds for any workload that
  recurs among k runs, once k runs are retained.
- **Memory and policy are separate axes.** On cycle-(k+1), LRU-k gains
  nothing over LAST1 (R = 1.00 for k = 2, 4, 8): it thrashes. OPT-k with the
  same memory reaches 3.00, 5.00 and 8.97. A claim such as "memo-4 beats
  trace-1" says nothing until the policy is fixed.
- **Bounded online policies gain modestly on workloads without short
  recurrence.** These are uniform-32, bursty and dynamic-trace: R between
  1.03 and 3.1 up to LRU-8. Most of the remaining gap to MEMO∞ is the
  compulsory first call per distinct run, not retention.
- **LAST1 is closest to OPT1 where demands repeat a run.** On bursty,
  OPT1 is 1.01. Its 2× worst case shows only on alternation.

These are call counts. Whether extra retained runs pay for their memory and
validation cost is H_C, the next phase.

## Scope and limits

- **Black-box model.** Getters are deterministic and opaque. A runtime
  that knows more about a getter, such as purity, monotonicity or
  value-equality classes of its result, is outside these bounds; Alien
  states the same restriction.
- **Counted cost.** Calls are counted per node; in a graph, the demands
  follow from the state sequence (A3). Effects follow the same model with
  "run" in place of "getter call".
- **Workloads.** Layer 2 is synthetic and measures recurrence structure,
  not any application.
- **What is not compared.** Nothing here compares runtimes, or Quant's
  causal semantics (P1/P5) with Alien's value semantics. Under P1/P5,
  A→B→A is a change by contract, so Quant's call counts are a different
  question.
