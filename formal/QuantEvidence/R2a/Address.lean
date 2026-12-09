import QuantEvidence.R2a.Semantics

/-!
# R2a: L-T2.3, L-T2.4, L-T2.7

Spec §9.3. Here the representation of the unproved region matters, and with
it legality on a machine. L-T2.1 bounds what must be learned; these theorems
bound what it costs to *find* it.

Every strategy here is defined without the frontier and takes a fuel bound
`n`; its theorems hold for every frontier with at most `n` relations. It
reaches relations through `head`, `next`, pointer slots and evidence links,
and compares identities only for equality.
-/

namespace QuantEvidence.R2a

variable {R : Type} [DecidableEq R] (F : Frontier R) {d P N : Nat}

/-! ## Common definitions -/

/-- The number of change-fact probes in a run. -/
def isProbe : Act R P N → Bool
  | .probe _ => true
  | _ => false

def probes (rep : Rep R d P N) (σ : Strat (Act R P N) (Ans R d) Bool) (x : Cfg R) : Nat :=
  (((sys F rep).run σ x).acts.filter isProbe).length

/-- Correctness for validation reduces to deciding `Q_∃` (every probe is
pure, so `obs`, `K₀` and the evidence left are those of `σ_ref`). -/
theorem correct_of_dec (rep : Rep R d P N) (γ : Cfg R → Prop)
    (σ : Strat (Act R P N) (Ans R d) Bool)
    (h : ∀ x, γ x → (((sys F rep).run σ x).dec = true ↔ Qex F x)) :
    (sys F rep).Correct (task F rep) γ σ := by
  intro x hx
  refine ⟨(list_empty _).trans (list_empty _).symm, ?_, rfl, trivial⟩
  have e₁ := h x hx
  have e₂ := ref_dec (F := F) rep x F.len (Nat.le_refl _)
  show ((sys F rep).run σ x).dec = ((sys F rep).run (ref F.len) x).dec
  cases a : ((sys F rep).run σ x).dec <;> cases b : ((sys F rep).run (ref F.len) x).dec <;>
    simp_all

/-! ## L-T2.3: `Set(S)` as an intrusive list -/

/-- Follow the evidence list: probe each member, stop at the first change,
otherwise take its link. -/
def follow : Nat → Ans R d → Strat (Act R P N) (Ans R d) Bool
  | 0, _ => .stop false
  | n + 1, .ptr (some j) =>
    .ask (.probe j) fun b =>
      match b with
      | .bit true => .stop true
      | _ => .ask (.rptr j) (follow n)
  | _ + 1, _ => .stop false

/-- The L-T2.3 strategy for the list headed in slot `s`, with fuel `n`. -/
def listWalk (n : Nat) (s : Fin P) : Strat (Act R P N) (Ans R d) Bool :=
  .ask (.vptr s) (follow n)

theorem follow_spec (rep : Rep R d P N) (c : Caps) (hc : c.edgeIdentity = true) (x : Cfg R)
    {p : Option R} {l : List R} (hl : ListFrom rep p l) :
    ∀ n held, l.length + 1 ≤ n → (∀ a ∈ p, a ∈ held) →
      (((sys F rep).run (follow n (.ptr p)) x).dec = true ↔ ∃ j ∈ l, x j = true) ∧
      ((sys F rep).run (follow n (.ptr p)) x).acts.length ≤ 2 * l.length ∧
      (((sys F rep).run (follow n (.ptr p)) x).acts.filter isProbe).length ≤ l.length ∧
      LegalRun F c rep x held (follow n (.ptr p)) := by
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

