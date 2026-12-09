import QuantEvidence.R2a.LB

/-!
# R2a: L-T2.2, L-T2.5, L-T2.6

Spec §9.1–§9.2. Semantics and concretizations only; no storage layout is
involved.

Two things change with opaque identities, and both are explicit here:

* `Interval` and `Prefix` are defined relative to the frontier, and the
  interval mark (`intervalMark`) widens by comparing positions. That
  comparison is the kernel's work on a mark; on a machine without
  `rankAccess = O(1)` it is a scan, a maintenance cost of the evidence, not a
  probe.
* Revoke on unlink renames nothing. A surviving relation keeps its identity,
  so `Set(S)` stays sound as it is, and filtering it to the surviving
  frontier is only cleaning (`t2_6_revoke`). The positional model needed a
  reindexing of the survivors.
-/

namespace QuantEvidence.R2a

variable {R : Type} [DecidableEq R] (F : Frontier R) {d P N : Nat}

/-! ## L-T2.2: the behaviour of validation factors through `Q_∃` -/

theorem list_empty (l : List Empty) : l = [] := by
  cases l with
  | nil => rfl
  | cons e _ => exact nomatch e

/-- What a validation shows: its observable trace and its decision. -/
def behavior (rep : Rep R d P N) (σ : Strat (Act R P N) (Ans R d) Bool) (x : Cfg R) :
    List Empty × Bool :=
  (((sys F rep).run σ x).obs, ((sys F rep).run σ x).dec)

/-- L-T2.2 (a). For every correct strategy, configurations with the same
`Q_∃` show the same behaviour. -/
theorem t2_2_factor (rep : Rep R d P N) (γ : Cfg R → Prop)
    (σ : Strat (Act R P N) (Ans R d) Bool)
    (hσ : (sys F rep).Correct (task F rep) γ σ) {x y : Cfg R} (hx : γ x) (hy : γ y)
    (hq : Qex F x ↔ Qex F y) : behavior F rep σ x = behavior F rep σ y := by
  have dx := (hσ x hx).2.1
  have dy := (hσ y hy).2.1
  have ex := ref_dec (F := F) rep x F.len (Nat.le_refl _)
  have ey := ref_dec (F := F) rep y F.len (Nat.le_refl _)
  apply Prod.ext
  · exact (list_empty _).trans (list_empty _).symm
  show ((sys F rep).run σ x).dec = ((sys F rep).run σ y).dec
  rw [dx, dy]
  show ((sys F rep).run (ref F.len) x).dec = ((sys F rep).run (ref F.len) y).dec
  cases a : ((sys F rep).run (ref F.len) x).dec <;>
    cases b : ((sys F rep).run (ref F.len) y).dec <;> simp_all

/-- L-T2.2 (b). With two relations `a`, `b` first in read order, the first
changed relation is not determined by `Q_∃`: two configurations both mean
`exec`, with different first changes. So by (a) `Q_first` is a difference no
correct validation needs. -/
theorem t2_2_first {a b : R} {l : List R} (h : F.order = a :: b :: l) :
    ∃ x y : Cfg R, Qex F x ∧ Qex F y ∧ Qfirst F x ≠ Qfirst F y := by
  have hab : a ≠ b := by
    have := F.nodup; rw [h] at this
    intro e; subst e; simp at this
  have ha : a ∈ F.order := by rw [h]; simp
  have hb : b ∈ F.order := by rw [h]; simp
  refine ⟨only a, only b, Qex_only F ha, Qex_only F hb, ?_⟩
  simp [Qfirst, h, only, hab]

/-! ## L-T2.5: the precision order -/

theorem clean_le (a : Abs R) : (dom F).le .clean a := by
  intro _ hx j hj hxj; exact absurd (hx j hj hxj) id

theorem single_le_set {w : R} {S : List R} (hw : w ∈ S) :
    (dom F).le (.single w) (.set S) := by
  intro x hx j hj hxj
  have : j = w := hx j hj hxj
  subst this; exact hw

theorem set_le_interval {S : List R} {lo hi : R} (h : ∀ j ∈ S, F.le lo j ∧ F.le j hi) :
    (dom F).le (.set S) (.interval lo hi) := fun _ hx j hj hxj => h j (hx j hj hxj)

