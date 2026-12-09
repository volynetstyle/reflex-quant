import QuantEvidence.R4.Model

/-!
# R4-T1: what the failure, wake and prune decisions need

Spec §10.1. The decisions of R4-D1 (with the phase as base) are read off a
three-field evidence `E = (phase, C, T)`: `C` the committed frontier, and
one slot `T` that holds the last failed attempt's reads at idle and the open
execution's reads while running. `start` empties it: the failed attempt is
consumed at re-entry.

* `ev_spec`: on every admissible history the evidence computes the
  reference (`committed`; `lastFailed` at idle; `current` while running).
* `t1_nerode`: two admissible histories have the same decisions after every
  common admissible continuation iff their evidences are `Equiv`:
  - same phase and same `C` (in order);
  - at idle, the same set `C ∪ T`;
  - while running, the same `T` (in order).

  So per relation the decisions need three classes at idle (committed,
  failed-only, none) and four while running (`C ∩ T`, `T ∖ C`, `C ∖ T`,
  none). Every distinction is needed: each is separated at once, or after
  one `ok`.
* `t1_failed_dead`: while running, `lastFailed` does not matter.
* `t1_reread_forgettable`: at idle, whether a committed relation was re-read
  by the failed attempt does not matter.
-/

namespace QuantEvidence.R4

variable {S : Type}

/-! ## Histories, one event at a time -/

theorem splitLast_snoc (p : Ev S → Bool) (h : List (Ev S)) (e : Ev S) :
    splitLast p (h ++ [e]) =
      if p e then some (h, e, []) else
        (splitLast p h).map fun t => (t.1, t.2.1, t.2.2 ++ [e]) := by
  induction h with
  | nil => by_cases he : p e <;> simp [splitLast, he]
  | cons a h ih =>
    simp only [List.cons_append, splitLast, ih]
    by_cases he : p e
    · simp [he]
    · cases hs : splitLast p h with
      | none => by_cases ha : p a <;> simp [he, ha]
      | some t => simp [he]

