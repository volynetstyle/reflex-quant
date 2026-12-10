# formal

The Lean model of `research/EVIDENCE-ALGEBRA.md`. It does not import the
runtime, and nothing in `src/` depends on it.

- Toolchain: pinned in `lean-toolchain`. elan selects it automatically.
- Dependencies: none. No Mathlib.
- Build: `lake build` in this folder.
- Gate G-identity: `sh gid-gate.sh` in this folder. The generic R2 files
  carry no class on the identity type `R` but `DecidableEq`, no order
  instance on it, never instantiate it at `Fin`, and never use `finRange`.
  Lean's type checker does the rest: with equality only, no proof can
  compare, add or take `Fin.val` of identities. Allowed `Fin`: slot indices,
  bounded words, positions `Fin F.len`, the calibration `R = Fin d`
  (`R2a/Calibration.lean`, the calibration section of `Identity.lean`) and
  L-T2.9's counterexamples at `R = Fin 2` (`R2b/Temporal.lean`).

Scope (spec §13): stage 1 (definitions, `M_R1`, L-T0, L-T1) is complete and reviewed. Stage 2: L-D7, L-D8, `M_R2a` with L-T2.1 – L-T2.7 (closed), `M_R2b` with L-T2.8 – L-T2.11. R2's core is closed; L-T2.12 is deferred. Stage 3: R4, with R4-D1 and R4-T1 to R4-T4. Gate G-identity is closed: R2 and R4-T4 are stated over opaque relation identities (`GIdentity.lean`). Gate G-representation: GR-T1 – GR-T5 (`R4/Trial.lean`). H-vcomp: HVC-T1 – HVC-T5 (`R4/VComp.lean`). G-refinement: GRF-T1 – GRF-T4 (`R4/Refine.lean`).