theorem interval_le_top (lo hi : R) : (dom F).le (.interval lo hi) .top :=
  fun _ _ _ _ _ => trivial

theorem prefix_le_top (lo : R) : (dom F).le (.prefixFrom lo) .top :=
  fun _ _ _ _ _ => trivial

/-- `Interval(lo, hi)` as a set: the frontier's relations between them. -/
def span (lo hi : R) : List R := F.order.filter fun j => F.leB lo j && F.leB j hi

theorem span_nodup (lo hi : R) : (span F lo hi).Nodup := F.nodup.sublist List.filter_sublist

theorem mem_span {lo hi j : R} : j ∈ span F lo hi ↔ j ∈ F.order ∧ F.le lo j ∧ F.le j hi := by
  simp [span, Frontier.le]

theorem interval_iff_set (lo hi : R) (x : Cfg R) :
    (dom F).γ (.interval lo hi) x ↔ (dom F).γ (.set (span F lo hi)) x := by
  constructor
  · intro h j hj hxj
    have := h j hj hxj
    exact (mem_span F).2 ⟨hj, this⟩
  · intro h j hj hxj
    exact ((mem_span F).1 (h j hj hxj)).2

/-- `Set(∅)` is `Clean`. -/
theorem set_nil_iff_clean (x : Cfg R) : (dom F).γ (.set []) x ↔ (dom F).γ .clean x := by
  constructor <;> intro h j hj hxj
  · exact absurd (h j hj hxj) (by simp [Abs.region])
  · exact absurd (h j hj hxj) id

/-! ## L-T2.6: marks and revoke -/

