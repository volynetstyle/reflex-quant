import QuantEvidence.R2b.Order

/-!
# R2b: L-T2.11 (continuation after an interrupted validation, D8)

Spec §9.5. The reference walk is interrupted when `pull(eᵢ)` throws. D8: the
next demand validates the committed dependencies from the head in D1 order.
The claim: starting the next demand from

    U_next = Prefix(i) ∪ { relations marked since }

is observationally equivalent.

Everything here assumes a `Faithful` oracle: a settled relation changes only
together with a mark. Without it the claim is false for a reason unrelated to
D8: an oracle could change a passed relation without telling the evidence.

The derivation is operational. `Reaches` is the reference pass up to cursor
`i` (proved to be the real walk: `reaches_walk`). Along it, every relation
below the cursor is either marked since or settled and unchanged
(`reaches_inv`); a pull at the cursor keeps that, whatever it answers
(`cursor_pull_inv`). So `Prefix(i) ∪ marks` is
sound, and validating only it, in read order, with marks added as they come,
is the reference (`ev_equiv`).
-/

namespace QuantEvidence.R2b

variable {d : Nat} {W : Type}

/-! ## The reference pass up to a cursor -/

/-- The reference walk from `c₀` has reached cursor `i` in configuration `c`:
each passed relation was settled and unchanged, or was pulled and answered
`unchanged`. -/
inductive Reaches (O : Oracle d W) (c₀ : Cfg d W) : Nat → Cfg d W → Prop
  | start : Reaches O c₀ 0 c₀
  | clean {i : Nat} {c : Cfg d W} (h : i < d) :
      Reaches O c₀ i c → c.pending ⟨i, h⟩ = false → c.x ⟨i, h⟩ = false →
      Reaches O c₀ (i + 1) c
  | pulled {i : Nat} {c : Cfg d W} (h : i < d) :
      Reaches O c₀ i c → c.pending ⟨i, h⟩ = true → (O.run ⟨i, h⟩ c).res = .unchanged →
      Reaches O c₀ (i + 1) (sem O (.pull ⟨i, h⟩) c).2.1

/-- `Reaches` is the walk: from `c₀` the reference ends exactly as the walk from
the reached cursor does. -/
theorem reaches_walk (O : Oracle d W) (c₀ : Cfg d W) {i : Nat} {c : Cfg d W}
    (h : Reaches O c₀ i c) :
    ((sys O).run (walkFrom 0) c₀).dec = ((sys O).run (walkFrom i) c).dec ∧
    ((sys O).run (walkFrom 0) c₀).fin = ((sys O).run (walkFrom i) c).fin := by
  induction h with
  | start => exact ⟨rfl, rfl⟩
  | @clean i c hi _ hp hx ih =>
    rw [ih.1, ih.2, walkFrom.eq_1 i]
    simp only [hi, ↓reduceDIte, ProbeSys.run, sem, hp, hx, Bool.false_eq_true, ↓reduceIte]
    constructor <;> first | rfl | trivial
  | @pulled i c hi _ hp hr ih =>
    rw [ih.1, ih.2, walkFrom.eq_1 i]
    simp only [hi, ↓reduceDIte, ProbeSys.run, sem, hp, hr, ↓reduceIte]
    constructor <;> first | rfl | trivial

/-- Below the cursor, every relation is marked or settled and unchanged. -/
def Inv (i : Nat) (c : Cfg d W) : Prop :=
  ∀ j : Fin d, j.val < i → c.mark j = false → c.pending j = false ∧ c.x j = false

/-- One pull, seen from a relation `j ≠ i` that was settled and unchanged and
is not marked by the pull: it stays settled and unchanged. -/
theorem pull_keeps (O : Oracle d W) (hF : Faithful O) (c : Cfg d W) (i j : Fin d)
    (hp : c.pending i = true) (hji : j ≠ i) (hj : c.pending j = false ∧ c.x j = false)
    (hm : (sem O (.pull i) c).2.1.mark j = false) :
    (sem O (.pull i) c).2.1.pending j = false ∧ (sem O (.pull i) c).2.1.x j = false := by
  have hmark : j ∉ (O.run i c).marks := by
    intro hin
    simp [sem, hp, hin] at hm
  rcases (hF i c).1 j hji hj.1 with ⟨h₁, h₂⟩ | h
  · cases hr : (O.run i c).res <;>
      simp [sem, hp, settle, hr, upd, hji, h₁, h₂, hj.2]
  · exact absurd h hmark