theorem splitLast_none (p : Ev S → Bool) :
    ∀ h : List (Ev S), splitLast p h = none → ∀ e ∈ h, p e = false := by
  intro h
  induction h with
  | nil => intro _ e he; simp at he
  | cons a h ih =>
    intro hs e he
    simp only [splitLast] at hs
    cases hs' : splitLast p h with
    | some t => rw [hs'] at hs; simp at hs
    | none =>
      rw [hs'] at hs
      rcases List.mem_cons.mp he with rfl | he
      · by_cases ha : p e
        · simp [ha] at hs
        · simpa using ha
      · exact ih hs' e he

theorem splitLast_some (p : Ev S → Bool) :
    ∀ h : List (Ev S), ∀ pre x post, splitLast p h = some (pre, x, post) →
      x ∈ h ∧ p x = true := by
  intro h
  induction h with
  | nil => intro _ _ _ hs; simp [splitLast] at hs
  | cons a h ih =>
    intro pre x post hs
    simp only [splitLast] at hs
    cases hs' : splitLast p h with
    | some t =>
      rw [hs'] at hs
      obtain ⟨pre', x', post'⟩ := t
      simp only [Option.some.injEq, Prod.mk.injEq] at hs
      obtain ⟨_, rfl, _⟩ := hs
      obtain ⟨h₁, h₂⟩ := ih _ _ _ hs'
      exact ⟨List.mem_cons_of_mem _ h₁, h₂⟩
    | none =>
      rw [hs'] at hs
      by_cases ha : p a
      · simp only [ha, ↓reduceIte, Option.some.injEq, Prod.mk.injEq] at hs
        obtain ⟨_, rfl, _⟩ := hs
        exact ⟨List.mem_cons_self, ha⟩
      · simp [ha] at hs

theorem disposed_snoc (h : List (Ev S)) (e : Ev S) :
    disposed (h ++ [e]) = (disposed h || e.isDispose) := by
  simp [disposed, List.any_append]

theorem openAt_snoc (h : List (Ev S)) (e : Ev S) :
    openAt (h ++ [e]) = if e.isBoundary then e.isStart else openAt h := by
  unfold openAt
  rw [splitLast_snoc]
  cases e <;> simp only [Ev.isBoundary, Ev.isStart, ↓reduceIte, Bool.false_eq_true] <;>
    cases splitLast Ev.isBoundary h with
    | none => rfl
    | some t => obtain ⟨pre, x, post⟩ := t; cases x <;> rfl

/-- What an event does to the trailing unlinks of a segment. -/
private theorem unlinks_snoc (post : List (Ev S)) (e : Ev S) :
    (post ++ [e]).filter Ev.isUnlink =
      post.filter Ev.isUnlink ++ (if e.isUnlink then [e] else []) := by
  rw [List.filter_append]; cases e <;> simp [Ev.isUnlink]

variable [DecidableEq S]

theorem tracked_snoc (l : List (Ev S)) (e : Ev S) : tracked (l ++ [e]) = track (tracked l) e := by
  simp [tracked, List.foldl_append]

/-- `track` of a non-unlink, non-read event changes nothing. -/
private def keepsU (e : Ev S) : List S → List S := fun acc => if e.isUnlink then track acc e else acc

private theorem tracked_unlinks (A post : List (Ev S)) (e : Ev S) :
    tracked (A ++ (post ++ [e]).filter Ev.isUnlink) = keepsU e (tracked (A ++ post.filter Ev.isUnlink)) := by
  rw [unlinks_snoc, keepsU]
  split
  · simp only [← List.append_assoc, tracked_snoc]
  · simp

theorem committed_snoc (h : List (Ev S)) (e : Ev S) (h₁ : e.isOk = false)
    (h₂ : e.isDispose = false) : committed (h ++ [e]) = keepsU e (committed h) := by
  unfold committed
  rw [disposed_snoc, h₂, Bool.or_false]
  by_cases hd : disposed h = true
  · simp only [hd, ↓reduceIte, keepsU]; cases e <;> simp [track, Ev.isUnlink]
  · simp only [hd, Bool.false_eq_true, ↓reduceIte]
    rw [splitLast_snoc, h₁]
    cases splitLast Ev.isOk h with
    | none => simp only [Bool.false_eq_true, ↓reduceIte, Option.map_none, keepsU]; cases e <;> simp [track, Ev.isUnlink]
    | some t =>
      obtain ⟨pre, x, post⟩ := t
      simp only [Bool.false_eq_true, ↓reduceIte, Option.map_some]
      exact tracked_unlinks _ _ _

theorem lastFailed_snoc (h : List (Ev S)) (e : Ev S) (h₁ : e.isEnd = false)
    (h₂ : e.isDispose = false) : lastFailed (h ++ [e]) = keepsU e (lastFailed h) := by
  unfold lastFailed
  rw [disposed_snoc, h₂, Bool.or_false]
  by_cases hd : disposed h = true
  · simp only [hd, ↓reduceIte, keepsU]; cases e <;> simp [track, Ev.isUnlink]
  · simp only [hd, Bool.false_eq_true, ↓reduceIte]
    rw [splitLast_snoc, h₁]
    cases splitLast Ev.isEnd h with
    | none => simp only [Bool.false_eq_true, ↓reduceIte, Option.map_none, keepsU]; cases e <;> simp [track, Ev.isUnlink]
    | some t =>
      obtain ⟨pre, x, post⟩ := t
      simp only [Bool.false_eq_true, ↓reduceIte, Option.map_some]
      cases x
      case fail => exact tracked_unlinks _ _ _
      all_goals simp only [keepsU]; cases e <;> simp [track, Ev.isUnlink]

omit [DecidableEq S] in
/-- An open execution has a `start`. -/
theorem start_of_open (h : List (Ev S)) (ho : openAt h = true) :
    ∃ pre post, splitLast Ev.isStart h = some (pre, .start, post) := by
  cases hs : splitLast Ev.isStart h with
  | some t =>
    obtain ⟨pre, x, post⟩ := t
    have := (splitLast_some _ _ _ _ _ hs).2
    cases x <;> simp [Ev.isStart] at this
    exact ⟨pre, post, rfl⟩
  | none =>
    exfalso
    unfold openAt at ho
    cases hb : splitLast Ev.isBoundary h with
    | none => rw [hb] at ho; simp at ho
    | some t =>
      obtain ⟨pre, x, post⟩ := t
      rw [hb] at ho
      cases x <;> simp at ho
      have := splitLast_none _ h hs .start (splitLast_some _ _ _ _ _ hb).1
      simp [Ev.isStart] at this

/-- While an execution is open, `current` is what the execution has read. -/
theorem current_open (h : List (Ev S)) (hd : disposed h = false) (ho : openAt h = true) :
    tracked (attemptOf h) = current h := by
  obtain ⟨pre, post, hs⟩ := start_of_open h ho
  simp [current, attemptOf, hd, ho, hs]

theorem current_closed (h : List (Ev S)) (hc : disposed h = true ∨ openAt h = false) :
    current h = [] := by
  unfold current
  rcases hc with hc | hc <;> simp [hc]

theorem current_snoc (h : List (Ev S)) (e : Ev S) (hd : disposed h = false) (ho : openAt h = true)
    (h₁ : e.isBoundary = false) (h₂ : e.isDispose = false) :
    current (h ++ [e]) = track (current h) e := by
  have hd' : disposed (h ++ [e]) = false := by rw [disposed_snoc, hd, h₂]; rfl
  have ho' : openAt (h ++ [e]) = true := by rw [openAt_snoc, h₁]; simpa using ho
  have hs' : Ev.isStart e = false := by cases e <;> simp_all [Ev.isBoundary, Ev.isStart]
  obtain ⟨pre, post, hs⟩ := start_of_open h ho
  simp only [current, hd', ho', hd, ho, Bool.not_true, Bool.or_false, Bool.false_eq_true,
    ↓reduceIte, splitLast_snoc, hs', hs, Option.map_some, tracked_snoc]

/-! ## The evidence -/

/-- The evidence: phase, committed frontier, and one slot for the failed
attempt (at idle) or the open execution (while running). -/
structure E (S : Type) where
  phase : Phase
  C : List S
  T : List S

def E.push (x : E S) : Ev S → E S
  | .start => ⟨.running, x.C, []⟩
  | .read s => if x.phase = .running then ⟨x.phase, x.C, track x.T (.read s)⟩ else x
  | .ok => if x.phase = .running then ⟨.idle, x.T, []⟩ else x
  | .fail => if x.phase = .running then ⟨.idle, x.C, x.T⟩ else x
  | .unlink s => ⟨x.phase, track x.C (.unlink s), track x.T (.unlink s)⟩
  | .dispose => ⟨.disposed, [], []⟩

def ev (h : List (Ev S)) : E S := h.foldl E.push ⟨.idle, [], []⟩

/-- The reference, as an evidence value. -/
def refE (h : List (Ev S)) : E S :=
  ⟨phase h, committed h,
   match phase h with
   | .idle => lastFailed h
   | .running => current h
   | .disposed => []⟩

private theorem refE_disposed (h : List (Ev S)) (hd : disposed h = true) :
    refE h = ⟨.disposed, [], []⟩ := by
  simp [refE, phase, committed, hd]

omit [DecidableEq S] in
private theorem phase_of (h : List (Ev S)) (hd : disposed h = false) :
    phase h = if openAt h then .running else .idle := by
  simp [phase, hd]

theorem push_ref (h : List (Ev S)) (e : Ev S) (hl : legal h e = true) :
    (refE h).push e = refE (h ++ [e]) := by
  cases e with
  | dispose =>
    rw [refE_disposed (h ++ [(Ev.dispose : Ev S)]) (by simp [disposed_snoc, Ev.isDispose])]; rfl
  | start =>
    simp only [legal, Bool.and_eq_true, Bool.not_eq_eq_eq_not, Bool.not_true] at hl
    obtain ⟨hd, ho⟩ := hl
    have hd' : disposed (h ++ [.start]) = false := by rw [disposed_snoc, hd]; rfl
    have ho' : openAt (h ++ [.start]) = true := by rw [openAt_snoc]; rfl
    have hc : current (h ++ [.start]) = [] := by
      simp [current, hd', ho', splitLast_snoc, Ev.isStart, tracked]
    simp only [refE, E.push, phase_of _ hd', ho', phase_of _ hd, ho, ↓reduceIte,
      Bool.false_eq_true, hc, committed_snoc h .start rfl rfl, keepsU, Ev.isUnlink]
  | read s =>
    simp only [legal] at hl
    by_cases hd : disposed h = true
    · rw [refE_disposed h hd, refE_disposed (h ++ [(Ev.read s : Ev S)]) (by simp [disposed_snoc, hd])]; rfl
    · simp only [Bool.not_eq_true] at hd
      have hd' : disposed (h ++ [.read s]) = false := by rw [disposed_snoc, hd]; rfl
      have ho' : openAt (h ++ [.read s]) = true := by rw [openAt_snoc]; simpa [Ev.isBoundary] using hl
      simp only [refE, E.push, phase_of _ hd', ho', phase_of _ hd, hl, ↓reduceIte,
        committed_snoc h (.read s) rfl rfl, keepsU, Ev.isUnlink, Bool.false_eq_true,
        current_snoc h (.read s) hd hl rfl rfl]
  | ok =>
    simp only [legal] at hl
    by_cases hd : disposed h = true
    · rw [refE_disposed h hd, refE_disposed (h ++ [(Ev.ok : Ev S)]) (by simp [disposed_snoc, hd])]; rfl
    · simp only [Bool.not_eq_true] at hd
      have hd' : disposed (h ++ [.ok]) = false := by rw [disposed_snoc, hd]; rfl
      have ho' : openAt (h ++ [.ok]) = false := by rw [openAt_snoc]; rfl
      have hC : committed (h ++ [.ok]) = current h := by
        rw [← current_open h hd hl]
        simp [committed, hd', splitLast_snoc, Ev.isOk]
      have hF : lastFailed (h ++ [.ok]) = [] := by
        simp [lastFailed, hd', splitLast_snoc, Ev.isEnd]
      simp only [refE, E.push, phase_of _ hd', ho', phase_of _ hd, hl, ↓reduceIte,
        Bool.false_eq_true, hC, hF]
  | fail =>
    simp only [legal] at hl
    by_cases hd : disposed h = true
    · rw [refE_disposed h hd, refE_disposed (h ++ [(Ev.fail : Ev S)]) (by simp [disposed_snoc, hd])]; rfl
    · simp only [Bool.not_eq_true] at hd
      have hd' : disposed (h ++ [.fail]) = false := by rw [disposed_snoc, hd]; rfl
      have ho' : openAt (h ++ [.fail]) = false := by rw [openAt_snoc]; rfl
      have hF : lastFailed (h ++ [.fail]) = current h := by
        rw [← current_open h hd hl]
        simp [lastFailed, hd', splitLast_snoc, Ev.isEnd]
      simp only [refE, E.push, phase_of _ hd', ho', phase_of _ hd, hl, ↓reduceIte,
        Bool.false_eq_true, hF, committed_snoc h .fail rfl rfl, keepsU, Ev.isUnlink]
  | unlink s =>
    by_cases hd : disposed h = true
    · rw [refE_disposed h hd, refE_disposed (h ++ [(Ev.unlink s : Ev S)]) (by simp [disposed_snoc, hd])]
      simp [E.push, track]
    · simp only [Bool.not_eq_true] at hd
      have hd' : disposed (h ++ [.unlink s]) = false := by rw [disposed_snoc, hd]; rfl
      have ho' : openAt (h ++ [.unlink s]) = openAt h := by rw [openAt_snoc]; rfl
      have hC := committed_snoc h (.unlink s) rfl rfl
      simp only [keepsU, Ev.isUnlink, ↓reduceIte] at hC
      cases ho : openAt h
      · have hF := lastFailed_snoc h (.unlink s) rfl rfl
        simp only [keepsU, Ev.isUnlink, ↓reduceIte] at hF
        simp only [refE, E.push, phase_of _ hd', ho', phase_of _ hd, ho, Bool.false_eq_true,
          ↓reduceIte, hC, hF]
      · simp only [refE, E.push, phase_of _ hd', ho', phase_of _ hd, ho, ↓reduceIte, hC,
          current_snoc h (.unlink s) hd ho rfl rfl]

/-- R4-T1 (a): on every admissible history the one-slot evidence computes
the reference. -/
theorem ev_spec {h : List (Ev S)} (hA : Adm h) : ev h = refE h := by
  induction hA with
  | nil => simp [ev, refE, phase, disposed, openAt, splitLast, committed, lastFailed]
  | @snoc h e _ hl ih =>
    rw [ev, List.foldl_append, ← ev, ih]
    exact push_ref h e hl

/-! ## Decisions from the evidence -/

@[simp] theorem Phase.beq_eq (a b : Phase) : (a == b) = decide (a = b) := rfl

def E.wake (x : E S) (s : S) : Bool :=
  x.phase == .idle && (decide (s ∈ x.C) || decide (s ∈ x.T))

def E.owe (x : E S) (s : S) : Bool := x.phase == .running && decide (s ∈ x.T)

def E.rel (x : E S) (s : S) : Bool :=
  match x.phase with
  | .idle | .running => decide (s ∈ x.C) || decide (s ∈ x.T)
  | .disposed => false

/-- The readout: the phase (the base) and the decisions. -/
def E.out (x : E S) : Phase × (S → Bool) × (S → Bool) × List S := (x.phase, x.wake, x.owe, x.C)

/-- The reference readout. -/
def out (h : List (Ev S)) : Phase × (S → Bool) × (S → Bool) × List S :=
  (phase h, wake h, owe h, valSet h)

theorem out_ev {h : List (Ev S)} (hA : Adm h) : out h = (ev h).out := by
  rw [ev_spec hA]
  unfold out E.out refE
  simp only [Prod.mk.injEq]
  refine ⟨by first | trivial | rfl, funext fun s => ?_, funext fun s => ?_,
    by first | trivial | rfl⟩ <;>
    cases hp : phase h <;> simp [wake, owe, E.wake, E.owe, hp]

theorem rel_ev {h : List (Ev S)} (hA : Adm h) (s : S) : rel h s = (ev h).rel s := by
  rw [ev_spec hA]
  unfold rel E.rel refE
  cases phase h <;> simp

/-! ## The Nerode classes -/

/-- Two evidences that no continuation separates. -/
def E.Equiv (x y : E S) : Prop :=
  x.phase = y.phase ∧ x.C = y.C ∧
  (x.phase = .idle → ∀ s, (s ∈ x.C ∨ s ∈ x.T) ↔ (s ∈ y.C ∨ s ∈ y.T)) ∧
  (x.phase = .running → x.T = y.T)

private theorem mem_track_unlink (l : List S) (s t : S) :
    t ∈ track l (.unlink s) ↔ t ∈ l ∧ t ≠ s := by
  simp [track]

theorem equiv_out {x y : E S} (h : x.Equiv y) : x.out = y.out := by
  obtain ⟨hp, hC, hi, hr⟩ := h
  unfold E.out
  have hw : x.wake = y.wake := by
    funext s
    unfold E.wake
    rw [hp]
    cases hq : y.phase
    · have := hi (hp.trans hq) s
      rw [hC] at this ⊢
      simp only [Phase.beq_eq, decide_true, Bool.true_and, ← Bool.decide_or]
      exact decide_eq_decide.mpr this
    all_goals rfl
  have ho : x.owe = y.owe := by
    funext s
    unfold E.owe
    rw [hp]
    cases hq : y.phase
    case running => rw [hr (hp.trans hq)]
    all_goals rfl
  rw [hp, hC, hw, ho]

theorem equiv_push {x y : E S} (h : x.Equiv y) (e : Ev S) : (x.push e).Equiv (y.push e) := by
  obtain ⟨hp, hC, hi, hr⟩ := h
  cases e with
  | start => exact ⟨rfl, hC, (fun h => by cases h), fun _ => rfl⟩
  | read s =>
    unfold E.push
    rw [hp]
    by_cases hq : y.phase = .running
    · simp only [hq, ↓reduceIte]
      exact ⟨rfl, hC, (fun h => by cases h), fun _ => by rw [hr (hp.trans hq)]⟩
    · simp only [hq, ↓reduceIte]; exact ⟨hp, hC, hi, hr⟩
  | ok =>
    unfold E.push
    rw [hp]
    by_cases hq : y.phase = .running
    · simp only [hq, ↓reduceIte]
      refine ⟨rfl, hr (hp.trans hq), fun _ s => ?_, fun h => by cases h⟩
      simp [hr (hp.trans hq)]
    · simp only [hq, ↓reduceIte]; exact ⟨hp, hC, hi, hr⟩
  | fail =>
    unfold E.push
    rw [hp]
    by_cases hq : y.phase = .running
    · simp only [hq, ↓reduceIte]
      refine ⟨rfl, hC, fun _ s => ?_, fun h => by cases h⟩
      simp [hC, hr (hp.trans hq)]
    · simp only [hq, ↓reduceIte]; exact ⟨hp, hC, hi, hr⟩
  | unlink s =>
    refine ⟨hp, by simp [E.push, hC], fun hq t => ?_, fun hq => ?_⟩
    · have := hi hq t
      simp only [E.push, mem_track_unlink] at this ⊢
      rw [hC] at this ⊢
      constructor
      · rintro (⟨h₁, h₂⟩ | ⟨h₁, h₂⟩)
        · exact Or.inl ⟨h₁, h₂⟩
        · rcases this.1 (Or.inr h₁) with h₃ | h₃
          · exact Or.inl ⟨h₃, h₂⟩
          · exact Or.inr ⟨h₃, h₂⟩
      · rintro (⟨h₁, h₂⟩ | ⟨h₁, h₂⟩)
        · exact Or.inl ⟨h₁, h₂⟩
        · rcases this.2 (Or.inr h₁) with h₃ | h₃
          · exact Or.inl ⟨h₃, h₂⟩
          · exact Or.inr ⟨h₃, h₂⟩
    · simp [E.push, hr hq]
  | dispose => exact ⟨rfl, rfl, (fun h => by cases h), fun h => by cases h⟩

theorem equiv_pushAll {x y : E S} (h : x.Equiv y) :
    ∀ u : List (Ev S), (u.foldl E.push x).Equiv (u.foldl E.push y) := by
  intro u
  induction u generalizing x y with
  | nil => exact h
  | cons e u ih => exact ih (equiv_push h e)

/-- Non-equivalent evidences are separated now, or after one `ok` while
running. -/
theorem equiv_sep {x y : E S} (h : ¬ x.Equiv y) :
    x.out ≠ y.out ∨ (x.phase = .running ∧ (x.push .ok).out ≠ (y.push .ok).out) := by
  by_cases hp : x.phase = y.phase
  · by_cases hC : x.C = y.C
    · by_cases hq : x.phase = .idle
      · left
        have : ¬ ∀ s, (s ∈ x.C ∨ s ∈ x.T) ↔ (s ∈ y.C ∨ s ∈ y.T) := fun hi =>
          h ⟨hp, hC, fun _ => hi, fun hr => by rw [hq] at hr; cases hr⟩
        obtain ⟨s, hs⟩ := Classical.not_forall.mp this
        intro he
        have hw := congrFun (congrArg (fun o => o.2.1) he) s
        simp only [E.out, E.wake, hq, ← hp, beq_self_eq_true, Bool.true_and] at hw
        apply hs
        constructor
        · intro h₁; have := hw; simp_all
        · intro h₁; have := hw; simp_all
      · by_cases hr : x.phase = .running
        · right
          refine ⟨hr, fun he => h ⟨hp, hC, fun h' => absurd h' hq, fun _ => ?_⟩⟩
          have := congrArg (fun o => o.2.2.2) he
          simpa [E.out, E.push, hr, ← hp] using this
        · exfalso
          exact h ⟨hp, hC, fun h' => absurd h' hq, fun h' => absurd h' hr⟩
    · left; intro he; exact hC (congrArg (fun o => o.2.2.2) he)
  · left; intro he; exact hp (congrArg (fun o => o.1) he)

/-! ## R4-T1 -/

/-- Two histories are indistinguishable by the decisions: after every common
admissible continuation, the phase, `wake`, `owe` and `valSet` agree. -/
def Indist (h h' : List (Ev S)) : Prop :=
  ∀ u, Adm (h ++ u) → Adm (h' ++ u) → out (h ++ u) = out (h' ++ u)

private theorem ev_append (h u : List (Ev S)) : ev (h ++ u) = u.foldl E.push (ev h) := by
  simp [ev, List.foldl_append]

private theorem open_of_running {h : List (Ev S)} (hA : Adm h) (hr : (ev h).phase = .running) :
    legal h .ok = true := by
  rw [ev_spec hA] at hr
  simp only [refE, phase] at hr
  simp only [legal]
  split at hr
  · cases hr
  · split at hr
    · assumption
    · cases hr

/-- R4-T1 (b). The Nerode classes of the decisions are exactly `Equiv` of
the one-slot evidence. -/
theorem t1_nerode {h h' : List (Ev S)} (hA : Adm h) (hA' : Adm h') :
    Indist h h' ↔ (ev h).Equiv (ev h') := by
  constructor
  · intro hI
    apply Classical.byContradiction
    intro hn
    rcases equiv_sep hn with hne | ⟨hr, hne⟩
    · apply hne
      have := hI [] (by simpa using hA) (by simpa using hA')
      simpa [out_ev hA, out_ev hA'] using this
    · have hr' : (ev h').phase = .running := by
        by_cases hp : (ev h).phase = (ev h').phase
        · rw [← hp]; exact hr
        · exfalso
          have := hI [] (by simpa using hA) (by simpa using hA')
          simp only [List.append_nil, out_ev hA, out_ev hA'] at this
          exact hp (congrArg (fun o => o.1) this)
      have hok := Adm.snoc hA (open_of_running hA hr)
      have hok' := Adm.snoc hA' (open_of_running hA' hr')
      apply hne
      have := hI [.ok] hok hok'
      rw [out_ev hok, out_ev hok', ev_append, ev_append] at this
      simpa using this
  · intro hE u hu hu'
    rw [out_ev hu, out_ev hu', ev_append, ev_append]
    exact equiv_out (equiv_pushAll hE u)

/-- R4-T1 (c). While running, the last failed attempt does not matter: two
running histories with the same frontier and the same open reads are
indistinguishable, whatever their `lastFailed`. -/
theorem t1_failed_dead {h h' : List (Ev S)} (hA : Adm h) (hA' : Adm h')
    (hp : phase h = .running) (hp' : phase h' = .running)
    (hC : committed h = committed h') (hT : current h = current h') : Indist h h' := by
  rw [t1_nerode hA hA', ev_spec hA, ev_spec hA']
  refine ⟨by simp [refE, hp, hp'], by simp [refE, hC], fun hi => by simp [refE, hp] at hi,
    fun _ => by simp [refE, hp, hp', hT]⟩

/-- R4-T1 (d). At idle, whether a committed relation was also read by the
failed attempt does not matter: only the failed-only relations count. -/
theorem t1_reread_forgettable {h h' : List (Ev S)} (hA : Adm h) (hA' : Adm h')
    (hp : phase h = .idle) (hp' : phase h' = .idle) (hC : committed h = committed h')
    (hF : ∀ s, s ∉ committed h → (s ∈ lastFailed h ↔ s ∈ lastFailed h')) : Indist h h' := by
  rw [t1_nerode hA hA', ev_spec hA, ev_spec hA']
  refine ⟨by simp [refE, hp, hp'], by simp [refE, hC], fun _ s => ?_,
    fun hr => by simp [refE, hp] at hr⟩
  simp only [refE, hp, hp', hC]
  by_cases hs : s ∈ committed h'
  · simp [hs]
  · have := hF s (by rw [hC]; exact hs)
    simp [hs, this]

end QuantEvidence.R4
