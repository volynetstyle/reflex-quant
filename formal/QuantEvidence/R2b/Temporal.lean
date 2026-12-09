import QuantEvidence.R2b.Order

/-!
# R2b: L-T2.9 (temporal validity of pure answers)

Spec §3.8 (L-ord-2), §9.4, CONTRACT D6. A different mechanism from L-T2.8:
there the order of effectful probes is forced; here a pure answer about a
relation has a lifetime, bounded by the next pull that may write.

* (a) Pure probes commute: they change nothing.
* (b) The reference walk never reopens a passed relation: from a suffix of
  the read order, every step acts on a relation of that suffix.
* (c) Ahead (`j` after `i`): for every such pair some program's `pull(eᵢ)`
  changes the answer about `eⱼ`, so a pre-pull answer is not the reference
  judgement, and a strategy that reuses it is incorrect even though its
  effectful pulls are exactly D1's.
* (d) Passed (`j` before `i`): a write to `eⱼ` during `pull(eᵢ)` leaves the
  current pass's verdict alone and is owed to the next demand.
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

variable {R : Type} [DecidableEq R] {W : Type} (F : Frontier R)

/-! ## (a) Pure probes commute -/

theorem probe_pure (O : Oracle R W) (j : R) (c : Cfg R W) :
    (sem F O (.probe j) c).2 = (c, []) := rfl

theorem t2_9_commute (O : Oracle R W) (j k : R) (c : Cfg R W) :
    (sem F O (.probe j) (sem F O (.probe k) c).2.1).1 = (sem F O (.probe j) c).1 ∧
    (sem F O (.probe k) (sem F O (.probe j) c).2.1).1 = (sem F O (.probe k) c).1 := ⟨rfl, rfl⟩

/-! ## (b) No reopening -/

/-- The relation an action acts on, if any (`member` and `head` name none). -/
def pos : Act R → Option R
  | .probe i => some i
  | .readMark i => some i
  | .pull i => some i
  | .next e => some e
  | .rank e => some e
  | .member _ => none
  | .head => none

theorem t2_9_no_reopen (O : Oracle R W) :
    ∀ (l : List R) (c : Cfg R W), ∀ a ∈ ((sys F O).run (walkL l) c).acts, ∀ j ∈ pos a, j ∈ l := by
  intro l
  induction l with
  | nil => intro c a ha; simp [walkL, ProbeSys.run] at ha
  | cons e l ih =>
    intro c a ha
    have step : ∀ c', ∀ a ∈ ((sys F O).run (walkL l) c').acts, ∀ j ∈ pos a, j ∈ e :: l :=
      fun c' a ha j hj => List.mem_cons_of_mem _ (ih c' a ha j hj)
    have here : ∀ j ∈ (some e : Option R), j ∈ e :: l := by
      intro j hj; cases hj; exact List.mem_cons_self ..
    simp only [walkL] at ha
    cases hpc : c.pending e
    · cases hxc : c.x e
      · simp only [ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true, ↓reduceIte,
          List.mem_cons] at ha
        rcases ha with rfl | ha
        · exact here
        · exact step c a ha
      · simp only [ProbeSys.run, sem, hpc, hxc, List.mem_cons] at ha
        rcases ha with rfl | ha
        · exact here
        · simp [ProbeSys.run] at ha
    · rcases hO : O.run e c with ⟨r, c', τ, m⟩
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
def writer (i₀ jw : R) (r : Res) : Oracle R W :=
  ⟨fun i c => ⟨r, (if i = i₀ then { settled i c with x := upd c.x jw true } else settled i c),
    [.enter i], if i = i₀ then [jw] else []⟩⟩

/-- All relations settled and unchanged, except `i`, which is pending. -/
def onePending (i : R) : Cfg R Unit :=
  ⟨upd (fun _ => false) i true, fun _ => false, fun _ => false, [], ()⟩

/-! ## (c) Ahead -/