/-- L-T2.3. Under an intrusive evidence list for a set `S` of relations, on
any machine with `edgeIdentity`, and with fuel above the number of
relations: `listWalk` is legal, correct for validation, makes at most `|S|`
change-fact probes, and at most `2|S| + 1` steps in all (the head pointer,
and one link per member probed clean). -/
theorem t2_3 (rep : Rep R d P N) (c : Caps) (hc : c.edgeIdentity = true) (s : Fin P)
    (S : List R) (hS : S.Nodup) (hSF : ∀ j ∈ S, j ∈ F.order) (n : Nat) (hn : F.len < n)
    (hrep : IntrusiveList s S rep) :
    (sys F rep).Correct (task F rep) ((dom F).γ (.set S)) (listWalk n s) ∧
    Legal F c rep ((dom F).γ (.set S)) (listWalk n s) ∧
    (sys F rep).WCAtMost (listWalk n s) ((dom F).γ (.set S)) (2 * S.length + 1) ∧
    ∀ x, (dom F).γ (.set S) x → probes F rep (listWalk n s) x ≤ S.length := by
  obtain ⟨l, hnd, hmem, hl⟩ := hrep
  have hlen : l.length = S.length :=
    Nat.le_antisymm (length_le_of_cover l S hnd fun j hj => (hmem j).1 hj)
      (length_le_of_cover S l hS fun j hj => (hmem j).2 hj)
  have hld : S.length ≤ F.len := length_le_len F hS hSF
  have spec := fun x => follow_spec F rep c hc x hl n ((rep.vptr s).toList)
    (by omega) (fun a ha => by simpa using ha)
  refine ⟨?_, ?_, ?_, ?_⟩
  · apply correct_of_dec
    intro x hx
    simp only [listWalk, ProbeSys.run, ans]
    rw [(spec x).1]
    constructor
    · rintro ⟨j, hj, h⟩; exact ⟨j, hSF j ((hmem j).1 hj), h⟩
    · rintro ⟨j, hj, h⟩; exact ⟨j, (hmem j).2 (hx j hj h), h⟩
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
def touched : Act R P N → Option R
  | .probe e => some e
  | .rbit e => some e
  | _ => none

/-- Two runs that receive the same answer at every step are the same run. -/
theorem run_congr {rep₁ rep₂ : Rep R d P N} {x₁ x₂ : Cfg R}
    (σ : Strat (Act R P N) (Ans R d) Bool)
    (h : ∀ a ∈ ((sys F rep₁).run σ x₁).acts, ans F rep₁ a x₁ = ans F rep₂ a x₂) :
    ((sys F rep₂).run σ x₂).dec = ((sys F rep₁).run σ x₁).dec ∧
    ((sys F rep₂).run σ x₂).acts = ((sys F rep₁).run σ x₁).acts := by
  induction σ with
  | stop v => exact ⟨rfl, rfl⟩
  | ask a k ih =>
    simp only [ProbeSys.run] at h ⊢
    have ha := h a (List.mem_cons_self ..)
    rw [← ha]
    have := ih (ans F rep₁ a x₁) fun b hb => h b (List.mem_cons_of_mem _ hb)
    exact ⟨this.1, by rw [this.2]⟩

/-- L-T2.4. Let the region be represented by membership bits only
(`BitsOnly`). A strategy that decides `Q_∃` for every set of relations and
every configuration consistent with it reads every relation record: on the
empty set and the all-clean configuration, every relation is probed or has
its bit read. So it makes at least `|F|` steps there, although the evidence
is exact and `k = 0`.

