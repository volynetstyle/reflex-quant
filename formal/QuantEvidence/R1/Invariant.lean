import QuantEvidence.R1.Lemmas

/-!
# R1: the phase invariant

One invariant relates the evidence fold `full` and the reference fold
`refFold` on every partial history, in every phase of an activation. Its
central clause is

    owes t = ¬hasRun ∨ b

In an activation, `owes t` is by definition "a change after the first read of
the current activation", so this one clause states the meaning of `b` in
every phase. The other clauses are what that needs.

The invariant is preserved by every event that is well placed for its phase
(`ok`: reads only inside an activation; the body returns only after reading
`s`). That every partial history is well placed is proved once, from the
shape of one stimulus's response.
-/

set_option linter.unusedSimpArgs false

namespace QuantEvidence.R1

/-! ## Well-placed events -/

/-- An event is well placed for the base before it. -/
def ok (k : K0) : Ev → Prop
  | .read _ => k.busy = true
  | .exit _ => k.busy = true ∧ k.readNow = true
  | _ => True

/-- Traces whose every event is well placed. -/
inductive WF : List Ev → Prop
  | nil : WF []
  | snoc {t : List Ev} {e : Ev} : WF t → ok (πK₀ t) e → WF (t ++ [e])

theorem full_snoc (t : List Ev) (e : Ev) : full (t ++ [e]) = (full t).push e := by
  simp [full, List.foldl_append]

theorem refFold_snoc (t : List Ev) (e : Ev) : refFold (t ++ [e]) = (refFold t).push e := by
  simp [refFold, List.foldl_append]

theorem foldl_push_k (f : Full) (x : List Ev) :
    (x.foldl Full.push f).k = x.foldl k0Step f.k := by
  induction x generalizing f with
  | nil => rfl
  | cons e x ih => simp [ih, Full.push]

theorem πK₀_append (h x : List Ev) : πK₀ (h ++ x) = x.foldl k0Step (πK₀ h) := by
  simp [πK₀, full, List.foldl_append, foldl_push_k]

/-! ## The invariant -/

structure Inv (f : Full) (x : Ref) : Prop where
  es : x.es = f.k.hasRun
  busy_run : f.k.busy = true → f.k.hasRun = true
  ar_run : f.k.hasRun = true → x.ar = (f.k.readNow || !f.k.busy)
  ar_norun : f.k.hasRun = false → x.ar = false
  unread : f.k.busy = true → f.k.readNow = false → f.b = false
  owes : x.ow = (!f.k.hasRun || f.b)
  sv : x.sv = f.k.s
  readNow : f.k.readNow = (f.k.busy && f.readInAttempt)
  fo_le : f.firstObs ≤ f.ver
  bit : f.b = ((f.k.readNow || !f.k.busy) && decide (f.firstObs < f.ver))

theorem inv_init : Inv {} {} := by
  constructor <;> simp

