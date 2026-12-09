import QuantEvidence.R2a.LB

/-!
# R2a: L-T2.2, L-T2.5, L-T2.6

Spec §9.1–§9.2. Semantics and concretizations only; no storage layout is
involved.
-/

namespace QuantEvidence.R2a

variable {d P N : Nat}

/-! ## L-T2.2: the behaviour of validation factors through `Q_∃` -/

theorem list_empty (l : List Empty) : l = [] := by
  cases l with
  | nil => rfl
  | cons e _ => exact nomatch e

/-- What a validation shows: its observable trace and its decision. -/
def behavior (rep : Rep d P N) (σ : Strat (Act d P N) (Ans d) Bool) (x : Cfg d) :
    List Empty × Bool :=
  (((sys rep).run σ x).obs, ((sys rep).run σ x).dec)

/-- L-T2.2 (a). For every correct strategy, configurations with the same
`Q_∃` show the same behaviour. -/
theorem t2_2_factor (rep : Rep d P N) (γ : Cfg d → Prop) (σ : Strat (Act d P N) (Ans d) Bool)
    (hσ : (sys rep).Correct (task rep) γ σ) {x y : Cfg d} (hx : γ x) (hy : γ y)
    (hq : Qex x ↔ Qex y) : behavior rep σ x = behavior rep σ y := by
  have dx := (hσ x hx).2.1
  have dy := (hσ y hy).2.1
  have ex := ref_dec rep x
  have ey := ref_dec rep y
  apply Prod.ext
  · exact (list_empty _).trans (list_empty _).symm
  show ((sys rep).run σ x).dec = ((sys rep).run σ y).dec
  rw [dx, dy]
  show ((sys rep).run ref x).dec = ((sys rep).run ref y).dec
  cases a : ((sys rep).run ref x).dec <;> cases b : ((sys rep).run ref y).dec <;>
    simp_all

/-- L-T2.2 (b). For `d ≥ 2`, the first changed relation is not determined by
`Q_∃`: two configurations both mean `exec`, with different first changes. So
by (a) `Q_first` is a difference no correct validation needs. -/
theorem t2_2_first (n : Nat) :
    ∃ x y : Cfg (n + 2), Qex x ∧ Qex y ∧ Qfirst x ≠ Qfirst y := by
  refine ⟨only 0, only 1, ⟨0, by simp [only]⟩, ⟨1, by simp [only]⟩, ?_⟩
  simp [Qfirst, only, List.finRange_succ]

/-! ## L-T2.5: the precision order -/

theorem clean_le (a : Abs d) : dom.le .clean a := by
  intro _ hx j hj; exact absurd (hx j hj) id

theorem single_le_set {w : Fin d} {S : List (Fin d)} (hw : w ∈ S) :
    dom.le (.single w) (.set S) := by
  intro x hx j hj
  have : j = w := hx j hj
  subst this; exact hw

theorem set_le_interval {S : List (Fin d)} {lo hi : Fin d} (h : ∀ j ∈ S, lo ≤ j ∧ j ≤ hi) :
    dom.le (.set S) (.interval lo hi) := fun _ hx j hj => h j (hx j hj)

theorem interval_le_top (lo hi : Fin d) : dom.le (.interval lo hi) .top :=
  fun _ _ _ _ => trivial

theorem prefix_le_top (lo : Fin d) : dom.le (.prefixFrom lo) .top :=
  fun _ _ _ _ => trivial

/-- `Interval(lo, hi)` is `Set({lo, …, hi})`. -/
def span (lo hi : Fin d) : List (Fin d) :=
  (List.finRange d).filter fun j => decide (lo ≤ j ∧ j ≤ hi)

theorem interval_iff_set (lo hi : Fin d) (x : Cfg d) :
    dom.γ (.interval lo hi) x ↔ dom.γ (.set (span lo hi)) x := by
  constructor
  · intro h j hj; simp [span, Abs.region, List.mem_filter, List.mem_finRange]; exact h j hj
  · intro h j hj
    have := h j hj
    simp [span, Abs.region, List.mem_filter, List.mem_finRange] at this
    exact this

/-- `Set(∅)` is `Clean`. -/
theorem set_nil_iff_clean (x : Cfg d) : dom.γ (.set []) x ↔ dom.γ .clean x := by
  constructor <;> intro h j hj
  · exact absurd (h j hj) (by simp [Abs.region])
  · exact absurd (h j hj) id

/-! ## L-T2.6: marks and revoke -/

