import QuantEvidence.R2a.Semantics

/-!
# R2a: L-T2.3, L-T2.4, L-T2.7

Spec §9.3. Here the representation of the unproved region matters, and with
it legality on a machine. L-T2.1 bounds what must be learned; these theorems
bound what it costs to *find* it.
-/

namespace QuantEvidence.R2a

variable {d P N : Nat}

/-! ## Common definitions -/

/-- The number of change-fact probes in a run. -/
def isProbe : Act d P N → Bool
  | .probe _ => true
  | _ => false

def probes (rep : Rep d P N) (σ : Strat (Act d P N) (Ans d) Bool) (x : Cfg d) : Nat :=
  (((sys rep).run σ x).acts.filter isProbe).length

/-- Correctness for validation reduces to deciding `Q_∃` (every probe is
pure, so `obs`, `K₀` and the evidence left are those of `σ_ref`). -/
theorem correct_of_dec (rep : Rep d P N) (γ : Cfg d → Prop) (σ : Strat (Act d P N) (Ans d) Bool)
    (h : ∀ x, γ x → (((sys rep).run σ x).dec = true ↔ Qex x)) :
    (sys rep).Correct (task rep) γ σ := by
  intro x hx
  refine ⟨(list_empty _).trans (list_empty _).symm, ?_, rfl, trivial⟩
  have e₁ := h x hx
  have e₂ := ref_dec rep x
  show ((sys rep).run σ x).dec = ((sys rep).run ref x).dec
  cases a : ((sys rep).run σ x).dec <;> cases b : ((sys rep).run ref x).dec <;> simp_all

theorem nodup_length_le {l : List (Fin d)} (h : l.Nodup) : l.length ≤ d := by
  have := length_le_of_cover l (List.finRange d) h fun j _ => List.mem_finRange j
  rwa [List.length_finRange] at this

/-! ## L-T2.3: `Set(S)` as an intrusive list -/

/-- Follow the evidence list: probe each member, stop at the first change,
otherwise take its link. The fuel is `d + 1`, known from the structure. -/
def follow : Nat → Ans d → Strat (Act d P N) (Ans d) Bool
  | 0, _ => .stop false
  | n + 1, .ptr (some j) =>
    .ask (.probe j) fun b =>
      match b with
      | .bit true => .stop true
      | _ => .ask (.rptr j) (follow n)
  | _ + 1, _ => .stop false

/-- The L-T2.3 strategy for the list headed in slot `s`. -/
def listWalk (s : Fin P) : Strat (Act d P N) (Ans d) Bool := .ask (.vptr s) (follow (d + 1))

theorem follow_spec (rep : Rep d P N) (c : Caps) (hc : c.edgeIdentity = true) (x : Cfg d)
    {p : Option (Fin d)} {l : List (Fin d)} (hl : ListFrom rep p l) :
    ∀ n held, l.length + 1 ≤ n → (∀ a ∈ p, a ∈ held) →
      (((sys rep).run (follow n (.ptr p)) x).dec = true ↔ ∃ j ∈ l, x j = true) ∧
      ((sys rep).run (follow n (.ptr p)) x).acts.length ≤ 2 * l.length ∧
      (((sys rep).run (follow n (.ptr p)) x).acts.filter isProbe).length ≤ l.length ∧
      LegalRun c rep x held (follow n (.ptr p)) := by
  induction hl with
  | nil =>
    intro n held hn _
    obtain ⟨m, rfl⟩ : ∃ m, n = m + 1 := ⟨n - 1, by simp at hn; omega⟩
    simp [follow, ProbeSys.run, LegalRun]
  | @cons a l hrest ih =>
    intro n held hn hp
    obtain ⟨m, rfl⟩ : ∃ m, n = m + 1 := ⟨n - 1, by simp at hn; omega⟩
    have ha : a ∈ held := hp a rfl
    cases hx : x a
    · have := ih m (held ++ (rep.rptr a).toList) (by simp at hn; omega)
        (fun b hb => List.mem_append_right _ (by simpa using hb))
      simp only [follow, ProbeSys.run, ans, hx, LegalRun, gainOf,
        List.append_nil] at this ⊢
      refine ⟨?_, ?_, ?_, ha, ⟨hc, ha⟩, this.2.2.2⟩
      · rw [this.1]
        constructor
        · rintro ⟨j, hj, hxj⟩; exact ⟨j, List.mem_cons_of_mem _ hj, hxj⟩
        · rintro ⟨j, hj, hxj⟩
          rcases List.mem_cons.1 hj with rfl | hj
          · rw [hx] at hxj; exact absurd hxj Bool.false_ne_true
          · exact ⟨j, hj, hxj⟩
      · simp only [List.length_cons]; omega
      · simp only [List.filter_cons, isProbe, ↓reduceIte, List.length_cons]
        simp only [Bool.false_eq_true, ↓reduceIte]; omega
    · simp only [follow, ProbeSys.run, ans, hx, LegalRun]
      refine ⟨?_, ?_, ?_, ?_⟩
      · first
        | exact ⟨a, List.mem_cons_self .., hx⟩
        | exact ⟨fun _ => ⟨a, List.mem_cons_self .., hx⟩, fun _ => rfl⟩
        | simp only [true_iff]; exact ⟨a, List.mem_cons_self .., hx⟩
      · simp only [List.length_cons, List.length_nil]; omega
      · simp only [List.filter_cons, isProbe, ↓reduceIte, List.filter_nil, List.length_cons,
          List.length_nil]; omega
      · first | exact ha | exact ⟨ha, trivial⟩

