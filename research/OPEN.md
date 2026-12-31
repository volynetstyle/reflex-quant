# Open hypotheses and finished experiments

A map, so a new study starts where the last one stopped. Each row names
where its evidence lives. Research branches are not merged, so their
reports, raw rounds and builds stay at the named commit. The branches of before
2026-12-13 are no longer on the remote; GitHub still shows such a commit by its
hash (`https://github.com/volynetstyle/reflex-quant/commit/<hash>`). All
timings are paired medians against Quant on the same runner, with A/A
reported, on Node 22.23.4 (V8 12.4) unless noted. Updated 2026-12-31.

## Read path

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| A signal read without the computed path (split read) | **Merged, R0 closed.** Universal `read`/`get` keeps main's single-function body (pooled geomean 0.999, no row above 1.02). `readSignal` is a separate copy of the tracking body (0.966; duplicate-64 0.878). Scar: diamond@1024 +2.2% on EPYC 9V74 | LOG "Split read", "Resolution" | — |
| Cursor field, append marker, padding, PACKED stacks, allocation sites | Ablated, none merged | LOG "Five CI losses, and the cursor's place" (8ec3702) | — |
| Unobserved write keeps its version | Merged | 1016714 | — |
| A read and a write leave room in the function that calls them | **Kept.** What is rare in them is four functions V8 never inlines, so what an application has done before no longer decides what a call costs | LOG "A read and a write leave room"; `bench/tools/fresh.mjs` | A second `set` in one function is still a call. A row that runs one workload in a process of its own shows a call that applications have paid for all along |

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
| H2: validation over a dense array of edges instead of the `nextDep` chain | Physical evidence (CI 46206822354; 6975P-C, 9V45, 9V74). `verify` matches the chain replica (0.90–1.13). vector/chain on the random layout: 0.33–0.36 at 4096 and 0.21–0.26 at 16384. On the ordered layout: 0.72–0.83 at 1024–4096, and near 1 or reversed elsewhere | `research/physical-validate` f334dae, PHYSICAL-VALIDATE.md | Not integrated. **Primary architectural experiment (V4), after H6.** First count the degrees of nodes in real applications: the traced examples have no computed with more than 5 sources (APP-TRACES.md), and the gain begins at about 1,024. If wide frontiers are absent there too, this closes on evidence. Measure the whole life cycle, not vector against chain: T_dense = T_maintain + v·T_dense-validate against T_chain = v·T_chain-validate, over d (frontier width), v (validations between order changes) and k (rebuild rate). Crossover: v > T_maintain / (T_chain-validate − T_dense-validate) |
| V1: early `nextDep` load / 2× unroll in the validation walk | **Closed, negative.** early 0.91–0.98 and unroll2 0.75–1.0 of chain (bimodal rounds, H6), A/A 0.97; vector 0.28–0.41 on random@1024–16384. Scheduling that keeps the linked representation does not close the gap: the `nextDep` chain is the critical path, so the gap is representation | LOG "Work stack and validation scheduling"; `research/v1-early-next` b0155b7, V1-EARLY-NEXT.md; i5-1235U, Node 25.2.0 | — |
| V2/V3: mark witness / clean-prefix certificate to start `verify` past `firstDep` | **Reopened; candidate.** A witness is provenance, but the exact singleton cause (one Node field; a second cause or a busy write takes away its authority) is a certificate, consulted past a settled source (`advance`). validate-wide Θ(d) → O(1) (0.002 at 4096), CI geomean 0.825–0.837 | LOG "Certificate on demand"; CI 47344369919, 47347767135; branch `perf/causal-validation` | Remaining price is the bookkeeping in `mark`; push-side retract postponed; D7 retry precision undecided |
| Application topologies against the certificate | **Counted (no timing).** T(d,k) is a step: O(1) at k = 1, d + 1 checks at any k ≥ 2; ambiguity is local (funnel 4162 → 67). Strength: wide predicate aggregates over fine inputs (form F=500 861 → 6.9, status 970 → 4.8). Largest excess elsewhere: absorbed high-frequency input above a broad cone (resize, clock, sheet FF): Θ(cone) marks for one run, out of the certificate's reach. k ≥ 2 has no O(k) form without read ranks (D1 + linked order, so V6) T3 traced (APP-TRACES.md): in the monorepo's example apps (mini-app, task-board) no computed reads more than 5 sources; 96–100% of demanded STALE computeds are (d, k) = (1, 1), joins are fully marked with d ≤ 4, and the certificate saves 0 loads. Cost grows with data only through fan-out (createKeyedProjection hubs: Θ(rows) per selection) | `research/app-topologies`, APP-TOPOLOGIES.md, APP-TRACES.md, app-topologies.mjs/.json, app-traces/; suite `bench/topologies.mjs` | T1 merged (LOG, 2026-12-05); after it (LOG, "Cause bookkeeping after T1"): T1b no material gain, dropping AMBIGUOUS costs 11 → 6001 stores (UNCERTIFIED is one needed bit), d < 3 cannot save a check, T1c (d ≥ 3) −51% looks but +6–10% on positive controls in two runs, rejected; `mark` skips the cause check at d = 1 (guard on the marking edge's neighbours), cause looks −56%, counters identical; diamonds/frontier-narrow/application topologies 0.93–0.99 over two runs, chain-cutoff not recovered, guard-always-true frontier ≤ +1.2%; T2 timed (CI 47557695153, Xeon 6975P-C): strength rows 0.006–0.070, k ≥ 2 ≈ 1.0, mark-dominated rows with no saving +2.6–3.0% (diamonds, viewport, k = 4096); T4 cone-bound excess is a scheduling-model question |
| H3: skip "scalar segments" in validation | Reduced to H2. A changed direct signal that is the only cause marks its consumer DIRTY (`write`), so `verify` runs it without a walk; beside a marked source the walk decides (D1). Watchers have WOKEN for this. A settled signal's version is compared only after a write that reached its consumer mid-run, and the loads of `from` and its flags are needed anyway to tell a signal from a computed. What remains is the walk, i.e. H2. | `src/kernel.ts` `write`, `verify`, `check` | — |
| H5: hot metadata apart from edges | Physical evidence for validation: source references plus an `Int32Array` of observed versions run at 0.37–0.57 of a dense edge array at random@16384, and 0.56–0.69 at 4096. A pure numeric floor is 0.5–1.7 ns per edge | same | Second stage (V5), only if V4 pays. Keeping versions apart from the Edge doubles the observation state (tracking writes both), and adds version wrap/expiry maintenance |
| V6: authoritative dense dependency order (no `prevDep`/`nextDep`, never relinked) | Not started. A new representation generation: T1/T2/T3/P5 and failed-attempt order must be proved again | — | Only if V4/V5 show that the pointer chain is the remaining physical cost |
| H4: cost-based adaptation (ski rental) | Blocked until a representation worth switching to exists across runners. The observer's own cost is measured above. | — | — |

## Work stack

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| WS1: claim journal (push the own edge when the slot is free; `unindex` replays the stack without the `nextDep` walk) | **Conditional, suspended.** Correct on the current kernel (all semantic, differential and torture tests, dev and production; only the space-bound tests change, B + P → B + d). shared-chaotic.64x32, the only public indexed workload: 1.096 [1.002, 1.128] | LOG "Work stack and validation scheduling"; `research/ws1-claim-journal` 2ad890d, WS1-CLAIM-JOURNAL.md; i5-1235U, Node 25.2.0 | Only with a real wide indexed workload, and only together with WS7: otherwise d > TRIM regrows the stack on every pass |
| WS2: self-delimiting index frame in place of `exec`'s `base` | Compiler audit only | — | Disassembly: is `base` live across the callback at a physical cost? If not, close it without timing |
| WS3: expanded verify frame (`nextDep`, parent) | Closed by mechanism analysis: the Edge's fields share a line and the ascent loads `ver`/`from`/`to` anyway; no dependent load is saved. A `ver` snapshot is unsound (`expire`) | LOG, same entry | — |
| WS4: register window over the work stack | Closed: saves one push/pop per walk, not per level | LOG, same entry | — |
| WS7: work-stack capacity policy | Open, only with WS1 | host ring hysteresis (TRADEOFFS.md) | Must keep the at-rest bound and the trim tests |

## Surface (2.0 candidates)

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| Callable handles (`a()` reads, `set(a, v)` writes) | **Closed, negative for 2.0 on current V8.** A direct callable reads at plain cost: Function-as-Node at 1.00–1.12, a self-property handle at 1.05–1.22. `bind` costs about 2× on reads. No variant meets reads ≤1.10, memory ≤1.25–1.30 and creation ≤1.5 together: fnnode memory 1.53 and creation 1.9; selfprop memory 1.99; split state memory 1.23–1.76. This covers only the explored ordinary V8 representations, not callable APIs in general | `research/callable-handles`, CALLABLE.md; CI 46274696101, 46276880133 | Only with a new representation mechanism |
| A context for a computed: `computed(fn, initial, context)` | **Closed, not added.** At most 28 of the 200 bytes of a Stellune memo, since the accessor the JSX calls stays a closure. A ninth field costs every signal; a second node shape would cost every walk | LOG "Not added: a context for a computed, an argument for a batch" | A real heap where 28 bytes a computed show, or a node field that is free for another reason |
| `batch(fn, arg)` | **Closed, not added.** No witness: Stellune batches in five places, each one act of the user or one answer of a service | same | A program that opens a batch in every frame |
| H6: heap-layout sensitivity of `verify` | Open. **Primary prerequisite for V4/V5.** `verify` varies 0.30–1.27× across equivalent graphs, and inserting unrelated objects (plain-pad) reproduces 0.30–1.20. The direction is unstable: no speedup from padding is established. V1's bimodal rounds (2.7 vs 5.6 ns/edge in the same cell) show it again. Question: with fixed semantics and validation order, how much of `verify` is the dependent representation and how much is placement from heap history? | CALLABLE.md (46276880133) | A dedicated probe from plain with controlled placement and many independent processes. Until then, do not use `verify` timings for representation decisions |

## Callback count against runtime cost

Subject: alien-signals `next` (branch `cursor/near-optimal-signal-redesign-6a0e` at d5e5541), whose rule is "call a getter again only when a value its last run read is different now".

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| A1: re-running iff a value in the retained trace differs is optimal for that trace | **Proved.** Two deterministic black boxes can agree on the retained run and differ on the changed value. Checking in read order adds no calls | `research/alien-trace-bound` 7492290, ALIEN-TRACE-BOUND.md | — |
| A2: no one-run-per-node implementation calls fewer getters than keeping the last run | **False as stated.** LAST1 ≤ 2·OPT1 − 1 against an offline one-slot cache with bypass, tight on alternation. Checked on 1,488,718 sequences. One extra retained run removes any constant factor (toggle), and memory and replacement policy are separate axes (LRU-k thrashes on cycle-(k+1)) | same | — |
| A3: the bound composes over a graph | **Proved.** With read-order validation, the computeds demanded per state are exactly the current runs' paths, whatever the slots hold. So LAST ≤ 2·OPT − m in any DAG (m = computeds demanded). Checked on 39.8M cases over five shapes, with joint exact DP; the maxima lie on the bound | same | Outside the model: writes inside getters, effect scheduling that depends on earlier runs |
| H7: callback-evidence tradeoff | **Phase 1 measured (direct-signal frontier).** Two dimensionless costs describe it: ρ = proving the frontier unchanged / re-executing it on Alien (≈ 0.22 for a cheap wide getter, on both CPUs), and κ = Alien execution / Quant execution (1.5–2.0, almost all in demand; CPU-dependent). next/force ≈ 1 + ρx for a change whose first mismatch is at fraction x; = ρ for A→B→A. The evidence pays for itself inside Alien at about 22% reverts (worst position, cheap wide getter). Beating Quant takes 58–65% reverts, and is never reached on a cheap narrow getter (d = 1: κρ = 2.2). An expensive getter lowers the threshold to a few percent only while d ≤ 256; at d = 4096 it stays near 49%. Model fit for d ≥ 64: median 1.3–1.4%, max 8–9%. **Phase 2 measured (computed-source frontier).** λ = value proof / version proof over the same d computed sources is 1.2–3.3, not ≈ 1; it does not depend on q. Alien is slower even on A→B→A, where it skips the child that Quant runs. Inside Alien, next/force ≈ 1 + ρ_c·x with ρ_c ≈ 0.4–0.5, and on revert the evidence pays for itself from q = 0. Alien-next beats Quant in none of the 276 cells, so there is no revert share that breaks even. The one variable left in Alien's favour is the child's payload, now measured (child-cost probe, revert): Alien wins when G_child > G*(d), and G* equals Alien's proof excess at zero child cost, ≈ 120–220 ns at d = 8, 190–500 ns at d = 64, 3–6.5 µs at d = 1024 (about 3–6 ns per frontier edge, CPU moves it 2–2.5×). The computed-frontier row is closed | `research/h7-callback-evidence` 83a82f5, H7-CALLBACK-EVIDENCE.md; CI 46896791745 (2× EPYC 9V74, 2× EPYC 9V45, 20 paired rounds per cell). Phase 2: H7-COMPUTED-FRONTIER.md; CI 46913721662 (3× EPYC 9V74, 1× EPYC 7763); child probe CI 46919206809 (3× EPYC 7763, 1× EPYC 9V74) | Detached/unobserved computeds: retained bytes M_Q(d) − M_A(d) against Alien's revalidation cost C_A(d) per unrelated write |

## Failure as an outcome

| Question | Status | Evidence | Open |
| --- | --- | --- | --- |
| Is a caught error an observation? A reader that catches a source's error depends on whether that source succeeded, not only on its value: `try { read(bad) } catch { "caught" }` | Existing behaviour, by contract: a failed read is no relation (F2), so the reader keeps "caught" after `bad` recovers, until something it did read changes. Documented in README | `test/contract/semantics.test.ts`, "F2 a failed read is not an observation" | Whether a relation should hold an outcome, a value or an error, with recovery as a change. That extends the contract. It touches F1 (is an error kept until its sources change?), F2, P3 (or `bad` runs twice in one demand), versions and marks for failures, and D7 and D8 (a source's error would no longer end a validation the reader could have survived). Not to be mixed with D1 |

