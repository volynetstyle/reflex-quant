import QuantEvidence.Frame

/-!
# Kernel decisions (L-D3)

Spec: §2.4. A decision is a readout of the reference semantics. Given the
history, the continuation and its environments, `step` is deterministic, so
the decision is a total function into `Option V`.

`none` is a technical sink: it marks a continuation that leaves the admissible
domain. It totalizes the decision so that the meta theorems (N1) have a unique
coarsest congruence. It is not an observable of Quant, and a difference only
between `none` and `some` is never evidence of semantic necessity (see
`Frame.Distinguishes` in `Evidence.lean`).
-/

namespace QuantEvidence.Frame

variable (F : Frame) (P : F.Prog) {V : Type}

/-- A state decision: the kernel's choice in the state the trace has reached,
for example "the next demand of `c` must execute".

A readout must not report how the state was reached (for example "the
response to the last stimulus entered the body"). Such a readout makes
histories that reached the same state look different. The link from a state
decision to what an observer sees is a separate lemma. -/
abbrev Readout (V : Type) := List F.Ev → V

/-- L-D3. `Q(P, H, c)`: the decision in the state reached after continuation
`c` from history `h`; `none` when `c` leaves the admissible domain. With
`c = []` it is the decision in `h` itself. -/
def Q (r : F.Readout V) (h : List F.Ev) (c : F.Cont P) : Option V :=
  (F.cont P h c).map fun w => r (h ++ w)

end QuantEvidence.Frame
