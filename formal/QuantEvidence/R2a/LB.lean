import QuantEvidence.R2a.Model

/-!
# L-T2.1: R2a-LB

Spec: §9.3. For every `S`, every correct strategy for `Q_∃` under `Set(S)`
makes at least `|S|` probes in the worst case over `γ(Set(S))`.

The bound is proved for a class of machines, not for one: every probe system on
`Cfg d` whose probes are pure and each reveal at most one change fact
(`OneFact`). The record machine of `M_R2a(d)` is in the class for every
evidence representation and every capability record, so the bound holds for
`M_linked`, `M_ranked` and `M_dense` alike, and for any content of the bounded
slots. It does not even need the
strategy to be legal on the machine: free addressing only helps a strategy,
and the bound still holds.

The adversary answers as on the all-clean configuration. The worst case is
therefore attained there: proving "nothing changed" already costs `|S|`.
-/

namespace QuantEvidence.R2a

variable {d P N : Nat}

/-- A machine class for R2a: pure probes, each of which depends on at most one
change fact. `supp a` names that fact; `none` means the answer depends on no
change fact at all (structure or evidence fields, which are constant over the
configurations consistent with one evidence value). -/
structure OneFact (d : Nat) where
  Act : Type
  Ans : Type
  ans : Act → Cfg d → Ans
  supp : Act → Option (Fin d)
  dep : ∀ a x y, (∀ i, supp a = some i → x i = y i) → ans a x = ans a y

namespace OneFact

variable (M : OneFact d)

/-- The probe system of a `OneFact` machine: every probe is pure. -/
abbrev sys : ProbeSys where
  Cfg := Cfg d
  Act := M.Act
  Ans := M.Ans
  Obs := Empty
  sem a x := (M.ans a x, x, [])

theorem pure (a : M.Act) : M.sys.Pure a := fun _ => ⟨rfl, rfl⟩

/-- Two configurations that agree on every fact the run of `σ` on `x` probes
give the same run (decision and probe sequence). -/
theorem run_agree {V : Type} (x y : Cfg d) (σ : Strat M.Act M.Ans V)
    (h : ∀ a ∈ (M.sys.run σ x).acts, ∀ i, M.supp a = some i → x i = y i) :
    (M.sys.run σ y).dec = (M.sys.run σ x).dec ∧
    (M.sys.run σ y).acts = (M.sys.run σ x).acts := by
  induction σ with
  | stop v => exact ⟨rfl, rfl⟩
  | ask a k ih =>
    have ha : M.ans a y = M.ans a x :=
      (M.dep a x y fun i hi => h a (List.mem_cons_self ..) i hi).symm
    have := ih (M.ans a x) fun b hb => h b (List.mem_cons_of_mem _ hb)
    simp only [ProbeSys.run] at this ⊢
    rw [ha]
    exact ⟨this.1, by rw [this.2]⟩

end OneFact

/-- Pigeonhole, in the form the adversary needs. -/
theorem length_le_of_cover {α : Type} [DecidableEq α] :
    ∀ (S L : List α), S.Nodup → (∀ j ∈ S, j ∈ L) → S.length ≤ L.length := by
  intro S
  induction S with
  | nil => intros; exact Nat.zero_le _
  | cons a S ih =>
    intro L hnd hc
    rw [List.nodup_cons] at hnd
    have ha : a ∈ L := hc a (List.mem_cons_self ..)
    have hsub : ∀ j ∈ S, j ∈ L.erase a := by
      intro j hj
      have hne : j ≠ a := fun e => hnd.1 (e ▸ hj)
      exact (List.mem_erase_of_ne hne).2 (hc j (List.mem_cons_of_mem _ hj))
    have h₁ := ih (L.erase a) hnd.2 hsub
    rw [List.length_erase_of_mem ha] at h₁
    have h₂ := List.length_pos_of_mem ha
    simp only [List.length_cons]
    omega