| file | spec items |
|---|---|
| `QuantEvidence/Frame.lean` | L-D1 callback interaction; L-D2 frame, continuation, histories, `Allowed` |
| `QuantEvidence/Decision.lean` | L-D3 state decision `Q`; `none` as the inadmissible sink |
| `QuantEvidence/Evidence.lean` | L-D4 evidence and sufficiency, base-relative sufficiency and refinement (deterministic, relational, strategic); L-D5 `CompletedNerodeEq`, `Distinguishes`, right congruence, maintainability (plain and over a base), non-congruence |
| `QuantEvidence/N1.lean` | L-T0.1 (proved) |
| `QuantEvidence/Abstract.lean` | L-D6 `γ`, `⊑`, sound step, shortcut, operation soundness |
| `QuantEvidence/R1/Model.lean` | `M_R1`: program, events, reference semantics, state decision `execNow`, base `K₀`, the §8.2 residual maps, the §8.3 one-bit residual |
| `QuantEvidence/R1/T1.lean` | L-T1.1 (proved) |
| `QuantEvidence/R1/Lemmas.lean` | list and split lemmas; `owes` as a left fold; `step` in closed form |
| `QuantEvidence/R1/Invariant.lean` | the sufficient placement invariant `Placed` (not a trace grammar); the L-T1.3 phase invariant and its per-event preservation; every partial history satisfies it |
| `QuantEvidence/R1/Theorems.lean` | L-T1.0, L-T1.2, L-T1.3, L-T1.4, L-T1.5 (proved) |
| `QuantEvidence/Probe.lean` | L-D7, generic part: probe systems, pure probes, strategies as finite trees, `run`, `cost`, tasks and correctness, `WC`, `C_T` |
| `QuantEvidence/Machine.lean` | L-D7, machines: the capability record, `M_linked`, `M_ranked`, `M_dense`, maintenance cost |
| `QuantEvidence/Recover.lean` | L-D8 extensional and operational recoverability |
| `QuantEvidence/Identity.lean` | gate G-identity: opaque relation identities (equality only), the read order as a `Frontier` (duplicate-free list), `rankOf` / `head` / `next` as meta-functions, renaming, and the positional calibration `R = Fin d` |
| `QuantEvidence/R2a/Model.lean` | `M_R2a`: opaque identities over a frontier, `Q_∃`, `Q_first`, abstractions and `γ_U`, the record machine with bounded slots (`head`, `next`, `jump`, `rank` read the order), representation predicates, run-relative legality, `σ_ref` as a walk by `head` / `next` |
| `QuantEvidence/R2a/LB.lean` | L-T2.1 (proved) for the `OneFact` class; `σ_ref` decides `Q_∃` |
| `QuantEvidence/R2a/Semantics.lean` | L-T2.2, L-T2.5, L-T2.6 (proved) |
| `QuantEvidence/R2a/Address.lean` | L-T2.3, L-T2.4, L-T2.7 (proved); `⊤ = Θ(d)` through the reference walk |
| `QuantEvidence/R2a/Calibration.lean` | the positional model restated; the opaque model at `R = Fin d` gives its `Q_∃`, `Q_first`, regions, structure steps and verdict; `rank` answers the position |
| `QuantEvidence/R2b/Model.lean` | `M_R2b`: opaque identities over a frontier, pull oracle with state transition and trace, settle rule, marks and the kernel's evidence list (`member` answers an identity), `head` / `next` / `rank` and legality per machine, D1 reference walk, token and silent oracle families |
| `QuantEvidence/R2b/Order.lean` | adversarial observability; L-T2.8 (proved) as order necessity on effectful pulls; the literal all-pulls form refuted |
| `QuantEvidence/R2b/Temporal.lean` | L-T2.9 (proved): commuting probes, no reopening, ahead / passed / self cases of D6, rerun after a throw |
| `QuantEvidence/R2b/Continuation.lean` | L-T2.11 (proved): the pass invariant up to the cursor, `Prefix(i) ∪ marks` as a sound continuation, equivalence with D8's full revalidation |
| `QuantEvidence/R2b/SetWalk.lean` | L-T2.10 (proved): enumerate with a rank read per entry → order by rank → D1 validation over the evidence list, with marks absorbed by rank during the walk; correctness, read order of what it probes and pulls, cost on `M_ranked` ≤ k probes + k pulls + k rank reads + (k + 1 + #pulls) list reads |
| `QuantEvidence/R4/Model.lean` | R4-D1: the reference provenance model over histories (`committed`, `lastFailed`, `current`, `phase`), admissibility, the decisions `wake`, `owe`, `valSet` |
| `QuantEvidence/R4/T1.lean` | R4-T1 (proved): the one-slot evidence `(phase, C, T)` computes the reference; exact Nerode classes of the decisions; the failed attempt is dead while running; a committed re-read needs no attempt memory |
| `QuantEvidence/R4/T2.lean` | R4-T2 (proved): identity as the projection `Live` of provenance; the materialized identity update `stepI`; autonomous at `read`, `fail`, `unlink`, `dispose`, a cross-term exactly at `start` and `ok` |
| `QuantEvidence/R4/T3.lean` | R4-T3 (proved): versions with provenance. A reference machine for one watcher (v_C, v_S, v_T, v_F, `prepareWatcherRun`; R4-A5 for changes during a failed run); the evidence `(E, D, fresh)` computes it; exact Nerode classes; versions enter as one staleness bit per relation; witnesses for which version is live and for R4-A5's four cases |
| `QuantEvidence/R4/T4.lean` | R4-T4 (proved): rank with provenance (O6). The rank evidence (memberships, committed rank `rC`, open-execution rank `rT`) represents R4-T1's evidence; exact Nerode classes read through rank comparisons; `rT` is dead at idle; one run needs both orders on `C ∩ T`, and no single rank orders both. Over opaque identities: running classes are exactly pairs of orders, `(k!)²` (`t4_orders`), and at a fixed `C` any sufficient evidence is injective in `T`'s order (`t4_residual`) |
| `QuantEvidence/GIdentity.lean` | gate G-identity, closure: GID-T1 (a run legal on `M_linked` reads no rank and, in R2a, makes no `jump`); only `rank` answers a position; every R2b strategy is legal on `M_ranked`; L-T2.10's walk is legal on `M_ranked` and not on `M_linked`; the closure checklist with the theorem for each criterion |
| `QuantEvidence/R4/Trial.lean` | gate G-representation, GR-T1 – GR-T5 (proved): the residual of the open order beyond the committed list `C` and the cursor `κ = |T|`. `Aligned` (prefix) = `ResidualFree` at `κ = |T|`; the first divergence and its necessity over `(C, κ)`; the canonical residual (after the longest common prefix) is sufficient and every sufficient residual is injective in `T`; the representation `Tr` through `start`, `read`, `ok`, `fail`, `unlink`, `dispose`, with re-normalization at `unlink` |
| `QuantEvidence/R4/VComp.lean` | H-vcomp, HVC-T1 – HVC-T5 (proved): on R4-T3's machine, membership in `T` selects the live baseline; a first read replaces exactly that baseline; `fail` keeps the baseline list as the retry baseline and drops its provenance; `ok` commits it restricted to `T`. The joint evidence (`Tr`, stale list, `fresh`) represents R4-T3's evidence and is sufficient; reachable states are compatible; an admissible `unlink` witness where the order residual empties and the baseline stays |
| `QuantEvidence/R4/Refine.lean` | G-refinement, GRF-T1 – GRF-T4 (proved): a shadow of the kernel for one watcher over signals (list order, `Edge.ver`, tentative bit, cursor, flags; hit, repeat, attach, tail move, `exec`, `fail`, commit, `write`, run decision). The aligned path needs list and cursor only; a first read leaves the flags; two admissible histories with different committed orders reach one shadow state (no sufficient evidence factors through the kernel); the F3 witness, where edge staleness matches the reference and the flags do not |

The `#eval` lines in `R1/Model.lean` and `R4/Model.lean` are sanity runs, not proofs. There is no
`sorry` and no `native_decide`. Stage 1 theorems use only `propext` and
`Quot.sound`. Most R2a and R2b theorems also use `Classical.choice`. No proof here
introduces it: it comes in through core library lemmas about lists and `Fin`
(`List.erase`, `List.mem_filter`, `List.contains` and the like). The
exception is R4-T1's necessity direction (`t1_nerode`), which argues
classically itself: from "not every source agrees" to "some source
disagrees", over an arbitrary source type. R4-T3's necessity direction (`t3_nerode`) argues the same way;
the rest of R4-T3 takes `Classical.choice` from core lemmas, as above. R4-T4's `t4_nerode`,
`t4_dual`, `t4_orders` and `t4_residual` inherit it from `t1_nerode`. The
G-identity legality theorems (`GIdentity.lean`) use no `Classical.choice`. GR-T1 – GR-T5 take it from core list lemmas
and, for GR-T2 – GR-T4, from `t1_nerode`.
