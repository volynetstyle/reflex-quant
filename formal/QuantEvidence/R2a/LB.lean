import QuantEvidence.R2a.Model

/-!
# L-T2.1: R2a-LB

Spec: §9.3. For every `S`, every correct strategy for `Q_∃` under `Set(S)`
makes at least `|S|` probes in the worst case over `γ(Set(S))`.

The bound is proved for a class of machines, not for one: every probe system on
`Cfg R` whose probes are pure and each reveal at most one change fact
(`OneFact`). The record machine of `M_R2a` is in the class for every
evidence representation, every frontier and every capability record, so the
bound holds for `M_linked`, `M_ranked` and `M_dense` alike, and for any
content of the bounded slots. It does not even need the strategy to be legal
on the machine, or to be built without the frontier: free addressing and a
known order only help a strategy, and the bound still holds.

The adversary answers as on the all-clean configuration. The worst case is
therefore attained there: proving "nothing changed" already costs `|S|`.
-/

namespace QuantEvidence.R2a

variable {R : Type} [DecidableEq R] (F : Frontier R) {d P N : Nat}

/-- A machine class for R2a: pure probes, each of which depends on at most one
change fact. `supp a` names that fact; `none` means the answer depends on no
change fact at all (structure or evidence fields, which are constant over the
configurations consistent with one evidence value). -/
structure OneFact (R : Type) where
  Act : Type
  Ans : Type
  ans : Act → Cfg R → Ans
  supp : Act → Option R
  dep : ∀ a x y, (∀ i, supp a = some i → x i = y i) → ans a x = ans a y

namespace OneFact

variable {F} (M : OneFact R)

/-- The probe system of a `OneFact` machine: every probe is pure. -/
abbrev sys : ProbeSys where
  Cfg := Cfg R
  Act := M.Act
  Ans := M.Ans
  Obs := Empty
  sem a x := (M.ans a x, x, [])

omit [DecidableEq R] in
theorem pure (a : M.Act) : M.sys.Pure a := fun _ => ⟨rfl, rfl⟩

omit [DecidableEq R] in
/-- Two configurations that agree on every fact the run of `σ` on `x` probes
give the same run (decision and probe sequence). -/
theorem run_agree {V : Type} (x y : Cfg R) (σ : Strat M.Act M.Ans V)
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

/-- A duplicate-free list of relations is no longer than the frontier. -/
theorem length_le_len {S : List R} (hS : S.Nodup) (hSF : ∀ j ∈ S, j ∈ F.order) :
    S.length ≤ F.len := length_le_of_cover S F.order hS hSF

/-- The all-clean configuration. -/
def clean : Cfg R := fun _ => false

/-- The configuration in which only relation `j` changed. -/
def only (j : R) : Cfg R := fun i => decide (i = j)

theorem clean_mem (S : List R) : (dom F).γ (Abs.set S) (clean : Cfg R) := by
  intro j _ hj; simp [clean] at hj

theorem only_mem {S : List R} {j : R} (hj : j ∈ S) : (dom F).γ (Abs.set S) (only j) := by
  intro i _ hi
  simp only [only, decide_eq_true_eq] at hi
  subst hi; exact hj

omit [DecidableEq R] in
theorem not_Qex_clean : ¬ Qex F clean := by
  rintro ⟨i, _, hi⟩; simp [clean] at hi

theorem Qex_only {j : R} (hj : j ∈ F.order) : Qex F (only j) := ⟨j, hj, by simp [only]⟩

/-- L-T2.1 (core). A strategy of a `OneFact` machine that decides `Q_∃` on
`γ(Set(S))` makes at least `|S|` probes on the all-clean configuration. -/
theorem lb (M : OneFact R) (S : List R) (hS : S.Nodup) (hSF : ∀ j ∈ S, j ∈ F.order)
    (σ : Strat M.Act M.Ans Bool)
    (hσ : ∀ x, (dom F).γ (Abs.set S) x → ((M.sys.run σ x).dec = true ↔ Qex F x)) :
    S.length ≤ M.sys.cost σ clean := by
  refine Nat.le_of_not_lt fun hlt => ?_
  let acts := (M.sys.run σ clean).acts
  let L := acts.filterMap M.supp
  have hL : L.length < S.length :=
    Nat.lt_of_le_of_lt (List.length_filterMap_le _ _) hlt
  obtain ⟨j, hjS, hjL⟩ := exists_not_mem S L hS hL
  have hag : ∀ a ∈ acts, ∀ i, M.supp a = some i → (clean : Cfg R) i = only j i := by
    intro a ha i hi
    have hij : i ≠ j := by
      rintro rfl; exact hjL (List.mem_filterMap.2 ⟨a, ha, hi⟩)
    simp [clean, only, hij]
  have heq := (M.run_agree clean (only j) σ hag).1
  have h₀ : (M.sys.run σ clean).dec = false := by
    cases hd : (M.sys.run σ clean).dec
    · rfl
    · exact absurd ((hσ clean (clean_mem F S)).1 hd) (not_Qex_clean F)
  have h₁ : (M.sys.run σ (only j)).dec = true :=
    (hσ (only j) (only_mem F hjS)).2 (Qex_only F (hSF j hjS))
  rw [heq, h₀] at h₁
  exact Bool.false_ne_true h₁

