import QuantEvidence.R2b.Order

/-!
# R2b: L-T2.11 (continuation after an interrupted validation, D8)

Spec §9.5. The reference walk is interrupted when `pull(eᵢ)` throws. D8: the
next demand validates the committed dependencies from the head in D1 order.
The claim: starting the next demand from

    U_next = Prefix(i) ∪ { relations marked since }

is observationally equivalent.

Everything here assumes a `Faithful` oracle: a settled relation changes only
together with a mark. Without it the claim is false for a reason unrelated to
D8: an oracle could change a passed relation without telling the evidence.

The cursor is a suffix of the read order: the relations not yet passed.
`Reaches` is the reference pass up to a suffix (proved to be the real walk:
`reaches_walk`). Along it, every passed relation is either marked since or
settled and unchanged (`reaches_inv`); a pull at the cursor keeps that,
whatever it answers (`cursor_pull_inv`). So `Prefix(i) ∪ marks` is sound, and
validating only it, in read order, with marks added as they come, is the
reference (`ev_equiv`).
-/

namespace QuantEvidence.R2b

variable {R : Type} [DecidableEq R] {W : Type} (F : Frontier R)

/-! ## The reference pass up to a cursor -/

/-- The reference walk from `c₀` has reached the suffix `l` of the read order
in configuration `c`: each passed relation was settled and unchanged, or was
pulled and answered `unchanged`. -/
inductive Reaches (O : Oracle R W) (c₀ : Cfg R W) : List R → Cfg R W → Prop
  | start : Reaches O c₀ F.order c₀
  | clean {e : R} {l : List R} {c : Cfg R W} :
      Reaches O c₀ (e :: l) c → c.pending e = false → c.x e = false → Reaches O c₀ l c
  | pulled {e : R} {l : List R} {c : Cfg R W} :
      Reaches O c₀ (e :: l) c → c.pending e = true → (O.run e c).res = .unchanged →
      Reaches O c₀ l (sem F O (.pull e) c).2.1

/-- A reached cursor is a suffix of the read order. -/
theorem reaches_suffix {O : Oracle R W} {c₀ : Cfg R W} {l : List R} {c : Cfg R W}
    (h : Reaches F O c₀ l c) : ∃ p, F.order = p ++ l := by
  induction h with
  | start => exact ⟨[], rfl⟩
  | @clean e l _ _ _ _ ih =>
    obtain ⟨p, hp⟩ := ih; exact ⟨p ++ [e], by rw [hp]; simp⟩
  | @pulled e l _ _ _ _ ih =>
    obtain ⟨p, hp⟩ := ih; exact ⟨p ++ [e], by rw [hp]; simp⟩

omit [DecidableEq R] in
theorem suffix_nodup {l : List R} (h : ∃ p, F.order = p ++ l) : l.Nodup := by
  obtain ⟨p, hp⟩ := h
  have := F.nodup; rw [hp] at this
  exact (List.nodup_append.1 this).2.1

/-- `Reaches` is the walk: from `c₀` the reference ends exactly as the walk from
the reached cursor does. -/
theorem reaches_walk (O : Oracle R W) (c₀ : Cfg R W) {l : List R} {c : Cfg R W}
    (h : Reaches F O c₀ l c) :
    ((sys F O).run (ref F) c₀).dec = ((sys F O).run (walkL l) c).dec ∧
    ((sys F O).run (ref F) c₀).fin = ((sys F O).run (walkL l) c).fin := by
  induction h with
  | start => exact ⟨rfl, rfl⟩
  | @clean e l c _ hp hx ih =>
    rw [ih.1, ih.2]
    simp only [walkL, ProbeSys.run, sem, hp, hx, Bool.false_eq_true, ↓reduceIte]
    constructor <;> first | rfl | trivial
  | @pulled e l c _ hp hr ih =>
    rw [ih.1, ih.2]
    simp only [walkL, ProbeSys.run, sem, hp, hr, ↓reduceIte]
    constructor <;> first | rfl | trivial

/-- Every passed relation (on the frontier, not in the suffix `l`) is marked
or settled and unchanged. -/
def Inv (l : List R) (c : Cfg R W) : Prop :=
  ∀ j ∈ F.order, j ∉ l → c.mark j = false → c.pending j = false ∧ c.x j = false

