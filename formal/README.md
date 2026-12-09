# formal

The Lean model of `research/EVIDENCE-ALGEBRA.md`. It does not import the
runtime, and nothing in `src/` depends on it.

- Toolchain: pinned in `lean-toolchain`. elan selects it automatically.
- Dependencies: none. No Mathlib.
- Build: `lake build` in this folder.

Scope (spec §13): stage 1 (definitions, `M_R1`, L-T0, L-T1) is complete and reviewed. Stage 2 has begun with L-D7, L-D8 and `M_R2a`.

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
| `QuantEvidence/R2a/Model.lean` | `M_R2a(d)`: `Q_∃`, `Q_first`, abstractions and `γ_U`, the record machine and legality, `σ_ref` |
| `QuantEvidence/R2a/LB.lean` | L-T2.1 (proved) for the `OneFact` class; `σ_ref` decides `Q_∃` |

The `#eval` lines in `R1/Model.lean` are sanity runs, not proofs. There is no
`sorry` and no `native_decide`. Stage 1 theorems use only `propext` and
`Quot.sound`. L-T2.1 also uses `Classical.choice`, which enters only through
core's `List.erase` lemmas in the pigeonhole step.