/-- A mark through a relation `e` of the frontier: `x_e` may now be 1, every
other coordinate is unchanged. -/
def mark (x : Cfg R) (e : R) (x' : Cfg R) : Prop := e ∈ F.order ∧ ∀ j, j ≠ e → x' j = x j

/-- Current Quant: a singleton cause or top. -/
def quantMark : Abs R → R → Abs R
  | .clean, e => .single e
  | .single w, e => if w = e then .single w else .top
  | _, _ => .top

/-- `Set`: add the relation. -/
def setMark : Abs R → R → Abs R
  | .clean, e => .set [e]
  | .single w, e => .set [e, w]
  | .set S, e => .set (e :: S)
  | _, _ => .top

/-- The earlier and the later of two relations in read order. The kernel
compares positions here: a rank read per mark, or a scan without
`rankAccess = O(1)`. Both return `b` when `a` is not on the frontier, so a
cause that names no relation is ignored. -/
def fmin (a b : R) : R := if F.leB a b then a else b
def fmax (a b : R) : R := if F.leB b a then a else b

/-- `Interval`: widen to the relation's position. -/
def intervalMark : Abs R → R → Abs R
  | .clean, e => .interval e e
  | .single w, e => .interval (fmin F w e) (fmax F w e)
  | .interval lo hi, e => .interval (fmin F lo e) (fmax F hi e)
  | _, _ => .top

/-- The common shape of the three soundness proofs: the marked relation is in
the new region, and the old region is kept, for relations of the frontier. -/
theorem sound_of (stepA : Abs R → R → Abs R)
    (hnew : ∀ a e, e ∈ F.order → (stepA a e).region F e)
    (hold : ∀ a e j, e ∈ F.order → j ∈ F.order → a.region F j → (stepA a e).region F j) :
    (dom F).Sound (mark F) stepA := by
  intro a e x x' hx hm j hj hxj
  by_cases h : j = e
  · subst h; exact hnew a j hm.1
  · rw [hm.2 j h] at hxj; exact hold a e j hm.1 hj (hx j hj hxj)

theorem not_le_of {a b : R} (h : F.leB a b = false) : ¬ F.le a b := by
  unfold Frontier.le; rw [h]; simp

theorem fmin_le_left {a b : R} (ha : a ∈ F.order) (hb : b ∈ F.order) : F.le (fmin F a b) a := by
  unfold fmin
  cases h : F.leB a b
  · simp only [Bool.false_eq_true, ↓reduceIte]
    exact (Frontier.le_total ha hb).resolve_left (not_le_of F h)
  · simp only [↓reduceIte]; exact Frontier.le_refl ha
theorem fmin_le_right {a b : R} (hb : b ∈ F.order) : F.le (fmin F a b) b := by
  unfold fmin
  cases h : F.leB a b
  · simp only [Bool.false_eq_true, ↓reduceIte]; exact Frontier.le_refl hb
  · simp only [↓reduceIte]; exact h
theorem le_fmax_left {a b : R} (ha : a ∈ F.order) (hb : b ∈ F.order) : F.le a (fmax F a b) := by
  unfold fmax
  cases h : F.leB b a
  · simp only [Bool.false_eq_true, ↓reduceIte]
    exact (Frontier.le_total ha hb).resolve_right (not_le_of F h)
  · simp only [↓reduceIte]; exact Frontier.le_refl ha
theorem le_fmax_right {a b : R} (hb : b ∈ F.order) : F.le b (fmax F a b) := by
  unfold fmax
  cases h : F.leB b a
  · simp only [Bool.false_eq_true, ↓reduceIte]; exact Frontier.le_refl hb
  · simp only [↓reduceIte]; exact h

theorem t2_6_quant : (dom F).Sound (mark F) (quantMark (R := R)) := by
  apply sound_of
  · intro a e _
    cases a with
    | single w => by_cases h : w = e <;> simp [quantMark, h, Abs.region]
    | _ => simp [quantMark, Abs.region]
  · intro a e j _ _ hj
    cases a with
    | single w => by_cases h : w = e <;> simp_all [quantMark, Abs.region]
    | _ => simp_all [quantMark, Abs.region]

theorem t2_6_set : (dom F).Sound (mark F) (setMark (R := R)) := by
  apply sound_of
  · intro a e _; cases a <;> simp [setMark, Abs.region]
  · intro a e j _ _ hj; cases a <;> simp_all [setMark, Abs.region]

theorem t2_6_interval : (dom F).Sound (mark F) (intervalMark F) := by
  apply sound_of
  · intro a e he
    cases a with
    | clean => exact ⟨Frontier.le_refl he, Frontier.le_refl he⟩
    | single w => exact ⟨fmin_le_right F he, le_fmax_right F he⟩
    | interval lo hi => exact ⟨fmin_le_right F he, le_fmax_right F he⟩
    | _ => trivial
  · intro a e j he hj hr
    cases a with
    | clean => exact hr.elim
    | single w =>
      simp only [intervalMark, Abs.region] at hr ⊢
      subst hr
      exact ⟨fmin_le_left F hj he, le_fmax_left F hj he⟩
    | interval lo hi =>
      simp only [intervalMark, Abs.region] at hr ⊢
      have hlo := Frontier.le_mem_left hr.1
      have hhi := Frontier.le_mem_right hr.2
      exact ⟨Frontier.le_trans (fmin_le_left F hlo he) hr.1,
        Frontier.le_trans hr.2 (le_fmax_left F hhi he)⟩
    | _ => trivial

/-- Revoke on unlink. The surviving relations form a frontier `F'` whose
members are members of `F`, with the same identities and the same change
facts. `Set(S)` restricted to the survivors stays sound; no reindexing. -/
def revokeSet (F' : Frontier R) (S : List R) : List R := S.filter fun j => decide (j ∈ F'.order)

theorem t2_6_revoke (F' : Frontier R) (S : List R) (x : Cfg R)
    (hsub : ∀ j ∈ F'.order, j ∈ F.order)
    (hx : (dom F).γ (.set S) x) : (dom F').γ (.set (revokeSet F' S)) x := by
  intro j hj hxj
  simp only [Abs.region, revokeSet, List.mem_filter, decide_eq_true_eq]
  exact ⟨hx j (hsub j hj) hxj, hj⟩

/-- Current Quant's revoke (clear the cause, validate from the first relation)
is `⊤`: sound, and less precise. -/
theorem t2_6_revoke_top (F' : Frontier R) (x : Cfg R) : (dom F').γ (.top : Abs R) x :=
  fun _ _ _ => trivial

end QuantEvidence.R2a