/-- L-T2.3. Under an intrusive evidence list for `S`, on any machine with
`edgeIdentity`: `listWalk` is legal, correct for validation, makes at most
`|S|` change-fact probes, and at most `2|S| + 1` steps in all (the head
pointer, and one link per member probed clean). -/
theorem t2_3 (rep : Rep d P N) (c : Caps) (hc : c.edgeIdentity = true) (s : Fin P)
    (S : List (Fin d)) (hS : S.Nodup) (hrep : IntrusiveList s S rep) :
    (sys rep).Correct (task rep) (dom.γ (.set S)) (listWalk s) ∧
    Legal c rep (dom.γ (.set S)) (listWalk s) ∧
    (sys rep).WCAtMost (listWalk s) (dom.γ (.set S)) (2 * S.length + 1) ∧
    ∀ x, dom.γ (.set S) x → probes rep (listWalk s) x ≤ S.length := by
  obtain ⟨l, hnd, hmem, hl⟩ := hrep
  have hlen : l.length = S.length :=
    Nat.le_antisymm (length_le_of_cover l S hnd fun j hj => (hmem j).1 hj)
      (length_le_of_cover S l hS fun j hj => (hmem j).2 hj)
  have hld : l.length ≤ d := nodup_length_le hnd
  have spec := fun x => follow_spec rep c hc x hl (d + 1) ((rep.vptr s).toList)
    (by omega) (fun a ha => by simpa using ha)
  refine ⟨?_, ?_, ?_, ?_⟩
  · apply correct_of_dec
    intro x hx
    simp only [listWalk, ProbeSys.run, ans]
    rw [(spec x).1]
    constructor
    · rintro ⟨j, _, h⟩; exact ⟨j, h⟩
    · rintro ⟨j, h⟩; exact ⟨j, (hmem j).2 (hx j h), h⟩
  · intro x _
    simp only [listWalk, LegalRun, ans, gainOf, List.nil_append]
    exact ⟨hc, (spec x).2.2.2⟩
  · intro x _
    simp only [ProbeSys.cost, listWalk, ProbeSys.run, ans, List.length_cons]
    have := (spec x).2.1; omega
  · intro x _
    simp only [probes, listWalk, ProbeSys.run, ans, List.filter_cons, isProbe,
      Bool.false_eq_true, ↓reduceIte]
    have := (spec x).2.2.1; omega

/-! ## L-T2.4: membership bits only -/

/-- What a step reads that differs between evidence values or configurations:
a change fact or a membership bit, of one relation record. -/
def touched : Act d P N → Option (Fin d)
  | .probe i => some i
  | .rbit i => some i
  | _ => none

