import QuantEvidence.R4.T1

/-!
# R4-T3: versions with provenance

Spec §10.1. R4-T1 and R4-T2 had no versions. This file adds writes and
compares two objects, for one established watcher (W5):

* `RM`, a reference machine. On programs the executable contract spec can
  express (no write during an execution) it follows that spec: the
  committed frontier with the versions it observed (`dep`, v_C), the open
  execution's frontier with each source's first observation (`next`, v_T,
  D6), the retry baselines (`retry`, v_F), `executionPending` (`pend`),
  `initialized` (`init`), and the decision of `prepareWatcherRun`
  (`RM.due`). For a write during an execution it follows R4-A5 (P3): a
  committed source keeps the version it had when the execution started
  (`startv`, v_S) until the execution first reads it, and a failure keeps
  these baselines.
* `E3`, the R4-T1 evidence plus the list `D` of relations whose source has
  changed since the one baseline that counts for them, and a bit `fresh` (no
  execution has started).

Writes may happen in every phase (P3, P5); a write is a committed change (a
no-op write is no event, P1). Assumptions R4-A5 and R4-A6 are in §10.1.

* (a) `t3_spec`: on every admissible history `E3` computes every decision of
  `RM`: the R4-T1 readout and `due`.
* (b) `t3_nerode`: the Nerode classes of those decisions are exactly
  `E3.Equiv`.
* (c) `t3_versions`: versions enter the decisions only through one
  staleness bit per relation, against `RM.base`.
* Witnesses: the committed version is dead while running and after a
  failure; the tentative and failure versions are live, as bits; the four
  cases of R4-A5 (`t3_owed_survives`, `t3_seen_consumed`,
  `t3_unread_survives`, `t3_new_seen`).
-/

namespace QuantEvidence.R4

variable {S : Type} [DecidableEq S]

/-! ## Events with writes -/

/-- An R4 event, or a committed change to a source. -/
inductive VEv (S : Type) where
  | ev (e : Ev S)
  | write (s : S)

/-! ## The reference machine -/

/-- The sources of a versioned frontier. -/
def keys (l : List (S × Nat)) : List S := l.map Prod.fst

/-- Some source has moved past the version recorded for it. -/
def changed (w : S → Nat) (l : List (S × Nat)) : Bool := l.any fun p => w p.1 != p.2

/-- Record the current version of each source. -/
def snap (w : S → Nat) (l : List S) : List (S × Nat) := l.map fun s => (s, w s)

def bump (w : S → Nat) (s : S) : S → Nat := fun t => if t = s then w t + 1 else w t

def drop (s : S) (l : List (S × Nat)) : List (S × Nat) := l.filter fun p => p.1 != s

/-- One watcher, with the world's versions (R4-A5 for writes while running). -/
structure RM (S : Type) where
  w : S → Nat
  /-- `compute !== undefined` -/
  alive : Bool
  init : Bool
  /-- `executionPending` -/
  pend : Bool
  /-- an execution is open -/
  run : Bool
  /-- `dependencies`: committed frontier with observed versions (v_C) -/
  dep : List (S × Nat)
  /-- `nextDependencies`: first observation in the open execution (v_T, D6) -/
  next : List (S × Nat)
  /-- the committed frontier's versions when the open execution started (v_S) -/
  startv : List (S × Nat)
  /-- `retryDependencies`: the cold watcher's baselines (v_F) -/
  retry : Option (List (S × Nat))

def RM.zero : RM S := ⟨fun _ => 0, true, false, false, false, [], [], [], none⟩

/-- The baselines of an open execution: the first observation of each source
it has read, and the start version of each committed source it has not read
yet (R4-A5, P3). -/
def merge (n sv : List (S × Nat)) : List (S × Nat) :=
  n ++ sv.filter fun p => !decide (p.1 ∈ keys n)

/-- `prepareWatcherRun` as a decision: whether a flush now starts an
execution. When it says no it has no side effect. Validation compares the
committed frontier with `dep`, even after the cold gate has opened. -/
def RM.due (m : RM S) : Bool :=
  m.alive && !m.run &&
    match m.retry with
    | some R => changed m.w R && (if m.init then m.pend || changed m.w m.dep else m.pend)
    | none => if m.init then m.pend || changed m.w m.dep else true

def RM.step (m : RM S) : VEv S → RM S
  | .write s => { m with w := bump m.w s }
  -- legal only when `due`; every branch of `prepareWatcherRun` then leaves
  -- `pend` set and the retry snapshot cleared
  | .ev .start =>
    { m with run := true, pend := true, retry := none, next := [], startv := snap m.w (keys m.dep) }
  | .ev (.read s) =>
    if m.run then
      { m with next := if s ∈ keys m.next then m.next else m.next ++ [(s, m.w s)] }
    else m
  | .ev .ok =>
    if m.run then
      { m with run := false, init := true, pend := false, dep := m.next, next := [],
               startv := [], retry := none }
    else m
  | .ev .fail =>
    if m.run then
      { m with run := false, retry := some (merge m.next m.startv), next := [], startv := [] }
    else m
  | .ev (.unlink s) =>
    { m with dep := drop s m.dep, next := drop s m.next, startv := drop s m.startv,
             retry := m.retry.map (drop s) }
  | .ev .dispose =>
    { m with alive := false, run := false, pend := false, dep := [], next := [], startv := [],
             retry := none }

def rm (h : List (VEv S)) : RM S := h.foldl RM.step RM.zero

/-- Whether an event may happen in machine state `m`. A flush that is not
`due` is a no-op and is no event. -/
def legal3 (m : RM S) : VEv S → Bool
  | .write _ => true
  | .ev .start => m.due
  | .ev (.read _) => m.run
  | .ev .ok => m.run
  | .ev .fail => m.run
  | .ev (.unlink _) => true
  | .ev .dispose => m.alive

inductive Adm3 : List (VEv S) → Prop
  | nil : Adm3 []
  | snoc {h : List (VEv S)} {e : VEv S} : Adm3 h → legal3 (rm h) e = true → Adm3 (h ++ [e])

/-! ## The reference decisions -/

def RM.phase (m : RM S) : Phase :=
  if m.alive then (if m.run then .running else .idle) else .disposed

/-- The one versioned list the decisions of each phase consult: while
running, the first observation of each source read and the start version of
each committed source not read yet; the retry baselines when cold; the
committed frontier when warm. -/
def RM.base (m : RM S) : List (S × Nat) :=
  match m.phase with
  | .running => merge m.next m.startv
  | .idle => m.retry.getD m.dep
  | .disposed => []

def RM.fresh (m : RM S) : Bool := m.alive && !m.run && !m.init && m.retry.isNone

/-- The R4-T1 readout (phase, wake, owe, valSet) and the flush decision. -/
def RM.out (m : RM S) : (Phase × (S → Bool) × (S → Bool) × List S) × Bool :=
  ((m.phase, fun s => m.phase == .idle && decide (s ∈ keys (m.retry.getD m.dep)),
    fun s => m.phase == .running && decide (s ∈ keys m.next), keys m.dep), m.due)

/-! ## The evidence -/

/-- Whether a write to `s` can matter: `s` is in the relation set the
phase judges. -/
def E.relv (x : E S) (s : S) : Bool :=
  match x.phase with
  | .idle | .running => decide (s ∈ x.C) || decide (s ∈ x.T)
  | .disposed => false

structure E3 (S : Type) where
  e : E S
  /-- relations whose source changed since their baseline -/
  D : List S
  /-- no execution has started -/
  fresh : Bool

def E3.push (x : E3 S) : VEv S → E3 S
  | .write s => if x.e.relv s then ⟨x.e, s :: x.D, x.fresh⟩ else x
  | .ev .start => ⟨x.e.push .start, [], false⟩
  -- a first read sees every change made before it (P3)
  | .ev (.read s) =>
    if x.e.phase = .running ∧ s ∉ x.e.T then ⟨x.e.push (.read s), x.D.filter (· != s), x.fresh⟩
    else ⟨x.e.push (.read s), x.D, x.fresh⟩
  -- a committed source the execution did not read leaves the frontier (T1)
  | .ev .ok =>
    if x.e.phase = .running then ⟨x.e.push .ok, x.D.filter (fun t => decide (t ∈ x.e.T)), false⟩
    else x
  -- the baselines survive the failure (R4-A5, F4)
  | .ev .fail => if x.e.phase = .running then ⟨x.e.push .fail, x.D, false⟩ else x
  | .ev (.unlink s) => ⟨x.e.push (.unlink s), x.D.filter (· != s), x.fresh⟩
  | .ev .dispose => ⟨x.e.push .dispose, [], false⟩

def E3.zero : E3 S := ⟨⟨.idle, [], []⟩, [], true⟩

def ev3 (h : List (VEv S)) : E3 S := h.foldl E3.push E3.zero

def E3.due (x : E3 S) : Bool := x.e.phase == .idle && (x.fresh || !x.D.isEmpty)

def E3.out (x : E3 S) : (Phase × (S → Bool) × (S → Bool) × List S) × Bool := (x.e.out, x.due)

/-! ## List lemmas -/

omit [DecidableEq S] in
theorem mem_keys {l : List (S × Nat)} {s : S} : s ∈ keys l ↔ ∃ v, (s, v) ∈ l := by
  simp [keys]

