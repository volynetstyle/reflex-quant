import QuantEvidence.R4.T3
import QuantEvidence.R4.Trial

/-!
# H-vcomp: order and versions as a reduced product

Spec §10.1, §13. R4-T3 keeps, per relation, one staleness bit against one
live baseline (`RM.base`); G-representation keeps the open order as `(C, κ,
Δ)` (`Trial.lean`). This file shows that the two are not independent
coordinates: they share one, the first read.

On R4-T3's reference machine (`RM`):

* HVC-T1 `hvc_t1`: while running, membership in `T` alone selects the live
  baseline of a relation: `(s, v)` is live iff `s ∈ T` and `v` is its first
  observation, or `s ∉ T`, `s ∈ C` and `v` is its start version. No live
  start version on `T`, no first observation off `T`.
* HVC-T2 `hvc_t2_first`, `hvc_t2_reread`: a first read of `s` replaces the
  baseline of `s` by the current version and leaves every other baseline;
  a re-read changes nothing.
* HVC-T3 `hvc_t3`: `fail` keeps the baseline list unchanged, as the retry
  baseline, and keeps no record of where each entry came from: the first
  observations and the start versions are dropped.
* HVC-T4 `hvc_t4`: `ok` makes the first observations the committed
  baseline: the live baseline restricted to `T`.

On the evidence:

* HVC-T5 `hvc_t5_sim`, `hvc_t5`, `hvc_compat`: the joint evidence `J`, the
  representation `Tr` plus R4-T3's stale list `D` and `fresh`, with no field
  saying which baseline is active, represents R4-T3's evidence on every
  history, and equal joint evidences are indistinguishable. Its reachable
  states satisfy a compatibility relation (a stale relation is live), so
  the joint space is a proper part of the product.
* `unlink_keeps_baseline` (on the admissible history `wit`, `wit_adm`):
  `unlink` re-normalizes the order residual to `[]` without moving a
  first-read relation back to its start version.

Not shown: that every compatible pair is reachable, and anything about how
a runtime stores these coordinates.
-/

namespace QuantEvidence.R4

variable {S : Type} [DecidableEq S]

/-! ## The reference machine -/

/-- HVC-T1. While running, `T` selects the live baseline of each relation. -/
theorem hvc_t1 {h : List (VEv S)} (hA : Adm3 h) (hr : (rm h).phase = .running) (s : S) (v : Nat) :
    (s, v) ∈ (rm h).base ↔
      (s ∈ (ev3 h).e.T ∧ (s, v) ∈ (rm h).next) ∨
      (s ∉ (ev3 h).e.T ∧ s ∈ (ev3 h).e.C ∧ (s, v) ∈ (rm h).startv) := by
  have sim := t3_sim hA
  rw [base_running hr, mem_merge, sim.T hr, sim.C, ← sim.SV hr]
  constructor
  · rintro (h₁ | ⟨h₁, h₂⟩)
    · exact Or.inl ⟨mem_keys.2 ⟨v, h₁⟩, h₁⟩
    · exact Or.inr ⟨h₂, mem_keys.2 ⟨v, h₁⟩, h₁⟩
  · rintro (⟨-, h₁⟩ | ⟨h₁, -, h₂⟩)
    · exact Or.inl h₁
    · exact Or.inr ⟨h₂, h₁⟩

