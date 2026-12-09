/-!
# Abstract interpretation layer (L-D6)

Spec: §4. Concrete states `C` (histories or configurations), abstract
evidence values `A`, and a concretization `γ`. No lattice library is used:
`γ` is a predicate, and the order is inclusion of concretizations.
-/

namespace QuantEvidence

/-- An abstract domain: what each evidence value says about the concrete
state. -/
structure AbsDom (C A : Type) where
  γ : A → C → Prop

namespace AbsDom

variable {C A E V Ans : Type} (D : AbsDom C A)

/-- `a₁ ⊑ a₂ ⟺ γ(a₁) ⊆ γ(a₂)`: a smaller concretization is more precise. -/
def le (a₁ a₂ : A) : Prop := ∀ c, D.γ a₁ c → D.γ a₂ c

/-- Exact evidence: `γ = π⁻¹`. -/
def ofProj (π : C → A) : AbsDom C A := ⟨fun a c => π c = a⟩

/-- Soundness of an abstract transition (§4.2):
`step(γ(a), e) ⊆ γ(step#(a, e))`. The concrete step is a relation.

No separate rule against false refinement is needed: a transition that drops a
reachable successor is unsound by this definition. The stronger epistemic
reading ("never become more precise without a new concrete fact") does not
follow from `Sound`: an event may itself exclude concrete states, and a sound
transition may then narrow without a probe. -/
def Sound (step : C → E → C → Prop) (stepA : A → E → A) : Prop :=
  ∀ a e c c', D.γ a c → step c e c' → D.γ (stepA a e) c'

/-- A shortcut is allowed when the decision is constant on `γ(a)` (§4.3). -/
def Decisive (Q : C → V) (a : A) (v : V) : Prop := ∀ c, D.γ a c → Q c = v

/-- refine: narrowing by a probe answer keeps every state consistent with it. -/
def SoundRefine (ans : C → Ans) (refine : A → Ans → A) : Prop :=
  ∀ a c, D.γ a c → D.γ (refine a (ans c)) c

/-- merge: `γ(a ⊔ b) ⊇ γ(a) ∪ γ(b)`. -/
def SoundJoin (join : A → A → A) : Prop :=
  ∀ a b c, (D.γ a c ∨ D.γ b c) → D.γ (join a b) c

/-- meet: `γ(a ⊓ b) ⊇ γ(a) ∩ γ(b)`. Used only when both are sound for the same
state. -/
def SoundMeet (meet : A → A → A) : Prop :=
  ∀ a b c, D.γ a c → D.γ b c → D.γ (meet a b) c

/-- preserve: the event keeps every state of `γ(a)` inside `γ(a)`. -/
def Preserves (step : C → E → C → Prop) (a : A) (e : E) : Prop :=
  ∀ c c', D.γ a c → step c e c' → D.γ a c'

/-- revoke / widen: `a ⊑ a'`. Always at least as sound; it costs precision. -/
def Widens (a a' : A) : Prop := D.le a a'

end AbsDom

end QuantEvidence