## Engines and proofs

| Hypothesis | Status | Evidence | Open |
| --- | --- | --- | --- |
| Results transfer across engines | **JavaScriptCore measured** for 1.5.1 to 1.8.0, x64 and M1. It gains as much over 1.5.1 as V8 does (0.897, 0.896). The shape of 1.6.1 does it no harm: reads gain, writes are level. Against it: the first 63 steps 1.061 and 1.067, track.swap-32 1.18 since 1.6.0 | LOG "The same releases in JavaScriptCore"; `bench/engines/`; CI 53042587254 | The cause of the dearer first steps and of swap-32; a repeat of fan-out.computeds-1000; a real phone. SpiderMonkey has no timing (`research/engines-env`, CI 46205752117) |
| An optimization survives the way to the final application | **Reads do, a `set` does not** after terser, swc and, in old V8, rolldown: up to twice as slow, three causes, each found by taking it away. Known besides: Stellune's Vite build keeps the bindings that are constants, and "1.6.0 with every `const` made a `let`" is level in Chrome (six machines, 20 pages each), the worst row +2.4 %; the 7–15 % of instructions it saves are V8 12.4's. What did not survive was the inlining of `read` and `set` | LOG "What an application's minifier does to a write", "A read and a write leave room"; Stellune, branch `lab/quant` | A repair that survives the minifiers, and a guard that looks at the bundle after them. None is made yet |
| Whole-heap refinement | Five obligations open: intrusive lists and retirement, stack and slots, queue and hold, version age, and cross-protocol simulation. The fourth was written for generations and SETTLE, which 1.6.0 removed: the ledger has to follow the representation, so this waits until that is stable | TRANSITION-SYSTEM.md on `research/reorder-learning` | Separate project |

