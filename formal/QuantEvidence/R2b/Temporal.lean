import QuantEvidence.R2b.Order

/-!
# R2b: L-T2.9 (temporal validity of pure answers)

Spec §3.8 (L-ord-2), §9.4, CONTRACT D6. A different mechanism from L-T2.8:
there the order of effectful probes is forced; here a pure answer about a
relation has a lifetime, bounded by the next pull that may write.

* (a) Pure probes commute: they change nothing.
* (b) The reference walk never reopens a passed relation: from cursor `i`,
  every step is at a position `≥ i`.
* (c) Ahead (`j > i`): for every such pair some program's `pull(eᵢ)` changes the
  answer about `eⱼ`, so a pre-pull answer is not the reference judgement, and
  a strategy that reuses it is incorrect even though its effectful pulls are
  exactly D1's.
* (d) Passed (`j < i`): a write to `eⱼ` during `pull(eᵢ)` leaves the current
  pass's verdict alone and is owed to the next demand.
* (e) `j = i`: the pull's answer judges the relation for this pass; a write
  the source's own callbacks make to its dependencies is owed to the next
  demand, like (d). After `threw` the next demand runs the source again.

What the reference needs to carry across a pass is therefore the world
(pending flags and facts) and the cursor. The judgement of every passed
relation is "unchanged" (the walk stops at the first change), so it carries no
information, and one fact vector holds both "judged unchanged now" and "owed
next" once the cursor is known.
-/

namespace QuantEvidence.R2b

variable {d : Nat} {W : Type}

/-! ## (a) Pure probes commute -/

theorem probe_pure (O : Oracle d W) (j : Fin d) (c : Cfg d W) :
    (sem O (.probe j) c).2 = (c, []) := rfl

theorem t2_9_commute (O : Oracle d W) (j k : Fin d) (c : Cfg d W) :
    (sem O (.probe j) (sem O (.probe k) c).2.1).1 = (sem O (.probe j) c).1 ∧
    (sem O (.probe k) (sem O (.probe j) c).2.1).1 = (sem O (.probe k) c).1 := ⟨rfl, rfl⟩

/-! ## (b) No reopening -/

/-- The relation an action reads, if any (`member` reads the evidence list). -/
def pos : Act d → Option (Fin d)
  | .probe i => some i
  | .readMark i => some i
  | .pull i => some i
  | .member _ => none

theorem t2_9_no_reopen (O : Oracle d W) :
    ∀ n i (c : Cfg d W), d - i = n →
      ∀ a ∈ ((sys O).run (walkFrom i) c).acts, ∀ j ∈ pos a, i ≤ j.val := by
  intro n
  induction n with
  | zero =>
    intro i c hn a ha
    rw [walkFrom] at ha
    simp [show ¬ i < d by omega, ProbeSys.run] at ha
  | succ n ih =>
    intro i c hn a ha
    have hi : i < d := by omega
    rw [walkFrom] at ha
    simp only [hi, ↓reduceDIte] at ha
    have step : ∀ c', ∀ a ∈ ((sys O).run (walkFrom (i + 1)) c').acts, ∀ j ∈ pos a, i ≤ j.val :=
      fun c' a ha j hj => Nat.le_of_succ_le (ih (i + 1) c' (by omega) a ha j hj)
    have here : ∀ j ∈ (some ⟨i, hi⟩ : Option (Fin d)), i ≤ j.val := by
      intro j hj; cases hj; exact Nat.le_refl _
    cases hpc : c.pending ⟨i, hi⟩
    · cases hxc : c.x ⟨i, hi⟩
      · simp only [ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true, ↓reduceIte,
          List.mem_cons] at ha
        rcases ha with rfl | ha
        · exact here
        · exact step c a ha
      · simp only [ProbeSys.run, sem, hpc, hxc, List.mem_cons] at ha
        rcases ha with rfl | ha
        · exact here
        · simp [ProbeSys.run] at ha
    · rcases hO : O.run ⟨i, hi⟩ c with ⟨r, c', τ, m⟩
      cases r <;>
        simp only [ProbeSys.run, sem, hpc, hO, ↓reduceIte, List.mem_cons] at ha
      · rcases ha with rfl | rfl | ha
        · exact here
        · exact here
        · exact step _ a ha
      all_goals
        simp at ha
        rcases ha with rfl | rfl <;> exact here

/-! ## A writing program -/

/-- The source `i₀`'s callbacks write the source of relation `jw` (its fact
becomes 1) and answer `r`; every other source answers `r` and writes nothing.
Every source announces itself and is left settled. -/
def writer (i₀ jw : Fin d) (r : Res) : Oracle d W :=
  ⟨fun i c => ⟨r, (if i = i₀ then { settled i c with x := upd c.x jw true } else settled i c),
    [.enter i], if i = i₀ then [jw] else []⟩⟩

/-- All relations settled and unchanged, except `i`, which is pending. -/
def onePending (i : Fin d) : Cfg d Unit :=
  ⟨upd (fun _ => false) i true, fun _ => false, fun _ => false, [], ()⟩

/-! ## (c) Ahead -/