/-- Two runs that receive the same answer at every step are the same run. -/
theorem run_congr {rep₁ rep₂ : Rep d P N} {x₁ x₂ : Cfg d} (σ : Strat (Act d P N) (Ans d) Bool)
    (h : ∀ a ∈ ((sys rep₁).run σ x₁).acts, ans rep₁ a x₁ = ans rep₂ a x₂) :
    ((sys rep₂).run σ x₂).dec = ((sys rep₁).run σ x₁).dec ∧
    ((sys rep₂).run σ x₂).acts = ((sys rep₁).run σ x₁).acts := by
  induction σ with
  | stop v => exact ⟨rfl, rfl⟩
  | ask a k ih =>
    simp only [ProbeSys.run] at h ⊢
    have ha := h a (List.mem_cons_self ..)
    rw [← ha]
    have := ih (ans rep₁ a x₁) fun b hb => h b (List.mem_cons_of_mem _ hb)
    exact ⟨this.1, by rw [this.2]⟩

/-- L-T2.4. Let the region be represented by membership bits only
(`BitsOnly`). A strategy that decides `Q_∃` for every set and every
configuration consistent with it reads every relation record: on the empty set
and the all-clean configuration, every `j` is probed or has its bit read. So it
makes at least `d` steps there, although the evidence is exact and `k = 0`.

Legality is not assumed and `jump` is allowed, so this holds on `M_dense` too:
the information is stored, but finding it costs `d`. -/
theorem t2_4 (R : List (Fin d) → Rep d P N) (hR : BitsOnly R)
    (σ : Strat (Act d P N) (Ans d) Bool)
    (hσ : ∀ S x, dom.γ (.set S) x → (((sys (R S)).run σ x).dec = true ↔ Qex x)) :
    (∀ j : Fin d, j ∈ ((sys (R [])).run σ clean).acts.filterMap touched) ∧
    d ≤ (sys (R [])).cost σ clean := by
  have hall : ∀ j : Fin d, j ∈ ((sys (R [])).run σ clean).acts.filterMap touched := by
    intro j
    refine Decidable.byContradiction fun hj => ?_
    have hag : ∀ a ∈ ((sys (R [])).run σ clean).acts,
        ans (R []) a clean = ans (R [j]) a (only j) := by
      intro a ha
      have hne : ∀ i, touched a = some i → i ≠ j := by
        rintro i hi rfl; exact hj (List.mem_filterMap.2 ⟨a, ha, hi⟩)
      obtain ⟨hv, hw, hr⟩ := hR.1 [] [j]
      cases a with
      | probe i =>
        have := hne i rfl
        simp [ans, clean, only, this]
      | rbit i =>
        have := hne i rfl
        simp [ans, hR.2, this]
      | vptr k => simp [ans, hv]
      | vword k => simp [ans, hw]
      | rptr i => simp [ans, hr]
      | _ => rfl
    have heq := (run_congr σ hag).1
    have h₀ : ((sys (R [])).run σ clean).dec = false := by
      cases hd : ((sys (R [])).run σ clean).dec
      · rfl
      · obtain ⟨i, hi⟩ := (hσ [] clean (clean_mem [])).1 hd
        simp [clean] at hi
    have h₁ : ((sys (R [j])).run σ (only j)).dec = true :=
      (hσ [j] (only j) (only_mem (List.mem_singleton_self j))).2 ⟨j, by simp [only]⟩
    rw [heq, h₀] at h₁
    exact Bool.false_ne_true h₁
  refine ⟨hall, ?_⟩
  have h₁ := length_le_of_cover (List.finRange d) _ (List.nodup_finRange d) fun j _ => hall j
  rw [List.length_finRange] at h₁
  exact Nat.le_trans h₁ (List.length_filterMap_le _ _)

/-! ## L-T2.7: `Interval` -/

/-- L-T2.7 (a). `Interval(lo, hi)` costs at least its span: every correct
strategy makes at least `|span lo hi|` probes in the worst case (L-T2.1 with
`S = [lo, hi]`). -/
theorem t2_7_lb (rep : Rep d P N) (lo hi : Fin d) :
    (sys rep).CAtLeast (task rep) (dom.γ (.interval lo hi)) (fun _ => True)
      (span lo hi).length := by
  intro σ hσ
  have hσ' : (sys rep).Correct (task rep) (dom.γ (.set (span lo hi))) σ :=
    fun x hx => hσ x ((interval_iff_set lo hi x).2 hx)
  obtain ⟨x, ⟨hx, _⟩, hc⟩ := t2_1 rep (span lo hi)
    ((List.nodup_finRange d).sublist (List.filter_sublist)) σ hσ'
  exact ⟨x, ⟨(interval_iff_set lo hi x).2 hx, trivial⟩, hc⟩