/-- HVC-T2, first read. -/
theorem hvc_t2_first (m : RM S) (hr : m.phase = .running) (s : S) (hs : s ∉ keys m.next)
    (t : S) (v : Nat) :
    (t, v) ∈ (m.step (.ev (.read s))).base ↔ if t = s then v = m.w s else (t, v) ∈ m.base := by
  have hrun := (phase_running.1 hr).2
  have hstep : m.step (.ev (.read s)) = { m with next := m.next ++ [(s, m.w s)] } := by
    simp [RM.step, hrun, hs]
  have hr' : (m.step (.ev (.read s))).phase = .running := by rw [hstep]; exact hr
  rw [base_running hr', base_running hr, hstep]
  simp only [mem_merge, List.mem_append, List.mem_singleton, Prod.mk.injEq, mem_keys_snoc]
  by_cases ht : t = s
  · subst ht
    simp only [↓reduceIte, true_and, or_true, not_true_eq_false, and_false, or_false]
    constructor
    · rintro (h | h)
      · exact absurd (mem_keys.2 ⟨v, h⟩) hs
      · exact h
    · exact Or.inr
  · simp [ht]

/-- HVC-T2, re-read. -/
theorem hvc_t2_reread (m : RM S) (s : S) (hs : s ∈ keys m.next) :
    m.step (.ev (.read s)) = m := by
  simp only [RM.step, ite_eq_left_of_eq_true _ _ (eq_true hs)]
  split <;> rfl

/-- HVC-T3. `fail` keeps the live baseline as the retry baseline, and drops
the two lists it came from. -/
theorem hvc_t3 (m : RM S) (hr : m.phase = .running) :
    (m.step (.ev .fail)).phase = .idle ∧ (m.step (.ev .fail)).base = m.base ∧
      (m.step (.ev .fail)).next = [] ∧ (m.step (.ev .fail)).startv = [] := by
  obtain ⟨ha, hrun⟩ := phase_running.1 hr
  have hq : (m.step (.ev .fail)).phase = .idle := by
    simp [RM.step, hrun, RM.phase, ha]
  refine ⟨hq, ?_, by simp [RM.step, hrun], by simp [RM.step, hrun]⟩
  rw [base_idle hq, base_running hr]
  simp [RM.step, hrun]

/-- HVC-T4. `ok` makes the first observations the committed baseline, which
is the live baseline restricted to `T`. -/
theorem hvc_t4 {h : List (VEv S)} (hA : Adm3 h) (hr : (rm h).phase = .running) :
    ((rm h).step (.ev .ok)).base = (rm h).next ∧
      ∀ s v, (s, v) ∈ (rm h).next ↔ (s, v) ∈ (rm h).base ∧ s ∈ (ev3 h).e.T := by
  obtain ⟨ha, hrun⟩ := phase_running.1 hr
  have hq : ((rm h).step (.ev .ok)).phase = .idle := by
    simp [RM.step, hrun, RM.phase, ha]
  refine ⟨?_, fun s v => ?_⟩
  · rw [base_idle hq]; simp [RM.step, hrun]
  · rw [hvc_t1 hA hr, (t3_sim hA).T hr]
    constructor
    · intro h₁; exact ⟨Or.inl ⟨mem_keys.2 ⟨v, h₁⟩, h₁⟩, mem_keys.2 ⟨v, h₁⟩⟩
    · rintro ⟨(⟨-, h₁⟩ | ⟨h₁, -⟩), h₂⟩
      · exact h₁
      · exact absurd h₂ h₁

/-! ## The joint evidence (HVC-T5) -/

/-- The joint evidence: the trial representation, the relations stale against
their live baseline, and whether no execution has started. Which baseline is
live is not stored: membership in the decoded `T` decides it (HVC-T1). -/
structure J (S : Type) where
  tr : Tr S
  D : List S
  fresh : Bool

/-- A relation whose change can matter: live in the phase's relation set. -/
def J.live (j : J S) (s : S) : Bool :=
  match j.tr.phase with
  | .running => decide (s ∈ j.tr.C) || decide (s ∈ j.tr.T)
  | .idle => decide (s ∈ j.tr.C) || decide (s ∈ j.tr.Δ)
  | .disposed => false

def J.push (j : J S) : VEv S → J S
  | .write s => if j.live s then ⟨j.tr, s :: j.D, j.fresh⟩ else j
  | .ev .start => ⟨j.tr.push .start, [], false⟩
  -- one test, two projections: the order (Tr) and the baseline (D)
  | .ev (.read s) =>
    if j.tr.phase = .running ∧ s ∉ j.tr.T then ⟨j.tr.push (.read s), j.D.filter (· != s), j.fresh⟩
    else ⟨j.tr.push (.read s), j.D, j.fresh⟩
  | .ev .ok =>
    if j.tr.phase = .running then ⟨j.tr.push .ok, j.D.filter (fun t => decide (t ∈ j.tr.T)), false⟩
    else j
  | .ev .fail => if j.tr.phase = .running then ⟨j.tr.push .fail, j.D, false⟩ else j
  | .ev (.unlink s) => ⟨j.tr.push (.unlink s), j.D.filter (· != s), j.fresh⟩
  | .ev .dispose => ⟨j.tr.push .dispose, [], false⟩

def joint (h : List (VEv S)) : J S := h.foldl J.push ⟨⟨.idle, [], 0, []⟩, [], true⟩

def JSim (j : J S) (x : E3 S) : Prop := TrSim j.tr x.e ∧ j.D = x.D ∧ j.fresh = x.fresh

theorem live_eq {j : J S} {x : E3 S} (h : JSim j x) (s : S) : j.live s = x.e.relv s := by
  have hT := trSim_T h.1
  obtain ⟨⟨hp, hC, -, hI⟩, -, -⟩ := h
  unfold J.live E.relv
  rw [hp]
  cases hq : x.e.phase with
  | running => simp only [hC, hT hq]
  | idle =>
    have := hI hq s
    apply Bool.eq_iff_iff.2
    simp only [Bool.or_eq_true, decide_eq_true_eq]
    exact this.symm
  | disposed => rfl

theorem jsim_push {j : J S} {x : E3 S} (h : JSim j x) (e : VEv S) : JSim (j.push e) (x.push e) := by
  have hT := trSim_T h.1
  have hp := h.1.1
  obtain ⟨htr, hD, hF⟩ := h
  cases e with
  | write s =>
    simp only [J.push, E3.push, live_eq ⟨htr, hD, hF⟩ s]
    split
    · exact ⟨htr, by rw [hD], hF⟩
    · exact ⟨htr, hD, hF⟩
  | ev e =>
    cases e with
    | start => exact ⟨trSim_push htr _, rfl, rfl⟩
    | dispose => exact ⟨trSim_push htr _, rfl, rfl⟩
    | unlink s => exact ⟨trSim_push htr _, by simp only [J.push, E3.push]; rw [hD], hF⟩
    | read s =>
      have hc : (j.tr.phase = .running ∧ s ∉ j.tr.T) ↔ (x.e.phase = .running ∧ s ∉ x.e.T) := by
        rw [hp]
        constructor
        · rintro ⟨h₁, h₂⟩; exact ⟨h₁, by rw [← hT h₁]; exact h₂⟩
        · rintro ⟨h₁, h₂⟩; exact ⟨h₁, by rw [hT h₁]; exact h₂⟩
      simp only [J.push, E3.push]
      by_cases hq : x.e.phase = .running ∧ s ∉ x.e.T
      · rw [ite_eq_left_of_eq_true _ _ (eq_true (hc.2 hq)), ite_eq_left_of_eq_true _ _ (eq_true hq)]
        exact ⟨trSim_push htr _, by rw [hD], hF⟩
      · rw [ite_eq_right_of_eq_false _ _ (eq_false (fun h' => hq (hc.1 h'))), ite_eq_right_of_eq_false _ _ (eq_false hq)]
        exact ⟨trSim_push htr _, hD, hF⟩
    | ok =>
      simp only [J.push, E3.push]
      by_cases hq : x.e.phase = .running
      · rw [ite_eq_left_of_eq_true _ _ (eq_true (hp.trans hq)), ite_eq_left_of_eq_true _ _ (eq_true hq)]
        refine ⟨trSim_push htr _, ?_, rfl⟩
        rw [hD, hT hq]
      · rw [ite_eq_right_of_eq_false _ _ (eq_false (fun h' => hq (hp.symm.trans h'))), ite_eq_right_of_eq_false _ _ (eq_false hq)]
        exact ⟨htr, hD, hF⟩
    | fail =>
      simp only [J.push, E3.push]
      by_cases hq : x.e.phase = .running
      · rw [ite_eq_left_of_eq_true _ _ (eq_true (hp.trans hq)), ite_eq_left_of_eq_true _ _ (eq_true hq)]
        exact ⟨trSim_push htr _, hD, rfl⟩
      · rw [ite_eq_right_of_eq_false _ _ (eq_false (fun h' => hq (hp.symm.trans h'))), ite_eq_right_of_eq_false _ _ (eq_false hq)]
        exact ⟨htr, hD, hF⟩

