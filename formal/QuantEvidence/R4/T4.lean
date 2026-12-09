import QuantEvidence.R4.T1
import QuantEvidence.Identity

/-!
# R4-T4: rank with provenance (O6)

Spec §10.1. R4-T1 proved that while an execution is open the decisions need
the committed frontier `C` in order and the open reads `T` in order, and at
idle `C` in order and only the set `C ∪ T`. This file asks which **ordered
coordinates** a relation must carry for that, when order is kept the way R2
keeps it: as ranks compared at use (`M_ranked`, §9.4), not as a list.

* `RE` keeps per relation two memberships and two ranks, `rC` (the position
  in the committed frontier) and `rT` (the position in the open execution),
  plus the counter that assigns `rT` at a first read.
* R4-T4 (`t4_nerode`): two histories are indistinguishable by the decisions
  exactly when their rank evidences agree on the phase, on `C`, on every
  comparison of `rC` inside `C`, on `C ∪ T` at idle, and while running on
  `T` and every comparison of `rT` inside `T`. So the second coordinate is
  read only while running: `ok` turns `rT` into `rC`, `fail` drops `rT`, and
  a relation the failed attempt alone read carries no rank at idle.
* `t4_dual`: some running history needs both coordinates on one pair of
  relations in opposite orders. No single rank per relation orders both `C`
  and `T` there, so an evidence with one rank widens to `⊤` (O6) or answers
  one of `ok`, `fail` in the wrong order.

Ranks are compared, never read as numbers: the decisions see only the
comparisons (`RE.Same`).
* `t4_orders`, `t4_residual` (gate G-identity): over opaque relations, the
  running classes are exactly the pairs (committed order, open order), and
  at a fixed committed order any sufficient evidence is injective in the
  open one. No claim is made about where or at what cost a representation
  keeps the second order.
-/

namespace QuantEvidence.R4

variable {S : Type} [DecidableEq S]

/-! ## Order by ranks -/

/-- Strict ranks increase along the list. -/
abbrev Ranked (r : S → Nat) (l : List S) : Prop := l.Pairwise fun a b => r a < r b

