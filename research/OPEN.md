# Open hypotheses and finished experiments

A map, so a new study starts where the last one stopped. Each row names
where its evidence lives. Research branches are not merged, so their
reports, raw rounds and builds stay on the branch at the named commit. All
timings are paired medians against Quant on the same runner, with A/A
reported, on Node 22.23.4 (V8 12.4) unless noted. Updated 2026-11-29.

## Read path

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| A signal read without the computed path (split read) | Measured: `track.duplicate-64` 0.82, `stable.wide-8` 0.88, `track.stable-64` 0.90 against main, geomean 0.970 over 101 rows, no row above 1.02 at its lower bound | `research/split-read`, CI 44932199705, 46189428810, 46192828295 (LOG on the branch, "Split read") | The 1.x-compatible form (`read` universal, `get` its alias, `readSignal`, `compute`) keeps the gain through `readSignal` (CI 46204546471: 0.979). Universal `read` on the split kernel costs 1.x code: `track.stable-64` 1.053, `duplicate-64` 1.076 (CI 46204549278, LOG on the branch, "Conflict"). A single-function kernel `read` beside `track` is untested. `validate-wide@16` 1.06 on EPYC 7763 and 0.96 on 9V74. Other engines. |
| Cursor field, append marker, padding, PACKED stacks, allocation sites | Ablated, none merged | LOG "Five CI losses, and the cursor's place" (8ec3702) | — |
| Unobserved write keeps its version | Merged | 1016714 | — |

## Dependency order and reorder

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| D1 needs log2(d!) bits of order information | Theorem: a bound on information, not on operations or physical moves | `research/reorder-locality` 3f297b7, REORDER-LOCALITY.md §13 | — |
| Dependent addressing (`nextDep` chain) dominates a full walk | Physical probe: chain against vector 3.31, 4.81, 4.84 | REORDER-LOCALITY.md §5–6 | Validation walk (`verify`, `check`): see H2 below |
| No online splice: temporary order vector, relinked at exit | Negative: shuffle@4096 0.96–1.01, swaps-nested@8 1.34–1.40, 27 GCs per 1000 passes | REORDER-LOCALITY.md §10, CI 44306105274 | An authoritative order vector that is never relinked was not measured. Its gain is bounded by the witness rows below. |
| Allocation-free backward-thread reconstruction | Negative: shuffle@4096 0.94–0.96 (target 0.85), track.stable-1 1.10–1.12, swaps-nested@8 1.41–1.44 | REORDER-LOCALITY.md §10, CI 44308110465 | — |
| Per-consumer observer (wrapper on `fn`, three qualifying passes) | Negative: the observer alone costs 3–13% | `research/reorder-learning` 4d24fcd, CI 44387697094; REORDER-LEARNING.md and REORDER-LEARNING-RESULTS.json on `research/reorder-indexed-witness` caed0dd | Any adaptive policy (H4) pays this first |
| Learned reconstruction (thread, armed by the observer) | Negative: 1.06–1.31 on private shuffle | same | — |
| Selective witness: a retained vector of exact edges fills and clears slots | Positive only for an indexed deep shuffle at 4096: 0.779 / 0.778. Negative for private shuffle (1.23 / 1.23), mixed@512 (1.13–1.23) and deep-shuffle@1024 (1.04–1.16) | same | — |
| Indexed-only witness: enrolment only when the pass indexes slots | deep-shuffle@4096 0.905 (Xeon 8573C) and 0.737 (EPYC 9V45). Private shuffle and mixed ≈1.0 with zero enrolment. stable.wide-256 1.059 on EPYC 9V74 at A/A 0.998 | `research/reorder-indexed-witness` f9c1422 (code) and caed0dd (report), CI 44396961622 | Repeat (CI 46205288266, `research/indexed-witness-repeat` 9b91186) failed 4 of 6 preregistered conditions. deep-shuffle@4096 0.81–0.95, so the gain is 5–26% depending on the runner. Phase switching 1.09–1.15. Admitted churn 1.07–1.31. stable.wide-256 1.05–1.07 on EPYC 7763 with no training (bundle code shape). Private shuffle and mixed held at about 1.0. About 9–12.5 B per frontier edge are retained, and nothing outlives disposal. Closed as a production candidate. |
| Exact subscriber boundary / resident slot owner | Mixed: random-rank resident 0.648 / 0.727 of the tail-window control. The vector builds slow private shuffle by 30–34% and miss the local gate | `research/reorder-exact-witness` e3259cc, REORDER-EXACT.md | — |
| `SKIPPED` exact pair without a suffix walk | Merged | 8953a19; swaps-nested@8 0.839 / 0.896 | — |
| Index-transaction slowdown | Attributed to the miss guard on V8 12.4 | `research/reorder-code-shape` b02e02b | — |