theorem reaches_inv (O : Oracle d W) (hF : Faithful O) (c₀ : Cfg d W) {i : Nat} {c : Cfg d W}
    (h : Reaches O c₀ i c) : Inv i c := by
  induction h with
  | start => intro j hj; omega
  | @clean i c hi _ hp hx ih =>
    intro j hj hm
    rcases Nat.lt_or_eq_of_le (Nat.le_of_lt_succ hj) with hlt | heq
    · exact ih j hlt hm
    · have : j = ⟨i, hi⟩ := Fin.ext heq
      subst this; exact ⟨hp, hx⟩
  | @pulled i c hi _ hp hr ih =>
    intro j hj hm
    rcases Nat.lt_or_eq_of_le (Nat.le_of_lt_succ hj) with hlt | heq
    · have hji : j ≠ ⟨i, hi⟩ := fun e => by rw [e] at hlt; exact Nat.lt_irrefl _ hlt
      have hm₀ : c.mark j = false := by
        simp only [sem, hp, ↓reduceIte, Bool.or_eq_false_iff] at hm; exact hm.1
      exact pull_keeps O hF c ⟨i, hi⟩ j hp hji (ih j hlt hm₀) hm
    · have hj : j = ⟨i, hi⟩ := Fin.ext heq
      subst hj
      have hnot : ⟨i, hi⟩ ∉ (O.run ⟨i, hi⟩ c).marks := by
        intro hin; simp [sem, hp, hin] at hm
      have hpend : (O.run ⟨i, hi⟩ c).cfg.pending ⟨i, hi⟩ = false := by
        cases hq : (O.run ⟨i, hi⟩ c).cfg.pending ⟨i, hi⟩
        · rfl
        · exact absurd ((hF ⟨i, hi⟩ c).2 (by rw [hr]; decide) hq) hnot
      simp [sem, hp, hr, settle, upd, hpend]

/-- A pull at the cursor keeps the invariant at that cursor, whatever it
answers. -/
theorem cursor_pull_inv (O : Oracle d W) (hF : Faithful O) {i : Nat} {c : Cfg d W} (hi : i < d)
    (hinv : Inv i c) (hp : c.pending ⟨i, hi⟩ = true) :
    Inv i (sem O (.pull ⟨i, hi⟩) c).2.1 := by
  intro j hj hm
  have hji : j ≠ ⟨i, hi⟩ := fun e => by rw [e] at hj; exact Nat.lt_irrefl _ hj
  have hm₀ : c.mark j = false := by
    simp only [sem, hp, ↓reduceIte, Bool.or_eq_false_iff] at hm; exact hm.1
  exact pull_keeps O hF c ⟨i, hi⟩ j hp hji (hinv j hj hm₀) hm

/-! ## Validating only the marked region -/

/-- The evidence walk: read the mark bit of each relation in read order; skip an
unmarked one; treat a marked one as `σ_ref` does. Marks added by pulls during
this walk are seen when the walk reaches them. -/
def evFrom (i : Nat) : Strat (Act d) Ans Verdict :=
  if h : i < d then
    .ask (.readMark ⟨i, h⟩) fun b =>
      match b with
      | .bit false => evFrom (i + 1)
      | _ =>
        .ask (.probe ⟨i, h⟩) fun a =>
          match a with
          | .st .pending =>
            .ask (.pull ⟨i, h⟩) fun r =>
              match r with
              | .res .changed => .stop .exec
              | .res .threw => .stop .threw
              | _ => evFrom (i + 1)
          | .st (.settled true) => .stop .exec
          | _ => evFrom (i + 1)
  else .stop .cutoff
termination_by d - i

/-- From cursor `i` on, every unmarked relation is settled and unchanged. -/
def SoundFrom (i : Nat) (c : Cfg d W) : Prop :=
  ∀ j : Fin d, i ≤ j.val → c.mark j = false → c.pending j = false ∧ c.x j = false