/-- L-T2.7 (b). No worst-case separation from `⊤` at `k = 2`: for `d ≥ 2`
the first and the last relation are two distinct causes, their interval hull
is all relations, so its cost is at least `d`, as for no evidence at all. The
matching upper bound is `top_ub` below. -/
theorem t2_7_no_separation (rep : Rep d P N) (n : Nat) (hn : 0 < n) (hd : d = n + 1) :
    (⟨0, by omega⟩ : Fin d) ≠ ⟨n, by omega⟩ ∧
    (sys rep).CAtLeast (task rep)
      (dom.γ (.interval ⟨0, by omega⟩ ⟨n, by omega⟩)) (fun _ => True) d := by
  refine ⟨fun h => by simp only [Fin.mk.injEq] at h; omega, ?_⟩
  have hspan : span (d := d) ⟨0, by omega⟩ ⟨n, by omega⟩ = List.finRange d := by
    unfold span
    rw [List.filter_eq_self]
    intro j _
    simp only [Fin.le_def, decide_eq_true_eq]
    have := j.isLt; omega
  have := t2_7_lb rep ⟨0, by omega⟩ ⟨n, by omega⟩
  rwa [hspan, List.length_finRange] at this

/-- The walk from `lo` to `hi` along the read order. -/
def ivWalk (hi : Fin d) : Nat → Ans d → Strat (Act d P N) (Ans d) Bool
  | 0, _ => .stop false
  | n + 1, .ptr (some i) =>
    .ask (.probe i) fun b =>
      match b with
      | .bit true => .stop true
      | _ => if i = hi then .stop false else .ask (.next i) (ivWalk hi n)
  | _ + 1, _ => .stop false

/-- The L-T2.7 (c) strategy: read `hi`'s pointer, then walk from `lo`. -/
def intervalWalk (slo shi : Fin P) : Strat (Act d P N) (Ans d) Bool :=
  .ask (.vptr shi) fun r =>
    match r with
    | .ptr (some hi) => .ask (.vptr slo) (ivWalk hi (d + 1))
    | _ => .stop false

