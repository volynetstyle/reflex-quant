import QuantEvidence.R4.T1

/-!
# R4-T2: identity is a projection of provenance

Spec §10.1. Identity/liveness is `Live`, the relation set of the one-slot
provenance evidence. Since it is a projection, its transition is always
induced by the provenance transition; the question is where it is
**autonomous**: where the identity view and the phase alone fix the next
identity view.

* `t2_projection`, `t2_no_extra`: the reference relation set is `Live` of
  the evidence, and it is constant on Nerode classes: identity carries no
  information beyond provenance. `t2_strict`: provenance is strictly finer.
* `t2_materialized`: a materialized identity (a separate field, like
  physical edges) kept by `stepI` stays equal to `Live`. `stepI` reads
  provenance at two events only, and then one membership: `start` keeps the
  committed pairs, `ok` keeps the pairs the execution read.
* `t2_autonomous`: at `read`, `fail`, `unlink`, `dispose` the identity view
  moves on its own (`fail` does not move it at all).
* `t2_cross_start`, `t2_cross_ok`: at `start` and `ok` it cannot, on
  reachable histories. These two pruning points are the whole cross-term.
-/

namespace QuantEvidence.R4

variable {S : Type} [DecidableEq S]

/-- The identity view of the provenance evidence. -/
abbrev Live (x : E S) : S → Bool := x.rel

theorem t2_projection {h : List (Ev S)} (hA : Adm h) : rel h = Live (ev h) :=
  funext (rel_ev hA)

/-- Identity is a function of the Nerode class. -/
theorem live_of_equiv {x y : E S} (h : x.Equiv y) : Live x = Live y := by
  obtain ⟨hp, hC, hi, hr⟩ := h
  funext s
  simp only [Live, E.rel]
  rw [← hp]
  cases hq : x.phase
  · rw [hC] at hi ⊢
    have := hi hq s
    simp only [← Bool.decide_or]
    exact decide_eq_decide.mpr this
  · rw [hC, hr hq]
  · rfl