omit [DecidableEq S] in
/-- Ranks determine a list from its members. -/
theorem eq_of_ranked {r : S → Nat} :
    ∀ {l l' : List S}, (∀ s, s ∈ l ↔ s ∈ l') → Ranked r l → Ranked r l' → l = l'
  | [], [], _, _, _ => rfl
  | [], b :: _, hm, _, _ => absurd ((hm b).2 (by simp)) (by simp)
  | a :: _, [], hm, _, _ => absurd ((hm a).1 (by simp)) (by simp)
  | a :: t, b :: t', hm, hl, hl' => by
    rw [Ranked, List.pairwise_cons] at hl hl'
    have hab : a = b := by
      apply Classical.byContradiction
      intro hne
      have hb : b ∈ t := by
        have := (hm b).2 (by simp)
        simp only [List.mem_cons] at this
        exact this.resolve_left (fun h => hne h.symm)
      have ha : a ∈ t' := by
        have := (hm a).1 (by simp)
        simp only [List.mem_cons] at this
        exact this.resolve_left hne
      have h₁ := hl.1 b hb
      have h₂ := hl'.1 a ha
      omega
    subst hab
    have ht : ∀ s, s ∈ t ↔ s ∈ t' := fun s => by
      constructor
      · intro hs
        have h₁ : s ∈ a :: t' := (hm s).1 (List.mem_cons_of_mem _ hs)
        have : s ≠ a := fun he => by subst he; have := hl.1 s hs; omega
        simp only [List.mem_cons] at h₁
        exact h₁.resolve_left this
      · intro hs
        have h₁ : s ∈ a :: t := (hm s).2 (List.mem_cons_of_mem _ hs)
        have : s ≠ a := fun he => by subst he; have := hl'.1 s hs; omega
        simp only [List.mem_cons] at h₁
        exact h₁.resolve_left this
    rw [eq_of_ranked ht hl.2 hl'.2]

omit [DecidableEq S] in
/-- Two rankings of one list compare its members alike. -/
theorem cmp_of_ranked {r r' : S → Nat} :
    ∀ {l : List S}, Ranked r l → Ranked r' l → ∀ a ∈ l, ∀ b ∈ l, r a < r b → r' a < r' b
  | [], _, _, a, ha, _, _, _ => absurd ha (by simp)
  | c :: t, hl, hl', a, ha, b, hb, hlt => by
    rw [Ranked, List.pairwise_cons] at hl hl'
    simp only [List.mem_cons] at ha hb
    rcases ha with rfl | ha
    · rcases hb with rfl | hb
      · omega
      · exact hl'.1 b hb
    · rcases hb with rfl | hb
      · have := hl.1 a ha; omega
      · exact cmp_of_ranked hl.2 hl'.2 a ha b hb hlt

/-! ## The rank evidence -/

/-- Change one value of a function. -/
def upd {α : Type} (f : S → α) (s : S) (v : α) : S → α := fun t => if t = s then v else f t

/-- Per relation: membership in `C` and in `T`, and a rank for each order.
`n` is the next rank of the open execution. -/
structure RE (S : Type) where
  phase : Phase
  mC : S → Bool
  mT : S → Bool
  rC : S → Nat
  rT : S → Nat
  n : Nat

/-- The rank evidence follows `E.push` (R4-T1). A first read in the open
execution takes the next `rT`; `ok` makes `rT` the committed rank; `fail`
keeps `rC` and leaves `rT` unread. -/
def RE.push (x : RE S) : Ev S → RE S
  | .start => { x with phase := .running, mT := fun _ => false, n := 0 }
  | .read s =>
    if x.phase = .running ∧ x.mT s = false then
      { x with mT := upd x.mT s true, rT := upd x.rT s x.n, n := x.n + 1 }
    else x
  | .ok =>
    if x.phase = .running then
      { x with phase := .idle, mC := x.mT, rC := x.rT, mT := fun _ => false }
    else x
  | .fail => if x.phase = .running then { x with phase := .idle } else x
  | .unlink s => { x with mC := upd x.mC s false, mT := upd x.mT s false }
  | .dispose => { x with phase := .disposed, mC := fun _ => false, mT := fun _ => false }

def RE.zero : RE S := ⟨.idle, fun _ => false, fun _ => false, fun _ => 0, fun _ => 0, 0⟩

def rev (h : List (Ev S)) : RE S := h.foldl RE.push RE.zero

/-- A rank evidence represents an `E` (R4-T1): same phase and members, `rC`
ranks `C`, and while running `rT` ranks `T` below the counter. At idle
nothing is asked of `rT`. -/
def Rep (x : RE S) (y : E S) : Prop :=
  x.phase = y.phase ∧ (∀ s, x.mC s = true ↔ s ∈ y.C) ∧ (∀ s, x.mT s = true ↔ s ∈ y.T) ∧
  Ranked x.rC y.C ∧
  (x.phase = .running → Ranked x.rT y.T ∧ ∀ s ∈ y.T, x.rT s < x.n)

private theorem mem_filter_ne (l : List S) (s t : S) :
    t ∈ l.filter (fun u => u != s) ↔ t ∈ l ∧ t ≠ s := by
  simp

theorem rep_push {x : RE S} {y : E S} (h : Rep x y) (e : Ev S) : Rep (x.push e) (y.push e) := by
  obtain ⟨hp, hC, hT, hrC, hrT⟩ := h
  cases e with
  | start =>
    refine ⟨rfl, hC, fun s => by simp [RE.push, E.push], hrC,
      fun _ => ⟨List.Pairwise.nil, by simp [E.push]⟩⟩
  | read s =>
    by_cases hr : y.phase = .running
    · have hr' : x.phase = .running := hp ▸ hr
      obtain ⟨hTr, hTn⟩ := hrT hr'
      by_cases hs : s ∈ y.T
      · have hm : x.mT s = true := (hT s).2 hs
        have hx : x.push (.read s) = x := by unfold RE.push; simp [hm]
        have hy : y.push (.read s) = y := by
          unfold E.push; cases y; simp only at hr hs; simp [hr, track, hs]
        rw [hx, hy]; exact ⟨hp, hC, hT, hrC, hrT⟩
      · have hm : x.mT s = false := by
          cases h₁ : x.mT s
          · rfl
          · exact absurd ((hT s).1 h₁) hs
        simp only [RE.push, hr', hm, and_self, ↓reduceIte, E.push, hr, track, hs]
        refine ⟨rfl, hC, fun t => ?_, hrC, fun _ => ⟨?_, fun t ht => ?_⟩⟩
        · by_cases hts : t = s
          · subst hts; simp [upd]
          · simp [upd, hts, hT t]
        · rw [Ranked, List.pairwise_append]
          refine ⟨?_, List.pairwise_singleton _ _, fun a ha b hb => ?_⟩
          · apply hTr.imp_of_mem
            intro a b ha hb hab
            have has : a ≠ s := fun he => hs (he ▸ ha)
            have hbs : b ≠ s := fun he => hs (he ▸ hb)
            simpa [upd, has, hbs] using hab
          · have has : a ≠ s := fun he => hs (he ▸ ha)
            simp only [List.mem_singleton] at hb
            subst hb
            have := hTn a ha
            simp [upd, has, this]
        · simp only [List.mem_append, List.mem_singleton] at ht
          rcases ht with ht | rfl
          · have hts : t ≠ s := fun he => hs (he ▸ ht)
            have := hTn t ht
            simp [upd, hts]; omega
          · simp [upd]
    · have hr' : ¬ x.phase = .running := fun h => hr (hp ▸ h)
      have hx : x.push (.read s) = x := by unfold RE.push; simp [hr']
      have hy : y.push (.read s) = y := by unfold E.push; simp [hr]
      rw [hx, hy]; exact ⟨hp, hC, hT, hrC, hrT⟩
  | ok =>
    by_cases hr : y.phase = .running
    · have hr' : x.phase = .running := hp ▸ hr
      simp only [RE.push, hr', ↓reduceIte, E.push, hr]
      exact ⟨rfl, hT, fun s => by simp, (hrT hr').1, fun h => by cases h⟩
    · have hr' : ¬ x.phase = .running := fun h => hr (hp ▸ h)
      simp only [RE.push, hr', E.push, hr]
      exact ⟨hp, hC, hT, hrC, hrT⟩
  | fail =>
    by_cases hr : y.phase = .running
    · have hr' : x.phase = .running := hp ▸ hr
      simp only [RE.push, hr', ↓reduceIte, E.push, hr]
      exact ⟨rfl, hC, hT, hrC, fun h => by cases h⟩
    · have hr' : ¬ x.phase = .running := fun h => hr (hp ▸ h)
      simp only [RE.push, hr', E.push, hr]
      exact ⟨hp, hC, hT, hrC, hrT⟩
  | unlink s =>
    simp only [RE.push, E.push, track]
    refine ⟨hp, fun t => ?_, fun t => ?_, hrC.sublist List.filter_sublist,
      fun h => ⟨((hrT h).1).sublist List.filter_sublist, fun t ht => ?_⟩⟩
    · by_cases hts : t = s
      · subst hts; simp [upd]
      · simp [upd, hts, hC t]
    · by_cases hts : t = s
      · subst hts; simp [upd]
      · simp [upd, hts, hT t]
    · exact (hrT h).2 t (List.mem_filter.1 ht).1
  | dispose =>
    exact ⟨rfl, fun s => by simp [E.push, RE.push], fun s => by simp [E.push, RE.push],
      List.Pairwise.nil, fun h => by cases h⟩

theorem rep_ev (h : List (Ev S)) : Rep (rev h) (ev h) := by
  have : ∀ (u : List (Ev S)) (x : RE S) (y : E S), Rep x y →
      Rep (u.foldl RE.push x) (u.foldl E.push y) := by
    intro u
    induction u with
    | nil => intro x y h; exact h
    | cons e u ih => intro x y h; exact ih _ _ (rep_push h e)
  exact this h _ _ ⟨rfl, fun s => by simp [RE.zero], fun s => by simp [RE.zero],
    List.Pairwise.nil, fun h => by cases h⟩

/-! ## What the decisions read of the ranks -/

/-- Two rank evidences that agree on everything the decisions read: the
phase, `C`, the comparisons of `rC` inside `C`, the set `C ∪ T` at idle, and
while running `T` and the comparisons of `rT` inside `T`. -/
def RE.Same (x x' : RE S) : Prop :=
  x.phase = x'.phase ∧ x.mC = x'.mC ∧
  (∀ a b, x.mC a = true → x.mC b = true → (x.rC a < x.rC b ↔ x'.rC a < x'.rC b)) ∧
  (x.phase = .idle → ∀ s, (x.mC s || x.mT s) = (x'.mC s || x'.mT s)) ∧
  (x.phase = .running → x.mT = x'.mT ∧
    ∀ a b, x.mT a = true → x.mT b = true → (x.rT a < x.rT b ↔ x'.rT a < x'.rT b))

private theorem bool_eq_of_iff {p q : Bool} (h : p = true ↔ q = true) : p = q := by
  cases p <;> cases q <;> simp_all

omit [DecidableEq S] in
theorem same_iff {x x' : RE S} {y y' : E S} (h : Rep x y) (h' : Rep x' y') :
    x.Same x' ↔ y.Equiv y' := by
  obtain ⟨hp, hC, hT, hrC, hrT⟩ := h
  obtain ⟨hp', hC', hT', hrC', hrT'⟩ := h'
  constructor
  · rintro ⟨sp, sC, src, sid, srun⟩
    have eC : y.C = y'.C := by
      refine eq_of_ranked (r := x'.rC) (fun s => ?_) ?_ hrC'
      · rw [← hC, ← hC', sC]
      · apply hrC.imp_of_mem
        intro a b ha hb hab
        exact (src a b ((hC a).2 ha) ((hC b).2 hb)).1 hab
    refine ⟨hp ▸ hp' ▸ sp, eC, fun hi s => ?_, fun hr => ?_⟩
    · have := sid (hp ▸ hi) s
      rw [← hC s, ← hT s, ← hC' s, ← hT' s]
      cases h₁ : x.mC s <;> cases h₂ : x.mT s <;> cases h₃ : x'.mC s <;> cases h₄ : x'.mT s <;>
        simp_all
    · have hr : x.phase = .running := hp ▸ hr
      have hr' : x'.phase = .running := sp ▸ hr
      obtain ⟨sT, srT⟩ := srun hr
      refine eq_of_ranked (r := x'.rT) (fun s => ?_) ?_ (hrT' hr').1
      · rw [← hT, ← hT', sT]
      · apply (hrT hr).1.imp_of_mem
        intro a b ha hb hab
        exact (srT a b ((hT a).2 ha) ((hT b).2 hb)).1 hab
  · rintro ⟨ep, eC, eid, erun⟩
    have sp : x.phase = x'.phase := by rw [hp, hp', ep]
    have sC : x.mC = x'.mC := funext fun s => bool_eq_of_iff (by rw [hC, hC', eC])
    refine ⟨sp, sC, fun a b ha hb => ?_, fun hi s => ?_, fun hr => ?_⟩
    · have ha' : a ∈ y'.C := eC ▸ (hC a).1 ha
      have hb' : b ∈ y'.C := eC ▸ (hC b).1 hb
      rw [eC] at hrC
      exact ⟨cmp_of_ranked hrC hrC' a ha' b hb', cmp_of_ranked hrC' hrC a ha' b hb'⟩
    · have := eid (hp ▸ hi) s
      apply bool_eq_of_iff
      simp only [Bool.or_eq_true, hC, hT, hC', hT']
      exact this
    · have hr' : x'.phase = .running := sp ▸ hr
      have eT : y.T = y'.T := erun (hp ▸ hr)
      refine ⟨funext fun s => bool_eq_of_iff (by rw [hT, hT', eT]), fun a b ha hb => ?_⟩
      have ha' : a ∈ y'.T := eT ▸ (hT a).1 ha
      have hb' : b ∈ y'.T := eT ▸ (hT b).1 hb
      have h₁ := (hrT hr).1
      rw [eT] at h₁
      have h₂ := (hrT' hr').1
      exact ⟨cmp_of_ranked h₁ h₂ a ha' b hb', cmp_of_ranked h₂ h₁ a ha' b hb'⟩

/-! ## R4-T4 -/

/-- R4-T4. The Nerode classes of the decisions, read through ranks: two
admissible histories are indistinguishable exactly when their rank
evidences agree on what `RE.Same` names. `rT` is read only while running. -/
theorem t4_nerode {h h' : List (Ev S)} (hA : Adm h) (hA' : Adm h') :
    Indist h h' ↔ (rev h).Same (rev h') := by
  rw [t1_nerode hA hA', same_iff (rep_ev h) (rep_ev h')]

omit [DecidableEq S] in
/-- R4-T4, the idle case. At idle the open-execution rank is never read: two
idle rank evidences that differ only in `rT` and the counter are equivalent.
So the second coordinate dies at `ok` (it became `rC`) and at `fail`, and a
relation only the failed attempt read keeps membership and no rank. -/
theorem t4_idle_one_rank (x : RE S) (hi : x.phase = .idle) (rT : S → Nat) (n : Nat) :
    x.Same { x with rT := rT, n := n } := by
  refine ⟨rfl, rfl, fun _ _ _ _ => Iff.rfl, fun _ _ => rfl, fun hr => ?_⟩
  rw [hi] at hr; cases hr

/-! ## Two coordinates while running -/

/-- Admissibility checked event by event. -/
def admB1 : List (Ev S) → List (Ev S) → Bool
  | _, [] => true
  | pre, e :: u => legal pre e && admB1 (pre ++ [e]) u

omit [DecidableEq S] in
theorem adm_of_admB1 {pre : List (Ev S)} (hA : Adm pre) :
    ∀ {u : List (Ev S)}, admB1 pre u = true → Adm (pre ++ u) := by
  intro u
  induction u generalizing pre with
  | nil => intro _; simpa using hA
  | cons e u ih =>
    intro hb
    simp only [admB1, Bool.and_eq_true] at hb
    have := ih (Adm.snoc hA hb.1) hb.2
    simpa using this

/-- `C = [x, y]` committed, then an open execution reads `T = [z, w]`. -/
def two (x y z w : S) : List (Ev S) := [.start, .read x, .read y, .ok, .start, .read z, .read w]

variable {a b : S}

omit [DecidableEq S] in
private theorem two_adm (x y z w : S) : Adm (two x y z w) := by
  simpa using adm_of_admB1 (pre := []) Adm.nil (u := two x y z w)
    (by simp [two, admB1, legal, openAt, disposed, splitLast, Ev.isBoundary, Ev.isDispose])

private theorem two_ev (x y z w : S) (hxy : x ≠ y) (hzw : z ≠ w) :
    ev (two x y z w) = ⟨.running, [x, y], [z, w]⟩ := by
  have hyx : y ≠ x := fun h => hxy h.symm
  have hwz : w ≠ z := fun h => hzw h.symm
  simp [two, ev, E.push, track, hyx, hwz]

/-- R4-T4, dual order. Run `C = [a, b]`, `T = [b, a]`. The history is told
apart from the one with `C` reversed (a `fail` then validates `C` in its own
order) and from the one with `T` reversed (an `ok` commits `T` in its order),
and no single rank per relation orders both `C` and `T`. -/
theorem t4_dual (hab : a ≠ b) :
    ¬ Indist (two a b b a) (two b a b a) ∧ ¬ Indist (two a b b a) (two a b a b) ∧
    valSet (two a b b a ++ [.fail]) = [a, b] ∧ valSet (two a b b a ++ [.ok]) = [b, a] ∧
    ¬ ∃ r : S → Nat, Ranked r (ev (two a b b a)).C ∧ Ranked r (ev (two a b b a)).T := by
  have hba : b ≠ a := fun h => hab h.symm
  have hA := two_adm a b b a
  refine ⟨?_, ?_, ?_, ?_, ?_⟩
  · rw [t1_nerode hA (two_adm b a b a), two_ev _ _ _ _ hab hba, two_ev _ _ _ _ hba hba]
    rintro ⟨-, hC, -⟩
    simp [hab] at hC
  · rw [t1_nerode hA (two_adm a b a b), two_ev _ _ _ _ hab hba, two_ev _ _ _ _ hab hab]
    rintro ⟨-, -, -, hT⟩
    have := hT rfl
    simp [hab] at this
  · have hf := Adm.snoc (e := .fail) hA (by simp [two, legal, openAt, splitLast, Ev.isBoundary])
    have := out_ev hf
    simp only [out, E.out, ev, List.foldl_append] at this
    have h₂ := congrArg (fun o => o.2.2.2) this
    simp only at h₂
    rw [h₂]
    have := two_ev a b b a hab hba
    simp only [ev] at this
    simp [this, E.push]
  · have hf := Adm.snoc (e := .ok) hA (by simp [two, legal, openAt, splitLast, Ev.isBoundary])
    have := out_ev hf
    simp only [out, E.out, ev, List.foldl_append] at this
    have h₂ := congrArg (fun o => o.2.2.2) this
    simp only at h₂
    rw [h₂]
    have := two_ev a b b a hab hba
    simp only [ev] at this
    simp [this, E.push]
  · rintro ⟨r, hC, hT⟩
    rw [two_ev _ _ _ _ hab hba] at hC hT
    simp only [Ranked, List.pairwise_cons, List.mem_singleton, forall_eq] at hC hT
    omega

/-! ## Every pair of orders is information (G-identity)

`t4_dual` is one witness. In general: over the same relations, a running
history is determined by the committed order and the open order, each
alone. Relations are opaque (`S` has equality and nothing else, as in
`Identity.lean`), and the two orders are two frontiers over them. The same
relations `a`, `b` are in `C = [a, b]` and in `T = [b, a]`; nothing about `a`
says where it stands in either.

* `t4_orders`: two running histories that committed `C₁` (resp. `C₂`) and
  have read `T₁` (resp. `T₂`) are indistinguishable iff `C₁ = C₂` and
  `T₁ = T₂`. For `k` relations with every pair of orders reachable, that is
  `(k!)²` running classes.
* `t4_residual`: fix the committed order. Any evidence sufficient for the
  decisions still separates every two open orders over the same relations.
  So a machine that already keeps `C` in its intrusive list must still carry
  an injective image of `T`'s order, `k!` values for `k` relations.

This says the second order is information. It does not say how it is
stored: not that it needs `k` pointers, a second list, a rank field, or
`Ω(d)` steps on `M_linked` (H-ord, not claimed).
-/

/-- A committed execution that read `C`, then an open execution that has read
`T`. -/
def hist (C T : List S) : List (Ev S) := [.start] ++ C.map .read ++ [.ok, .start] ++ T.map .read

omit [DecidableEq S] in
private theorem adm_reads :
    ∀ (l : List S) (h : List (Ev S)), Adm h → openAt h = true →
      Adm (h ++ l.map .read) ∧ openAt (h ++ l.map .read) = true ∧
        disposed (h ++ l.map .read) = disposed h := by
  intro l
  induction l with
  | nil => intro h hA ho; simpa using ⟨hA, ho⟩
  | cons a l ih =>
    intro h hA ho
    have hA' : Adm (h ++ [.read a]) := Adm.snoc hA (by simp [legal, ho])
    have ho' : openAt (h ++ [.read a]) = true := by rw [openAt_snoc]; simpa [Ev.isBoundary] using ho
    obtain ⟨h₁, h₂, h₃⟩ := ih _ hA' ho'
    have e : h ++ (a :: l).map Ev.read = h ++ [.read a] ++ l.map .read := by simp
    rw [e]
    refine ⟨h₁, h₂, ?_⟩
    rw [h₃, disposed_snoc]; simp [Ev.isDispose]

omit [DecidableEq S] in
theorem hist_adm (C T : List S) : Adm (hist C T) := by
  have h₀ : Adm ([] ++ [Ev.start] : List (Ev S)) :=
    Adm.snoc Adm.nil (by simp [legal, disposed, openAt, splitLast])
  simp only [List.nil_append] at h₀
  have o₀ : openAt ([.start] : List (Ev S)) = true := by simp [openAt, splitLast, Ev.isBoundary]
  obtain ⟨a₁, o₁, d₁⟩ := adm_reads C _ h₀ o₀
  have a₂ := Adm.snoc a₁ (e := .ok) (by simpa [legal] using o₁)
  have o₂ : openAt ([Ev.start] ++ C.map .read ++ [.ok]) = false := by
    rw [openAt_snoc]; rfl
  have d₂ : disposed ([Ev.start] ++ C.map .read ++ [.ok]) = false := by
    rw [disposed_snoc, d₁]; simp [disposed, Ev.isDispose]
  have a₃ := Adm.snoc a₂ (e := .start) (by simpa [legal] using And.intro d₂ o₂)
  have o₃ : openAt ([Ev.start] ++ C.map .read ++ [.ok] ++ [.start]) = true := by
    rw [openAt_snoc]; rfl
  obtain ⟨a₄, -, -⟩ := adm_reads T _ a₃ o₃
  have e : hist C T = [Ev.start] ++ C.map .read ++ [.ok] ++ [.start] ++ T.map .read := by
    simp [hist]
  rw [e]; exact a₄

private theorem push_reads (C : List S) :
    ∀ (l acc : List S), l.Nodup → (∀ s ∈ l, s ∉ acc) →
      (l.map Ev.read).foldl E.push ⟨.running, C, acc⟩ = ⟨.running, C, acc ++ l⟩ := by
  intro l
  induction l with
  | nil => intro acc _ _; simp
  | cons a l ih =>
    intro acc hnd hdis
    have ha : a ∉ acc := hdis a (List.mem_cons_self ..)
    have hl := (List.nodup_cons.1 hnd)
    simp only [List.map_cons, List.foldl_cons, E.push, ↓reduceIte, track, ha]
    rw [ih (acc ++ [a]) hl.2]
    · simp
    · intro s hs hs'
      rcases List.mem_append.1 hs' with h | h
      · exact hdis s (List.mem_cons_of_mem _ hs) h
      · simp at h; subst h; exact hl.1 hs

theorem hist_ev {C T : List S} (hC : C.Nodup) (hT : T.Nodup) :
    ev (hist C T) = ⟨.running, C, T⟩ := by
  have h₁ := push_reads [] C [] hC (by simp)
  have h₂ := push_reads C T [] hT (by simp)
  simp only [List.nil_append] at h₁ h₂
  simp only [ev, hist, List.foldl_append, List.foldl_cons, List.foldl_nil, E.push]
  rw [h₁]
  simp only [↓reduceIte]
  exact h₂

/-- R4-T4, all pairs of orders. Over the same opaque relations, a running
history is determined by its committed order and its open order: changing
either one changes the class. -/
theorem t4_orders {C₁ T₁ C₂ T₂ : List S} (hC₁ : C₁.Nodup) (hT₁ : T₁.Nodup)
    (hC₂ : C₂.Nodup) (hT₂ : T₂.Nodup) :
    Indist (hist C₁ T₁) (hist C₂ T₂) ↔ C₁ = C₂ ∧ T₁ = T₂ := by
  rw [t1_nerode (hist_adm C₁ T₁) (hist_adm C₂ T₂), hist_ev hC₁ hT₁, hist_ev hC₂ hT₂]
  constructor
  · rintro ⟨-, hC, -, hT⟩; exact ⟨hC, hT rfl⟩
  · rintro ⟨rfl, rfl⟩; exact ⟨rfl, rfl, fun _ _ => Iff.rfl, fun _ => rfl⟩

omit [DecidableEq S] in
theorem frontier_ext {F G : Frontier S} (h : F.order = G.order) : F = G := by
  cases F; cases G; simp only at h; subst h; rfl

/-- `t4_orders` with the two orders as frontiers: the classes of running
histories are indexed by pairs of frontiers. -/
theorem t4_orders_frontier (C₁ T₁ C₂ T₂ : Frontier S) :
    Indist (hist C₁.order T₁.order) (hist C₂.order T₂.order) ↔ C₁ = C₂ ∧ T₁ = T₂ := by
  rw [t4_orders C₁.nodup T₁.nodup C₂.nodup T₂.nodup]
  exact ⟨fun ⟨h₁, h₂⟩ => ⟨frontier_ext h₁, frontier_ext h₂⟩, fun ⟨h₁, h₂⟩ => ⟨h₁ ▸ rfl, h₂ ▸ rfl⟩⟩

/-- R4-T4, the residual. Let `f` be any evidence sufficient for the decisions:
equal values only on indistinguishable histories. Fix the committed order
`C`. Then `f` separates every two open orders, in particular two orders of
the same relations. Keeping `C` (for example in the intrusive list) leaves an
injective image of `T`'s order to be carried. -/
theorem t4_residual {X : Type} (f : List (Ev S) → X)
    (hf : ∀ h h', Adm h → Adm h' → f h = f h' → Indist h h')
    (C T₁ T₂ : Frontier S) (h : f (hist C.order T₁.order) = f (hist C.order T₂.order)) :
    T₁ = T₂ :=
  ((t4_orders_frontier C T₁ C T₂).1 (hf _ _ (hist_adm _ _) (hist_adm _ _) h)).2

/-- … and symmetrically for the committed order at a fixed open order. -/
theorem t4_residual_C {X : Type} (f : List (Ev S) → X)
    (hf : ∀ h h', Adm h → Adm h' → f h = f h' → Indist h h')
    (C₁ C₂ T : Frontier S) (h : f (hist C₁.order T.order) = f (hist C₂.order T.order)) :
    C₁ = C₂ :=
  ((t4_orders_frontier C₁ T C₂ T).1 (hf _ _ (hist_adm _ _) (hist_adm _ _) h)).1

/-- `t4_dual` is the instance `k = 2`: `[a, b]` and `[b, a]` are two frontiers
over the same two relations. -/
theorem t4_dual_instance (hab : a ≠ b) :
    ¬ Indist (hist [a, b] [b, a]) (hist [a, b] [a, b]) ∧
    ¬ Indist (hist [a, b] [b, a]) (hist [b, a] [b, a]) := by
  have hba : b ≠ a := fun h => hab h.symm
  have n₁ : [a, b].Nodup := by simp [hab]
  have n₂ : [b, a].Nodup := by simp [hba]
  refine ⟨fun h => ?_, fun h => ?_⟩
  · have := ((t4_orders n₁ n₂ n₁ n₁).1 h).2; simp [hab] at this
  · have := ((t4_orders n₁ n₂ n₂ n₂).1 h).1; simp [hab] at this

end QuantEvidence.R4