## Validation and physical layout

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| H2: validation over a dense array of edges instead of the `nextDep` chain | Physical evidence (CI 46206822354; 6975P-C, 9V45, 9V74). `verify` matches the chain replica (0.90–1.13). vector/chain on the random layout: 0.33–0.36 at 4096 and 0.21–0.26 at 16384. On the ordered layout: 0.72–0.83 at 1024–4096, and near 1 or reversed elsewhere | `research/physical-validate` f334dae, PHYSICAL-VALIDATE.md | Not integrated. Next: the maintenance cost. Find the k/v boundary (order changes per k runs, v validations in between) for a dense validation array kept beside the chain |
| H3: skip "scalar segments" in validation | Reduced to H2. A changed direct signal marks its consumer DIRTY (`write`), so `verify` runs it without validating any computed source. Watchers have WOKEN for this. A settled signal's version is compared only after a write that reached its consumer mid-run, and the loads of `from` and its flags are needed anyway to tell a signal from a computed. What remains is the walk, i.e. H2. | `src/kernel.ts` `write`, `verify`, `check` | — |
| H5: hot metadata apart from edges | Physical evidence for validation: source references plus an `Int32Array` of observed versions run at 0.37–0.57 of a dense edge array at random@16384, and 0.56–0.69 at 4096. A pure numeric floor is 0.5–1.7 ns per edge | same | Same maintenance question as H2. Keeping versions apart from the Edge doubles the observation state (tracking writes both) |
| H4: cost-based adaptation (ski rental) | Blocked until a representation worth switching to exists across runners. The observer's own cost is measured above. | — | — |

## Surface (2.0 candidates)

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| Callable handles (`a()` reads, `set(a, v)` writes): the handle's own [[Call]] chooses the signal or the computed read path, so neither `readSignal` nor `compute` is needed | Open, for 2.0. The gate is no second heap object per node. A V8 pre-check (Node 25, `%DebugPrint`) shows a JS function has **no in-object property slots**: Node's nine fields land in a separate `PropertyArray[9]`. That is a JSFunction of 64 B plus a PropertyArray of about 88 B, against a plain Node of 96 B, and one more dependent load on every field access, including the `e.from.flags` and `e.from.ver` loads that dominate `verify` (H2). alien-signals 3.2.1 also uses two objects: a `JSBoundFunction` (48 B) over `signalOper` with a separate state object | 2026-11-29 check; no branch | A layout that keeps the fields in-object on a callable is not known in V8. `class extends Function` compiles through `Function` (dynamic code). Measure creation, memory and the H2 walk before any surface work |

## Engines and proofs

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| Results transfer across engines | Environment prepared: the bench bundles in SpiderMonkey and JavaScriptCore shells via jsvu 3.0.6. Checksums agree locally with SpiderMonkey 162.0b3. | `research/engines-env`, CI 46205752117 (bench/engines/README.md) | Timing runs; pin the engine versions from the first CI resolution |
| Whole-heap refinement | Five obligations open: intrusive lists and retirement, stack and slots, queue and hold, version and generation age, and cross-protocol simulation | TRANSITION-SYSTEM.md on `research/reorder-learning` | Separate project |

## Do not repeat without a new reason

- Online splice removal and backward-thread reconstruction for private dense
  shuffles. Both are measured and both are negative.
- A general per-consumer observer on every expensive pass. It costs 3–13%
  before it helps.
- Indexing after the first miss (insert-one 1.65–1.79), and a persistent Map
  per pair (O(E) extra storage). See COST-MODEL.md.
- Shortening `miss` or reshaping inlining by source edits. These gave
  non-replicating results on neighbouring workloads (ACCESS-AUDIT.md,
  ENGINE-FEEDBACK.md).
- Deferring subscriptions to the end of a run. This breaks P5/W2.