/-- R4-T2 (a). Indistinguishable histories have the same relations:
identity adds no information to provenance. -/
theorem t2_no_extra {h h' : List (Ev S)} (hA : Adm h) (hA' : Adm h') (hI : Indist h h') :
    rel h = rel h' := by
  rw [t2_projection hA, t2_projection hA']
  exact live_of_equiv ((t1_nerode hA hA').1 hI)

omit [DecidableEq S] in
private theorem adm₁ : Adm ([.start] : List (Ev S)) :=
  Adm.snoc (h := []) Adm.nil (by simp [legal, disposed, openAt, splitLast])

omit [DecidableEq S] in
private theorem adm₂ (s : S) : Adm [.start, .read s] :=
  Adm.snoc (h := [.start]) adm₁ (by simp [legal, openAt, splitLast, Ev.isBoundary])

omit [DecidableEq S] in
private theorem adm_ok (s : S) : Adm [.start, .read s, .ok] :=
  Adm.snoc (h := [.start, .read s]) (adm₂ s) (by simp [legal, openAt, splitLast, Ev.isBoundary])

omit [DecidableEq S] in
private theorem adm_fail (s : S) : Adm [.start, .read s, .fail] :=
  Adm.snoc (h := [.start, .read s]) (adm₂ s) (by simp [legal, openAt, splitLast, Ev.isBoundary])

omit [DecidableEq S] in
private theorem adm_ok_start (s : S) : Adm [.start, .read s, .ok, .start] :=
  Adm.snoc (h := [.start, .read s, .ok]) (adm_ok s)
    (by simp [legal, disposed, openAt, splitLast, Ev.isBoundary, Ev.isDispose])

omit [DecidableEq S] in
private theorem adm_fail_start (s : S) : Adm [.start, .read s, .fail, .start] :=
  Adm.snoc (h := [.start, .read s, .fail]) (adm_fail s)
    (by simp [legal, disposed, openAt, splitLast, Ev.isBoundary, Ev.isDispose])

omit [DecidableEq S] in
private theorem adm_ok_start_ok (s : S) : Adm [.start, .read s, .ok, .start, .ok] :=
  Adm.snoc (h := [.start, .read s, .ok, .start]) (adm_ok_start s)
    (by simp [legal, openAt, splitLast, Ev.isBoundary])

/-- R4-T2 (b). Provenance is strictly finer: a committed relation and a
failed-only one have the same identity and different futures. -/
theorem t2_strict (s : S) :
    ∃ h h' : List (Ev S), Adm h ∧ Adm h' ∧ rel h = rel h' ∧ ¬ Indist h h' := by
  refine ⟨[.start, .read s, .ok], [.start, .read s, .fail], adm_ok s, adm_fail s, ?_, ?_⟩
  · rw [t2_projection (adm_ok s), t2_projection (adm_fail s)]
    funext t
    simp [ev, E.push, track, E.rel]
  · rw [t1_nerode (adm_ok s) (adm_fail s)]
    intro hE
    have := hE.2.1
    simp [ev, E.push, track] at this

/-! ## A materialized identity -/

/-- The identity update. It reads provenance at `start` (which pairs are
committed) and at `ok` (which pairs the execution read), and otherwise only
the phase. -/
def stepI (I : S → Bool) (P : E S) : Ev S → S → Bool
  | .start => fun t => decide (t ∈ P.C)
  | .read s => if P.phase = .running then fun t => I t || decide (t = s) else I
  | .ok => if P.phase = .running then fun t => decide (t ∈ P.T) else I
  | .fail => I
  | .unlink s => fun t => I t && decide (t ≠ s)
  | .dispose => fun _ => false

private theorem mem_track_read (l : List S) (s t : S) : t ∈ track l (.read s) ↔ t ∈ l ∨ t = s := by
  simp only [track]
  by_cases h : s ∈ l
  · simp only [h, ↓reduceIte]
    exact ⟨Or.inl, fun h' => h'.elim id (fun e => e ▸ h)⟩
  · simp [h]

/-- R4-T2 (c). A separate identity field kept by `stepI` stays the
projection of provenance: from `I = Live P`, every event gives
`I' = Live P'`. -/
theorem t2_materialized (P : E S) (e : Ev S) : stepI (Live P) P e = Live (P.push e) := by
  funext t
  cases e with
  | start =>
    simp [stepI, Live, E.rel, E.push] <;> exact decide_eq_decide.mpr Iff.rfl
  | read s =>
    unfold stepI E.push
    by_cases hp : P.phase = .running
    · simp only [hp, ↓reduceIte, Live, E.rel]
      rw [Bool.or_assoc, ← Bool.decide_or, ← Bool.decide_or, ← Bool.decide_or]
      exact decide_eq_decide.mpr (by rw [mem_track_read])
    · simp only [hp, ↓reduceIte]
  | ok =>
    unfold stepI E.push
    by_cases hp : P.phase = .running
    · simp [hp, Live, E.rel]
    · simp only [hp, ↓reduceIte]
  | fail =>
    unfold stepI E.push
    by_cases hp : P.phase = .running
    · simp [hp, Live, E.rel]
    · simp only [hp, ↓reduceIte]
  | unlink s =>
    simp only [stepI, Live, E.rel, E.push]
    cases P.phase
    · simp only [track, List.mem_filter, bne_iff_ne]
      by_cases h₁ : t ∈ P.C <;> by_cases h₂ : t ∈ P.T <;> by_cases h₃ : t = s <;> simp [h₁, h₂, h₃]
    · simp only [track, List.mem_filter, bne_iff_ne]
      by_cases h₁ : t ∈ P.C <;> by_cases h₂ : t ∈ P.T <;> by_cases h₃ : t = s <;> simp [h₁, h₂, h₃]
    · simp
  | dispose => simp [stepI, Live, E.rel, E.push]

/-! ## Where the identity view is autonomous -/

/-- The identity view moves on its own at `e`: two evidences with the same
phase and the same identity have the same identity after `e`. -/
def Autonomous (e : Ev S) : Prop :=
  ∀ x y : E S, x.phase = y.phase → Live x = Live y → Live (x.push e) = Live (y.push e)

/-- R4-T2 (d). `read`, `fail`, `unlink` and `dispose` move identity on its
own. `fail` leaves it unchanged: the failed attempt's pairs stay as retry
relations. -/
theorem t2_autonomous (e : Ev S) (he : e ≠ .start ∧ e ≠ .ok) : Autonomous e := by
  intro x y hp hL
  rw [← t2_materialized, ← t2_materialized]
  cases e with
  | start => exact absurd rfl he.1
  | ok => exact absurd rfl he.2
  | read s => simp only [stepI, hp, hL]
  | fail => exact hL
  | unlink s => simp only [stepI, hL]
  | dispose => rfl

theorem t2_fail_keeps (x : E S) : Live (x.push .fail) = Live x := by
  rw [← t2_materialized]; rfl

/-- R4-T2 (e). Re-entry is a cross-term: a committed relation and a
failed-only one have the same identity at idle, and `start` keeps only the
first (S5: the failed attempt is consumed). Both histories are
admissible. -/
theorem t2_cross_start (s : S) :
    ∃ h h' : List (Ev S), Adm (h ++ [.start]) ∧ Adm (h' ++ [.start]) ∧
      phase h = phase h' ∧ rel h = rel h' ∧ rel (h ++ [.start]) ≠ rel (h' ++ [.start]) := by
  refine ⟨[.start, .read s, .ok], [.start, .read s, .fail], adm_ok_start s, adm_fail_start s,
    ?_, ?_, ?_⟩
  · simp [phase, disposed, openAt, splitLast, Ev.isBoundary, Ev.isDispose]
  · rw [t2_projection (adm_ok s), t2_projection (adm_fail s)]
    funext t; simp [ev, E.push, track, E.rel]
  · simp only [List.cons_append, List.nil_append]
    rw [t2_projection (adm_ok_start s), t2_projection (adm_fail_start s)]
    intro he
    have := congrFun he s
    simp [ev, E.push, track, E.rel] at this

/-- R4-T2 (f). Commit is a cross-term: while running, a committed relation
the execution has not read and a relation only the execution read have the
same identity, and `ok` keeps only the second (T1). Both histories are
admissible. -/
theorem t2_cross_ok (s : S) :
    ∃ h h' : List (Ev S), Adm (h ++ [.ok]) ∧ Adm (h' ++ [.ok]) ∧
      phase h = phase h' ∧ rel h = rel h' ∧ rel (h ++ [.ok]) ≠ rel (h' ++ [.ok]) := by
  refine ⟨[.start, .read s, .ok, .start], [.start, .read s], adm_ok_start_ok s, adm_ok s,
    ?_, ?_, ?_⟩
  · simp [phase, disposed, openAt, splitLast, Ev.isBoundary, Ev.isDispose]
  · rw [t2_projection (adm_ok_start s), t2_projection (adm₂ s)]
    funext t; simp [ev, E.push, track, E.rel]
  · simp only [List.cons_append, List.nil_append]
    rw [t2_projection (adm_ok_start_ok s), t2_projection (adm_ok s)]
    intro he
    have := congrFun he s
    simp [ev, E.push, track, E.rel] at this

end QuantEvidence.R4