Legality is not assumed and `jump` is allowed, so this holds on `M_dense` too:
the information is stored, but finding it costs `|F|`. -/
theorem t2_4 (Rp : List R → Rep R d P N) (hR : BitsOnly Rp)
    (σ : Strat (Act R P N) (Ans R d) Bool)
    (hσ : ∀ S x, (∀ j ∈ S, j ∈ F.order) → (dom F).γ (.set S) x →
      (((sys F (Rp S)).run σ x).dec = true ↔ Qex F x)) :
    (∀ j ∈ F.order, j ∈ ((sys F (Rp [])).run σ clean).acts.filterMap touched) ∧
    F.len ≤ (sys F (Rp [])).cost σ clean := by
  have hall : ∀ j ∈ F.order, j ∈ ((sys F (Rp [])).run σ clean).acts.filterMap touched := by
    intro j hjF
    refine Decidable.byContradiction fun hj => ?_
    have hag : ∀ a ∈ ((sys F (Rp [])).run σ clean).acts,
        ans F (Rp []) a clean = ans F (Rp [j]) a (only j) := by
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
    have heq := (run_congr F σ hag).1
    have h₀ : ((sys F (Rp [])).run σ clean).dec = false := by
      cases hd : ((sys F (Rp [])).run σ clean).dec
      · rfl
      · exact absurd ((hσ [] clean (by simp) (clean_mem F [])).1 hd) (not_Qex_clean F)
    have h₁ : ((sys F (Rp [j])).run σ (only j)).dec = true :=
      (hσ [j] (only j) (by simpa using hjF) (only_mem F (List.mem_singleton_self j))).2
        (Qex_only F hjF)
    rw [heq, h₀] at h₁
    exact Bool.false_ne_true h₁
  refine ⟨hall, ?_⟩
  have h₁ := length_le_of_cover F.order _ F.nodup hall
  exact Nat.le_trans h₁ (List.length_filterMap_le _ _)

/-! ## L-T2.7: `Interval` -/

theorem span_sub (lo hi : R) : ∀ j ∈ span F lo hi, j ∈ F.order :=
  fun _ hj => ((mem_span F).1 hj).1

/-- L-T2.7 (a). `Interval(lo, hi)` costs at least its span: every correct
strategy makes at least `|span lo hi|` probes in the worst case (L-T2.1 with
`S = [lo, hi]`). -/
theorem t2_7_lb (rep : Rep R d P N) (lo hi : R) :
    (sys F rep).CAtLeast (task F rep) ((dom F).γ (.interval lo hi)) (fun _ => True)
      (span F lo hi).length := by
  intro σ hσ
  have hσ' : (sys F rep).Correct (task F rep) ((dom F).γ (.set (span F lo hi))) σ :=
    fun x hx => hσ x ((interval_iff_set F lo hi x).2 hx)
  obtain ⟨x, ⟨hx, _⟩, hc⟩ := t2_1 F rep (span F lo hi) (span_nodup F lo hi) (span_sub F lo hi) σ hσ'
  exact ⟨x, ⟨(interval_iff_set F lo hi x).2 hx, trivial⟩, hc⟩

/-- L-T2.7 (b). No worst-case separation from `⊤` at `k = 2`: with at least
two relations, the first and the last are two distinct causes, their interval
hull is all relations, so its cost is at least `|F|`, as for no evidence at
all. The matching upper bound is `top_theta` below. -/
theorem t2_7_no_separation (rep : Rep R d P N) {lo hi : R} (hlo : F.rankOf lo = some 0)
    (hhi : F.rankOf hi = some (F.len - 1)) (h2 : 2 ≤ F.len) :
    lo ≠ hi ∧
    (sys F rep).CAtLeast (task F rep) ((dom F).γ (.interval lo hi)) (fun _ => True) F.len := by
  refine ⟨fun h => by subst h; rw [hlo] at hhi; have := Option.some.inj hhi; omega, ?_⟩
  have hspan : span F lo hi = F.order := by
    unfold span
    rw [List.filter_eq_self]
    intro j hj
    obtain ⟨s, hs⟩ := Frontier.mem_iff_rankOf.1 hj
    have := Frontier.rankOf_lt hs
    have h₁ : F.le lo j := Frontier.le_iff.2 ⟨0, s, hlo, hs, Nat.zero_le _⟩
    have h₂ : F.le j hi := Frontier.le_iff.2 ⟨s, _, hs, hhi, by omega⟩
    simp only [Frontier.le] at h₁ h₂
    simp [h₁, h₂]
  have := t2_7_lb F rep lo hi
  rwa [hspan] at this

/-- The walk from `lo` to `hi` along the read order. It stops at `hi` by
comparing identities for equality. -/
def ivWalk (hi : R) : Nat → Ans R d → Strat (Act R P N) (Ans R d) Bool
  | 0, _ => .stop false
  | n + 1, .ptr (some i) =>
    .ask (.probe i) fun b =>
      match b with
      | .bit true => .stop true
      | _ => if i = hi then .stop false else .ask (.next i) (ivWalk hi n)
  | _ + 1, _ => .stop false

