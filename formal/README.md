# formal

The Lean model of `research/EVIDENCE-ALGEBRA.md`. It does not import the
runtime, and nothing in `src/` depends on it.

- Toolchain: pinned in `lean-toolchain`. elan selects it automatically.
- Dependencies: none. No Mathlib.
- Build: `lake build` in this folder.

Current scope is Phase 1, stage 1, definitions only (spec §13):

| file | spec items |
|---|---|
| `QuantEvidence/Frame.lean` | L-D1 callback interaction; L-D2 frame, continuation, histories, `Allowed` |
| `QuantEvidence/Decision.lean` | L-D3 state decision `Q`; `none` as the inadmissible sink |
| `QuantEvidence/Evidence.lean` | L-D4 evidence and sufficiency, base-relative sufficiency and refinement (deterministic, relational, strategic); L-D5 `CompletedNerodeEq`, `Distinguishes`, right congruence, maintainability |
| `QuantEvidence/Abstract.lean` | L-D6 `γ`, `⊑`, sound step, shortcut, operation soundness |
| `QuantEvidence/R1/Model.lean` | `M_R1`: program, events, reference semantics, state decision `execNow`, base `K₀`, the §8.2 residual maps, the §8.3 one-bit residual |

The `#eval` lines in `R1/Model.lean` are sanity runs, not proofs. The L-T0
and L-T1 theorems come after the definitions have been reviewed.
