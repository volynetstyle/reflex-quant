import QuantEvidence.Decision

/-!
# Evidence, sufficiency, congruence (L-D4, L-D5)

Spec: §2.5–§2.8.

Orientation: an evidence map sends histories to evidence values. It is
sufficient when histories it merges are indistinguishable to the decision
under every continuation. A runtime can keep it when it is updated event by
event (maintainable).

Evidence is measured relative to a base `β`: the history-free state the
contract already names (`K₀`: current values, committed values, relations,
activations). The object of study is the additional memory about the past
that `β` does not carry.
-/

namespace QuantEvidence

/-! ## Deterministic decisions over a frame -/

namespace Frame

variable (F : Frame) (P : F.Prog) {V A B : Type}

/-- L-D5. Equal decisions after every continuation under every environment,
on the totalized decision (`none` included). This is the relation of the
meta theorem N1. Because of the `none` sink it may separate histories only
by whether a future program leaves the admissible domain; such a separation
is not semantic necessity (see `Distinguishes`). -/
def CompletedNerodeEq (r : F.Readout V) (h₁ h₂ : List F.Ev) : Prop :=
  ∀ c : F.Cont P, F.Q P r h₁ c = F.Q P r h₂ c

/-- A witness of semantic necessity: one continuation after which both
decisions are defined and differ. Differences in admissibility alone do not
count. -/
def Distinguishes (r : F.Readout V) (h₁ h₂ : List F.Ev) (c : F.Cont P) : Prop :=
  ∃ v₁ v₂, F.Q P r h₁ c = some v₁ ∧ F.Q P r h₂ c = some v₂ ∧ v₁ ≠ v₂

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
    π h₁ = π h₂ → F.CompletedNerodeEq P r h₁ h₂

/-- L-D4. Sufficiency of `π` over the base `β`: the pair is sufficient, so
`π` only has to separate histories that `β` does not. -/
def SufficientOver (r : F.Readout V) (β : F.EvidenceMap B) (π : F.EvidenceMap A) :
    Prop :=
  F.Sufficient P r fun h => (β h, π h)

/-- `π₁` refines `π₂` over the base `β` on the domain `D`: among histories of
`D` with the same base, equal `π₁` forces equal `π₂`. -/
def RefinesOver {A₂ : Type} (D : List F.Ev → Prop) (β : F.EvidenceMap B)
    (π₁ : F.EvidenceMap A) (π₂ : F.EvidenceMap A₂) : Prop :=
  ∀ {h₁ h₂ : List F.Ev}, D h₁ → D h₂ → β h₁ = β h₂ → π₁ h₁ = π₁ h₂ → π₂ h₁ = π₂ h₂

/-- L-D5. Maintainability over events (§2.8): the evidence after one more
event is a function of the evidence before it and the event. Quantified over
partial histories, so the update must also work inside an activation.

Maintainability implies that `≡_π` is a right congruence over events. The
converse needs `δ` to be built on the reachable evidence values and chosen
freely elsewhere; it is not claimed here. -/
def Maintainable (π : F.EvidenceMap A) (δ : A → F.Ev → A) : Prop :=
  ∀ {h : List F.Ev} {e : F.Ev}, F.IsPartial P (h ++ [e]) → π (h ++ [e]) = δ (π h) e

/-- Non-congruence witness: two partial histories with equal evidence whose
evidence differs after the same event. If one exists, no `δ` makes `π`
maintainable. -/
def NonCongruent (π : F.EvidenceMap A) : Prop :=
  ∃ (h₁ h₂ : List F.Ev) (e : F.Ev),
    F.IsPartial P (h₁ ++ [e]) ∧ F.IsPartial P (h₂ ++ [e]) ∧
    π h₁ = π h₂ ∧ π (h₁ ++ [e]) ≠ π (h₂ ++ [e])

/-- L-D5. Maintainability over the base `β`: the update of the residual may
read the base before the event. This is the form a runtime uses: `K₀` is
current state, so an update rule may consult it. -/
def MaintainableOver (β : F.EvidenceMap B) (π : F.EvidenceMap A)
    (δ : B → A → F.Ev → A) : Prop :=
  ∀ {h : List F.Ev} {e : F.Ev}, F.IsPartial P (h ++ [e]) →
    π (h ++ [e]) = δ (β h) (π h) e

/-- Non-congruence over the base: equal base and equal residual, different
residual after the same event. -/
def NonCongruentOver (β : F.EvidenceMap B) (π : F.EvidenceMap A) : Prop :=
  ∃ (h₁ h₂ : List F.Ev) (e : F.Ev),
    F.IsPartial P (h₁ ++ [e]) ∧ F.IsPartial P (h₂ ++ [e]) ∧
    β h₁ = β h₂ ∧ π h₁ = π h₂ ∧ π (h₁ ++ [e]) ≠ π (h₂ ++ [e])

/-- A non-congruence witness rules out every base-reading update. -/
theorem not_maintainableOver_of_nonCongruentOver {β : F.EvidenceMap B}
    {π : F.EvidenceMap A} (hn : F.NonCongruentOver P β π) :
    ¬ ∃ δ, F.MaintainableOver P β π δ := by
  rintro ⟨δ, hδ⟩
  obtain ⟨h₁, h₂, e, p₁, p₂, hβ, hπ, hne⟩ := hn
  exact hne (by rw [hδ p₁, hδ p₂, hβ, hπ])

/-- A witness of necessity separates the completed relation. -/
theorem not_completedNerodeEq_of_distinguishes {r : F.Readout V}
    {h₁ h₂ : List F.Ev} {c : F.Cont P} (hd : F.Distinguishes P r h₁ h₂ c) :
    ¬ F.CompletedNerodeEq P r h₁ h₂ := by
  intro hn
  obtain ⟨v₁, v₂, q₁, q₂, hne⟩ := hd
  have := hn c
  rw [q₁, q₂] at this
  exact hne (Option.some.inj this)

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

/-- Every fibre of `π` that some history reaches is relationally sufficient.
Evidence values that no history reaches impose nothing. -/
def RelSufficient (Allowed : H → U → O → Prop) (π : H → A) : Prop :=
  ∀ h₀, RelSufficientClass Allowed (fun h => π h = π h₀)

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
