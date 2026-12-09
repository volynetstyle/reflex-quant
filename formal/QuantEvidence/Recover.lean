import QuantEvidence.Probe

/-!
# Recoverability (L-D8)

Spec: §3.7. Both notions are relative to a base evidence set `B`; an
unqualified "recoverable" is not used.
-/

namespace QuantEvidence

/-- Extensional recoverability from `B` on a domain of histories: `E` is a
function of the history-free state plus `B`. Access is free by definition. -/
def ExtRecoverable {H K B X : Type} (dom : H → Prop) (πK₀ : H → K) (πB : H → B)
    (E : H → X) : Prop :=
  ∃ f : K → B → X, ∀ h, dom h → E h = f (πK₀ h) (πB h)

namespace ProbeSys

variable (M : ProbeSys) {V X : Type}

/-- Operational recoverability from `B` at budget `c`. The configurations of
`M` realize `(R₀, B)`, and `γ` are those consistent with the evidence. Some
strategy computes `E` together with the task's decision, its decision part is
correct for the task, and it makes at most `c` probes.

Correctness keeps `obs` equal to the reference strategy's, so recovery may
use effectful probes only where they do not change `obs`. The budget is the
joint total: recovery may reuse the probes the decision needs anyway, and
there is no canonical split into "the task's" and "the recovery's" probes. A
difference of optimal costs, if ever needed, is a derived comparison, not part
of this definition. -/
def OpRecoverable (T : M.Task V) (γ : M.Cfg → Prop) (E : M.Cfg → X) (c : Nat) : Prop :=
  ∃ σ : Strat M.Act M.Ans (V × X),
    M.Correct T γ (σ.map Prod.fst) ∧
    ∀ cfg, γ cfg → (M.run σ cfg).dec.2 = E cfg ∧ M.cost σ cfg ≤ c

end ProbeSys

end QuantEvidence