/-- For every `i < j` some program's `pull(eᵢ)` changes the pure answer about
`eⱼ`: before, settled and unchanged; after, settled and changed. -/
theorem t2_9_ahead (i j : Fin d) (hij : i < j) :
    let O : Oracle d Unit := writer i j .unchanged
    let c := onePending i
    c.pending i = true ∧
    (sem O (.probe j) c).1 = .st (.settled false) ∧
    (sem O (.probe j) (sem O (.pull i) c).2.1).1 = .st (.settled true) := by
  intro O c
  have hne : j ≠ i := fun h => by rw [h] at hij; exact Nat.lt_irrefl _ hij
  refine ⟨by simp [c, onePending, upd], ?_, ?_⟩
  · simp [sem, c, onePending, upd, hne]
  · simp [sem, c, O, onePending, writer, settle, settled, upd, hne]

/-- D6's second case as a failure of blind reuse, `d = 2`: `e₀` pending,
`e₁` settled and unchanged, and `pull(e₀)` writes `e₁`'s source. The strategy
probes `e₁` first, then pulls `e₀`, and reuses its answer about `e₁`. -/
def blind : Strat (Act 2) Ans Verdict :=
  .ask (.probe 1) fun a₁ =>
    .ask (.probe 0) fun a₀ =>
      match a₀ with
      | .st .pending =>
        .ask (.pull 0) fun r =>
          match r, a₁ with
          | .res .changed, _ => .stop .exec
          | .res .threw, _ => .stop .threw
          | _, .st (.settled false) => .stop .cutoff
          | _, _ => .stop .exec
      | .st (.settled true) => .stop .exec
      | _ =>
        match a₁ with
        | .st (.settled false) => .stop .cutoff
        | _ => .stop .exec

theorem t2_9_blind :
    let O : Oracle 2 Unit := writer 0 1 .unchanged
    let c := onePending (0 : Fin 2)
    ((sys O).run ref c).dec = .exec ∧
    ((sys O).run blind c).dec = .cutoff ∧
    effPulls O blind c = effPulls O ref c := by
  intro O c
  refine ⟨?_, ?_, ?_⟩
  · simp [ref, walkFrom, ProbeSys.run, sem, O, c, onePending, writer, settle, settled, upd]
  · simp [blind, ProbeSys.run, sem, O, c, onePending, writer, settle, settled, upd]
  · simp [blind, ref, walkFrom, effPulls, sem, O, c, onePending, writer, settle, settled, upd]

/-! ## (d) Passed: the write is owed to the next demand -/

/-- `d = 2`: `e₀` settled and unchanged, `e₁` pending, and `pull(e₁)` writes
`e₀`'s source. The pass has already judged `e₀` and ends in cutoff; the fact
left behind is 1, and the next demand executes. -/
theorem t2_9_passed :
    let O : Oracle 2 Unit := writer 1 0 .unchanged
    let c := onePending (1 : Fin 2)
    let R := (sys O).run ref c
    R.dec = .cutoff ∧ R.fin.x 0 = true ∧ ((sys O).run ref R.fin).dec = .exec := by
  intro O c R
  refine ⟨?_, ?_, ?_⟩
  · simp [R, ref, walkFrom, ProbeSys.run, sem, O, c, onePending, writer, settle, settled, upd]
  · simp [R, ref, walkFrom, ProbeSys.run, sem, O, c, onePending, writer, settle, settled, upd]
  · simp [R, ref, walkFrom, ProbeSys.run, sem, O, c, onePending, writer, settle, settled, upd]

/-! ## (e) The pulled relation itself, and a throw -/

/-- A source whose own callbacks invalidate it: it answers `unchanged`,
announces itself, and stays pending. -/
def selfInvalidating : Oracle d W := ⟨fun i c => ⟨.unchanged, c, [.enter i], [i]⟩⟩

/-- `j = i`, `d = 1`: the pass judges `e₀` by the answer and ends in cutoff; the
next demand runs the source's callbacks again. -/
theorem t2_9_self :
    let O : Oracle 1 Unit := selfInvalidating
    let c := onePending (0 : Fin 1)
    let R := (sys O).run ref c
    R.dec = .cutoff ∧ R.obs = [.enter 0] ∧ ((sys O).run ref R.fin).obs = [.enter 0] := by
  intro O c R
  refine ⟨?_, ?_, ?_⟩ <;>
    simp [R, ref, walkFrom, ProbeSys.run, sem, O, c, onePending, selfInvalidating, settle, upd]

/-- After a throw the source is pending again (F1, D2): the next demand runs
its callbacks again. -/
theorem threw_reruns :
    let O : Oracle 1 Unit := tokenOracle fun _ => .threw
    let c := onePending (0 : Fin 1)
    let R := (sys O).run ref c
    R.dec = .threw ∧ ((sys O).run ref R.fin).obs = [.enter 0] := by
  intro O c R
  refine ⟨?_, ?_⟩ <;>
    simp [R, ref, walkFrom, ProbeSys.run, sem, O, c, onePending, tokenOracle, settle, settled, upd]

end QuantEvidence.R2b