/-- The L-T2.7 (c) strategy: read `hi`'s pointer, then walk from `lo`. -/
def intervalWalk (n : Nat) (slo shi : Fin P) : Strat (Act R P N) (Ans R d) Bool :=
  .ask (.vptr shi) fun r =>
    match r with
    | .ptr (some hi) => .ask (.vptr slo) (ivWalk hi n)
    | _ => .stop false

variable {F}

theorem ivWalk_spec (rep : Rep R d P N) (c : Caps) (x : Cfg R) (hi : R) (rh : Nat)
    (hrh : F.rankOf hi = some rh) :
    ∀ n (i : R) (ri : Nat) held, F.rankOf i = some ri → ri ≤ rh → rh - ri + 1 ≤ n →
      i ∈ held →
      (((sys F rep).run (ivWalk hi n (.ptr (some i))) x).dec = true ↔
        ∃ j, F.le i j ∧ F.le j hi ∧ x j = true) ∧
      ((sys F rep).run (ivWalk hi n (.ptr (some i))) x).acts.length ≤ 2 * (rh - ri) + 1 ∧
      LegalRun F c rep x held (ivWalk hi n (.ptr (some i))) := by
  intro n
  induction n with
  | zero => intro i ri held _ _ hn; omega
  | succ n ih =>
    intro i ri held hri hle hn hh
    have himem : i ∈ F.order := Frontier.mem_iff_rankOf.2 ⟨ri, hri⟩
    have hhimem : hi ∈ F.order := Frontier.mem_iff_rankOf.2 ⟨rh, hrh⟩
    have hih : F.le i hi := Frontier.le_iff.2 ⟨ri, rh, hri, hrh, hle⟩
    cases hx : x i
    · by_cases he : i = hi
      · subst he
        simp only [ivWalk, ProbeSys.run, ans, hx, LegalRun, ↓reduceIte,
          Bool.false_eq_true, false_iff, not_exists, not_and, List.length_cons,
          List.length_nil]
        refine ⟨?_, by omega, hh, trivial⟩
        intro j h₁ h₂ hxj
        rw [Frontier.le_antisymm h₂ h₁, hx] at hxj; exact Bool.false_ne_true hxj
      · have hlt : ri < rh := by
          rcases Nat.lt_or_eq_of_le hle with h | h
          · exact h
          · subst h; exact absurd (Frontier.rankOf_inj hri hrh) he
        rcases next_cases hri with ⟨i', hn', hi'⟩ | ⟨_, hl⟩
        · have := ih i' (ri + 1) (held ++ [i']) hi' (by omega) (by omega) (by simp)
          simp only [ivWalk, ProbeSys.run, ans, hx, LegalRun, he, ↓reduceIte,
            hn', gainOf, Option.toList_some, List.append_nil, List.length_cons] at this ⊢
          refine ⟨?_, by have := this.2.1; omega, hh, hh, this.2.2⟩
          rw [this.1]
          constructor
          · rintro ⟨j, h₁, h₂, hxj⟩
            exact ⟨j, (le_step hri hi').2 (Or.inr h₁), h₂, hxj⟩
          · rintro ⟨j, h₁, h₂, hxj⟩
            rcases (le_step hri hi').1 h₁ with rfl | h₁
            · rw [hx] at hxj; exact absurd hxj Bool.false_ne_true
            · exact ⟨j, h₁, h₂, hxj⟩
        · have := Frontier.rankOf_lt hrh; omega
    · simp only [ivWalk, ProbeSys.run, ans, hx, LegalRun, true_iff,
        List.length_cons, List.length_nil]
      exact ⟨⟨i, Frontier.le_refl himem, hih, hx⟩, by omega, hh, trivial⟩

variable (F)

/-- L-T2.7 (c). With pointers to `lo` and `hi` (`lo` at or before `hi`), on any
machine with `edgeIdentity`, and with fuel at least the number of relations:
`intervalWalk` is legal, correct, and costs at most `2 · span + 1` steps (two
pointer reads, then probe and step along the read order). The bound is stated
with positions, which the strategy never reads. -/
theorem t2_7_ub (rep : Rep R d P N) (c : Caps) (hc : c.edgeIdentity = true)
    (slo shi : Fin P) (lo hi : R) (rl rh : Nat) (hrl : F.rankOf lo = some rl)
    (hrh : F.rankOf hi = some rh) (hle : rl ≤ rh) (n : Nat) (hn : F.len ≤ n)
    (hrep : IntervalPtrs slo shi lo hi rep) :
    (sys F rep).Correct (task F rep) ((dom F).γ (.interval lo hi)) (intervalWalk n slo shi) ∧
    Legal F c rep ((dom F).γ (.interval lo hi)) (intervalWalk n slo shi) ∧
    (sys F rep).WCAtMost (intervalWalk n slo shi) ((dom F).γ (.interval lo hi))
      (2 * (rh - rl + 1) + 1) := by
  obtain ⟨hlo, hhi⟩ := hrep
  have := Frontier.rankOf_lt hrh
  have spec := fun x => ivWalk_spec rep c x hi rh hrh n lo rl ([] ++ [hi] ++ [lo]) hrl hle
    (by omega) (by simp)
  refine ⟨?_, ?_, ?_⟩
  · apply correct_of_dec
    intro x hx
    simp only [intervalWalk, ProbeSys.run, ans, hhi, hlo]
    rw [(spec x).1]
    constructor
    · rintro ⟨j, _, h₂, h⟩; exact ⟨j, Frontier.le_mem_left h₂, h⟩
    · rintro ⟨j, hj, h⟩; exact ⟨j, (hx j hj h).1, (hx j hj h).2, h⟩
  · intro x _
    simp only [intervalWalk, LegalRun, ans, hhi, hlo, gainOf, Option.toList_some]
    exact ⟨hc, hc, (spec x).2.2⟩
  · intro x _
    simp only [ProbeSys.cost, intervalWalk, ProbeSys.run, ans, hhi, hlo, List.length_cons]
    have := (spec x).2.1; omega

/-! ## `⊤`: the reference walk is a linear upper bound -/

variable {F}

theorem walk_cost_legal (rep : Rep R d P N) (c : Caps) (x : Cfg R) :
    ∀ n (e : R) (r : Nat) (held : List R), F.rankOf e = some r → F.len - r ≤ n → e ∈ held →
      ((sys F rep).run (walk n (.ptr (some e))) x).acts.length ≤ 2 * (F.len - r) ∧
      LegalRun F c rep x held (walk n (.ptr (some e))) := by
  intro n
  induction n with
  | zero => intro e r held he hn _; have := Frontier.rankOf_lt he; omega
  | succ n ih =>
    intro e r held he hn hh
    have := Frontier.rankOf_lt he
    cases hx : x e
    · rcases next_cases he with ⟨e', hn', he'⟩ | ⟨hn', hl⟩
      · have := ih e' (r + 1) (held ++ [e']) he' (by omega) (by simp)
        simp only [walk, ProbeSys.run, sys, ans, hx, LegalRun, gainOf, hn',
          Option.toList_some, List.append_nil, List.length_cons] at this ⊢
        exact ⟨by omega, hh, hh, this.2⟩
      · simp only [walk, ProbeSys.run, sys, ans, hx, LegalRun, gainOf, hn', walk_none,
          Option.toList_none, List.append_nil, List.length_cons, List.length_nil]
        exact ⟨by omega, hh, hh, trivial⟩
    · simp only [walk, ProbeSys.run, sys, ans, hx, LegalRun, List.length_cons, List.length_nil]
      exact ⟨by omega, hh, trivial⟩

/-- `σ_ref` is legal on every machine (it needs no capability: `head`, then
`next` from a held relation) and makes at most `2|F| + 1` steps. The
positional model's bound was `2d`: there the walk knew from the last
position that no `next` was needed. Here it learns the end from `next`'s
answer, one step more. -/
theorem ref_cost_legal (rep : Rep R d P N) (c : Caps) (x : Cfg R) (n : Nat) (hn : F.len ≤ n) :
    (sys F rep).cost (ref n) x ≤ 2 * F.len + 1 ∧ LegalRun F c rep x [] (ref n) := by
  cases h₀ : F.order[0]? with
  | none =>
    simp only [ProbeSys.cost, ref, ProbeSys.run, sys, ans, LegalRun, Frontier.head_eq, h₀,
      walk_none, List.length_cons, List.length_nil]
    exact ⟨by omega, trivial, trivial⟩
  | some e =>
    have he := Frontier.rankOf_of_get h₀
    have := walk_cost_legal rep c x n e 0 [e] he (by omega) (by simp)
    simp only [ProbeSys.cost, ref, ProbeSys.run, sys, ans, LegalRun, gainOf, Frontier.head_eq,
      h₀, Option.toList_some, List.nil_append, List.length_cons] at this ⊢
    exact ⟨by omega, trivial, this.2⟩

variable (F)

/-- Upper bound under any evidence: `σ_ref` is correct for every `γ`, legal on
every machine, and costs at most `2|F| + 1`. No evidence can make validation
dearer than this. -/
theorem any_ub (rep : Rep R d P N) (c : Caps) (a : Abs R) :
    (sys F rep).Correct (task F rep) ((dom F).γ a) (ref F.len) ∧
    Legal F c rep ((dom F).γ a) (ref F.len) ∧
    (sys F rep).WCAtMost (ref F.len) ((dom F).γ a) (2 * F.len + 1) :=
  ⟨ref_correct F rep _, fun x _ => (ref_cost_legal rep c x F.len (Nat.le_refl _)).2,
    fun x _ => (ref_cost_legal rep c x F.len (Nat.le_refl _)).1⟩

/-- `⊤ = Θ(|F|)`: at most `2|F| + 1` (the reference walk), at least `|F|`
(L-T2.1 with `S` all relations). -/
theorem top_theta (rep : Rep R d P N) :
    (sys F rep).CAtMost (task F rep) ((dom F).γ .top) (fun _ => True) (2 * F.len + 1) ∧
    (sys F rep).CAtLeast (task F rep) ((dom F).γ .top) (fun _ => True) F.len := by
  refine ⟨⟨ref F.len, ref_correct F rep _,
    fun x _ => (ref_cost_legal rep M_linked x F.len (Nat.le_refl _)).1⟩, ?_⟩
  intro σ hσ
  have hσ' : (sys F rep).Correct (task F rep) ((dom F).γ (.set F.order)) σ :=
    fun x _ => hσ x fun _ _ _ => trivial
  obtain ⟨x, _, hc⟩ := t2_1 F rep F.order F.nodup (fun _ h => h) σ hσ'
  exact ⟨x, ⟨fun _ _ _ => trivial, trivial⟩, hc⟩

/-- L-T2.7 (b), both sides: with at least two relations, `Interval` over the
first and the last is `Θ(|F|)`, the same as `⊤`. -/
theorem t2_7_interval_eq_top (rep : Rep R d P N) {lo hi : R} (hlo : F.rankOf lo = some 0)
    (hhi : F.rankOf hi = some (F.len - 1)) (h2 : 2 ≤ F.len) :
    (sys F rep).CAtLeast (task F rep) ((dom F).γ (.interval lo hi)) (fun _ => True) F.len ∧
    (sys F rep).CAtMost (task F rep) ((dom F).γ (.interval lo hi)) (fun _ => True)
      (2 * F.len + 1) := by
  refine ⟨(t2_7_no_separation F rep hlo hhi h2).2, ref F.len, ref_correct F rep _, fun x _ => ?_⟩
  exact (ref_cost_legal rep M_linked x F.len (Nat.le_refl _)).1

end QuantEvidence.R2a