/-- L-T2.1 in the form of §3.6: `WC(σ, γ(Set(S))) ≥ |S|`. -/
theorem lb_wc (M : OneFact R) (S : List R) (hS : S.Nodup) (hSF : ∀ j ∈ S, j ∈ F.order)
    (σ : Strat M.Act M.Ans Bool)
    (hσ : ∀ x, (dom F).γ (Abs.set S) x → ((M.sys.run σ x).dec = true ↔ Qex F x)) :
    M.sys.WCAtLeast σ ((dom F).γ (Abs.set S)) S.length :=
  ⟨clean, clean_mem F S, lb F M S hS hSF σ hσ⟩

/-! ## The record machine is in the class -/

/-- The support of a record-machine step: only `probe e` reads a change fact. -/
def supp : Act R P N → Option R
  | .probe e => some e
  | _ => none

/-- `M_R2a`'s record machine, for any frontier and evidence representation,
as a `OneFact` machine. Capabilities only restrict which strategies are
legal. -/
def record (rep : Rep R d P N) : OneFact R where
  Act := Act R P N
  Ans := Ans R d
  ans := ans F rep
  supp := supp
  dep a x y h := by
    cases a <;> simp only [ans]
    case probe i => rw [h i rfl]

theorem record_sys (rep : Rep R d P N) : (record F rep).sys = sys F rep := rfl

/-! ## The reference strategy decides `Q_∃` -/

omit [DecidableEq R] in
theorem walk_none (n : Nat) : (walk n (.ptr none) : Strat (Act R P N) (Ans R d) Bool) = .stop false := by
  cases n <;> rfl

variable {F}