## Do not repeat without a new reason

- Online splice removal and backward-thread reconstruction for private dense
  shuffles. Both are measured and both are negative.
- A general per-consumer observer on every expensive pass. It costs 3–13%
  before it helps.
- Indexing after the first miss (insert-one 1.65–1.79), and a persistent Map
  per pair (O(E) extra storage). See COST-MODEL.md.
- Shortening `miss` or reshaping inlining by source edits, judged by a row that runs
  alone. These gave non-replicating results on neighbouring workloads
  (ACCESS-AUDIT.md, ENGINE-FEEDBACK.md): V8 decides by what the process has done
  before. Judge them by `bench/tools/fresh.mjs`.
- Deferring subscriptions to the end of a run. This breaks P5/W2.
- Scheduling rewrites of the linked validation walk (early `nextDep`,
  unrolling). They leave the chain/vector gap in place (V1).
- Richer verify frames or a register window over the work stack (WS3,
  WS4). They save no dependent load, or only a constant per walk.
- Research knobs as `const X: number = 0`. esbuild keeps them, the dead
  branches stay in `verify`, and V8 stops inlining it; every causal
  variant before 2026-12-04 measured that (LOG "Causal certificate").
- A look at settled sources before `verify`, and the top of the work stack in a
  local. Both are measured and both cost more than they save (LOG "What 1.x
  takes from the kernel without versions").
- A shorter access to a module binding by hand (a local alias, a named builtin)
  where nothing assigns it. The bundle has constants now, and V8 folds them.
- Value history (A→B→A) as an execution cutoff. Out of contract under
  P1/P5; only a separate pure/memo semantics could use it.