/-- One pull, seen from a relation `j ≠ i` that was settled and unchanged and
is not marked by the pull: it stays settled and unchanged. -/
theorem pull_keeps (O : Oracle R W) (hF : Faithful O) (c : Cfg R W) (i j : R)
    (hp : c.pending i = true) (hji : j ≠ i) (hj : c.pending j = false ∧ c.x j = false)
    (hm : (sem F O (.pull i) c).2.1.mark j = false) :
    (sem F O (.pull i) c).2.1.pending j = false ∧ (sem F O (.pull i) c).2.1.x j = false := by
  have hmark : j ∉ (O.run i c).marks := by
    intro hin
    simp [sem, hp, hin] at hm
  rcases (hF i c).1 j hji hj.1 with ⟨h₁, h₂⟩ | h
  · cases hr : (O.run i c).res <;>
      simp [sem, hp, settle, hr, upd, hji, h₁, h₂, hj.2]
  · exact absurd h hmark

theorem mark_before (O : Oracle R W) {c : Cfg R W} {i j : R} (hp : c.pending i = true)
    (hm : (sem F O (.pull i) c).2.1.mark j = false) : c.mark j = false := by
  simp only [sem, hp, ↓reduceIte, Bool.or_eq_false_iff] at hm; exact hm.1

theorem reaches_inv (O : Oracle R W) (hF : Faithful O) (c₀ : Cfg R W) {l : List R}
    {c : Cfg R W} (h : Reaches F O c₀ l c) : Inv F l c := by
  induction h with
  | start => intro j hj hj'; exact absurd hj hj'
  | @clean e l c hr hp hx ih =>
    intro j hj hjl hm
    by_cases he : j = e
    · subst he; exact ⟨hp, hx⟩
    · exact ih j hj (fun h => (List.mem_cons.1 h).elim he hjl) hm
  | @pulled e l c hr hp hres ih =>
    intro j hj hjl hm
    by_cases he : j = e
    · subst he
      have hnot : j ∉ (O.run j c).marks := by
        intro hin; simp [sem, hp, hin] at hm
      have hpend : (O.run j c).cfg.pending j = false := by
        cases hq : (O.run j c).cfg.pending j
        · rfl
        · exact absurd ((hF j c).2 (by rw [hres]; decide) hq) hnot
      simp [sem, hp, hres, settle, upd, hpend]
    · exact pull_keeps F O hF c e j hp he
        (ih j hj (fun h => (List.mem_cons.1 h).elim he hjl) (mark_before F O hp hm)) hm

/-- A pull at the cursor keeps the invariant at that cursor, whatever it
answers. -/
theorem cursor_pull_inv (O : Oracle R W) (hF : Faithful O) {e : R} {l : List R} {c : Cfg R W}
    (hinv : Inv F (e :: l) c) (hp : c.pending e = true) :
    Inv F (e :: l) (sem F O (.pull e) c).2.1 := by
  intro j hj hjl hm
  have hje : j ≠ e := fun h => hjl (h ▸ List.mem_cons_self ..)
  exact pull_keeps F O hF c e j hp hje (hinv j hj hjl (mark_before F O hp hm)) hm

/-! ## Validating only the marked region -/

/-- The evidence walk over a suffix: read the mark bit of each relation in read
order; skip an unmarked one; treat a marked one as `σ_ref` does. Marks added by
pulls during this walk are seen when the walk reaches them. -/
def evL : List R → Strat (Act R) (Ans R) Verdict
  | [] => .stop .cutoff
  | e :: l =>
    .ask (.readMark e) fun b =>
      match b with
      | .bit false => evL l
      | _ =>
        .ask (.probe e) fun a =>
          match a with
          | .st .pending =>
            .ask (.pull e) fun r =>
              match r with
              | .res .changed => .stop .exec
              | .res .threw => .stop .threw
              | _ => evL l
          | .st (.settled true) => .stop .exec
          | _ => evL l

/-- On the suffix `l`, every unmarked relation is settled and unchanged. -/
def SoundFrom (l : List R) (c : Cfg R W) : Prop :=
  ∀ j ∈ l, c.mark j = false → c.pending j = false ∧ c.x j = false

