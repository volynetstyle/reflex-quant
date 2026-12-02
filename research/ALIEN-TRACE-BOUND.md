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

**Evidence:** `research/alien-trace-bound.mjs`. It is self-checking: every
claim marked *checked* below is an assertion that stops the script.
`ALIEN-TRACE-BOUND-RESULTS.json` holds the full run (Node 25.2.0).

    node research/alien-trace-bound.mjs [--quick] [--write]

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
> (M ≤ 2·OPT − 1), and this is tight.

LAST1 is still a reasonable online choice. A2 bounds what any one-run
policy, even an offline one, can save. But Alien's sentence "no
implementation that keeps one run per node can call fewer functions" is
false as written.

### A3: composition over a graph (open, not claimed)

A2 fixes the demand sequence from outside. In a graph, a parent's policy
decides which child values are demanded at all. If a parent's validation
hits, its children are only compared, not necessarily rerun. If it misses,
the rerun may take another branch. Changing policies therefore changes the
children's demand sequences, so local 2-competitiveness does not compose
automatically.

A graph-wide bound, or an adversarial family that breaks one, is open.
Alien's own random corpus in `bound.spec.ts` is graph-level and compares only
LAST1 and MEMO∞ there.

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
- **Counted cost.** Calls are counted per node, at demands fixed from
  outside (see A3). Effects follow the same model with "run" in place of
  "getter call".
- **Workloads.** Layer 2 is synthetic and measures recurrence structure,
  not any application.
- **What is not compared.** Nothing here compares runtimes, or Quant's
  causal semantics (P1/P5) with Alien's value semantics. Under P1/P5,
  A→B→A is a change by contract, so Quant's call counts are a different
  question.