theorem ivWalk_spec (rep : Rep d P N) (c : Caps) (x : Cfg d) (hi : Fin d) :
    ∀ n (i : Fin d) held, i ≤ hi → hi.val - i.val + 1 ≤ n → i ∈ held →
      (((sys rep).run (ivWalk hi n (.ptr (some i))) x).dec = true ↔
        ∃ j : Fin d, i ≤ j ∧ j ≤ hi ∧ x j = true) ∧
      ((sys rep).run (ivWalk hi n (.ptr (some i))) x).acts.length ≤
        2 * (hi.val - i.val) + 1 ∧
      LegalRun c rep x held (ivWalk hi n (.ptr (some i))) := by
  intro n
  induction n with
  | zero => intro i held _ hn; omega
  | succ n ih =>
    intro i held hle hn hh
    rw [Fin.le_def] at hle
    cases hx : x i
    · by_cases he : i = hi
      · subst he
        simp only [ivWalk, ProbeSys.run, ans, hx, LegalRun, ↓reduceIte,
          Bool.false_eq_true, false_iff, not_exists, not_and, List.length_cons,
          List.length_nil]
        refine ⟨?_, by omega, hh, trivial⟩
        intro j h₁ h₂ hxj
        have : j = i := Fin.ext (by rw [Fin.le_def] at h₁ h₂; omega)
        rw [this, hx] at hxj; exact Bool.false_ne_true hxj
      · have hlt : i.val < hi.val := by
          have : i.val ≠ hi.val := fun h => he (Fin.ext h)
          omega
        have hs : i.val + 1 < d := by have := hi.isLt; omega
        let i' : Fin d := ⟨i.val + 1, hs⟩
        have hsucc : succ i = some i' := by simp [succ, hs, i']
        have := ih i' (held ++ [i']) (by simp [Fin.le_def, i']; omega)
          (by simp [i']; omega) (by simp)
        simp only [ivWalk, ProbeSys.run, ans, hx, LegalRun, he, ↓reduceIte,
          hsucc, gainOf, Option.toList_some, List.append_nil, List.length_cons] at this ⊢
        have hv : i'.val = i.val + 1 := rfl
        refine ⟨?_, by have := this.2.1; omega, hh, hh, this.2.2⟩
        rw [this.1]
        constructor
        · rintro ⟨j, h₁, h₂, hxj⟩
          exact ⟨j, by simp [Fin.le_def, i'] at h₁ ⊢; omega, h₂, hxj⟩
        · rintro ⟨j, h₁, h₂, hxj⟩
          refine ⟨j, ?_, h₂, hxj⟩
          simp only [Fin.le_def, i'] at h₁ ⊢
          rcases Nat.lt_or_eq_of_le h₁ with h | h
          · omega
          · have : j = i := Fin.ext h.symm
            rw [this, hx] at hxj; exact absurd hxj Bool.false_ne_true
    · simp only [ivWalk, ProbeSys.run, ans, hx, LegalRun, true_iff,
        List.length_cons, List.length_nil]
      exact ⟨⟨i, Fin.le_refl _, Fin.le_def.2 hle, hx⟩, by omega, hh, trivial⟩

/-- L-T2.7 (c). With pointers to `lo` and `hi`, on any machine with
`edgeIdentity`: `intervalWalk` is legal, correct, and costs at most
`2 · span + 1` steps (two pointer reads, then probe and step along the read
order). -/
theorem t2_7_ub (rep : Rep d P N) (c : Caps) (hc : c.edgeIdentity = true)
    (slo shi : Fin P) (lo hi : Fin d) (hle : lo ≤ hi) (hrep : IntervalPtrs slo shi lo hi rep) :
    (sys rep).Correct (task rep) (dom.γ (.interval lo hi)) (intervalWalk slo shi) ∧
    Legal c rep (dom.γ (.interval lo hi)) (intervalWalk slo shi) ∧
    (sys rep).WCAtMost (intervalWalk slo shi) (dom.γ (.interval lo hi))
      (2 * (hi.val - lo.val + 1) + 1) := by
  obtain ⟨hlo, hhi⟩ := hrep
  have spec := fun x => ivWalk_spec rep c x hi (d + 1) lo ([] ++ [hi] ++ [lo]) hle
    (by have := hi.isLt; omega) (by simp)
  refine ⟨?_, ?_, ?_⟩
  · apply correct_of_dec
    intro x hx
    simp only [intervalWalk, ProbeSys.run, ans, hhi, hlo]
    rw [(spec x).1]
    constructor
    · rintro ⟨j, _, _, h⟩; exact ⟨j, h⟩
    · rintro ⟨j, h⟩; exact ⟨j, (hx j h).1, (hx j h).2, h⟩
  · intro x _
    simp only [intervalWalk, LegalRun, ans, hhi, hlo, gainOf, Option.toList_some]
    exact ⟨hc, hc, (spec x).2.2⟩
  · intro x _
    simp only [ProbeSys.cost, intervalWalk, ProbeSys.run, ans, hhi, hlo, List.length_cons]
    have := (spec x).2.1; omega

/-! ## `⊤`: the reference walk is a linear upper bound -/

theorem walkFrom_cost_legal (rep : Rep d P N) (c : Caps) (x : Cfg d) :
    ∀ n i, d - i = n → ∀ held : List (Fin d), (∀ h : i < d, (⟨i, h⟩ : Fin d) ∈ held) →
      ((sys rep).run (walkFrom i) x).acts.length ≤ 2 * (d - i) - 1 ∧
      LegalRun c rep x held (walkFrom i) := by
  intro n
  induction n with
  | zero =>
    intro i hn held _
    rw [walkFrom]
    simp [show ¬ i < d by omega, ProbeSys.run, LegalRun]
  | succ n ih =>
    intro i hn held hh
    have hi : i < d := by omega
    have hhi := hh hi
    rw [walkFrom]
    simp only [hi, ↓reduceDIte]
    cases hx : x ⟨i, hi⟩
    · by_cases hs : i + 1 < d
      · have hsucc : succ (⟨i, hi⟩ : Fin d) = some ⟨i + 1, hs⟩ := by simp [succ, hs]
        have := ih (i + 1) (by omega) (held ++ [⟨i + 1, hs⟩]) (fun _ => by simp)
        simp only [ProbeSys.run, sys, ans, hx, hs, ↓reduceIte, LegalRun, gainOf, hsucc,
          Option.toList_some, List.append_nil, List.length_cons] at this ⊢
        exact ⟨by omega, hhi, hhi, this.2⟩
      · simp only [ProbeSys.run, sys, ans, hx, hs, ↓reduceIte, LegalRun, List.length_cons,
          List.length_nil]
        exact ⟨by omega, hhi, trivial⟩
    · simp only [ProbeSys.run, sys, ans, hx, LegalRun, List.length_cons, List.length_nil]
      exact ⟨by omega, hhi, trivial⟩

/-- `σ_ref` is legal on every machine (it needs no capability: `head`, then
`next` from a held relation) and makes at most `2d` steps for `d ≥ 1`. -/
theorem ref_cost_legal (rep : Rep d P N) (c : Caps) (hd : 0 < d) (x : Cfg d) :
    (sys rep).cost ref x ≤ 2 * d ∧ LegalRun c rep x [] ref := by
  have hfirst : (first : Option (Fin d)) = some ⟨0, hd⟩ := by simp [first, hd]
  have := walkFrom_cost_legal rep c x d 0 (by omega) [⟨0, hd⟩] (fun _ => by simp)
  simp only [ProbeSys.cost, ref, ProbeSys.run, sys, ans, LegalRun, gainOf, hfirst,
    Option.toList_some, List.nil_append, List.length_cons] at this ⊢
  exact ⟨by omega, trivial, this.2⟩

/-- Upper bound under any evidence: `σ_ref` is correct for every `γ`, legal on
every machine, and costs at most `2d`. No evidence can make validation dearer
than this. -/
theorem any_ub (rep : Rep d P N) (c : Caps) (hd : 0 < d) (a : Abs d) :
    (sys rep).Correct (task rep) (dom.γ a) ref ∧ Legal c rep (dom.γ a) ref ∧
    (sys rep).WCAtMost ref (dom.γ a) (2 * d) :=
  ⟨ref_correct rep _, fun x _ => (ref_cost_legal rep c hd x).2,
    fun x _ => (ref_cost_legal rep c hd x).1⟩

/-- `⊤ = Θ(d)`: at most `2d` (the reference walk), at least `d` (L-T2.1 with
`S` all relations). -/
theorem top_theta (rep : Rep d P N) (hd : 0 < d) :
    (sys rep).CAtMost (task rep) (dom.γ .top) (fun _ => True) (2 * d) ∧
    (sys rep).CAtLeast (task rep) (dom.γ .top) (fun _ => True) d := by
  refine ⟨⟨ref, ref_correct rep _, fun x _ => (ref_cost_legal rep M_linked hd x).1⟩, ?_⟩
  intro σ hσ
  have hσ' : (sys rep).Correct (task rep) (dom.γ (.set (List.finRange d))) σ :=
    fun x _ => hσ x fun _ _ => trivial
  obtain ⟨x, _, hc⟩ := t2_1 rep (List.finRange d) (List.nodup_finRange d) σ hσ'
  rw [List.length_finRange] at hc
  exact ⟨x, ⟨fun _ _ => trivial, trivial⟩, hc⟩

/-- L-T2.7 (b), both sides: for `d ≥ 2`, `Interval` over two distinct causes at
the ends is `Θ(d)`, the same as `⊤`. -/
theorem t2_7_interval_eq_top (rep : Rep d P N) (n : Nat) (hn : 0 < n) (hd : d = n + 1) :
    (sys rep).CAtLeast (task rep)
      (dom.γ (.interval ⟨0, by omega⟩ ⟨n, by omega⟩)) (fun _ => True) d ∧
    (sys rep).CAtMost (task rep)
      (dom.γ (.interval ⟨0, by omega⟩ ⟨n, by omega⟩)) (fun _ => True) (2 * d) := by
  refine ⟨(t2_7_no_separation rep n hn hd).2, ref, ref_correct rep _, fun x _ => ?_⟩
  exact (ref_cost_legal rep M_linked (by omega) x).1

end QuantEvidence.R2a