/-- HVC-T5 (representation). On every history the joint evidence stands for
R4-T3's evidence: the trial representation for `E`, and `D`, `fresh`
literally. -/
theorem hvc_t5_sim (h : List (VEv S)) : JSim (joint h) (ev3 h) := by
  have : ∀ (u : List (VEv S)) (j : J S) (x : E3 S), JSim j x →
      JSim (u.foldl J.push j) (u.foldl E3.push x) := by
    intro u
    induction u with
    | nil => intro j x h; exact h
    | cons e u ih => intro j x h; exact ih _ _ (jsim_push h e)
  exact this h _ _ ⟨TrSim.mk' rfl rfl (by intro h; cases h) (fun _ _ => Iff.rfl), rfl, rfl⟩

/-- HVC-T5 (sufficiency). Equal joint evidences give indistinguishable
histories: no coordinate beyond the trial representation and R4-T3's
staleness is needed, and none says which baseline is live. -/
theorem hvc_t5 {h h' : List (VEv S)} (hA : Adm3 h) (hA' : Adm3 h') (he : joint h = joint h') :
    Indist3 h h' := by
  rw [t3_nerode hA hA']
  obtain ⟨⟨p₁, c₁, -, i₁⟩, d₁, f₁⟩ := hvc_t5_sim h
  obtain ⟨⟨p₂, c₂, -, i₂⟩, d₂, f₂⟩ := hvc_t5_sim h'
  have hp : (ev3 h).e.phase = (ev3 h').e.phase := by rw [← p₁, ← p₂, he]
  refine ⟨⟨hp, by rw [← c₁, ← c₂, he], fun hi s => ?_, fun hr => ?_⟩, fun _ => ?_, fun _ s => ?_⟩
  · rw [i₁ hi s, i₂ (hp ▸ hi) s, he]
  · rw [← trSim_T (hvc_t5_sim h).1 hr, ← trSim_T (hvc_t5_sim h').1 (hp ▸ hr), he]
  · rw [← f₁, ← f₂, he]
  · rw [← d₁, ← d₂, he]

/-- HVC-T5 (compatibility). On reachable states a stale relation is live, so
the joint space is a proper part of the product of order and staleness. -/
theorem hvc_compat {h : List (VEv S)} (hA : Adm3 h) (s : S) (hs : s ∈ (joint h).D) :
    (joint h).live s = true := by
  have sim := t3_sim hA
  have js := hvc_t5_sim h
  rw [live_eq js]
  rw [js.2.1, sim.D] at hs
  obtain ⟨v, hv, -⟩ := hs
  unfold E.relv
  rw [sim.phase]
  cases hq : (rm h).phase with
  | running =>
    rcases (hvc_t1 hA hq s v).1 hv with ⟨h₁, -⟩ | ⟨-, h₁, -⟩ <;> simp [h₁]
  | idle =>
    have := (sim.rel hq s).2 (by rw [← base_idle hq]; exact mem_keys.2 ⟨v, hv⟩)
    rcases this with h₁ | h₁ <;> simp [h₁]
  | disposed =>
    unfold RM.base at hv; rw [hq] at hv; cases hv

/-! ## `unlink` across both coordinates -/

/-- The history of the witness: commit `[a, b]`; a write to `a` makes the
watcher due; a run starts (start versions `a ↦ 1`, `b ↦ 0`), `b` is written
during it and then read first (`b ↦ 1`, its first observation). Then `a` is
unlinked. -/
def wit (a b : S) : List (VEv S) :=
  [.ev .start, .ev (.read a), .ev (.read b), .ev .ok, .write a, .ev .start, .write b,
   .ev (.read b), .ev (.unlink a)]

/-- Before `unlink a`, `C = [a, b]`, `T = [b]`: the order residual is `[b]`.
After it, `C = [b] = T` and the residual is empty, yet the baseline of `b` is
still its first observation `1`, not its start version `0`: `b` is not
stale, the live baseline is `[(b, 1)]`, and the start version `(b, 0)` is
still stored, unused. Normalizing the order does not roll back the version. -/
theorem unlink_keeps_baseline {a b : S} (hab : a ≠ b) :
    (joint ((wit a b).dropLast)).tr.Δ = [b] ∧
    (joint (wit a b)).tr.Δ = [] ∧ b ∉ (joint (wit a b)).D ∧
    (rm (wit a b)).base = [(b, 1)] ∧ (rm (wit a b)).startv = [(b, 0)] := by
  have hba : b ≠ a := fun h => hab h.symm
  refine ⟨?_, ?_, ?_, ?_, ?_⟩ <;>
    simp [wit, joint, J.push, J.live, Tr.push, Tr.T, decodeT, resid, alignLen, rm, RM.step,
      RM.zero, RM.base, RM.phase, merge, snap, keys, bump, drop, hab, hba]
/-- A checker for admissible extensions. -/
def admB3 : RM S → List (VEv S) → Bool
  | _, [] => true
  | m, e :: l => legal3 m e && admB3 (m.step e) l

theorem adm3_of_admB3 : ∀ (l h : List (VEv S)), Adm3 h → admB3 (rm h) l = true → Adm3 (h ++ l)
  | [], h, hA, _ => by simpa using hA
  | e :: l, h, hA, hb => by
    simp only [admB3, Bool.and_eq_true] at hb
    have hA' := Adm3.snoc hA hb.1
    have := adm3_of_admB3 l (h ++ [e]) hA' (by rw [rm_snoc]; exact hb.2)
    simpa using this

/-- The witness is a run of R4-T3's machine. -/
theorem wit_adm {a b : S} (hab : a ≠ b) : Adm3 (wit a b) := by
  have hba : b ≠ a := fun h => hab h.symm
  have := adm3_of_admB3 (wit a b) [] Adm3.nil (by
    simp [admB3, wit, legal3, rm, RM.step, RM.zero, RM.due, changed, snap, keys, bump, hba])
  simpa using this

end QuantEvidence.R4