theorem keys_drop (s : S) (l : List (S × Nat)) : keys (drop s l) = (keys l).filter (· != s) := by
  induction l with
  | nil => rfl
  | cons p l ih =>
    by_cases h : p.1 = s
    · simp [keys, drop, h] at ih ⊢; exact ih
    · simp [keys, drop, h] at ih ⊢; exact ih

theorem mem_drop {s t : S} {v : Nat} {l : List (S × Nat)} :
    (t, v) ∈ drop s l ↔ (t, v) ∈ l ∧ t ≠ s := by
  simp [drop]

omit [DecidableEq S] in
theorem mem_snap {w : S → Nat} {L : List S} {t : S} {v : Nat} :
    (t, v) ∈ snap w L ↔ t ∈ L ∧ w t = v := by
  simp only [snap, List.mem_map, Prod.mk.injEq]
  constructor
  · rintro ⟨a, ha, rfl, rfl⟩; exact ⟨ha, rfl⟩
  · rintro ⟨ha, rfl⟩; exact ⟨t, ha, rfl, rfl⟩

omit [DecidableEq S] in
theorem keys_snap (w : S → Nat) (L : List S) : keys (snap w L) = L := by
  induction L with
  | nil => rfl
  | cons s L ih => simp only [keys, snap, List.map_cons] at ih ⊢; rw [ih]

theorem keys_read (s : S) (v : Nat) (n : List (S × Nat)) :
    keys (if s ∈ keys n then n else n ++ [(s, v)]) = track (keys n) (.read s) := by
  unfold keys
  by_cases h : s ∈ n.map Prod.fst <;> simp [track, h]

theorem mem_merge {n sv : List (S × Nat)} {t : S} {v : Nat} :
    (t, v) ∈ merge n sv ↔ (t, v) ∈ n ∨ ((t, v) ∈ sv ∧ t ∉ keys n) := by
  simp [merge]

theorem keys_merge {n sv : List (S × Nat)} {t : S} :
    t ∈ keys (merge n sv) ↔ t ∈ keys n ∨ t ∈ keys sv := by
  constructor
  · intro h
    obtain ⟨v, hv⟩ := mem_keys.mp h
    rcases mem_merge.mp hv with h | ⟨h, _⟩
    · exact Or.inl (mem_keys.mpr ⟨v, h⟩)
    · exact Or.inr (mem_keys.mpr ⟨v, h⟩)
  · rintro (h | h)
    · obtain ⟨v, hv⟩ := mem_keys.mp h
      exact mem_keys.mpr ⟨v, mem_merge.mpr (Or.inl hv)⟩
    · by_cases hk : t ∈ keys n
      · obtain ⟨u, hu⟩ := mem_keys.mp hk
        exact mem_keys.mpr ⟨u, mem_merge.mpr (Or.inl hu)⟩
      · obtain ⟨v, hv⟩ := mem_keys.mp h
        exact mem_keys.mpr ⟨v, mem_merge.mpr (Or.inr ⟨hv, hk⟩)⟩

omit [DecidableEq S] in
theorem mem_keys_snoc {n : List (S × Nat)} {s t : S} {v : Nat} :
    t ∈ keys (n ++ [(s, v)]) ↔ t ∈ keys n ∨ t = s := by
  simp [keys]

theorem track_unlink (l : List S) (s : S) : track l (.unlink s) = l.filter (· != s) := rfl

theorem track_read (l : List S) (s : S) :
    track l (.read s) = if s ∈ l then l else l ++ [s] := rfl

/-! ## Simulation -/

/-- The evidence `x` describes the machine `m`. -/
structure Sim (m : RM S) (x : E3 S) : Prop where
  run_alive : m.run = true → m.alive = true
  phase : x.e.phase = m.phase
  C : x.e.C = keys m.dep
  T : m.phase = .running → x.e.T = keys m.next
  SV : m.phase = .running → keys m.startv = keys m.dep
  rel : m.phase = .idle → ∀ s, (s ∈ x.e.C ∨ s ∈ x.e.T) ↔ s ∈ keys (m.retry.getD m.dep)
  D : ∀ s, s ∈ x.D ↔ ∃ v, (s, v) ∈ m.base ∧ m.w s ≠ v
  fresh : x.fresh = m.fresh
  pend_run : m.phase = .running → m.pend = true
  pend_cold : m.phase = .idle → m.retry.isSome = true → m.pend = true
  pend_warm : m.phase = .idle → m.retry = none → m.init = true → m.pend = false
  le : ∀ p, (p ∈ m.dep ∨ p ∈ m.next ∨ p ∈ m.startv ∨ p ∈ m.retry.getD []) → p.2 ≤ m.w p.1

theorem base_sub (m : RM S) (p : S × Nat) (hp : p ∈ m.base) :
    p ∈ m.dep ∨ p ∈ m.next ∨ p ∈ m.startv ∨ p ∈ m.retry.getD [] := by
  unfold RM.base at hp
  split at hp
  · obtain ⟨t, v⟩ := p
    rcases mem_merge.mp hp with h | ⟨h, _⟩
    · exact Or.inr (Or.inl h)
    · exact Or.inr (Or.inr (Or.inl h))
  · cases hr : m.retry with
    | none => rw [hr] at hp; exact Or.inl hp
    | some R => rw [hr] at hp; exact Or.inr (Or.inr (Or.inr (by simpa [hr] using hp)))
  · cases hp

theorem sim_zero : Sim (RM.zero : RM S) E3.zero where
  run_alive h := by cases h
  phase := rfl
  C := rfl
  T h := by cases h
  SV h := by cases h
  rel _ s := by simp [keys, E3.zero, RM.zero]
  D s := by simp [E3.zero, RM.base, RM.phase, RM.zero]
  fresh := rfl
  pend_run h := by cases h
  pend_cold _ h := by cases h
  pend_warm _ _ h := by cases h
  le p hp := by simp [RM.zero] at hp

omit [DecidableEq S] in
theorem phase_idle {m : RM S} : m.phase = .idle ↔ m.alive = true ∧ m.run = false := by
  unfold RM.phase; cases m.alive <;> cases m.run <;> simp

omit [DecidableEq S] in
theorem phase_running {m : RM S} : m.phase = .running ↔ m.alive = true ∧ m.run = true := by
  unfold RM.phase; cases m.alive <;> cases m.run <;> simp

omit [DecidableEq S] in
theorem phase_disposed {m : RM S} : m.phase = .disposed ↔ m.alive = false := by
  unfold RM.phase; cases m.alive <;> cases m.run <;> simp

theorem base_running {m : RM S} (hq : m.phase = .running) : m.base = merge m.next m.startv := by
  unfold RM.base; rw [hq]

theorem relv_iff {m : RM S} {x : E3 S} (hs : Sim m x) (s : S) :
    x.e.relv s = true ↔ s ∈ keys m.base := by
  cases hq : m.phase with
  | idle =>
    unfold E.relv RM.base
    rw [hs.phase, hq]
    simpa using hs.rel hq s
  | running =>
    unfold E.relv
    rw [hs.phase, hq, base_running hq, keys_merge, ← hs.T hq, hs.SV hq, ← hs.C]
    simp only [Bool.or_eq_true, decide_eq_true_eq]
    exact or_comm
  | disposed =>
    unfold E.relv RM.base
    rw [hs.phase, hq]
    simp [keys]