theorem ev_equiv (O : Oracle d W) (hF : Faithful O) :
    ∀ n i (c : Cfg d W), d - i = n → SoundFrom i c →
      ((sys O).run (evFrom i) c).dec = ((sys O).run (walkFrom i) c).dec ∧
      ((sys O).run (evFrom i) c).obs = ((sys O).run (walkFrom i) c).obs ∧
      ((sys O).run (evFrom i) c).fin = ((sys O).run (walkFrom i) c).fin := by
  intro n
  induction n with
  | zero =>
    intro i c hn _
    rw [evFrom, walkFrom]
    simp [show ¬ i < d by omega]
  | succ n ih =>
    intro i c hn hs
    have hi : i < d := by omega
    have next : ∀ c' : Cfg d W, SoundFrom i c' → SoundFrom (i + 1) c' :=
      fun c' h j hj => h j (by omega)
    rw [evFrom, walkFrom]
    simp only [hi, ↓reduceDIte]
    cases hmk : c.mark ⟨i, hi⟩
    · -- unmarked: settled and unchanged, so the reference passes it purely
      obtain ⟨hp, hx⟩ := hs ⟨i, hi⟩ (Nat.le_refl _) hmk
      simp only [ProbeSys.run, sem, hmk, hp, hx, Bool.false_eq_true, ↓reduceIte,
        List.nil_append]
      exact ih (i + 1) c (by omega) (next c hs)
    · -- marked: the same step as the reference
      cases hpc : c.pending ⟨i, hi⟩
      · cases hxc : c.x ⟨i, hi⟩
        · simp only [ProbeSys.run, sem, hmk, hpc, hxc, Bool.false_eq_true, ↓reduceIte,
            List.nil_append]
          exact ih (i + 1) c (by omega) (next c hs)
        · simp [ProbeSys.run, sem, hmk, hpc, hxc]
      · cases hr : (O.run ⟨i, hi⟩ c).res
        · -- unchanged: continue from the configuration after the pull
          have hs' : SoundFrom (i + 1) (sem O (.pull ⟨i, hi⟩) c).2.1 := by
            intro j hj hm
            have hji : j ≠ ⟨i, hi⟩ := fun e => by
              have := congrArg Fin.val e; simp only at this; omega
            have hm₀ : c.mark j = false := by
              simp only [sem, hpc, ↓reduceIte, Bool.or_eq_false_iff] at hm; exact hm.1
            exact pull_keeps O hF c ⟨i, hi⟩ j hpc hji (hs j (by omega) hm₀) hm
          have := ih (i + 1) _ (by omega) hs'
          simp only [ProbeSys.run, sem, hmk, hpc, hr, ↓reduceIte, List.nil_append] at this ⊢
          exact ⟨this.1, by rw [this.2.1], this.2.2⟩
        · simp [ProbeSys.run, sem, hmk, hpc, hr]
        · simp [ProbeSys.run, sem, hmk, hpc, hr]

/-! ## L-T2.11 -/

/-- L-T2.11. Let the reference pass reach cursor `i` and pull `eᵢ`. Take as the
next demand's evidence `U_next = Prefix(i) ∪ marks` (as mark bits on the
configuration the pull left). Then validating only `U_next`, in read order,
gives the reference's verdict, observable trace and final state.

D8 is the case where the pull throws. The proof does not use the outcome:
whatever `pull(eᵢ)` answered, `Prefix(i) ∪ marks` is a sound continuation. -/
theorem t2_11 (O : Oracle d W) (hF : Faithful O) (c₀ : Cfg d W) {i : Nat} {c : Cfg d W}
    (hreach : Reaches O c₀ i c) (hi : i < d) (hp : c.pending ⟨i, hi⟩ = true) :
    let cf := (sem O (.pull ⟨i, hi⟩) c).2.1
    let cn : Cfg d W := { cf with mark := fun j => decide (i ≤ j.val) || cf.mark j }
    ((sys O).run (evFrom 0) cn).dec = ((sys O).run ref cn).dec ∧
    ((sys O).run (evFrom 0) cn).obs = ((sys O).run ref cn).obs ∧
    ((sys O).run (evFrom 0) cn).fin = ((sys O).run ref cn).fin := by
  intro cf cn
  have hinv := cursor_pull_inv O hF hi (reaches_inv O hF c₀ hreach) hp
  have hs : SoundFrom 0 cn := by
    intro j _ hm
    simp only [cn, Bool.or_eq_false_iff, decide_eq_false_iff_not, Nat.not_le] at hm
    exact hinv j hm.1 hm.2
  exact ev_equiv O hF _ 0 cn rfl hs

end QuantEvidence.R2b
