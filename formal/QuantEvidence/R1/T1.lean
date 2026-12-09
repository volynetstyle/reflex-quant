import QuantEvidence.N1
import QuantEvidence.R1.Model

/-!
# L-T1.1: the R1 distinguishing pair

Spec §8.1–§8.2. `H₁` and `H₂` are reachable quiescent histories of `P_R1`.
The base `K₀` alone, and `K₀` with either weaker residual (last observed
version + current version, and the same + "a write reached `s` during the
attempt"), merge them. The state decision `Q_exec` is defined at both and
differs at the empty continuation. Hence none of these is sufficient.

The closed-term facts are checked by `decide`: the model is part of the
statement, not a search space.
-/

namespace QuantEvidence.R1

open Frame

/-- The response of the first demand, under mode `N`. -/
private def w₀ : List Ev := [.stim .demand, .enter, .read false, .read false, .exit 0, .value 0]

theorem reach_pre₀ : frame.Reach () pre₀ := by
  have r₀ : frame.Reach () ([] ++ w₀) :=
    Reach.step (a := Stim.demand) (e := (Mode.N : frame.Env ())) Reach.nil (by decide)
  exact Reach.step (a := Stim.write true) (e := (Mode.N : frame.Env ()))
    (w := [Ev.stim (.write true)]) r₀ (by decide)

theorem reach_H₁ : frame.Reach () H₁ :=
  Reach.step (a := Stim.demand) (e := (Mode.A : frame.Env ())) reach_pre₀ (by decide)

theorem reach_H₂ : frame.Reach () H₂ :=
  Reach.step (a := Stim.demand) (e := (Mode.B : frame.Env ())) reach_pre₀ (by decide)

theorem distinguishes_H₁_H₂ : frame.Distinguishes () execNow H₁ H₂ [] :=
  ⟨.exec, .cutoff, by decide, by decide, by decide⟩

/-- L-T1.1. -/
theorem t1_1 :
    frame.Reach () H₁ ∧ frame.Reach () H₂ ∧
    πK₀ H₁ = πK₀ H₂ ∧
    (πK₀ H₁, ρLast H₁) = (πK₀ H₂, ρLast H₂) ∧
    (πK₀ H₁, ρLastBusy H₁) = (πK₀ H₂, ρLastBusy H₂) ∧
    frame.Distinguishes () execNow H₁ H₂ [] :=
  ⟨reach_H₁, reach_H₂, by decide, by decide, by decide, distinguishes_H₁_H₂⟩

/-- Consequence: none of the merging projections is sufficient for `Q_exec`. -/
theorem not_sufficient_merging :
    ¬ frame.Sufficient () execNow πK₀ ∧
    ¬ frame.SufficientOver () execNow πK₀ ρLast ∧
    ¬ frame.SufficientOver () execNow πK₀ ρLastBusy := by
  have hne := Frame.not_completedNerodeEq_of_distinguishes frame () distinguishes_H₁_H₂
  obtain ⟨r₁, r₂, k, l, lb, -⟩ := t1_1
  exact ⟨fun hs => hne (hs r₁ r₂ k), fun hs => hne (hs r₁ r₂ l),
         fun hs => hne (hs r₁ r₂ lb)⟩

end QuantEvidence.R1