theorem inv_push (f : Full) (x : Ref) (e : Ev) (hi : Inv f x) (hok : ok f.k e) :
    Inv (f.push e) (x.push e) := by
  obtain ⟨hes, hbr, harr, harn, hun, how, hsv, hrn, hfo, hbit⟩ := hi
  rcases f with ⟨⟨s, cval, hasRun, busy, readNow⟩, bt, ver, lastObs, fo, rIA, wIA⟩
  rcases x with ⟨es, ar, ow, sv⟩
  simp only at hes hbr harr harn hun how hsv hrn hfo hbit hok
  subst how
  rw [hbit] at hun ⊢; clear hbit
  rw [hrn] at hun harr hok ⊢; clear hrn
  cases hes
  cases hsv
  have hlt1 : decide (fo < ver + 1) = true := by simp; omega
  have hlt2 : decide (ver < ver) = false := by simp
  rcases e with (_ | w) | _ | r | w | n | n
  all_goals simp only [ok] at hok
  · -- demand
    constructor <;>
      simp only [Full.push, Ref.push, k0Step, bStep, writeVal, verStep, firstObsStep, readInAttemptStep] <;>
      first
        | rfl
        | assumption
        | omega
        | (split <;> omega)
        | (cases busy <;> cases rIA <;> (try simp only [Bool.false_eq_true, ↓reduceIte, hlt1, hlt2, bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, bne_self_eq_false, not_true_eq_false, eq_self_iff_true]) <;>
           clear hlt1 hlt2 hfo <;>
           generalize decide (fo < ver) = d at * <;>
           cases d <;> cases hasRun <;> cases ar <;> (revert hbr hun harn harr; decide))
  · -- top-level write
    constructor <;>
      simp only [Full.push, Ref.push, k0Step, bStep, writeVal, verStep, firstObsStep, readInAttemptStep] <;>
      first
        | rfl
        | assumption
        | omega
        | (split <;> omega)
        | (cases w <;> cases s <;> cases busy <;> cases rIA <;> (try simp only [Bool.false_eq_true, ↓reduceIte, hlt1, hlt2, bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, bne_self_eq_false, not_true_eq_false, eq_self_iff_true]) <;>
           clear hlt1 hlt2 hfo <;>
           generalize decide (fo < ver) = d at * <;>
           cases d <;> cases hasRun <;> cases ar <;> (revert hbr hun harn harr; decide))
  · -- enter
    constructor <;>
      simp only [Full.push, Ref.push, k0Step, bStep, writeVal, verStep, firstObsStep, readInAttemptStep] <;>
      first
        | rfl
        | assumption
        | omega
        | (split <;> omega)
        | (cases busy <;> cases rIA <;> (try simp only [Bool.false_eq_true, ↓reduceIte, hlt1, hlt2, bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, bne_self_eq_false, not_true_eq_false, eq_self_iff_true]) <;>
           clear hlt1 hlt2 hfo <;>
           generalize decide (fo < ver) = d at * <;>
           cases d <;> cases hasRun <;> cases ar <;> (revert hbr hun harn harr; decide))
  · -- read
    subst hok
    constructor <;>
      simp only [Full.push, Ref.push, k0Step, bStep, writeVal, verStep, firstObsStep, readInAttemptStep] <;>
      first
        | rfl
        | assumption
        | omega
        | (split <;> omega)
        | (cases rIA <;> (try simp only [Bool.false_eq_true, ↓reduceIte, hlt1, hlt2, bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, bne_self_eq_false, not_true_eq_false, eq_self_iff_true]) <;>
           clear hlt1 hlt2 hfo <;>
           generalize decide (fo < ver) = d at * <;>
           cases d <;> cases hasRun <;> cases ar <;> (revert hbr hun harn harr; decide))
  · -- body write
    constructor <;>
      simp only [Full.push, Ref.push, k0Step, bStep, writeVal, verStep, firstObsStep, readInAttemptStep] <;>
      first
        | rfl
        | assumption
        | omega
        | (split <;> omega)
        | (cases w <;> cases s <;> cases busy <;> cases rIA <;> (try simp only [Bool.false_eq_true, ↓reduceIte, hlt1, hlt2, bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, bne_self_eq_false, not_true_eq_false, eq_self_iff_true]) <;>
           clear hlt1 hlt2 hfo <;>
           generalize decide (fo < ver) = d at * <;>
           cases d <;> cases hasRun <;> cases ar <;> (revert hbr hun harn harr; decide))
  · -- exit
    obtain ⟨rfl, hr⟩ := hok
    cases rIA <;> simp at hr
    constructor <;>
      simp only [Full.push, Ref.push, k0Step, bStep, writeVal, verStep, firstObsStep, readInAttemptStep] <;>
      first
        | rfl
        | assumption
        | omega
        | (split <;> omega)
        | ((try simp only [Bool.false_eq_true, ↓reduceIte, hlt1, hlt2, bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, bne_self_eq_false, not_true_eq_false, eq_self_iff_true]) <;>
           clear hlt1 hlt2 hfo <;>
           generalize decide (fo < ver) = d at * <;>
           cases d <;> cases hasRun <;> cases ar <;> (revert hbr hun harn harr; decide))
  · -- value
    constructor <;>
      simp only [Full.push, Ref.push, k0Step, bStep, writeVal, verStep, firstObsStep, readInAttemptStep] <;>
      first
        | rfl
        | assumption
        | omega
        | (split <;> omega)
        | (cases busy <;> cases rIA <;> (try simp only [Bool.false_eq_true, ↓reduceIte, hlt1, hlt2, bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, bne_self_eq_false, not_true_eq_false, eq_self_iff_true]) <;>
           clear hlt1 hlt2 hfo <;>
           generalize decide (fo < ver) = d at * <;>
           cases d <;> cases hasRun <;> cases ar <;> (revert hbr hun harn harr; decide))