theorem exists_not_mem {α : Type} [DecidableEq α] (S L : List α) (hS : S.Nodup)
    (hl : L.length < S.length) : ∃ j ∈ S, j ∉ L :=
  Decidable.byContradiction fun hn =>
    Nat.lt_irrefl _ (Nat.lt_of_lt_of_le hl (length_le_of_cover S L hS fun j hj =>
      Decidable.byContradiction fun hj' => hn ⟨j, hj, hj'⟩))

/-- The all-clean configuration. -/
def clean : Cfg d := fun _ => false

/-- The configuration in which only relation `j` changed. -/
def only (j : Fin d) : Cfg d := fun i => decide (i = j)

theorem clean_mem (S : List (Fin d)) : dom.γ (Abs.set S) (clean : Cfg d) := by
  intro j hj; simp [clean] at hj

theorem only_mem {S : List (Fin d)} {j : Fin d} (hj : j ∈ S) : dom.γ (Abs.set S) (only j) := by
  intro i hi
  simp only [only, decide_eq_true_eq] at hi
  subst hi; exact hj

/-- L-T2.1 (core). A strategy of a `OneFact` machine that decides `Q_∃` on
`γ(Set(S))` makes at least `|S|` probes on the all-clean configuration. -/
theorem lb (M : OneFact d) (S : List (Fin d)) (hS : S.Nodup) (σ : Strat M.Act M.Ans Bool)
    (hσ : ∀ x, dom.γ (Abs.set S) x → ((M.sys.run σ x).dec = true ↔ Qex x)) :
    S.length ≤ M.sys.cost σ clean := by
  refine Nat.le_of_not_lt fun hlt => ?_
  let acts := (M.sys.run σ clean).acts
  let L := acts.filterMap M.supp
  have hL : L.length < S.length :=
    Nat.lt_of_le_of_lt (List.length_filterMap_le _ _) hlt
  obtain ⟨j, hjS, hjL⟩ := exists_not_mem S L hS hL
  have hag : ∀ a ∈ acts, ∀ i, M.supp a = some i → (clean : Cfg d) i = only j i := by
    intro a ha i hi
    have hij : i ≠ j := by
      rintro rfl; exact hjL (List.mem_filterMap.2 ⟨a, ha, hi⟩)
    simp [clean, only, hij]
  have heq := (M.run_agree clean (only j) σ hag).1
  have h₀ : (M.sys.run σ clean).dec = false := by
    cases hd : (M.sys.run σ clean).dec
    · rfl
    · obtain ⟨i, hi⟩ := (hσ clean (clean_mem S)).1 hd
      simp [clean] at hi
  have h₁ : (M.sys.run σ (only j)).dec = true :=
    (hσ (only j) (only_mem hjS)).2 ⟨j, by simp [only]⟩
  rw [heq, h₀] at h₁
  exact Bool.false_ne_true h₁

/-- L-T2.1 in the form of §3.6: `WC(σ, γ(Set(S))) ≥ |S|`. -/
theorem lb_wc (M : OneFact d) (S : List (Fin d)) (hS : S.Nodup) (σ : Strat M.Act M.Ans Bool)
    (hσ : ∀ x, dom.γ (Abs.set S) x → ((M.sys.run σ x).dec = true ↔ Qex x)) :
    M.sys.WCAtLeast σ (dom.γ (Abs.set S)) S.length :=
  ⟨clean, clean_mem S, lb M S hS σ hσ⟩

/-! ## The record machine is in the class -/

/-- The support of a record-machine step: only `probe i` reads a change fact. -/
def supp : Act d P N → Option (Fin d)
  | .probe i => some i
  | _ => none

/-- `M_R2a(d)`'s record machine, for any evidence representation, as a
`OneFact` machine. Capabilities only restrict which strategies are legal. -/
def record (rep : Rep d P N) : OneFact d where
  Act := Act d P N
  Ans := Ans d
  ans := ans rep
  supp := supp
  dep a x y h := by
    cases a <;> simp only [ans]
    case probe i => rw [h i rfl]