/-- A mark through `e`: `x_e` may now be 1, every other coordinate is
unchanged. -/
def mark (x : Cfg d) (e : Fin d) (x' : Cfg d) : Prop := ∀ j, j ≠ e → x' j = x j

/-- Current Quant: a singleton cause or top. -/
def quantMark : Abs d → Fin d → Abs d
  | .clean, e => .single e
  | .single w, e => if w = e then .single w else .top
  | _, _ => .top

/-- `Set`: add the relation. -/
def setMark : Abs d → Fin d → Abs d
  | .clean, e => .set [e]
  | .single w, e => .set [e, w]
  | .set S, e => .set (e :: S)
  | _, _ => .top

def fmin (a b : Fin d) : Fin d := if a ≤ b then a else b
def fmax (a b : Fin d) : Fin d := if a ≤ b then b else a

/-- `Interval`: widen to the relation's position. -/
def intervalMark : Abs d → Fin d → Abs d
  | .clean, e => .interval e e
  | .single w, e => .interval (fmin w e) (fmax w e)
  | .interval lo hi, e => .interval (fmin lo e) (fmax hi e)
  | _, _ => .top

/-- The common shape of the three soundness proofs: the marked relation is in
the new region, and the old region is kept. -/
theorem sound_of (stepA : Abs d → Fin d → Abs d)
    (hnew : ∀ a e, (stepA a e).region e)
    (hold : ∀ a e j, a.region j → (stepA a e).region j) :
    dom.Sound mark stepA := by
  intro a e x x' hx hm j hj
  by_cases h : j = e
  · subst h; exact hnew a j
  · rw [hm j h] at hj; exact hold a e j (hx j hj)

theorem fmin_le_left (a b : Fin d) : fmin a b ≤ a := by
  unfold fmin; split <;> simp_all [Fin.le_def]; omega
theorem fmin_le_right (a b : Fin d) : fmin a b ≤ b := by
  unfold fmin; split <;> simp_all [Fin.le_def]
theorem le_fmax_left (a b : Fin d) : a ≤ fmax a b := by
  unfold fmax; split <;> simp_all [Fin.le_def]
theorem le_fmax_right (a b : Fin d) : b ≤ fmax a b := by
  unfold fmax; split <;> simp_all [Fin.le_def]; omega

theorem t2_6_quant : dom.Sound mark (quantMark (d := d)) := by
  apply sound_of
  · intro a e
    cases a with
    | single w => by_cases h : w = e <;> simp [quantMark, h, Abs.region]
    | _ => simp [quantMark, Abs.region]
  · intro a e j hj
    cases a with
    | single w => by_cases h : w = e <;> simp_all [quantMark, Abs.region]
    | _ => simp_all [quantMark, Abs.region]

theorem t2_6_set : dom.Sound mark (setMark (d := d)) := by
  apply sound_of
  · intro a e; cases a <;> simp [setMark, Abs.region]
  · intro a e j hj; cases a <;> simp_all [setMark, Abs.region]

theorem t2_6_interval : dom.Sound mark (intervalMark (d := d)) := by
  apply sound_of
  · intro a e
    cases a <;> simp only [intervalMark, Abs.region] <;>
      first
      | trivial
      | exact ⟨Fin.le_refl _, Fin.le_refl _⟩
      | exact ⟨fmin_le_right _ _, le_fmax_right _ _⟩
  · intro a e j hj
    cases a with
    | clean => exact hj.elim
    | single w =>
      simp only [intervalMark, Abs.region] at hj ⊢
      subst hj; exact ⟨fmin_le_left _ _, le_fmax_left _ _⟩
    | interval lo hi =>
      simp only [intervalMark, Abs.region] at hj ⊢
      exact ⟨Fin.le_trans (fmin_le_left _ _) hj.1, Fin.le_trans hj.2 (le_fmax_left _ _)⟩
    | _ => trivial

/-- Revoke on unlink. The surviving relations are reindexed by `ι` (any map
from the new positions to the old ones); the new configuration is `x ∘ ι`.
`Set(S)` becomes the surviving members of `S`. -/
def revokeSet {d' : Nat} (ι : Fin d' → Fin d) (S : List (Fin d)) : List (Fin d') :=
  (List.finRange d').filter fun j => decide (ι j ∈ S)

theorem t2_6_revoke {d' : Nat} (ι : Fin d' → Fin d) (S : List (Fin d)) (x : Cfg d)
    (hx : dom.γ (.set S) x) : dom.γ (.set (revokeSet ι S)) (fun j => x (ι j)) := by
  intro j hj
  simp only [Abs.region, revokeSet, List.mem_filter, List.mem_finRange, true_and,
    decide_eq_true_eq]
  exact hx (ι j) hj

/-- Current Quant's revoke (clear the cause, validate from the first relation)
is `⊤`: sound, and less precise. -/
theorem t2_6_revoke_top {d' : Nat} (ι : Fin d' → Fin d) (x : Cfg d) :
    dom.γ (.top : Abs d') (fun j => x (ι j)) := fun _ _ => trivial

end QuantEvidence.R2a
