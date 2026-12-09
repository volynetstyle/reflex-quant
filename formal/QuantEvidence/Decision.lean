import QuantEvidence.Frame

/-!
# Kernel decisions (L-D3)

Spec: §2.4. A decision is a readout of the reference semantics. Given the
history, the continuation and its environments, `step` is deterministic, so
the decision is a total function into `Option V`; `none` marks a continuation
outside the admissible domain.

Earlier the spec defined `Q` only where it was the same under every policy.
Here the environment is part of the continuation instead, so the kernel
(scheduler-uniform) notion is the default: evidence must agree for every
environment.
-/

namespace QuantEvidence.Frame

variable (F : Frame) (P : F.Prog) {V : Type}

/-- The value of a decision read from a complete trace. For example, "did the
response to the last stimulus enter the body of `c`". -/
abbrev Readout (V : Type) := List F.Ev → V

/-- L-D3. `Q(P, H, c)`: the decision after continuation `c` from history `h`;
`none` when `c` leaves the admissible domain. -/
def Q (r : F.Readout V) (h : List F.Ev) (c : F.Cont P) : Option V :=
  (F.cont P h c).map fun w => r (h ++ w)

end QuantEvidence.Frame