theorem record_sys (rep : Rep d P N) : (record rep).sys = sys rep := rfl

/-! ## The reference strategy decides `Q_∃` -/

theorem walkFrom_dec (rep : Rep d P N) (x : Cfg d) :
    ∀ n i, d - i = n →
      (((sys rep).run (walkFrom i) x).dec = true ↔ ∃ j : Fin d, i ≤ j.val ∧ x j = true) := by
  intro n
  induction n with
  | zero =>
    intro i hn
    rw [walkFrom]
    simp only [show ¬ i < d by omega, ↓reduceDIte, ProbeSys.run, Bool.false_eq_true, false_iff, not_exists, not_and]
    intro j hj; have := j.isLt; omega
  | succ n ih =>
    intro i hn
    have hi : i < d := by omega
    rw [walkFrom]
    simp only [hi, ↓reduceDIte]
    cases hx : x ⟨i, hi⟩
    · by_cases hs : i + 1 < d
      · have := ih (i + 1) (by omega)
        simp only [ProbeSys.run, sys, ans, hx, hs, ↓reduceIte] at this ⊢
        rw [this]
        constructor
        · rintro ⟨j, hj, hxj⟩; exact ⟨j, by omega, hxj⟩
        · rintro ⟨j, hj, hxj⟩
          refine ⟨j, ?_, hxj⟩
          rcases Nat.lt_or_eq_of_le hj with h | h
          · omega
          · have : j = ⟨i, hi⟩ := Fin.ext h.symm
            rw [this, hx] at hxj; exact absurd hxj Bool.false_ne_true
      · simp only [ProbeSys.run, sys, ans, hx, hs, ↓reduceIte, Bool.false_eq_true, false_iff,
          not_exists, not_and]
        intro j hj hxj
        have : j = ⟨i, hi⟩ := Fin.ext (by show j.val = i; have := j.isLt; omega)
        rw [this, hx] at hxj; exact Bool.false_ne_true hxj
    · simp only [ProbeSys.run, sys, ans, hx, true_iff]
      exact ⟨⟨i, hi⟩, Nat.le_refl _, hx⟩

theorem ref_dec (rep : Rep d P N) (x : Cfg d) :
    ((sys rep).run ref x).dec = true ↔ Qex x := by
  have := walkFrom_dec rep x _ 0 rfl
  simp only [ref, ProbeSys.run, sys] at this ⊢
  rw [this]
  exact ⟨fun ⟨j, _, h⟩ => ⟨j, h⟩, fun ⟨j, h⟩ => ⟨j, Nat.zero_le _, h⟩⟩

/-- The reference strategy is correct, so `CAtLeast` below is not vacuous. -/
theorem ref_correct (rep : Rep d P N) (γ : Cfg d → Prop) : (sys rep).Correct (task rep) γ ref :=
  fun _ _ => ⟨rfl, rfl, rfl, trivial⟩

/-- L-T2.1 for `M_R2a(d)`: under any evidence representation, every strategy
correct for the validation task under `Set(S)` costs at least `|S|` in the
worst case. Legality on a machine is not assumed, so this holds for every
capability record, in particular for `M_linked`, `M_ranked` and `M_dense`. -/
theorem t2_1 (rep : Rep d P N) (S : List (Fin d)) (hS : S.Nodup) :
    (sys rep).CAtLeast (task rep) (dom.γ (Abs.set S)) (fun _ => True) S.length := by
  intro σ hσ
  have hd : ∀ x, dom.γ (Abs.set S) x → (((record rep).sys.run σ x).dec = true ↔ Qex x) := by
    intro x hx
    have := (hσ x hx).2.1
    show ((sys rep).run σ x).dec = true ↔ Qex x
    rw [this]; exact ref_dec rep x
  exact ⟨clean, ⟨clean_mem S, trivial⟩, lb (record rep) S hS σ hd⟩

end QuantEvidence.R2a
