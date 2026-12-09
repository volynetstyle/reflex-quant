import QuantEvidence.Decision

/-!
# Evidence, sufficiency, congruence (L-D4, L-D5)

Spec: §2.5–§2.8.

Orientation: an evidence map sends histories to evidence values. It is
sufficient when histories it merges are indistinguishable to the decision
under every continuation. A runtime can keep it when it is updated event by
event (maintainable).
-/

namespace QuantEvidence

/-! ## Deterministic decisions over a frame -/

namespace Frame

variable (F : Frame) (P : F.Prog) {V A : Type}

/-- L-D5. `H₁ ≈_Q H₂`: equal decisions, including admissibility (`none`),
after every continuation under every environment. -/
def NerodeEq (r : F.Readout V) (h₁ h₂ : List F.Ev) : Prop :=
  ∀ c : F.Cont P, F.Q P r h₁ c = F.Q P r h₂ c

/-- L-D5. A relation is a right congruence for whole stimuli when related
histories stay related after the same stimulus under the same environment. -/
def RightCong (R : List F.Ev → List F.Ev → Prop) : Prop :=
  ∀ {h₁ h₂ w₁ w₂ : List F.Ev} {a : F.Stim} {e : F.Env P},
    R h₁ h₂ → F.step P h₁ e a = some w₁ → F.step P h₂ e a = some w₂ →
      R (h₁ ++ w₁) (h₂ ++ w₂)

/-- The relation refines the decision now (`ker Q(·, ε)`) and one-step
admissibility. -/
def RefinesNow (r : F.Readout V) (R : List F.Ev → List F.Ev → Prop) : Prop :=
  ∀ {h₁ h₂ : List F.Ev}, R h₁ h₂ →
    r h₁ = r h₂ ∧
    ∀ (a : F.Stim) (e : F.Env P),
      (F.step P h₁ e a).isSome = (F.step P h₂ e a).isSome

/-- L-D4. An evidence map: any function of the history. -/
abbrev EvidenceMap (A : Type) := List F.Ev → A

/-- L-D4. Sufficiency along continuations (§2.6), on quiescent histories. -/
def Sufficient (r : F.Readout V) (π : F.EvidenceMap A) : Prop :=
  ∀ {h₁ h₂ : List F.Ev}, F.Reach P h₁ → F.Reach P h₂ →
    π h₁ = π h₂ → F.NerodeEq P r h₁ h₂

/-- L-D5. Maintainability over events (§2.8): the evidence after one more
event is a function of the evidence before it and the event. Quantified over
partial histories, so the update must also work inside an activation. -/
def Maintainable (π : F.EvidenceMap A) (δ : A → F.Ev → A) : Prop :=
  ∀ {h : List F.Ev} {e : F.Ev}, F.IsPartial P (h ++ [e]) → π (h ++ [e]) = δ (π h) e

/-- Generic non-congruence witness: two partial histories with equal evidence
whose evidence differs after the same event. If one exists, no `δ` makes `π`
maintainable. -/
def NonCongruent (π : F.EvidenceMap A) : Prop :=
  ∃ (h₁ h₂ : List F.Ev) (e : F.Ev),
    F.IsPartial P (h₁ ++ [e]) ∧ F.IsPartial P (h₂ ++ [e]) ∧
    π h₁ = π h₂ ∧ π (h₁ ++ [e]) ≠ π (h₂ ++ [e])

end Frame

/-! ## Relational notions over an abstract outcome family (§2.6, §2.7)

These are stated over any `Allowed : H → U → O → Prop`, so the meta theorems
(L-T0.3–L-T0.5) do not depend on the frame. -/

section Relational

variable {H U O A : Type}

/-- A class is relationally sufficient when, for every continuation, some
outcome is allowed for all of its histories at once. Pairwise disjointness of
two members' outcome sets is a sufficient counterexample, not a criterion. -/
def RelSufficientClass (Allowed : H → U → O → Prop) (C : H → Prop) : Prop :=
  ∀ u, ∃ o, ∀ h, C h → Allowed h u o

/-- Every class of `π` is relationally sufficient. -/
def RelSufficient (Allowed : H → U → O → Prop) (π : H → A) : Prop :=
  ∀ a, RelSufficientClass Allowed (fun h => π h = a)

/-- Strategic sufficiency: a single response policy on evidence values, prefix
consistent (its response to `u ++ u'` extends its response to `u`), that is
allowed for every history. -/
def StrategicSufficient {S Ob : Type}
    (Allowed : H → List S → List Ob → Prop) (π : H → A) : Prop :=
  ∃ R : A → List S → List Ob,
    (∀ a u u', R a u <+: R a (u ++ u')) ∧
    ∀ h u, Allowed h u (R (π h) u)

end Relational

end QuantEvidence