/-- At or after `e` in read order, for a relation at position `r`: position
`r`, or at or after the relation at `r + 1`. -/
theorem le_step {e e' j : R} {r : Nat} (he : F.rankOf e = some r)
    (he' : F.rankOf e' = some (r + 1)) : F.le e j ↔ j = e ∨ F.le e' j := by
  rw [Frontier.le_iff, Frontier.le_iff]
  constructor
  · rintro ⟨i, s, hi, hs, hle⟩
    rw [he] at hi; cases hi
    rcases Nat.lt_or_eq_of_le hle with h | h
    · exact Or.inr ⟨r + 1, s, he', hs, h⟩
    · subst h; exact Or.inl (Frontier.rankOf_inj hs he)
  · rintro (rfl | ⟨i, s, hi, hs, hle⟩)
    · exact ⟨r, r, he, he, Nat.le_refl _⟩
    · rw [he'] at hi; cases hi
      exact ⟨r, s, he, hs, by omega⟩

/-- At or after the last relation is the last relation. -/
theorem le_last {e j : R} {r : Nat} (he : F.rankOf e = some r) (hl : F.len ≤ r + 1) :
    F.le e j ↔ j = e := by
  rw [Frontier.le_iff]
  constructor
  · rintro ⟨i, s, hi, hs, hle⟩
    rw [he] at hi; cases hi
    have := Frontier.rankOf_lt hs
    exact Frontier.rankOf_inj (show F.rankOf j = some r by rw [hs]; congr 1; omega) he
  · rintro rfl; exact ⟨r, r, he, he, Nat.le_refl _⟩

/-- The next step from the relation at `r`: the relation at `r + 1`, or none
past the end. -/
theorem next_cases {e : R} {r : Nat} (he : F.rankOf e = some r) :
    (∃ e', F.next e = some e' ∧ F.rankOf e' = some (r + 1)) ∨
      (F.next e = none ∧ F.len ≤ r + 1) := by
  rw [Frontier.next_eq he]
  cases h : F.order[r + 1]? with
  | none => exact Or.inr ⟨rfl, by rw [List.getElem?_eq_none_iff] at h; exact h⟩
  | some e' => exact Or.inl ⟨e', rfl, Frontier.rankOf_of_get h⟩

theorem walk_dec (rep : Rep R d P N) (x : Cfg R) :
    ∀ n (e : R) (r : Nat), F.rankOf e = some r → F.len - r ≤ n →
      (((sys F rep).run (walk n (.ptr (some e))) x).dec = true ↔ ∃ j, F.le e j ∧ x j = true) := by
  intro n
  induction n with
  | zero =>
    intro e r he hn
    have := Frontier.rankOf_lt he; omega
  | succ n ih =>
    intro e r he hn
    cases hx : x e
    · rcases next_cases he with ⟨e', hn', he'⟩ | ⟨hn', hl⟩
      · have := ih e' (r + 1) he' (by omega)
        simp only [walk, ProbeSys.run, sys, ans, hx, hn'] at this ⊢
        rw [this]
        constructor
        · rintro ⟨j, hj, hxj⟩; exact ⟨j, (le_step he he').2 (Or.inr hj), hxj⟩
        · rintro ⟨j, hj, hxj⟩
          rcases (le_step he he').1 hj with rfl | hj
          · rw [hx] at hxj; exact absurd hxj Bool.false_ne_true
          · exact ⟨j, hj, hxj⟩
      · simp only [walk, ProbeSys.run, sys, ans, hx, hn', walk_none, Bool.false_eq_true,
          false_iff, not_exists, not_and]
        intro j hj hxj
        rw [(le_last he hl).1 hj, hx] at hxj; exact Bool.false_ne_true hxj
    · simp only [walk, ProbeSys.run, sys, ans, hx, true_iff]
      exact ⟨e, Frontier.le_refl (Frontier.mem_iff_rankOf.2 ⟨r, he⟩), hx⟩

theorem le_first {e j : R} (he : F.rankOf e = some 0) : F.le e j ↔ j ∈ F.order := by
  rw [Frontier.le_iff, Frontier.mem_iff_rankOf]
  constructor
  · rintro ⟨_, s, _, hs, _⟩; exact ⟨s, hs⟩
  · rintro ⟨s, hs⟩; exact ⟨0, s, he, hs, Nat.zero_le _⟩

theorem ref_dec (rep : Rep R d P N) (x : Cfg R) (n : Nat) (hn : F.len ≤ n) :
    ((sys F rep).run (ref n) x).dec = true ↔ Qex F x := by
  cases h₀ : F.order[0]? with
  | none =>
    simp only [ref, ProbeSys.run, sys, ans, Frontier.head_eq, h₀, walk_none,
      Bool.false_eq_true, false_iff]
    rintro ⟨j, hj, _⟩
    rw [List.getElem?_eq_none_iff] at h₀
    exact absurd (List.length_pos_of_mem hj) (by omega)
  | some e =>
    have he := Frontier.rankOf_of_get h₀
    have := walk_dec rep x n e 0 he (by omega)
    simp only [ref, ProbeSys.run, sys, ans, Frontier.head_eq, h₀] at this ⊢
    rw [this]
    exact ⟨fun ⟨j, hj, h⟩ => ⟨j, (le_first he).1 hj, h⟩,
      fun ⟨j, hj, h⟩ => ⟨j, (le_first he).2 hj, h⟩⟩

variable (F)

/-- The reference strategy is correct, so `CAtLeast` below is not vacuous. -/
theorem ref_correct (rep : Rep R d P N) (γ : Cfg R → Prop) :
    (sys F rep).Correct (task F rep) γ (ref F.len) :=
  fun _ _ => ⟨rfl, rfl, rfl, trivial⟩

/-- L-T2.1 for `M_R2a`: under any frontier and evidence representation, every
strategy correct for the validation task under `Set(S)` costs at least `|S|`
in the worst case. Legality on a machine is not assumed, so this holds for
every capability record, in particular for `M_linked`, `M_ranked` and
`M_dense`. -/
theorem t2_1 (rep : Rep R d P N) (S : List R) (hS : S.Nodup) (hSF : ∀ j ∈ S, j ∈ F.order) :
    (sys F rep).CAtLeast (task F rep) ((dom F).γ (Abs.set S)) (fun _ => True) S.length := by
  intro σ hσ
  have hd : ∀ x, (dom F).γ (Abs.set S) x →
      (((record F rep).sys.run σ x).dec = true ↔ Qex F x) := by
    intro x hx
    have := (hσ x hx).2.1
    show ((sys F rep).run σ x).dec = true ↔ Qex F x
    rw [this]; exact ref_dec rep x F.len (Nat.le_refl _)
  exact ⟨clean, ⟨clean_mem F S, trivial⟩, lb F (record F rep) S hS hSF σ hd⟩

end QuantEvidence.R2a
