import QuantEvidence.Evidence

/-!
# L-T0.1: the corrected N1

Spec §2.7. For any frame and any readout, `CompletedNerodeEq` is

1. an equivalence;
2. a right congruence over `(Stim, Env)`;
3. a refinement of the decision now and of one-step admissibility;
4. the coarsest such relation: every relation with 2 and 3 is contained in it.
-/

namespace QuantEvidence.Frame

variable {F : Frame} {P : F.Prog} {V : Type}

/-- One stimulus that leaves the admissible domain ends the continuation. -/
theorem cont_cons_none {h : List F.Ev} {a : F.Stim} {e : F.Env P} {c : F.Cont P}
    (hs : F.step P h e a = none) : F.cont P h ((a, e) :: c) = none := by
  simp [cont, hs]

/-- A continuation unfolds by its first stimulus. -/
theorem Q_cons_some {r : F.Readout V} {h w : List F.Ev} {a : F.Stim}
    {e : F.Env P} {c : F.Cont P} (hs : F.step P h e a = some w) :
    F.Q P r h ((a, e) :: c) = F.Q P r (h ++ w) c := by
  simp only [Q, cont, hs, Option.map_map]
  congr 1
  funext x
  simp [Function.comp, List.append_assoc]

theorem Q_cons_none {r : F.Readout V} {h : List F.Ev} {a : F.Stim}
    {e : F.Env P} {c : F.Cont P} (hs : F.step P h e a = none) :
    F.Q P r h ((a, e) :: c) = none := by
  simp [Q, cont_cons_none hs]

theorem Q_nil (r : F.Readout V) (h : List F.Ev) : F.Q P r h [] = some (r h) := by
  simp [Q, cont]

theorem Q_single_isSome (r : F.Readout V) (h : List F.Ev) (a : F.Stim) (e : F.Env P) :
    (F.Q P r h [(a, e)]).isSome = (F.step P h e a).isSome := by
  cases hs : F.step P h e a with
  | none => simp [Q_cons_none hs]
  | some w => simp [Q_cons_some hs, Q_nil]

/-- (1) -/
theorem completedNerodeEq_equivalence (r : F.Readout V) :
    Equivalence (F.CompletedNerodeEq P r) where
  refl _ _ := rfl
  symm h c := (h c).symm
  trans h₁ h₂ c := (h₁ c).trans (h₂ c)

/-- (2) -/
theorem completedNerodeEq_rightCong (r : F.Readout V) :
    F.RightCong P (F.CompletedNerodeEq P r) := by
  intro h₁ h₂ w₁ w₂ a e hn s₁ s₂ c
  have := hn ((a, e) :: c)
  rwa [Q_cons_some s₁, Q_cons_some s₂] at this

/-- (3) -/
theorem completedNerodeEq_refinesNow (r : F.Readout V) :
    F.RefinesNow P r (F.CompletedNerodeEq P r) := by
  intro h₁ h₂ hn
  refine ⟨?_, fun a e => ?_⟩
  · have := hn []
    rw [Q_nil, Q_nil] at this
    exact Option.some.inj this
  · rw [← Q_single_isSome r h₁ a e, ← Q_single_isSome r h₂ a e, hn [(a, e)]]

/-- (4) -/
theorem le_completedNerodeEq (r : F.Readout V) {R : List F.Ev → List F.Ev → Prop}
    (hc : F.RightCong P R) (hr : F.RefinesNow P r R) :
    ∀ {h₁ h₂ : List F.Ev}, R h₁ h₂ → F.CompletedNerodeEq P r h₁ h₂ := by
  intro h₁ h₂ hR c
  induction c generalizing h₁ h₂ with
  | nil => rw [Q_nil, Q_nil, (hr hR).1]
  | cons ae c ih =>
    obtain ⟨a, e⟩ := ae
    have hadm := (hr hR).2 a e
    cases s₁ : F.step P h₁ e a with
    | none =>
      cases s₂ : F.step P h₂ e a with
      | none => rw [Q_cons_none s₁, Q_cons_none s₂]
      | some w₂ => simp [s₁, s₂] at hadm
    | some w₁ =>
      cases s₂ : F.step P h₂ e a with
      | none => simp [s₁, s₂] at hadm
      | some w₂ =>
        rw [Q_cons_some s₁, Q_cons_some s₂]
        exact ih (hc hR s₁ s₂)

/-- L-T0.1, assembled. -/
theorem n1 (r : F.Readout V) :
    Equivalence (F.CompletedNerodeEq P r) ∧
    F.RightCong P (F.CompletedNerodeEq P r) ∧
    F.RefinesNow P r (F.CompletedNerodeEq P r) ∧
    ∀ R : List F.Ev → List F.Ev → Prop, F.RightCong P R → F.RefinesNow P r R →
      ∀ {h₁ h₂}, R h₁ h₂ → F.CompletedNerodeEq P r h₁ h₂ :=
  ⟨completedNerodeEq_equivalence r, completedNerodeEq_rightCong r,
   completedNerodeEq_refinesNow r, fun _ hc hr _ _ => le_completedNerodeEq r hc hr⟩

end QuantEvidence.Frame