/-- For every two relations `i ≠ j` some program's `pull(eᵢ)` changes the pure
answer about `eⱼ`: before, settled and unchanged; after, settled and changed.
D6's ahead case is `j` after `i`; the program does not depend on the order. -/
theorem t2_9_ahead (i j : R) (hij : i ≠ j) :
    let O : Oracle R Unit := writer i j .unchanged
    let c := onePending i
    c.pending i = true ∧
    (sem F O (.probe j) c).1 = .st (.settled false) ∧
    (sem F O (.probe j) (sem F O (.pull i) c).2.1).1 = .st (.settled true) := by
  intro O c
  have hne : j ≠ i := fun h => hij h.symm
  refine ⟨by simp [c, onePending, upd], ?_, ?_⟩
  · simp [sem, c, onePending, upd, hne]
  · simp [sem, c, O, onePending, writer, settle, settled, upd, hne]

/-- Two relations, `0` then `1`. -/
def F₂ : Frontier (Fin 2) := ⟨[0, 1], by decide⟩

/-- D6's second case as a failure of blind reuse: `e₀` pending, `e₁` settled
and unchanged, and `pull(e₀)` writes `e₁`'s source. The strategy probes `e₁`
first, then pulls `e₀`, and reuses its answer about `e₁`. -/
def blind : Strat (Act (Fin 2)) (Ans (Fin 2)) Verdict :=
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
    let O : Oracle (Fin 2) Unit := writer 0 1 .unchanged
    let c := onePending (0 : Fin 2)
    ((sys F₂ O).run (ref F₂) c).dec = .exec ∧
    ((sys F₂ O).run blind c).dec = .cutoff ∧
    effPulls F₂ O blind c = effPulls F₂ O (ref F₂) c := by
  intro O c
  refine ⟨?_, ?_, ?_⟩
  · simp [F₂, ref, walkL, ProbeSys.run, sem, O, c, onePending, writer, settle, settled, upd]
  · simp [blind, ProbeSys.run, sem, O, c, onePending, writer, settle, settled, upd]
  · simp [F₂, blind, ref, walkL, effPulls, sem, O, c, onePending, writer, settle, settled, upd]

/-! ## (d) Passed: the write is owed to the next demand -/

/-- `e₀` settled and unchanged, `e₁` pending, and `pull(e₁)` writes `e₀`'s
source. The pass has already judged `e₀` and ends in cutoff; the fact left
behind is 1, and the next demand executes. -/
theorem t2_9_passed :
    let O : Oracle (Fin 2) Unit := writer 1 0 .unchanged
    let c := onePending (1 : Fin 2)
    let Rn := (sys F₂ O).run (ref F₂) c
    Rn.dec = .cutoff ∧ Rn.fin.x 0 = true ∧ ((sys F₂ O).run (ref F₂) Rn.fin).dec = .exec := by
  intro O c Rn
  refine ⟨?_, ?_, ?_⟩ <;>
    simp [Rn, F₂, ref, walkL, ProbeSys.run, sem, O, c, onePending, writer, settle, settled, upd]

/-! ## (e) The pulled relation itself, and a throw -/

/-- A source whose own callbacks invalidate it: it answers `unchanged`,
announces itself, and stays pending. -/
def selfInvalidating : Oracle R W := ⟨fun i c => ⟨.unchanged, c, [.enter i], [i]⟩⟩

/-- `j = i`, one relation: the pass judges `e₀` by the answer and ends in
cutoff; the next demand runs the source's callbacks again. -/
theorem t2_9_self :
    let O : Oracle Unit Unit := selfInvalidating
    let c := onePending ()
    let Rn := (sys F₁ O).run (ref F₁) c
    Rn.dec = .cutoff ∧ Rn.obs = [.enter ()] ∧ ((sys F₁ O).run (ref F₁) Rn.fin).obs = [.enter ()] := by
  intro O c Rn
  refine ⟨?_, ?_, ?_⟩ <;>
    simp [Rn, F₁, ref, walkL, ProbeSys.run, sem, O, c, onePending, selfInvalidating, settle, upd]

/-- After a throw the source is pending again (F1, D2): the next demand runs
its callbacks again. -/
theorem threw_reruns :
    let O : Oracle Unit Unit := tokenOracle fun _ => .threw
    let c := onePending ()
    let Rn := (sys F₁ O).run (ref F₁) c
    Rn.dec = .threw ∧ ((sys F₁ O).run (ref F₁) Rn.fin).obs = [.enter ()] := by
  intro O c Rn
  refine ⟨?_, ?_⟩ <;>
    simp [Rn, F₁, ref, walkL, ProbeSys.run, sem, O, c, onePending, tokenOracle, settle, settled, upd]

end QuantEvidence.R2b