theorem ev_equiv (O : Oracle R W) (hF : Faithful O) :
    ∀ (l : List R) (c : Cfg R W), l.Nodup → SoundFrom l c →
      ((sys F O).run (evL l) c).dec = ((sys F O).run (walkL l) c).dec ∧
      ((sys F O).run (evL l) c).obs = ((sys F O).run (walkL l) c).obs ∧
      ((sys F O).run (evL l) c).fin = ((sys F O).run (walkL l) c).fin := by
  intro l
  induction l with
  | nil => intro c _ _; exact ⟨rfl, rfl, rfl⟩
  | cons e l ih =>
    intro c hnd hs
    have hel : e ∉ l := (List.nodup_cons.1 hnd).1
    have hnd' := (List.nodup_cons.1 hnd).2
    have next : ∀ c' : Cfg R W, SoundFrom (e :: l) c' → SoundFrom l c' :=
      fun c' h j hj => h j (List.mem_cons_of_mem _ hj)
    simp only [evL, walkL]
    cases hmk : c.mark e
    · -- unmarked: settled and unchanged, so the reference passes it purely
      obtain ⟨hp, hx⟩ := hs e (List.mem_cons_self ..) hmk
      simp only [ProbeSys.run, sem, hmk, hp, hx, Bool.false_eq_true, ↓reduceIte,
        List.nil_append]
      exact ih c hnd' (next c hs)
    · -- marked: the same step as the reference
      cases hpc : c.pending e
      · cases hxc : c.x e
        · simp only [ProbeSys.run, sem, hmk, hpc, hxc, Bool.false_eq_true, ↓reduceIte,
            List.nil_append]
          exact ih c hnd' (next c hs)
        · simp [ProbeSys.run, sem, hmk, hpc, hxc]
      · cases hr : (O.run e c).res
        · -- unchanged: continue from the configuration after the pull
          have hs' : SoundFrom l (sem F O (.pull e) c).2.1 := by
            intro j hj hm
            have hje : j ≠ e := fun h => hel (h ▸ hj)
            exact pull_keeps F O hF c e j hpc hje
              (hs j (List.mem_cons_of_mem _ hj) (mark_before F O hpc hm)) hm
          have := ih _ hnd' hs'
          simp only [ProbeSys.run, sem, hmk, hpc, hr, ↓reduceIte, List.nil_append] at this ⊢
          exact ⟨this.1, by rw [this.2.1], this.2.2⟩
        · simp [ProbeSys.run, sem, hmk, hpc, hr]
        · simp [ProbeSys.run, sem, hmk, hpc, hr]

/-! ## L-T2.11 -/

/-- L-T2.11. Let the reference pass reach the cursor `e` (suffix `e :: l`) and
pull `e`. Take as the next demand's evidence `U_next = Prefix(e) ∪ marks` (as
mark bits on the configuration the pull left). Then validating only `U_next`,
in read order, gives the reference's verdict, observable trace and final
state.

D8 is the case where the pull throws. The proof does not use the outcome:
whatever `pull(e)` answered, `Prefix(e) ∪ marks` is a sound continuation. -/
theorem t2_11 (O : Oracle R W) (hF : Faithful O) (c₀ : Cfg R W) {e : R} {l : List R}
    {c : Cfg R W} (hreach : Reaches F O c₀ (e :: l) c) (hp : c.pending e = true) :
    let cf := (sem F O (.pull e) c).2.1
    let cn : Cfg R W := { cf with mark := fun j => decide (j ∈ e :: l) || cf.mark j }
    ((sys F O).run (evL F.order) cn).dec = ((sys F O).run (ref F) cn).dec ∧
    ((sys F O).run (evL F.order) cn).obs = ((sys F O).run (ref F) cn).obs ∧
    ((sys F O).run (evL F.order) cn).fin = ((sys F O).run (ref F) cn).fin := by
  intro cf cn
  have hinv := cursor_pull_inv F O hF (reaches_inv F O hF c₀ hreach) hp
  have hs : SoundFrom F.order cn := by
    intro j hj hm
    simp only [cn, Bool.or_eq_false_iff, decide_eq_false_iff_not] at hm
    exact hinv j hj hm.1 hm.2
  exact ev_equiv F O hF F.order cn F.nodup hs

end QuantEvidence.R2b