theorem sim_write {m : RM S} {x : E3 S} (hs : Sim m x) (s : S) :
    Sim (m.step (.write s)) (x.push (.write s)) := by
  have hxe : (x.push (.write s)).e = x.e := by
    simp only [E3.push]; split <;> rfl
  have hxf : (x.push (.write s)).fresh = x.fresh := by
    simp only [E3.push]; split <;> rfl
  have hD : ∀ t, t ∈ (x.push (.write s)).D ↔ ∃ v, (t, v) ∈ m.base ∧ bump m.w s t ≠ v := by
    intro t
    by_cases hts : t = s
    · subst hts
      by_cases hv : x.e.relv t = true
      · simp only [E3.push, hv, ↓reduceIte, List.mem_cons, true_or, true_iff]
        obtain ⟨v, hv'⟩ := mem_keys.mp ((relv_iff hs t).mp hv)
        refine ⟨v, hv', ?_⟩
        have := hs.le _ (base_sub m _ hv')
        simp only [bump, ↓reduceIte]
        simp only at this
        omega
      · simp only [E3.push, hv, Bool.false_eq_true, ↓reduceIte]
        have hk : t ∉ keys m.base := fun h => hv ((relv_iff hs t).mpr h)
        constructor
        · intro h
          obtain ⟨v, hv', _⟩ := (hs.D t).mp h
          exact absurd (mem_keys.mpr ⟨v, hv'⟩) hk
        · rintro ⟨v, hv', _⟩; exact absurd (mem_keys.mpr ⟨v, hv'⟩) hk
    · have hb : bump m.w s t = m.w t := by simp [bump, hts]
      rw [hb, ← hs.D t]
      by_cases hv : x.e.relv s = true
      · simp [E3.push, hv, hts]
      · simp [E3.push, hv]
  exact {
    run_alive := hs.run_alive
    phase := by rw [hxe]; exact hs.phase
    C := by rw [hxe]; exact hs.C
    T := by rw [hxe]; exact hs.T
    SV := hs.SV
    rel := by rw [hxe]; exact hs.rel
    D := fun t => hD t
    fresh := by rw [hxf]; exact hs.fresh
    pend_run := hs.pend_run
    pend_cold := hs.pend_cold
    pend_warm := hs.pend_warm
    le := fun p hp => by
      have := hs.le p hp
      show p.2 ≤ bump m.w s p.1
      unfold bump; split <;> omega }

omit [DecidableEq S] in
theorem due_live {m : RM S} (h : m.due = true) : m.alive = true ∧ m.run = false := by
  unfold RM.due at h
  cases ha : m.alive <;> cases hr : m.run <;> simp_all

theorem sim_start {m : RM S} {x : E3 S} (hs : Sim m x) (hl : m.due = true) :
    Sim (m.step (.ev .start)) (x.push (.ev .start)) := by
  obtain ⟨ha, _⟩ := due_live hl
  have hm : m.step (.ev .start) =
      { m with run := true, pend := true, retry := none, next := [], startv := snap m.w (keys m.dep) } :=
    rfl
  have hp : (m.step (.ev .start)).phase = .running := by rw [hm]; simp [RM.phase, ha]
  have hbase : (m.step (.ev .start)).base = merge [] (snap m.w (keys m.dep)) := by
    rw [base_running hp, hm]
  exact {
    run_alive := fun _ => by rw [hm]; exact ha
    phase := by rw [hp]; rfl
    C := hs.C
    T := fun _ => by rw [hm]; rfl
    SV := fun _ => by rw [hm]; exact keys_snap _ _
    rel := fun h => by rw [hp] at h; cases h
    D := fun t => by
      rw [hbase]
      simp only [E3.push, List.not_mem_nil, false_iff, not_exists, not_and]
      intro v hv hw
      rcases mem_merge.mp hv with h | ⟨h, _⟩
      · cases h
      · exact hw (mem_snap.mp h).2
    fresh := by rw [hm]; simp [E3.push, RM.fresh]
    pend_run := fun _ => by rw [hm]
    pend_cold := fun h => by rw [hp] at h; cases h
    pend_warm := fun h => by rw [hp] at h; cases h
    le := fun p hp' => by
      rw [hm] at hp' ⊢
      simp only [List.not_mem_nil, Option.getD_none, false_or, or_false] at hp'
      rcases hp' with h | h
      · exact hs.le p (Or.inl h)
      · obtain ⟨t, v⟩ := p
        exact Nat.le_of_eq (mem_snap.mp h).2.symm }

theorem sim_read {m : RM S} {x : E3 S} (hs : Sim m x) (hl : m.run = true) (s : S) :
    Sim (m.step (.ev (.read s))) (x.push (.ev (.read s))) := by
  have ha := hs.run_alive hl
  have hq : m.phase = .running := phase_running.mpr ⟨ha, hl⟩
  have hx : x.e.phase = .running := hs.phase.trans hq
  have hT := hs.T hq
  have hm : m.step (.ev (.read s)) =
      { m with next := if s ∈ keys m.next then m.next else m.next ++ [(s, m.w s)] } := by
    simp [RM.step, hl]
  have hp : (m.step (.ev (.read s))).phase = .running := by rw [hm]; exact hq
  have hxe : (x.push (.ev (.read s))).e = ⟨.running, x.e.C, track x.e.T (.read s)⟩ := by
    simp only [E3.push]; split <;> simp [E.push, hx]
  have hxf : (x.push (.ev (.read s))).fresh = x.fresh := by
    simp only [E3.push]; split <;> rfl
  have hxD : ∀ t, t ∈ (x.push (.ev (.read s))).D ↔ t ∈ x.D ∧ (s ∈ keys m.next ∨ t ≠ s) := by
    intro t
    by_cases hk : s ∈ keys m.next
    · have hc : ¬ (x.e.phase = .running ∧ s ∉ x.e.T) := fun h => h.2 (hT ▸ hk)
      simp [E3.push, hc, hk]
    · have hc : x.e.phase = .running ∧ s ∉ x.e.T := ⟨hx, hT ▸ hk⟩
      simp [E3.push, hc, hk]
  have hbase : (m.step (.ev (.read s))).base =
      merge (if s ∈ keys m.next then m.next else m.next ++ [(s, m.w s)]) m.startv := by
    rw [base_running hp, hm]
  exact {
    run_alive := fun _ => by rw [hm]; exact ha
    phase := by rw [hxe, hp]
    C := by rw [hxe, hm]; exact hs.C
    T := fun _ => by rw [hxe, hm]; simp only; rw [keys_read, hT]
    SV := fun _ => by rw [hm]; exact hs.SV hq
    rel := fun h => by rw [hp] at h; cases h
    D := fun t => by
      rw [hxD t, hs.D t, hbase, base_running hq,
        show (m.step (.ev (.read s))).w = m.w by rw [hm]]
      by_cases hk : s ∈ keys m.next
      · simp only [hk, ↓reduceIte, true_or, and_true]
      · simp only [hk, ↓reduceIte, false_or]
        constructor
        · rintro ⟨⟨v, hv, hw⟩, hts⟩
          refine ⟨v, ?_, hw⟩
          rcases mem_merge.mp hv with h | ⟨h, hn⟩
          · exact mem_merge.mpr (Or.inl (List.mem_append_left _ h))
          · refine mem_merge.mpr (Or.inr ⟨h, fun h' => ?_⟩)
            rcases mem_keys_snoc.mp h' with h' | h'
            · exact hn h'
            · exact hts h'
        · rintro ⟨v, hv, hw⟩
          rcases mem_merge.mp hv with h | ⟨h, hn⟩
          · rcases List.mem_append.mp h with h₁ | h₁
            · refine ⟨⟨v, mem_merge.mpr (Or.inl h₁), hw⟩, fun hts => ?_⟩
              subst hts; exact hk (mem_keys.mpr ⟨v, h₁⟩)
            · simp only [List.mem_singleton, Prod.mk.injEq] at h₁
              obtain ⟨rfl, rfl⟩ := h₁
              exact absurd rfl hw
          · refine ⟨⟨v, mem_merge.mpr (Or.inr ⟨h, fun h' => hn ?_⟩), hw⟩, fun hts => hn ?_⟩
            · exact mem_keys_snoc.mpr (Or.inl h')
            · exact mem_keys_snoc.mpr (Or.inr hts)
    fresh := by rw [hxf, hm]; exact hs.fresh
    pend_run := fun _ => by rw [hm]; exact hs.pend_run hq
    pend_cold := fun h => by rw [hp] at h; cases h
    pend_warm := fun h => by rw [hp] at h; cases h
    le := fun p hp' => by
      rw [hm] at hp'
      simp only at hp'
      rw [show (m.step (.ev (.read s))).w = m.w by rw [hm]]
      rcases hp' with h | h | h | h
      · exact hs.le p (Or.inl h)
      · split at h
        · exact hs.le p (Or.inr (Or.inl h))
        · rcases List.mem_append.mp h with h | h
          · exact hs.le p (Or.inr (Or.inl h))
          · simp only [List.mem_singleton] at h; subst h; exact Nat.le_refl _
      · exact hs.le p (Or.inr (Or.inr (Or.inl h)))
      · exact hs.le p (Or.inr (Or.inr (Or.inr h))) }

theorem sim_ok {m : RM S} {x : E3 S} (hs : Sim m x) (hl : m.run = true) :
    Sim (m.step (.ev .ok)) (x.push (.ev .ok)) := by
  have ha := hs.run_alive hl
  have hq : m.phase = .running := phase_running.mpr ⟨ha, hl⟩
  have hx : x.e.phase = .running := hs.phase.trans hq
  have hm : m.step (.ev .ok) =
      { m with run := false, init := true, pend := false, dep := m.next, next := [], startv := [],
               retry := none } := by
    simp [RM.step, hl]
  have hp : (m.step (.ev .ok)).phase = .idle := by rw [hm]; simp [RM.phase, ha]
  have hxe : x.push (.ev .ok) =
      ⟨⟨.idle, x.e.T, []⟩, x.D.filter (fun t => decide (t ∈ x.e.T)), false⟩ := by
    simp [E3.push, E.push, hx]
  have hbase : (m.step (.ev .ok)).base = m.next := by
    unfold RM.base; rw [hp, hm]; rfl
  rw [hxe]
  exact {
    run_alive := fun h => by rw [hm] at h; cases h
    phase := hp.symm
    C := by rw [hm]; exact hs.T hq
    T := fun h => by rw [hp] at h; cases h
    SV := fun h => by rw [hp] at h; cases h
    rel := fun _ t => by rw [hm]; simp [hs.T hq]
    D := fun t => by
      simp only [List.mem_filter, decide_eq_true_eq]
      rw [hs.D t, hs.T hq, hbase, base_running hq,
        show (m.step (.ev .ok)).w = m.w by rw [hm]]
      constructor
      · rintro ⟨⟨v, hv, hw⟩, hk⟩
        rcases mem_merge.mp hv with h | ⟨_, hn⟩
        · exact ⟨v, h, hw⟩
        · exact absurd hk hn
      · rintro ⟨v, hv, hw⟩
        exact ⟨⟨v, mem_merge.mpr (Or.inl hv), hw⟩, mem_keys.mpr ⟨v, hv⟩⟩
    fresh := by rw [hm]; simp [RM.fresh]
    pend_run := fun h => by rw [hp] at h; cases h
    pend_cold := fun _ h => by rw [hm] at h; cases h
    pend_warm := fun _ _ _ => by rw [hm]
    le := fun p hp' => by
      rw [hm] at hp' ⊢
      simp only [List.not_mem_nil, Option.getD_none, or_false] at hp'
      exact hs.le p (Or.inr (Or.inl hp')) }

theorem sim_fail {m : RM S} {x : E3 S} (hs : Sim m x) (hl : m.run = true) :
    Sim (m.step (.ev .fail)) (x.push (.ev .fail)) := by
  have ha := hs.run_alive hl
  have hq : m.phase = .running := phase_running.mpr ⟨ha, hl⟩
  have hx : x.e.phase = .running := hs.phase.trans hq
  have hm : m.step (.ev .fail) =
      { m with run := false, retry := some (merge m.next m.startv), next := [], startv := [] } := by
    simp [RM.step, hl]
  have hp : (m.step (.ev .fail)).phase = .idle := by rw [hm]; simp [RM.phase, ha]
  have hxe : x.push (.ev .fail) = ⟨⟨.idle, x.e.C, x.e.T⟩, x.D, false⟩ := by
    simp [E3.push, E.push, hx]
  have hbase : (m.step (.ev .fail)).base = merge m.next m.startv := by
    unfold RM.base; rw [hp, hm]; rfl
  rw [hxe]
  exact {
    run_alive := fun h => by rw [hm] at h; cases h
    phase := hp.symm
    C := by rw [hm]; exact hs.C
    T := fun h => by rw [hp] at h; cases h
    SV := fun h => by rw [hp] at h; cases h
    rel := fun _ t => by
      rw [hm]
      simp only [Option.getD_some]
      rw [keys_merge, ← hs.T hq, hs.SV hq, ← hs.C]
      exact or_comm
    D := fun t => by
      rw [hs.D t, hbase, base_running hq, show (m.step (.ev .fail)).w = m.w by rw [hm]]
    fresh := by rw [hm]; simp [RM.fresh]
    pend_run := fun h => by rw [hp] at h; cases h
    pend_cold := fun _ _ => by rw [hm]; exact hs.pend_run hq
    pend_warm := fun _ h => by rw [hm] at h; cases h
    le := fun p hp' => by
      rw [hm] at hp' ⊢
      simp only [List.not_mem_nil, Option.getD_some, false_or] at hp'
      rcases hp' with h | h
      · exact hs.le p (Or.inl h)
      · obtain ⟨t, v⟩ := p
        rcases mem_merge.mp h with h | ⟨h, _⟩
        · exact hs.le _ (Or.inr (Or.inl h))
        · exact hs.le _ (Or.inr (Or.inr (Or.inl h))) }

theorem getD_drop (s : S) (r : Option (List (S × Nat))) (d : List (S × Nat)) :
    (r.map (drop s)).getD (drop s d) = drop s (r.getD d) := by
  cases r <;> rfl

theorem mem_base_unlink (m : RM S) (s : S) (p : S × Nat) :
    p ∈ (m.step (.ev (.unlink s))).base ↔ p ∈ m.base ∧ p.1 ≠ s := by
  obtain ⟨t, v⟩ := p
  have hp : (m.step (.ev (.unlink s))).phase = m.phase := rfl
  unfold RM.base
  rw [hp]
  cases m.phase with
  | running =>
    show (t, v) ∈ merge (drop s m.next) (drop s m.startv) ↔ (t, v) ∈ merge m.next m.startv ∧ t ≠ s
    rw [mem_merge, mem_merge, mem_drop, mem_drop]
    constructor
    · rintro (⟨h, hs⟩ | ⟨⟨h, hs⟩, hn⟩)
      · exact ⟨Or.inl h, hs⟩
      · refine ⟨Or.inr ⟨h, fun hk => hn ?_⟩, hs⟩
        rw [keys_drop]; exact List.mem_filter.mpr ⟨hk, by simpa using hs⟩
    · rintro ⟨h | ⟨h, hn⟩, hs⟩
      · exact Or.inl ⟨h, hs⟩
      · refine Or.inr ⟨⟨h, hs⟩, fun hk => hn ?_⟩
        rw [keys_drop] at hk; exact (List.mem_filter.mp hk).1
  | idle =>
    show (t, v) ∈ (m.retry.map (drop s)).getD (drop s m.dep) ↔ (t, v) ∈ m.retry.getD m.dep ∧ t ≠ s
    rw [getD_drop, mem_drop]
  | disposed => simp

theorem sim_unlink {m : RM S} {x : E3 S} (hs : Sim m x) (s : S) :
    Sim (m.step (.ev (.unlink s))) (x.push (.ev (.unlink s))) := by
  have hm : m.step (.ev (.unlink s)) =
      { m with dep := drop s m.dep, next := drop s m.next, startv := drop s m.startv,
               retry := m.retry.map (drop s) } := rfl
  have hp : (m.step (.ev (.unlink s))).phase = m.phase := by rw [hm]; rfl
  have hxe : (x.push (.ev (.unlink s))).e =
      ⟨x.e.phase, x.e.C.filter (· != s), x.e.T.filter (· != s)⟩ := rfl
  exact {
    run_alive := fun h => by rw [hm] at h ⊢; exact hs.run_alive h
    phase := by rw [hxe, hp]; exact hs.phase
    C := by rw [hxe, hm]; simp only; rw [keys_drop, hs.C]
    T := fun h => by rw [hp] at h; rw [hxe, hm]; simp only; rw [keys_drop, hs.T h]
    SV := fun h => by rw [hp] at h; rw [hm]; simp only; rw [keys_drop, keys_drop, hs.SV h]
    rel := fun h t => by
      rw [hp] at h; rw [hxe, hm]; simp only
      rw [getD_drop, keys_drop]
      simp only [List.mem_filter, bne_iff_ne, ne_eq]
      have := hs.rel h t
      constructor
      · rintro (⟨h₁, h₂⟩ | ⟨h₁, h₂⟩)
        · exact ⟨this.mp (Or.inl h₁), h₂⟩
        · exact ⟨this.mp (Or.inr h₁), h₂⟩
      · rintro ⟨h₁, h₂⟩
        rcases this.mpr h₁ with h₃ | h₃
        · exact Or.inl ⟨h₃, h₂⟩
        · exact Or.inr ⟨h₃, h₂⟩
    D := fun t => by
      show t ∈ x.D.filter (· != s) ↔ _
      simp only [List.mem_filter, bne_iff_ne, ne_eq]
      rw [hs.D t]
      constructor
      · rintro ⟨⟨v, hv, hw⟩, hts⟩; exact ⟨v, (mem_base_unlink m s _).mpr ⟨hv, hts⟩, hw⟩
      · rintro ⟨v, hv, hw⟩
        obtain ⟨hv, hts⟩ := (mem_base_unlink m s _).mp hv
        exact ⟨⟨v, hv, hw⟩, hts⟩
    fresh := by show x.fresh = _; rw [hs.fresh, hm]; simp [RM.fresh]
    pend_run := fun h => by rw [hp] at h; rw [hm]; exact hs.pend_run h
    pend_cold := fun h hr => by
      rw [hp] at h; rw [hm] at hr ⊢
      simp only [Option.isSome_map] at hr
      exact hs.pend_cold h hr
    pend_warm := fun h hr hi => by
      rw [hp] at h; rw [hm] at hr hi ⊢
      simp only [Option.map_eq_none_iff] at hr
      exact hs.pend_warm h hr hi
    le := fun p hp' => by
      rw [hm] at hp' ⊢
      simp only at hp' ⊢
      rcases hp' with h | h | h | h
      · exact hs.le p (Or.inl (List.mem_filter.mp h).1)
      · exact hs.le p (Or.inr (Or.inl (List.mem_filter.mp h).1))
      · exact hs.le p (Or.inr (Or.inr (Or.inl (List.mem_filter.mp h).1)))
      · cases hr : m.retry with
        | none => rw [hr] at h; cases h
        | some R =>
          rw [hr] at h
          simp only [Option.map_some, Option.getD_some] at h
          exact hs.le p (Or.inr (Or.inr (Or.inr (by rw [hr]; exact (List.mem_filter.mp h).1)))) }

theorem sim_dispose {m : RM S} {x : E3 S} (_hs : Sim m x) :
    Sim (m.step (.ev .dispose)) (x.push (.ev .dispose)) := by
  have hp : (m.step (.ev .dispose)).phase = .disposed := rfl
  exact {
    run_alive := fun h => by cases h
    phase := rfl
    C := rfl
    T := fun h => by rw [hp] at h; cases h
    SV := fun h => by rw [hp] at h; cases h
    rel := fun h => by rw [hp] at h; cases h
    D := fun t => by
      rw [show (m.step (.ev .dispose)).base = [] by unfold RM.base; rw [hp]]
      simp [E3.push]
    fresh := rfl
    pend_run := fun h => by rw [hp] at h; cases h
    pend_cold := fun h => by rw [hp] at h; cases h
    pend_warm := fun h => by rw [hp] at h; cases h
    le := fun p hp' => by simp [RM.step] at hp' }

theorem sim_step {m : RM S} {x : E3 S} (hs : Sim m x) {e : VEv S} (hl : legal3 m e = true) :
    Sim (m.step e) (x.push e) := by
  cases e with
  | write s => exact sim_write hs s
  | ev e =>
    cases e with
    | start => exact sim_start hs hl
    | read s => exact sim_read hs hl s
    | ok => exact sim_ok hs hl
    | fail => exact sim_fail hs hl
    | unlink s => exact sim_unlink hs s
    | dispose => exact sim_dispose hs

theorem rm_snoc (h : List (VEv S)) (e : VEv S) : rm (h ++ [e]) = (rm h).step e := by
  simp [rm, List.foldl_append]

theorem ev3_append (h u : List (VEv S)) : ev3 (h ++ u) = u.foldl E3.push (ev3 h) := by
  simp [ev3, List.foldl_append]

theorem t3_sim {h : List (VEv S)} (hA : Adm3 h) : Sim (rm h) (ev3 h) := by
  induction hA with
  | nil => exact sim_zero
  | @snoc h e _ hl ih =>
    rw [rm_snoc, ev3_append]
    exact sim_step ih hl

/-! ## R4-T3 (a): the evidence computes the reference decisions -/

omit [DecidableEq S] in
theorem changed_iff (w : S → Nat) (l : List (S × Nat)) :
    changed w l = true ↔ ∃ t v, (t, v) ∈ l ∧ w t ≠ v := by
  simp [changed]

omit [DecidableEq S] in
theorem nonempty_iff (l : List S) : (!l.isEmpty) = true ↔ ∃ t, t ∈ l := by
  cases l <;> simp

theorem due_sim {m : RM S} {x : E3 S} (hs : Sim m x) : m.due = x.due := by
  unfold E3.due
  rw [hs.phase]
  cases hq : m.phase with
  | running =>
    obtain ⟨_, hr⟩ := phase_running.mp hq
    simp [RM.due, hr]
  | disposed =>
    have ha := phase_disposed.mp hq
    simp [RM.due, ha]
  | idle =>
    obtain ⟨ha, hr⟩ := phase_idle.mp hq
    have hD := hs.D
    have hF := hs.fresh
    unfold RM.base at hD
    rw [hq] at hD
    simp only [beq_self_eq_true, Bool.true_and]
    unfold RM.due
    simp only [ha, hr, Bool.not_false, Bool.and_self, Bool.true_and]
    cases hR : m.retry with
    | some R =>
      have hp := hs.pend_cold hq (by rw [hR]; rfl)
      rw [hR] at hD
      have hf : x.fresh = false := by rw [hF]; simp [RM.fresh, hR]
      simp only [hp, Bool.true_or, ite_self, Bool.and_true, hf, Bool.false_or]
      apply Bool.eq_iff_iff.mpr
      rw [changed_iff, nonempty_iff]
      constructor
      · rintro ⟨t, v, hv, hw⟩; exact ⟨t, (hD t).mpr ⟨v, by simpa using hv, hw⟩⟩
      · rintro ⟨t, ht⟩; obtain ⟨v, hv, hw⟩ := (hD t).mp ht; exact ⟨t, v, by simpa using hv, hw⟩
    | none =>
      rw [hR] at hD
      cases hi : m.init with
      | false =>
        have hf : x.fresh = true := by rw [hF]; simp [RM.fresh, hR, ha, hr, hi]
        simp [hf]
      | true =>
        have hp := hs.pend_warm hq hR hi
        have hf : x.fresh = false := by rw [hF]; simp [RM.fresh, hi]
        simp only [hp, Bool.false_or, ↓reduceIte, hf]
        apply Bool.eq_iff_iff.mpr
        rw [changed_iff, nonempty_iff]
        constructor
        · rintro ⟨t, v, hv, hw⟩; exact ⟨t, (hD t).mpr ⟨v, by simpa using hv, hw⟩⟩
        · rintro ⟨t, ht⟩; obtain ⟨v, hv, hw⟩ := (hD t).mp ht; exact ⟨t, v, by simpa using hv, hw⟩

theorem out_sim {m : RM S} {x : E3 S} (hs : Sim m x) : m.out = x.out := by
  unfold RM.out E3.out E.out
  rw [due_sim hs]
  simp only [Prod.mk.injEq, and_true]
  refine ⟨hs.phase.symm, funext fun s => ?_, funext fun s => ?_, hs.C.symm⟩
  · unfold E.wake
    rw [hs.phase]
    cases hq : m.phase
    · simp only [Phase.beq_eq, decide_true, Bool.true_and, ← Bool.decide_or]
      exact decide_eq_decide.mpr (hs.rel hq s).symm
    all_goals rfl
  · unfold E.owe
    rw [hs.phase]
    cases hq : m.phase
    case running => rw [hs.T hq]
    all_goals rfl

/-- R4-T3 (a). On every admissible history the evidence computes every
decision of the reference machine. -/
theorem t3_spec {h : List (VEv S)} (hA : Adm3 h) : (rm h).out = (ev3 h).out :=
  out_sim (t3_sim hA)

/-! ## R4-T3 (b): the Nerode classes -/

/-- Two evidences that no continuation separates: R4-T1's classes; at idle,
the same `fresh`; and, where it can still matter, the same changed set. -/
def E3.Equiv (x y : E3 S) : Prop :=
  x.e.Equiv y.e ∧ (x.e.phase = .idle → x.fresh = y.fresh) ∧
  (x.e.phase = .running ∨ (x.e.phase = .idle ∧ x.fresh = false) → ∀ s, s ∈ x.D ↔ s ∈ y.D)

omit [DecidableEq S] in
theorem E3.equiv_refl (x : E3 S) : x.Equiv x :=
  ⟨⟨rfl, rfl, fun _ _ => Iff.rfl, fun _ => rfl⟩, fun _ => rfl, fun _ _ => Iff.rfl⟩

omit [DecidableEq S] in
theorem isEmpty_congr {a b : List S} (h : ∀ s, s ∈ a ↔ s ∈ b) : a.isEmpty = b.isEmpty := by
  cases a with
  | nil =>
    cases b with
    | nil => rfl
    | cons t _ => exact absurd ((h t).mpr (by simp)) (by simp)
  | cons t _ =>
    cases b with
    | nil => exact absurd ((h t).mp (by simp)) (by simp)
    | cons _ _ => rfl

theorem equiv3_out {x y : E3 S} (h : x.Equiv y) : x.out = y.out := by
  obtain ⟨he, hf, hd⟩ := h
  unfold E3.out E3.due
  rw [equiv_out he, he.1]
  cases hq : y.e.phase
  · have hf' := hf (he.1.trans hq)
    rw [hf']
    cases hy : y.fresh
    · rw [isEmpty_congr (hd (Or.inr ⟨he.1.trans hq, hf'.trans hy⟩))]
    · simp
  all_goals simp

theorem relv_equiv {x y : E S} (h : x.Equiv y) : x.relv = y.relv := by
  funext s
  obtain ⟨hp, hC, hi, hr⟩ := h
  unfold E.relv
  rw [hp]
  cases hq : y.phase
  · rw [← Bool.decide_or, ← Bool.decide_or]
    exact decide_eq_decide.mpr (hi (hp.trans hq) s)
  · simp only []
    rw [hC, hr (hp.trans hq)]
  · rfl

theorem equiv3_push {x y : E3 S} (h : x.Equiv y) (e : VEv S) : (x.push e).Equiv (y.push e) := by
  obtain ⟨he, hf, hd⟩ := h
  cases e with
  | write s =>
    unfold E3.push
    rw [relv_equiv he]
    by_cases hv : y.e.relv s = true
    · simp only [hv, ↓reduceIte]
      refine ⟨he, hf, fun hc t => ?_⟩
      simp only [List.mem_cons]
      rw [hd hc t]
    · simp only [hv, Bool.false_eq_true, ↓reduceIte]; exact ⟨he, hf, hd⟩
  | ev e =>
    cases e with
    | start => exact ⟨equiv_push he .start, (fun h => by cases h), fun _ _ => Iff.rfl⟩
    | read s =>
      have hp : (x.e.push (.read s)).phase = x.e.phase := by
        simp only [E.push]; split <;> rfl
      have hc : (x.e.phase = .running ∧ s ∉ x.e.T) ↔ (y.e.phase = .running ∧ s ∉ y.e.T) := by
        constructor
        · rintro ⟨h1, h2⟩
          exact ⟨he.1 ▸ h1, by rw [← he.2.2.2 h1]; exact h2⟩
        · rintro ⟨h1, h2⟩
          have h1' : x.e.phase = .running := he.1.trans h1
          exact ⟨h1', by rw [he.2.2.2 h1']; exact h2⟩
      by_cases hcx : x.e.phase = .running ∧ s ∉ x.e.T
      · have hcy := hc.mp hcx
        have ex : x.push (.ev (.read s)) = ⟨x.e.push (.read s), x.D.filter (· != s), x.fresh⟩ := by
          simp only [E3.push]; exact ite_eq_left hcx
        have ey : y.push (.ev (.read s)) = ⟨y.e.push (.read s), y.D.filter (· != s), y.fresh⟩ := by
          simp only [E3.push]; exact ite_eq_left hcy
        rw [ex, ey]
        refine ⟨equiv_push he (.read s), fun h => hf (by rw [← hp]; exact h), fun h t => ?_⟩
        simp only [List.mem_filter]
        rw [hd (by rw [← hp]; exact h) t]
      · have hcy : ¬ (y.e.phase = .running ∧ s ∉ y.e.T) := fun h => hcx (hc.mpr h)
        have ex : x.push (.ev (.read s)) = ⟨x.e.push (.read s), x.D, x.fresh⟩ := by
          simp only [E3.push]; exact ite_eq_right hcx
        have ey : y.push (.ev (.read s)) = ⟨y.e.push (.read s), y.D, y.fresh⟩ := by
          simp only [E3.push]; exact ite_eq_right hcy
        rw [ex, ey]
        exact ⟨equiv_push he (.read s), fun h => hf (by rw [← hp]; exact h),
          fun h => hd (by rw [← hp]; exact h)⟩
    | ok =>
      by_cases hq : x.e.phase = .running
      · have hq' : y.e.phase = .running := he.1 ▸ hq
        have hT := he.2.2.2 hq
        simp only [E3.push, hq, hq', ↓reduceIte]
        refine ⟨equiv_push he .ok, fun _ => rfl, fun _ t => ?_⟩
        simp only [List.mem_filter, decide_eq_true_eq]
        rw [hd (Or.inl hq) t, hT]
      · have hq' : ¬ y.e.phase = .running := he.1 ▸ hq
        simp only [E3.push, hq, hq', ↓reduceIte]
        exact ⟨he, hf, hd⟩
    | fail =>
      by_cases hq : x.e.phase = .running
      · have hq' : y.e.phase = .running := he.1 ▸ hq
        simp only [E3.push, hq, hq', ↓reduceIte]
        exact ⟨equiv_push he .fail, fun _ => rfl, fun _ t => hd (Or.inl hq) t⟩
      · have hq' : ¬ y.e.phase = .running := he.1 ▸ hq
        simp only [E3.push, hq, hq', ↓reduceIte]
        exact ⟨he, hf, hd⟩
    | unlink s =>
      refine ⟨equiv_push he (.unlink s), hf, fun hc t => ?_⟩
      simp only [E3.push, List.mem_filter]
      rw [hd hc t]
    | dispose =>
      exact ⟨equiv_push he .dispose, (fun h => by cases h),
        fun h => by rcases h with h | ⟨h, _⟩ <;> cases h⟩

theorem equiv3_pushAll {x y : E3 S} (h : x.Equiv y) :
    ∀ u : List (VEv S), (u.foldl E3.push x).Equiv (u.foldl E3.push y) := by
  intro u
  induction u generalizing x y with
  | nil => exact h
  | cons e u ih => exact ih (equiv3_push h e)

/-- Unlink each source of `L`. -/
def unlinks (L : List S) : List (VEv S) := L.map fun s => (.ev (.unlink s) : VEv S)

theorem push_unlinks (L : List S) (x : E3 S) :
    ((unlinks L).foldl E3.push x).e.phase = x.e.phase ∧
    ((unlinks L).foldl E3.push x).fresh = x.fresh ∧
    ∀ t, t ∈ ((unlinks L).foldl E3.push x).D ↔ t ∈ x.D ∧ t ∉ L := by
  induction L generalizing x with
  | nil => simp [unlinks]
  | cons s L ih =>
    obtain ⟨h1, h2, h3⟩ := ih (x.push (.ev (.unlink s)))
    simp only [unlinks, List.map_cons, List.foldl_cons] at h1 h2 h3 ⊢
    refine ⟨h1, h2, fun t => ?_⟩
    rw [h3 t]
    simp only [E3.push, List.mem_filter, bne_iff_ne, ne_eq, List.mem_cons, not_or]
    constructor
    · rintro ⟨⟨h₁, h₂⟩, h₃⟩; exact ⟨h₁, h₂, h₃⟩
    · rintro ⟨h₁, h₂, h₃⟩; exact ⟨⟨h₁, h₂⟩, h₃⟩

omit [DecidableEq S] in
theorem due_idle {z : E3 S} (hz : z.e.phase = .idle) (hf : z.fresh = false) :
    z.due = true ↔ ∃ t, t ∈ z.D := by
  unfold E3.due
  rw [hz, hf]
  simp only [Phase.beq_eq, decide_true, Bool.true_and, Bool.false_or]
  exact nonempty_iff _

omit [DecidableEq S] in
theorem due_empty {z : E3 S} (hz : z.e.phase = .idle) (hD : ∀ t, t ∉ z.D) : z.due = z.fresh := by
  unfold E3.due
  rw [hz]
  cases hz' : z.D with
  | nil => simp
  | cons t _ => exact absurd (by rw [hz']; simp) (hD t)

/-- Non-equivalent evidences (of the same phase) are separated now, after
one `ok`, after unlinking some sources, or after unlinking some sources and
one `fail`. -/
theorem equiv3_sep {x y : E3 S} (h : ¬ x.Equiv y) (hp : x.e.phase = y.e.phase) :
    x.out ≠ y.out ∨
    (x.e.phase = .running ∧ (x.push (.ev .ok)).out ≠ (y.push (.ev .ok)).out) ∨
    (∃ L : List S, ((unlinks L).foldl E3.push x).out ≠ ((unlinks L).foldl E3.push y).out) ∨
    (x.e.phase = .running ∧ ∃ L : List S,
      ((unlinks L ++ [(VEv.ev .fail : VEv S)]).foldl E3.push x).out ≠
        ((unlinks L ++ [(VEv.ev .fail : VEv S)]).foldl E3.push y).out) := by
  by_cases he : x.e.Equiv y.e
  · by_cases hf : x.e.phase = .idle → x.fresh = y.fresh
    · have hc : x.e.phase = .running ∨ (x.e.phase = .idle ∧ x.fresh = false) := by
        apply Classical.byContradiction
        intro hn
        exact h ⟨he, hf, fun hc => absurd hc hn⟩
      have hnd : ¬ ∀ s, s ∈ x.D ↔ s ∈ y.D := fun hd => h ⟨he, hf, fun _ => hd⟩
      obtain ⟨s, hs⟩ := Classical.not_forall.mp hnd
      let L := (x.D ++ y.D).filter (· != s)
      have key : ∀ z : E3 S, (∀ t, t ∈ z.D → t ∈ x.D ++ y.D) →
          ((∃ t, t ∈ ((unlinks L).foldl E3.push z).D) ↔ s ∈ z.D) := by
        intro z hz
        simp only [(push_unlinks L z).2.2, L, List.mem_filter, bne_iff_ne, ne_eq, not_and,
          Decidable.not_not]
        constructor
        · rintro ⟨t, ht, ht'⟩; rw [← ht' (hz t ht)]; exact ht
        · intro hs'; exact ⟨s, hs', fun _ => rfl⟩
      have kx := key x (fun t ht => List.mem_append_left _ ht)
      have ky := key y (fun t ht => List.mem_append_right _ ht)
      rcases hc with hr | ⟨hq, hfx⟩
      · right; right; right
        refine ⟨hr, L, fun hout => hs ?_⟩
        have hr' : y.e.phase = .running := hp ▸ hr
        have hdue := congrArg Prod.snd hout
        simp only [List.foldl_append, List.foldl_cons, List.foldl_nil, E3.out] at hdue
        have px := push_unlinks L x
        have py := push_unlinks L y
        have ex : ∀ z : E3 S, z.e.phase = .running →
            ((z.push (.ev .fail)).due = true ↔ ∃ t, t ∈ z.D) := by
          intro z hz
          have : z.push (.ev .fail) = ⟨z.e.push .fail, z.D, false⟩ := by simp [E3.push, hz]
          rw [this]
          exact due_idle (by simp [E.push, hz]) rfl
        rw [← kx, ← ky, ← ex _ (px.1.trans hr), ← ex _ (py.1.trans hr'), hdue]
      · right; right; left
        refine ⟨L, fun hout => hs ?_⟩
        have hdue := congrArg Prod.snd hout
        simp only [E3.out] at hdue
        have px := push_unlinks L x
        have py := push_unlinks L y
        have hfy : y.fresh = false := (hf hq).symm.trans hfx
        rw [← kx, ← ky, ← due_idle (px.1.trans hq) (px.2.1.trans hfx),
          ← due_idle (py.1.trans (hp ▸ hq)) (py.2.1.trans hfy), hdue]
    · have hq : x.e.phase = .idle :=
        Classical.byContradiction fun hn => hf fun h' => absurd h' hn
      have hne : x.fresh ≠ y.fresh := fun he' => hf fun _ => he'
      right; right; left
      refine ⟨x.D ++ y.D, fun hout => hne ?_⟩
      have hdue := congrArg Prod.snd hout
      simp only [E3.out] at hdue
      have px := push_unlinks (x.D ++ y.D) x
      have py := push_unlinks (x.D ++ y.D) y
      rw [due_empty (px.1.trans hq) (fun t ht => ((px.2.2 t).mp ht).2
          (List.mem_append_left _ ((px.2.2 t).mp ht).1)),
        due_empty (py.1.trans (hp ▸ hq)) (fun t ht => ((py.2.2 t).mp ht).2
          (List.mem_append_right _ ((py.2.2 t).mp ht).1)), px.2.1, py.2.1] at hdue
      exact hdue
  · rcases equiv_sep he with hne | ⟨hr, hne⟩
    · left; intro hout; exact hne (congrArg Prod.fst hout)
    · right; left
      refine ⟨hr, fun hout => hne ?_⟩
      have := congrArg Prod.fst hout
      have hr' : y.e.phase = .running := hp ▸ hr
      simpa [E3.push, E3.out, hr, hr'] using this

/-- Two histories are indistinguishable by the reference decisions: after
every common admissible continuation, the machine's readout agrees. -/
def Indist3 (h h' : List (VEv S)) : Prop :=
  ∀ u, Adm3 (h ++ u) → Adm3 (h' ++ u) → (rm (h ++ u)).out = (rm (h' ++ u)).out

theorem adm_unlinks {h : List (VEv S)} (hA : Adm3 h) (L : List S) : Adm3 (h ++ unlinks L) := by
  induction L generalizing h with
  | nil => simpa [unlinks] using hA
  | cons s L ih =>
    have := ih (Adm3.snoc hA (e := .ev (.unlink s)) rfl)
    simpa [unlinks] using this

theorem run_of {h : List (VEv S)} (hA : Adm3 h) (hr : (ev3 h).e.phase = .running) :
    (rm h).run = true :=
  (phase_running.mp ((t3_sim hA).phase.symm.trans hr)).2

/-- R4-T3 (b). The Nerode classes of the reference decisions are exactly
`E3.Equiv`. -/
theorem t3_nerode {h h' : List (VEv S)} (hA : Adm3 h) (hA' : Adm3 h') :
    Indist3 h h' ↔ (ev3 h).Equiv (ev3 h') := by
  have hout : ∀ u, Adm3 (h ++ u) → Adm3 (h' ++ u) → (rm (h ++ u)).out = (rm (h' ++ u)).out →
      (u.foldl E3.push (ev3 h)).out = (u.foldl E3.push (ev3 h')).out := by
    intro u hu hu' he
    rw [t3_spec hu, t3_spec hu', ev3_append, ev3_append] at he
    exact he
  constructor
  · intro hI
    apply Classical.byContradiction
    intro hn
    have hA₀ : Adm3 (h ++ []) := by simpa using hA
    have hA₀' : Adm3 (h' ++ []) := by simpa using hA'
    have h0 := hout [] hA₀ hA₀' (hI [] hA₀ hA₀')
    simp only [List.foldl_nil] at h0
    have hp : (ev3 h).e.phase = (ev3 h').e.phase := congrArg (fun o => o.1.1) h0
    rcases equiv3_sep hn hp with hne | ⟨hr, hne⟩ | ⟨L, hne⟩ | ⟨hr, L, hne⟩
    · exact hne h0
    · have hr' : (ev3 h').e.phase = .running := hp ▸ hr
      have hu := Adm3.snoc hA (e := .ev .ok) (run_of hA hr)
      have hu' := Adm3.snoc hA' (e := .ev .ok) (run_of hA' hr')
      exact hne (hout [.ev .ok] hu hu' (hI _ hu hu'))
    · have hu := adm_unlinks hA L
      have hu' := adm_unlinks hA' L
      exact hne (hout _ hu hu' (hI _ hu hu'))
    · have hr' : (ev3 h').e.phase = .running := hp ▸ hr
      have hu := adm_unlinks hA L
      have hu' := adm_unlinks hA' L
      have hp1 : (ev3 (h ++ unlinks L)).e.phase = .running := by
        rw [ev3_append, (push_unlinks L _).1]; exact hr
      have hp1' : (ev3 (h' ++ unlinks L)).e.phase = .running := by
        rw [ev3_append, (push_unlinks L _).1]; exact hr'
      have hk := Adm3.snoc hu (e := .ev .fail) (run_of hu hp1)
      have hk' := Adm3.snoc hu' (e := .ev .fail) (run_of hu' hp1')
      rw [List.append_assoc] at hk hk'
      exact hne (hout _ hk hk' (hI _ hk hk'))
  · intro hE u hu hu'
    rw [t3_spec hu, t3_spec hu', ev3_append, ev3_append]
    exact equiv3_out (equiv3_pushAll hE u)

/-! ## R4-T3 (c): versions enter as one bit per relation -/

/-- The source of `s` has moved past the one baseline the phase judges it
against. -/
def RM.stale (m : RM S) (s : S) : Prop := ∃ v, (s, v) ∈ m.base ∧ m.w s ≠ v

theorem base_idle {m : RM S} (hq : m.phase = .idle) : m.base = m.retry.getD m.dep := by
  unfold RM.base; rw [hq]

/-- R4-T3 (c). Two machines that agree on the provenance keys, on `fresh`
and on which relations are stale are indistinguishable, whatever versions
they store. The versions stored outside `RM.base` (the committed ones while
running or cold) never matter, and inside it only staleness does. -/
theorem t3_versions {h h' : List (VEv S)} (hA : Adm3 h) (hA' : Adm3 h')
    (hp : (rm h).phase = (rm h').phase)
    (hC : keys (rm h).dep = keys (rm h').dep)
    (hT : (rm h).phase = .running → keys (rm h).next = keys (rm h').next)
    (hR : (rm h).phase = .idle → ∀ s, s ∈ keys (rm h).base ↔ s ∈ keys (rm h').base)
    (hF : (rm h).fresh = (rm h').fresh)
    (hD : ∀ s, (rm h).stale s ↔ (rm h').stale s) : Indist3 h h' := by
  have s₁ := t3_sim hA
  have s₂ := t3_sim hA'
  rw [t3_nerode hA hA']
  refine ⟨⟨?_, ?_, ?_, ?_⟩, ?_, ?_⟩
  · rw [s₁.phase, s₂.phase, hp]
  · rw [s₁.C, s₂.C, hC]
  · intro hq t
    have hq1 : (rm h).phase = .idle := s₁.phase.symm.trans hq
    have hq2 : (rm h').phase = .idle := hp ▸ hq1
    rw [s₁.rel hq1 t, s₂.rel hq2 t, ← base_idle hq1, ← base_idle hq2]
    exact hR hq1 t
  · intro hq
    have hq1 : (rm h).phase = .running := s₁.phase.symm.trans hq
    rw [s₁.T hq1, s₂.T (hp ▸ hq1), hT hq1]
  · intro _; rw [s₁.fresh, s₂.fresh, hF]
  · intro _ t; rw [s₁.D t, s₂.D t]; exact hD t

/-! ## Witnesses -/

/-- A checker for admissibility of a continuation. -/
def admB : List (VEv S) → List (VEv S) → Bool
  | _, [] => true
  | pre, e :: u => legal3 (rm pre) e && admB (pre ++ [e]) u

theorem adm_of_admB {pre : List (VEv S)} (hA : Adm3 pre) :
    ∀ {u : List (VEv S)}, admB pre u = true → Adm3 (pre ++ u) := by
  intro u
  induction u generalizing pre with
  | nil => intro _; simpa using hA
  | cons e u ih =>
    intro hb
    simp only [admB, Bool.and_eq_true] at hb
    have := ih (Adm3.snoc hA hb.1) hb.2
    simpa using this

theorem indist_snoc {h h' : List (VEv S)} (hI : Indist3 h h') (e : VEv S) :
    Indist3 (h ++ [e]) (h' ++ [e]) := by
  intro u hu hu'
  simp only [List.append_assoc, List.cons_append, List.nil_append] at hu hu' ⊢
  exact hI _ hu hu'

section Witnesses

variable (a b : S)

/-- Commit `[a, b]`, change `b`, re-enter, read `a`. -/
def ovl₁ : List (VEv S) :=
  [.ev .start, .ev (.read a), .ev (.read b), .ev .ok, .write b, .ev .start, .ev (.read a)]

/-- The same, except that `a` also changed before re-entry. -/
def ovl₂ : List (VEv S) :=
  [.ev .start, .ev (.read a), .ev (.read b), .ev .ok, .write a, .write b, .ev .start,
   .ev (.read a)]

variable {a b}

private theorem ovl_adm (hab : a ≠ b) : Adm3 (ovl₁ a b) ∧ Adm3 (ovl₂ a b) := by
  have hba : b ≠ a := fun h => hab h.symm
  constructor
  · simpa using adm_of_admB (pre := []) Adm3.nil (u := ovl₁ a b)
      (by simp [ovl₁, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab, hba])
  · simpa using adm_of_admB (pre := []) Adm3.nil (u := ovl₂ a b)
      (by simp [ovl₂, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab, hba])

private theorem ovl_ev (hab : a ≠ b) : ev3 (ovl₁ a b) = ev3 (ovl₂ a b) := by
  have hba : b ≠ a := fun h => hab h.symm
  simp [ovl₁, ovl₂, ev3, E3.zero, E3.push, E.push, E.relv, track, hab, hba]

/-- R4-T3, the overlap `C ∩ T` while running. In both histories `a` is
committed and read again by the open execution. In the first its committed
version equals its tentative one; in the second the committed version is
out of date and the tentative one is newer. No continuation tells them
apart: an overlap relation carries one version, not a committed shadow. -/
theorem t3_committed_dead_running (hab : a ≠ b) :
    (rm (ovl₁ a b)).dep = [(a, 0), (b, 0)] ∧ (rm (ovl₂ a b)).dep = [(a, 0), (b, 0)] ∧
    (rm (ovl₁ a b)).next = [(a, 0)] ∧ (rm (ovl₂ a b)).next = [(a, 1)] ∧
    Indist3 (ovl₁ a b) (ovl₂ a b) := by
  have hba : b ≠ a := fun h => hab h.symm
  obtain ⟨h₁, h₂⟩ := ovl_adm hab
  refine ⟨?_, ?_, ?_, ?_, ?_⟩
  · simp [ovl₁, rm, RM.step, RM.zero, keys, bump, hab, hba]
  · simp [ovl₂, rm, RM.step, RM.zero, keys, bump, hab, hba]
  · simp [ovl₁, rm, RM.step, RM.zero, keys, bump, hab, hba]
  · simp [ovl₂, rm, RM.step, RM.zero, keys, bump, hab, hba]
  · rw [t3_nerode h₁ h₂, ovl_ev hab]; exact E3.equiv_refl _

/-- R4-T3, the committed version after a failure. The spec validates the
committed frontier against `dep` once the cold gate opens; in the first
history `a` validates unchanged, in the second it validates changed. No
continuation tells them apart: the execution is owed anyway (F4), and the
next commit replaces `dep`. -/
theorem t3_committed_dead_cold (hab : a ≠ b) :
    (rm (ovl₁ a b ++ [.ev .fail])).dep = [(a, 0), (b, 0)] ∧
    (rm (ovl₂ a b ++ [.ev .fail])).dep = [(a, 0), (b, 0)] ∧
    (rm (ovl₁ a b ++ [.ev .fail])).w a = 0 ∧ (rm (ovl₂ a b ++ [.ev .fail])).w a = 1 ∧
    Indist3 (ovl₁ a b ++ [.ev .fail]) (ovl₂ a b ++ [.ev .fail]) := by
  have hba : b ≠ a := fun h => hab h.symm
  refine ⟨?_, ?_, ?_, ?_, indist_snoc (t3_committed_dead_running hab).2.2.2.2 _⟩
  · simp [ovl₁, rm, RM.step, RM.zero, keys, bump, hab, hba]
  · simp [ovl₂, rm, RM.step, RM.zero, keys, bump, hab, hba]
  · simp [ovl₁, rm, RM.step, RM.zero, keys, bump, hab, hba]
  · simp [ovl₂, rm, RM.step, RM.zero, keys, bump, hab, hba]

/-- R4-T3, the tentative version is live (P5, W2): a change after the first
observation leaves the watcher due after its commit. -/
theorem t3_tentative_live :
    ¬ Indist3 ([.ev .start, .ev (.read a)] : List (VEv S))
      [.ev .start, .ev (.read a), .write a] := by
  intro hI
  have hu : Adm3 ([.ev .start, .ev (.read a)] ++ [(.ev .ok : VEv S)]) := by
    simpa using adm_of_admB (pre := []) Adm3.nil (u := [.ev .start, .ev (.read a), .ev .ok])
      (by simp [admB, legal3, rm, RM.step, RM.zero, RM.due, keys])
  have hu' : Adm3 ([.ev .start, .ev (.read a), .write a] ++ [(.ev .ok : VEv S)]) := by
    simpa using adm_of_admB (pre := []) Adm3.nil
      (u := [.ev .start, .ev (.read a), .write a, .ev .ok])
      (by simp [admB, legal3, rm, RM.step, RM.zero, RM.due, keys])
  have := congrArg Prod.snd (hI _ hu hu')
  simp [RM.out, RM.due, rm, RM.step, RM.zero, keys, changed, bump] at this

/-- Commit `[a, b]`, then change `b`: the watcher is due. -/
def pre₂ (x y : S) : List (VEv S) := [.ev .start, .ev (.read x), .ev (.read y), .ev .ok, .write y]

/-- Commit `[b]`, then change `b`: `a` is no relation yet. -/
def pre₁ (y : S) : List (VEv S) := [.ev .start, .ev (.read y), .ev .ok, .write y]

/-- R4-A5, first case: a change to `a` after the failed execution read it
leaves the watcher due (P5 survives the failure, F4). -/
theorem t3_owed_survives (hab : a ≠ b) :
    ¬ Indist3 (pre₂ a b ++ [.ev .start, .ev (.read a), .write a, .ev .fail])
      (pre₂ a b ++ [.ev .start, .ev (.read a), .ev .fail]) := by
  have hba : b ≠ a := fun h => hab h.symm
  have h₁ := adm_of_admB (pre := []) Adm3.nil
    (u := pre₂ a b ++ [.ev .start, .ev (.read a), .write a, .ev .fail])
    (by simp [pre₂, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab, hba])
  have h₂ := adm_of_admB (pre := []) Adm3.nil
    (u := pre₂ a b ++ [.ev .start, .ev (.read a), .ev .fail])
    (by simp [pre₂, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab, hba])
  simp only [List.nil_append] at h₁ h₂
  rw [t3_nerode h₁ h₂]
  intro ⟨_, _, hd⟩
  have := hd (Or.inr ⟨by simp [pre₂, ev3, E3.zero, E3.push, E.push, E.relv, track, hab, hba],
    by simp [pre₂, ev3, E3.zero, E3.push, E.push, E.relv, track, hab, hba]⟩) a
  simp [pre₂, ev3, E3.zero, E3.push, E.push, E.relv, track, hab, hba] at this

/-- R4-A5, second case: a change to a committed `a` before the execution's
first read of it is seen by that read and consumed (P3), also when the
execution fails. -/
theorem t3_seen_consumed (hab : a ≠ b) :
    Indist3 (pre₂ a b ++ [.ev .start, .write a, .ev (.read a), .ev .fail])
      (pre₂ a b ++ [.ev .start, .ev (.read a), .ev .fail]) := by
  have hba : b ≠ a := fun h => hab h.symm
  have h₁ := adm_of_admB (pre := []) Adm3.nil
    (u := pre₂ a b ++ [.ev .start, .write a, .ev (.read a), .ev .fail])
    (by simp [pre₂, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab, hba])
  have h₂ := adm_of_admB (pre := []) Adm3.nil
    (u := pre₂ a b ++ [.ev .start, .ev (.read a), .ev .fail])
    (by simp [pre₂, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab, hba])
  simp only [List.nil_append] at h₁ h₂
  rw [t3_nerode h₁ h₂]
  have : ev3 (pre₂ a b ++ [.ev .start, .write a, .ev (.read a), .ev .fail]) =
      ev3 (pre₂ a b ++ [.ev .start, .ev (.read a), .ev .fail]) := by
    simp [pre₂, ev3, E3.zero, E3.push, E.push, E.relv, track, hab, hba]
  rw [this]; exact E3.equiv_refl _

/-- R4-A5, third case: a change to a committed `a` that the failed execution
never read leaves the watcher due (P3: owed work). -/
theorem t3_unread_survives (hab : a ≠ b) :
    ¬ Indist3 (pre₂ a b ++ [.ev .start, .write a, .ev .fail]) (pre₂ a b ++ [.ev .start, .ev .fail]) := by
  have hba : b ≠ a := fun h => hab h.symm
  have h₁ := adm_of_admB (pre := []) Adm3.nil (u := pre₂ a b ++ [.ev .start, .write a, .ev .fail])
    (by simp [pre₂, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab, hba])
  have h₂ := adm_of_admB (pre := []) Adm3.nil (u := pre₂ a b ++ [.ev .start, .ev .fail])
    (by simp [pre₂, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab, hba])
  simp only [List.nil_append] at h₁ h₂
  rw [t3_nerode h₁ h₂]
  intro ⟨_, _, hd⟩
  have := hd (Or.inr ⟨by simp [pre₂, ev3, E3.zero, E3.push, E.push, E.relv, track, hab, hba],
    by simp [pre₂, ev3, E3.zero, E3.push, E.push, E.relv, track, hab, hba]⟩) a
  simp [pre₂, ev3, E3.zero, E3.push, E.push, E.relv, track, hab, hba] at this

/-- R4-A5, control: a change to a source with no relation yet, read after
the change, is seen by that read; the failure keeps nothing of it. -/
theorem t3_new_seen (hab : a ≠ b) :
    Indist3 (pre₁ b ++ [.ev .start, .write a, .ev (.read a), .ev .fail])
      (pre₁ b ++ [.ev .start, .ev (.read a), .ev .fail]) := by
  have h₁ := adm_of_admB (pre := []) Adm3.nil
    (u := pre₁ b ++ [.ev .start, .write a, .ev (.read a), .ev .fail])
    (by simp [pre₁, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab])
  have h₂ := adm_of_admB (pre := []) Adm3.nil (u := pre₁ b ++ [.ev .start, .ev (.read a), .ev .fail])
    (by simp [pre₁, admB, legal3, rm, RM.step, RM.zero, RM.due, keys, changed, bump, hab])
  simp only [List.nil_append] at h₁ h₂
  rw [t3_nerode h₁ h₂]
  have : ev3 (pre₁ b ++ [.ev .start, .write a, .ev (.read a), .ev .fail]) =
      ev3 (pre₁ b ++ [.ev .start, .ev (.read a), .ev .fail]) := by
    simp [pre₁, ev3, E3.zero, E3.push, E.push, E.relv, track, hab]
  rw [this]; exact E3.equiv_refl _

/-- R4-T3, the failure-time version is live: after a failure, a change to a
read source makes the watcher due. -/
theorem t3_retry_live :
    ¬ Indist3 ([.ev .start, .ev (.read a), .ev .fail] : List (VEv S))
      [.ev .start, .ev (.read a), .ev .fail, .write a] := by
  intro hI
  have hu : Adm3 (([.ev .start, .ev (.read a), .ev .fail] : List (VEv S)) ++ []) := by
    simpa using adm_of_admB (pre := []) Adm3.nil (u := [.ev .start, .ev (.read a), .ev .fail])
      (by simp [admB, legal3, rm, RM.step, RM.zero, RM.due, keys])
  have hu' : Adm3 (([.ev .start, .ev (.read a), .ev .fail, .write a] : List (VEv S)) ++ []) := by
    simpa using adm_of_admB (pre := []) Adm3.nil
      (u := [.ev .start, .ev (.read a), .ev .fail, .write a])
      (by simp [admB, legal3, rm, RM.step, RM.zero, RM.due, keys])
  have := congrArg Prod.snd (hI _ hu hu')
  simp [RM.out, RM.due, rm, RM.step, RM.zero, keys, changed, bump, snap, merge] at this

end Witnesses

end QuantEvidence.R4