theorem wf_inv {t : List Ev} (h : WF t) : Inv (full t) (refFold t) := by
  induction h with
  | nil => exact inv_init
  | snoc _ hok ih =>
    rw [full_snoc, refFold_snoc]
    exact inv_push _ _ _ ih hok

/-! ## Partial histories are well placed -/

/-- Every event of `w`, run from base `k`, is well placed. -/
def okRun : K0 → List Ev → Prop
  | _, [] => True
  | k, e :: w => ok k e ∧ okRun (k0Step k e) w

theorem wf_append {h : List Ev} (hw : WF h) :
    ∀ {w : List Ev}, okRun (πK₀ h) w → ∀ x, x <+: w → WF (h ++ x) := by
  intro w
  induction w generalizing h with
  | nil =>
    intro _ x hx
    rw [List.prefix_nil.mp hx, List.append_nil]; exact hw
  | cons e w ih =>
    intro ho x hx
    obtain ⟨hok, ho'⟩ := ho
    rcases prefix_cons_cases hx with rfl | ⟨x', rfl, hx'⟩
    · simpa using hw
    · have hw' : WF (h ++ [e]) := WF.snoc hw hok
      have := ih hw' (by rw [πK₀_append]; exact ho') x' hx'
      simpa using this

theorem okRun_stepOut (k : K0) (hb : k.busy = false) (ow v : Bool) (n : Nat) (m : Mode)
    (a : Stim) :
    okRun k (stepOut ow v n m a) ∧ ((stepOut ow v n m a).foldl k0Step k).busy = false := by
  cases a <;> cases ow <;> cases m <;>
    simp [okRun, ok, k0Step, stepOut, bodyTrace, hb]

theorem reach_wf {h : List frame.Ev} (hr : frame.Reach () h) :
    (∀ t, t <+: h → WF t) ∧ (πK₀ h).busy = false := by
  induction hr with
  | nil =>
    refine ⟨fun t ht => ?_, rfl⟩
    rw [List.prefix_nil.mp ht]; exact WF.nil
  | @step h w a m _ hs ih =>
    obtain ⟨hpre, hb⟩ := ih
    have hw : w = stepOut (owes h) (sval h) (lastValue h) m a := by
      have := hs; simp only [frame] at this; rw [step_eq] at this
      exact (Option.some.inj this).symm
    obtain ⟨ho, hb'⟩ := okRun_stepOut _ hb (owes h) (sval h) (lastValue h) m a
    rw [← hw] at ho hb'
    refine ⟨fun t ht => ?_, by rw [πK₀_append]; exact hb'⟩
    rcases prefix_append_cases ht with hl | ⟨x, hx, rfl⟩
    · exact hpre t hl
    · exact wf_append (hpre h (List.prefix_refl h)) ho x hx

theorem partial_wf {t : List Ev} (hp : frame.IsPartial () t) : WF t := by
  obtain ⟨u, hr, ht⟩ := hp
  exact (reach_wf hr).1 t ht

theorem wf_snoc_inv {t : List Ev} {e : Ev} (h : WF (t ++ [e])) : WF t ∧ ok (πK₀ t) e := by
  generalize hl : t ++ [e] = l at h
  cases h with
  | nil => simp at hl
  | snoc hw hok =>
    have h2 := List.append_inj' hl rfl
    obtain ⟨rfl, he⟩ := h2
    simp only [List.cons.injEq, and_true] at he
    subst he
    exact ⟨hw, hok⟩

/-- The phase invariant on every partial history. -/
theorem partial_inv {t : List Ev} (hp : frame.IsPartial () t) : Inv (full t) (refFold t) :=
  wf_inv (partial_wf hp)

end QuantEvidence.R1
