import QuantEvidence.R2b.Continuation
import QuantEvidence.R2b.Temporal
import QuantEvidence.R2a.LB

/-!
# R2b: L-T2.10 (validation over enumerable evidence, ranks paid)

Spec §9.4. The evidence is a set `S` of marked relations, `|S| = k`, kept by
the kernel as a list (`elist`, appended in mark order, no relation twice).
`member r` answers the **identity** of the `r`-th entry. Its position in the
read order is a separate step, `rank e`, legal only on a machine with
`rankAccess = O(1)` (`M_ranked`, `M_dense`). The strategy is the one the
earlier theorems force:

1. **enumerate**: read the list (`member 0, 1, …` until it ends), and for
   each entry read its rank;
2. **order by rank**: the todo maps a position to the identity read there;
3. **validate in D1 order** (L-T2.8): take the least position in the todo,
   read its state, pull it if pending, stop on a change or a throw.

Marks keep arriving during step 3 (L-T2.9: ahead marks cannot be ignored).
After every pull that answers `unchanged`, the strategy reads the entries the
pull appended, with their ranks, and applies one rule (`onRank`): a mark at a
position **after** the cursor joins the current todo; a mark at or **before**
the cursor does not, since the walk never goes back. It stays in the kernel's
evidence, which is where L-T2.11 needs it (the next demand's `U_next`).

The strategy is defined without the frontier; its theorems hold for every
frontier with at most `n` relations. It learns positions only from `rank`.

Proved here:

* `t2_10_correct`: from any configuration whose evidence is sound
  (`SoundFrom`: every unmarked relation is settled and unchanged) and whose
  list is the mark set (`ListSound`), for a faithful oracle whose marks name
  relations of the frontier (`MarksOn`), the walk gives the reference's
  verdict, observable trace and final state. It is simulated step by step by
  `evL` (`set_ev`), which `ev_equiv` already ties to `σ_ref`.
* `t2_10_order`: the relations it probes or pulls come in read order, on
  every configuration.
* `t2_10_cost`: with `k` the size of the evidence at the end of the pass (the
  initial `S` plus the relations first marked during it), at most `k` state
  probes, at most `k` pulls, at most `k` rank reads, at most `k + 1 + #pulls`
  list reads, so at most `5k + 1` actions.

Ordering is paid: one `rank` read per entry. The earlier statement, that
ordering costs no probes because ranks are identities, held only because the
identity was the position. What remains free is strategy-internal work on the
numbers `rank` returned: finding the least position in the todo (gate
G-compute). On `M_linked` the walk is not legal (`GIdentity.lean`), and no
bound for ordering a sparse set there is claimed (H-ord).
-/

namespace QuantEvidence.R2b

variable {R : Type} [DecidableEq R] {W : Type} (F : Frontier R)

/-! ## The kernel's evidence list -/

theorem mem_newOf : ∀ (mk : R → Bool) (ms : List R) (j : R),
    j ∈ newOf mk ms ↔ mk j = false ∧ j ∈ ms := by
  intro mk ms
  induction ms generalizing mk with
  | nil => intro j; simp [newOf]
  | cons a ms ih =>
    intro j
    by_cases ha : mk a = true
    · simp only [newOf, ha, ↓reduceIte, ih, List.mem_cons]
      constructor
      · rintro ⟨h₁, h₂⟩; exact ⟨h₁, Or.inr h₂⟩
      · rintro ⟨h₁, rfl | h₂⟩
        · rw [ha] at h₁; contradiction
        · exact ⟨h₁, h₂⟩
    · have ha' : mk a = false := by simpa using ha
      simp only [newOf, ha', Bool.false_eq_true, ↓reduceIte, List.mem_cons, ih, upd]
      by_cases hj : j = a
      · subst hj; simp [ha']
      · simp [hj]

theorem nodup_newOf : ∀ (mk : R → Bool) (ms : List R), (newOf mk ms).Nodup := by
  intro mk ms
  induction ms generalizing mk with
  | nil => simp [newOf]
  | cons a ms ih =>
    unfold newOf
    split
    · exact ih mk
    · refine List.nodup_cons.mpr ⟨fun h => ?_, ih _⟩
      have := ((mem_newOf _ ms a).1 h).1
      simp [upd] at this

/-- Marks name relations of `v`: every relation a callback's write reaches is
on the frontier. -/
def MarksOn (O : Oracle R W) : Prop := ∀ i c, ∀ j ∈ (O.run i c).marks, j ∈ F.order

/-- The kernel invariant: the list holds each marked relation once, nothing
else, and only relations of the frontier. -/
def ListSound (c : Cfg R W) : Prop :=
  c.elist.Nodup ∧ (∀ j, c.mark j = true ↔ j ∈ c.elist) ∧ ∀ j ∈ c.elist, j ∈ F.order

theorem newOf_len {O : Oracle R W} (hM : MarksOn F O) (i : R) (c : Cfg R W) :
    (newOf c.mark (O.run i c).marks).length ≤ F.len :=
  R2a.length_le_of_cover _ _ (nodup_newOf _ _)
    (fun j hj => hM i c j ((mem_newOf _ _ _).1 hj).2)

theorem sem_listSound (O : Oracle R W) (hM : MarksOn F O) (a : Act R) (c : Cfg R W)
    (h : ListSound F c) : ListSound F (sem F O a c).2.1 := by
  cases a with
  | pull i =>
    simp only [sem]
    split
    · refine ⟨?_, fun j => ?_, fun j hj => ?_⟩
      · show (c.elist ++ newOf c.mark (O.run i c).marks).Nodup
        refine List.nodup_append.mpr ⟨h.1, nodup_newOf _ _, ?_⟩
        intro a ha b hb hab
        subst hab
        have := ((mem_newOf _ _ _).1 hb).1
        rw [(h.2.1 a).2 ha] at this; contradiction
      · show (c.mark j || (O.run i c).marks.contains j) = true ↔
          j ∈ c.elist ++ newOf c.mark (O.run i c).marks
        rw [List.mem_append, mem_newOf, ← h.2.1 j]
        cases c.mark j <;> simp
      · have hj' : j ∈ c.elist ++ newOf c.mark (O.run i c).marks := hj
        rcases List.mem_append.1 hj' with hj | hj
        · exact h.2.2 j hj
        · exact hM i c j ((mem_newOf _ _ _).1 hj).2
    · exact h
  | _ => exact h

theorem sem_mark_mono (O : Oracle R W) (a : Act R) (c : Cfg R W) {j : R}
    (h : c.mark j = true) : (sem F O a c).2.1.mark j = true := by
  cases a with
  | pull i =>
    simp only [sem]
    split
    · show (c.mark j || _) = true
      rw [h]; rfl
    · exact h
  | _ => exact h

theorem sem_elist (O : Oracle R W) (a : Act R) (c : Cfg R W) :
    ∃ l, (sem F O a c).2.1.elist = c.elist ++ l := by
  cases a with
  | pull i =>
    simp only [sem]
    split
    · exact ⟨_, rfl⟩
    · exact ⟨[], by simp⟩
  | _ => exact ⟨[], by simp [sem]⟩

theorem run_listSound {V : Type} (O : Oracle R W) (hM : MarksOn F O)
    (σ : Strat (Act R) (Ans R) V) (c : Cfg R W)
    (h : ListSound F c) : ListSound F ((sys F O).run σ c).fin := by
  induction σ generalizing c with
  | stop v => exact h
  | ask a k ih => simp only [ProbeSys.run]; exact ih _ _ (sem_listSound F O hM a c h)

theorem run_mark_mono {V : Type} (O : Oracle R W) (σ : Strat (Act R) (Ans R) V) (c : Cfg R W)
    {j : R} (h : c.mark j = true) : ((sys F O).run σ c).fin.mark j = true := by
  induction σ generalizing c with
  | stop v => exact h
  | ask a k ih => simp only [ProbeSys.run]; exact ih _ _ (sem_mark_mono F O a c h)

/-- The evidence list only grows, at its end. -/
theorem run_elist {V : Type} (O : Oracle R W) (σ : Strat (Act R) (Ans R) V) (c : Cfg R W) :
    ∃ l, ((sys F O).run σ c).fin.elist = c.elist ++ l := by
  induction σ generalizing c with
  | stop v => exact ⟨[], by simp [ProbeSys.run]⟩
  | ask a k ih =>
    simp only [ProbeSys.run]
    obtain ⟨l₁, h₁⟩ := sem_elist F O a c
    obtain ⟨l₂, h₂⟩ := ih _ (sem F O a c).2.1
    exact ⟨l₁ ++ l₂, by rw [h₂, h₁, List.append_assoc]⟩

/-! ## The strategy -/

/-- The todo: the identity read at each position, if it is to be validated. -/
abbrev Todo (R : Type) := Nat → Option R

/-- Put `e`, read at position `p`, into the todo if `p` lies at or after `lo`. -/
def absorb (lo : Nat) (known : Todo R) (p : Nat) (e : R) : Todo R :=
  fun j => if lo ≤ p ∧ j = p then some e else known j

/-- What a `rank` answer does to the todo. -/
def onRank (lo : Nat) (known : Todo R) (e : R) : Ans R → Todo R
  | .pos (some p) => absorb lo known p e
  | _ => known

/-- Read the evidence list from entry `r` to its end (at most `fuel` entries),
reading each entry's rank and absorbing it with bound `lo`; then continue with
the todo and the read count. -/
def readNew {V : Type} (lo : Nat) : Nat → Todo R → Nat →
    (Todo R → Nat → Strat (Act R) (Ans R) V) → Strat (Act R) (Ans R) V
  | 0, known, r, k => k known r
  | f + 1, known, r, k =>
    .ask (.member r) fun a =>
      match a with
      | .mem (some e) => .ask (.rank e) fun b => readNew lo f (onRank lo known e b) (r + 1) k
      | _ => k known r

/-- D1 validation over the todo from position `i`, for `m` more positions:
skip a position with nothing in the todo; for an identity in it, act as
`σ_ref`; after an `unchanged` pull, read the entries the pull appended and
absorb them with bound `i + 1`. `rf` bounds a list read. -/
def setFrom (rf : Nat) : Nat → Nat → Todo R → Nat → Strat (Act R) (Ans R) Verdict
  | 0, _, _, _ => .stop .cutoff
  | m + 1, i, known, r =>
    match known i with
    | some e =>
      .ask (.probe e) fun a =>
        match a with
        | .st .pending =>
          .ask (.pull e) fun res =>
            match res with
            | .res .changed => .stop .exec
            | .res .threw => .stop .threw
            | _ => readNew (i + 1) rf known r fun known' r' => setFrom rf m (i + 1) known' r'
        | .st (.settled true) => .stop .exec
        | _ => setFrom rf m (i + 1) known r
    | none => setFrom rf m (i + 1) known r

/-- The L-T2.10 strategy for at most `n` relations: enumerate the evidence
with ranks, then validate it in rank order. -/
def setWalk (n : Nat) : Strat (Act R) (Ans R) Verdict :=
  readNew 0 (n + 1) (fun _ => none) 0 fun known r => setFrom (n + 1) n 0 known r

/-! ## Reading the list -/

/-- The acts of reading entries `new` from position `r`, and the read that
finds the end. -/
def readActs : Nat → List R → List (Act R)
  | r, [] => [.member r]
  | r, e :: new => .member r :: .rank e :: readActs (r + 1) new

/-- The todo after reading `new`, each with its rank. -/
def absorbAll (lo : Nat) (known : Todo R) (new : List R) : Todo R :=
  new.foldl (fun kn e => onRank lo kn e (.pos (F.rankOf e))) known

theorem onRank_apply (lo : Nat) (known : Todo R) (e : R) (j : Nat) :
    onRank lo known e (.pos (F.rankOf e)) j =
      if lo ≤ j ∧ F.order[j]? = some e then some e else known j := by
  cases hr : F.rankOf e with
  | none =>
    have : F.order[j]? ≠ some e := fun h => by rw [Frontier.rankOf_of_get h] at hr; cases hr
    simp [onRank, this]
  | some p =>
    simp only [onRank, absorb]
    have hiff : j = p ↔ F.order[j]? = some e := by
      constructor
      · rintro rfl; exact Frontier.get_of_rankOf hr
      · intro h; have := Frontier.rankOf_of_get h; rw [hr] at this; exact (Option.some.inj this).symm
    by_cases hj : j = p
    · subst hj; simp [hiff.1 rfl]
    · have : ¬ F.order[j]? = some e := fun h => hj (hiff.2 h)
      simp [hj, this]

theorem absorbAll_apply (lo : Nat) : ∀ (new : List R) (known : Todo R) (j : Nat),
    absorbAll F lo known new j =
      match F.order[j]? with
      | some e => if lo ≤ j ∧ e ∈ new then some e else known j
      | none => known j := by
  intro new
  induction new with
  | nil => intro known j; cases F.order[j]? <;> simp [absorbAll]
  | cons a new ih =>
    intro known j
    show absorbAll F lo (onRank lo known a (.pos (F.rankOf a))) new j = _
    rw [ih, onRank_apply]
    cases hj : F.order[j]? with
    | none => simp
    | some e =>
      simp only [List.mem_cons, Option.some.injEq]
      by_cases h₁ : lo ≤ j <;> by_cases h₂ : e ∈ new <;> by_cases h₃ : e = a <;> simp_all

/-- Reading `new`, the tail of the list after `pre`, costs `2|new| + 1` reads,
changes nothing and emits nothing. -/
theorem run_readNew {V : Type} (O : Oracle R W) (lo : Nat)
    (k : Todo R → Nat → Strat (Act R) (Ans R) V) (c : Cfg R W) :
    ∀ (new pre : List R) (f : Nat) (known : Todo R),
      c.elist = pre ++ new → new.length < f →
      (sys F O).run (readNew lo f known pre.length k) c =
        { (sys F O).run (k (absorbAll F lo known new) (pre.length + new.length)) c with
          acts := readActs pre.length new ++
            ((sys F O).run (k (absorbAll F lo known new) (pre.length + new.length)) c).acts } := by
  intro new
  induction new with
  | nil =>
    intro pre f known hc hf
    obtain ⟨g, rfl⟩ : ∃ g, f = g + 1 := ⟨f - 1, by simp at hf; omega⟩
    have he : c.elist[pre.length]? = none := by rw [hc]; simp
    simp only [readNew, ProbeSys.run, sem, he, List.nil_append]
    simp [absorbAll, readActs]
  | cons a new ih =>
    intro pre f known hc hf
    obtain ⟨g, rfl⟩ : ∃ g, f = g + 1 := ⟨f - 1, by simp at hf; omega⟩
    have he : c.elist[pre.length]? = some a := by rw [hc]; simp
    have := ih (pre ++ [a]) g (onRank lo known a (.pos (F.rankOf a))) (by rw [hc]; simp)
      (by simp at hf; omega)
    simp only [List.length_append, List.length_singleton] at this
    simp only [readNew, ProbeSys.run, sem, he, List.nil_append]
    rw [this]
    have e : pre.length + 1 + new.length = pre.length + (new.length + 1) := by omega
    simp only [List.length_cons, e, readActs, List.cons_append]
    rfl

omit [DecidableEq R] in
theorem readActs_len (r : Nat) : ∀ new : List R, (readActs r new).length = 2 * new.length + 1
  | [] => rfl
  | _ :: new => by simp only [readActs, List.length_cons, readActs_len (r + 1) new]; omega

/-! ## Correctness: the walk is `evL`, step for step -/

/-- What the todo should hold at position `j`: the relation there, if it is
marked. -/
def cell (c : Cfg R W) (j : Nat) : Option R :=
  match F.order[j]? with
  | some e => if c.mark e then some e else none
  | none => none

theorem setFrom_none (O : Oracle R W) (rf : Nat) :
    ∀ (m i : Nat) (known : Todo R) (r : Nat) (c : Cfg R W), (∀ j, i ≤ j → known j = none) →
      (sys F O).run (setFrom rf m i known r) c = ⟨.cutoff, [], [], c⟩ := by
  intro m
  induction m with
  | zero => intros; rfl
  | succ m ih =>
    intro i known r c h
    simp only [setFrom, h i (Nat.le_refl _)]
    exact ih (i + 1) known r c fun j hj => h j (by omega)

theorem cell_after (O : Oracle R W) {c : Cfg R W} {e : R} (hpc : c.pending e = true)
    (known : Todo R) (lo : Nat) (hk : ∀ j, lo ≤ j → known j = cell F c j) :
    ∀ j, lo ≤ j → absorbAll F lo known (newOf c.mark (O.run e c).marks) j =
      cell F (sem F O (.pull e) c).2.1 j := by
  intro j hj
  rw [absorbAll_apply, hk j hj]
  simp only [cell, sem, hpc, ↓reduceIte]
  cases F.order[j]? with
  | none => rfl
  | some e' =>
    simp only [mem_newOf, hj, true_and]
    cases c.mark e' <;> by_cases h : e' ∈ (O.run e c).marks <;> simp [h]

theorem set_ev (O : Oracle R W) (hM : MarksOn F O) (rf : Nat) (hrf : F.len < rf) :
    ∀ (l p : List R) (m : Nat) (known : Todo R) (c : Cfg R W),
      F.order = p ++ l → l.length ≤ m →
      (∀ j, p.length ≤ j → known j = cell F c j) →
      ((sys F O).run (setFrom rf m p.length known c.elist.length) c).dec =
        ((sys F O).run (evL l) c).dec ∧
      ((sys F O).run (setFrom rf m p.length known c.elist.length) c).obs =
        ((sys F O).run (evL l) c).obs ∧
      ((sys F O).run (setFrom rf m p.length known c.elist.length) c).fin =
        ((sys F O).run (evL l) c).fin := by
  intro l
  induction l with
  | nil =>
    intro p m known c hF _ hk
    have hnone : ∀ j, p.length ≤ j → known j = none := by
      intro j hj
      rw [hk j hj, cell]
      have : F.order[j]? = none := by rw [hF]; simp; omega
      rw [this]
    rw [setFrom_none F O rf m p.length known _ c hnone]
    exact ⟨rfl, rfl, rfl⟩
  | cons e l ih =>
    intro p m known c hF hm hk
    obtain ⟨m', rfl⟩ : ∃ m', m = m' + 1 := ⟨m - 1, by simp at hm; omega⟩
    have hF' : F.order = (p ++ [e]) ++ l := by rw [hF]; simp
    have hlen : (p ++ [e]).length = p.length + 1 := by simp
    have hget : F.order[p.length]? = some e := by rw [hF]; simp
    have next : ∀ c' : Cfg R W, (∀ j, p.length ≤ j → known j = cell F c' j) →
        ∀ j, p.length + 1 ≤ j → known j = cell F c' j :=
      fun c' h j hj => h j (by omega)
    have ih' := fun known c => ih (p ++ [e]) m' known c hF' (by simp at hm; omega)
    rw [hlen] at ih'
    have hcell := hk p.length (Nat.le_refl _)
    simp only [cell, hget] at hcell
    simp only [evL]
    cases hmk : c.mark e
    · -- unmarked: not in the todo, and `evL` passes it by its mark bit
      simp only [hmk, Bool.false_eq_true, ↓reduceIte] at hcell
      simp only [setFrom, hcell, ProbeSys.run, sem, hmk, List.nil_append]
      exact ih' known c (next c hk)
    · simp only [hmk, ↓reduceIte] at hcell
      cases hpc : c.pending e
      · cases hxc : c.x e
        · simp only [setFrom, hcell, ProbeSys.run, sem, hmk, hpc, hxc, Bool.false_eq_true,
            ↓reduceIte, List.nil_append]
          exact ih' known c (next c hk)
        · simp [setFrom, hcell, ProbeSys.run, sem, hmk, hpc, hxc]
      · cases hr : (O.run e c).res
        · -- unchanged: read what the pull appended, then go on from the next position
          let new := newOf c.mark (O.run e c).marks
          let c' := (sem F O (.pull e) c).2.1
          have hc' : c'.elist = c.elist ++ new := by simp [c', new, sem, hpc]
          have hnl : new.length < rf := Nat.lt_of_le_of_lt (newOf_len F hM e c) hrf
          have hrn := run_readNew F O (p.length + 1)
            (fun kn r => setFrom rf m' (p.length + 1) kn r) c' new c.elist rf known hc' hnl
          have hag' : ∀ j, p.length + 1 ≤ j → absorbAll F (p.length + 1) known new j = cell F c' j :=
            cell_after F O hpc known (p.length + 1) fun j hj => hk j (by omega)
          have hl : c.elist.length + new.length = c'.elist.length := by rw [hc', List.length_append]
          have := ih' _ c' hag'
          rw [← hl] at this
          simp only [c', setFrom, hcell, ProbeSys.run, sem, hmk, hpc, hr, ↓reduceIte,
            List.nil_append] at this hrn ⊢
          rw [hrn]
          exact ⟨this.1, by rw [this.2.1], this.2.2⟩
        · simp [setFrom, hcell, ProbeSys.run, sem, hmk, hpc, hr]
        · simp [setFrom, hcell, ProbeSys.run, sem, hmk, hpc, hr]

/-- The enumeration at the start: the todo holds exactly the marked relations,
each at its position. -/
theorem enum_cell (c : Cfg R W) (hL : ListSound F c) :
    ∀ j, 0 ≤ j → absorbAll F 0 (fun _ => none) c.elist j = cell F c j := by
  intro j _
  rw [absorbAll_apply]
  simp only [cell, Nat.zero_le, true_and]
  cases F.order[j]? with
  | none => rfl
  | some e => cases h : c.mark e <;> simp [← (hL.2.1 e), h]

theorem elist_lt (c : Cfg R W) (hL : ListSound F c) (n : Nat) (hn : F.len ≤ n) :
    c.elist.length < n + 1 :=
  Nat.lt_succ_of_le (Nat.le_trans (R2a.length_le_of_cover _ _ hL.1 hL.2.2) hn)

theorem run_setWalk (O : Oracle R W) (n : Nat) (c : Cfg R W) (hL : ListSound F c)
    (hn : F.len ≤ n) :
    (sys F O).run (setWalk n) c =
      { (sys F O).run (setFrom (n + 1) n 0 (absorbAll F 0 (fun _ => none) c.elist)
          c.elist.length) c with
        acts := readActs 0 c.elist ++ ((sys F O).run (setFrom (n + 1) n 0
          (absorbAll F 0 (fun _ => none) c.elist) c.elist.length) c).acts } := by
  have := run_readNew F O 0 (fun kn r => setFrom (n + 1) n 0 kn r) c c.elist [] (n + 1)
    (fun _ => none) (by simp) (elist_lt F c hL n hn)
  unfold setWalk; simpa using this

/-- L-T2.10, correctness. For every frontier with at most `n` relations, from a
configuration whose evidence is sound and whose list is its mark set,
enumerate-then-validate gives the reference's verdict, observable trace and
final state, for every faithful oracle whose marks name relations of `v`,
whatever marks its callbacks make during the pass. -/
theorem t2_10_correct (O : Oracle R W) (hF : Faithful O) (hM : MarksOn F O) (n : Nat)
    (hn : F.len ≤ n) (c : Cfg R W) (hL : ListSound F c) (hS : SoundFrom F.order c) :
    ((sys F O).run (setWalk n) c).dec = ((sys F O).run (ref F) c).dec ∧
    ((sys F O).run (setWalk n) c).obs = ((sys F O).run (ref F) c).obs ∧
    ((sys F O).run (setWalk n) c).fin = ((sys F O).run (ref F) c).fin := by
  have h₁ := set_ev F O hM (n + 1) (by omega) F.order [] n _ c (by simp) hn (enum_cell F c hL)
  have h₂ := ev_equiv F O hF F.order c F.nodup hS
  rw [run_setWalk F O n c hL hn]
  exact ⟨h₁.1.trans h₂.1, h₁.2.1.trans h₂.2.1, h₁.2.2.trans h₂.2.2⟩

/-- L-T2.10 as a task statement. -/
theorem t2_10_task (O : Oracle R W) (hF : Faithful O) (hM : MarksOn F O) (n : Nat)
    (hn : F.len ≤ n) :
    (sys F O).Correct (task F O) (fun c => ListSound F c ∧ SoundFrom F.order c) (setWalk n) := by
  intro c hc
  obtain ⟨h₁, h₂, h₃⟩ := t2_10_correct F O hF hM n hn c hc.1 hc.2
  exact ⟨h₂, h₁, by rw [h₃]; rfl, trivial⟩

/-! ## The relations it acts on come in read order -/

/-- The relation a probe or a pull acts on. Reads of the evidence list and of
ranks act on none. -/
def acted : Act R → Option R
  | .probe e => some e
  | .pull e => some e
  | _ => none

/-- The relations a run probes or pulls, in order. -/
def trail (O : Oracle R W) (σ : Strat (Act R) (Ans R) Verdict) (c : Cfg R W) : List R :=
  ((sys F O).run σ c).acts.filterMap acted

/-- The todo holds only identities at their own positions, from `i` on. -/
def KnownOK (i : Nat) (known : Todo R) : Prop :=
  ∀ j, i ≤ j → ∀ e, known j = some e → F.order[j]? = some e

theorem readNew_shape {V : Type} (O : Oracle R W) (lo : Nat)
    (k : Todo R → Nat → Strat (Act R) (Ans R) V) (c : Cfg R W) :
    ∀ f known r, KnownOK F lo known → ∃ kn r' ms, KnownOK F lo kn ∧ (∀ a ∈ ms, acted a = none) ∧
      (sys F O).run (readNew lo f known r k) c =
        { (sys F O).run (k kn r') c with acts := ms ++ ((sys F O).run (k kn r') c).acts } := by
  intro f
  induction f with
  | zero => intro known r h; exact ⟨known, r, [], h, by simp, rfl⟩
  | succ f ih =>
    intro known r hk
    cases h : c.elist[r]? with
    | none =>
      refine ⟨known, r, [.member r], hk, by simp [acted], ?_⟩
      simp [readNew, ProbeSys.run, sem, h]
    | some e =>
      have hk' : KnownOK F lo (onRank lo known e (.pos (F.rankOf e))) := by
        intro j hj e' he'
        rw [onRank_apply] at he'
        split at he'
        · next h => cases he'; exact h.2
        · exact hk j hj e' he'
      obtain ⟨kn, r', ms, hkn, hms, hrun⟩ := ih _ (r + 1) hk'
      refine ⟨kn, r', .member r :: .rank e :: ms, hkn, ?_, ?_⟩
      · intro a ha
        simp only [List.mem_cons] at ha
        rcases ha with rfl | rfl | ha
        · rfl
        · rfl
        · exact hms a ha
      · simp only [readNew, ProbeSys.run, sem, h, List.nil_append]
        rw [hrun]; rfl

theorem set_order (O : Oracle R W) (rf : Nat) :
    ∀ (m i : Nat) (known : Todo R) (r : Nat) (c : Cfg R W), KnownOK F i known →
      (∀ a ∈ trail F O (setFrom rf m i known r) c, ∃ s, F.rankOf a = some s ∧ i ≤ s) ∧
      (trail F O (setFrom rf m i known r) c).Pairwise F.le := by
  intro m
  induction m with
  | zero => intros; simp [trail, setFrom, ProbeSys.run]
  | succ m ih =>
    intro i known r c hk
    have weak : ∀ (kn : Todo R) (r' : Nat) (c' : Cfg R W), KnownOK F (i + 1) kn →
        (∀ a ∈ trail F O (setFrom rf m (i + 1) kn r') c', ∃ s, F.rankOf a = some s ∧ i ≤ s) ∧
        (trail F O (setFrom rf m (i + 1) kn r') c').Pairwise F.le := by
      intro kn r' c' h
      obtain ⟨h₁, h₂⟩ := ih (i + 1) kn r' c' h
      exact ⟨fun a ha => by obtain ⟨s, hs, hle⟩ := h₁ a ha; exact ⟨s, hs, by omega⟩, h₂⟩
    have hk₁ : KnownOK F (i + 1) known := fun j hj => hk j (by omega)
    cases hki : known i with
    | none =>
      simp only [setFrom, hki]
      exact weak known r c hk₁
    | some e =>
      have he : F.rankOf e = some i := Frontier.rankOf_of_get (hk i (Nat.le_refl _) e hki)
      have hemem : e ∈ F.order := Frontier.mem_iff_rankOf.2 ⟨i, he⟩
      -- a trail that starts with `e` (once or twice) and continues after position `i`
      have cons_e : ∀ (rest : List R), (∀ a ∈ rest, ∃ s, F.rankOf a = some s ∧ i + 1 ≤ s) →
          rest.Pairwise F.le →
          (∀ a ∈ e :: rest, ∃ s, F.rankOf a = some s ∧ i ≤ s) ∧ (e :: rest).Pairwise F.le := by
        intro rest h₁ h₂
        refine ⟨fun a ha => ?_, List.pairwise_cons.2 ⟨fun a ha => ?_, h₂⟩⟩
        · rcases List.mem_cons.1 ha with rfl | ha
          · exact ⟨i, he, Nat.le_refl _⟩
          · obtain ⟨s, hs, hle⟩ := h₁ a ha; exact ⟨s, hs, by omega⟩
        · obtain ⟨s, hs, hle⟩ := h₁ a ha
          exact Frontier.le_iff.2 ⟨i, s, he, hs, by omega⟩
      have sub : ∀ (kn : Todo R) (r' : Nat) (c' : Cfg R W), KnownOK F (i + 1) kn →
          (∀ a ∈ trail F O (setFrom rf m (i + 1) kn r') c', ∃ s, F.rankOf a = some s ∧ i + 1 ≤ s) ∧
          (trail F O (setFrom rf m (i + 1) kn r') c').Pairwise F.le :=
        fun kn r' c' h => ih (i + 1) kn r' c' h
      have nil₁ : (∀ a ∈ ([] : List R), ∃ s, F.rankOf a = some s ∧ i + 1 ≤ s) := by simp
      have ee : ∀ (rest : List R), (∀ a ∈ rest, ∃ s, F.rankOf a = some s ∧ i + 1 ≤ s) →
          rest.Pairwise F.le →
          (∀ a ∈ e :: e :: rest, ∃ s, F.rankOf a = some s ∧ i ≤ s) ∧
            (e :: e :: rest).Pairwise F.le := by
        intro rest h₁ h₂
        obtain ⟨g₁, g₂⟩ := cons_e rest h₁ h₂
        refine ⟨fun a ha => ?_, List.pairwise_cons.2 ⟨fun a ha => ?_, g₂⟩⟩
        · rcases List.mem_cons.1 ha with rfl | ha
          · exact ⟨i, he, Nat.le_refl _⟩
          · exact g₁ a ha
        · rcases List.mem_cons.1 ha with rfl | ha
          · exact Frontier.le_refl hemem
          · obtain ⟨s, hs, hle⟩ := g₁ a (List.mem_cons_of_mem _ ha)
            exact Frontier.le_iff.2 ⟨i, s, he, hs, hle⟩
      cases hpc : c.pending e
      · cases hxc : c.x e
        · simp only [trail, setFrom, hki, ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true,
            ↓reduceIte, List.filterMap_cons, acted]
          obtain ⟨h₁, h₂⟩ := sub known r c hk₁
          exact cons_e _ h₁ h₂
        · simp only [trail, setFrom, hki, ProbeSys.run, sem, hpc, hxc,
            List.filterMap_cons, acted]
          exact cons_e [] nil₁ List.Pairwise.nil
      · obtain ⟨kn, r', ms, hkn, hms, hrun⟩ := readNew_shape F O (i + 1)
          (fun kn r => setFrom rf m (i + 1) kn r) (sem F O (.pull e) c).2.1 rf known r hk₁
        have hnil : ms.filterMap acted = [] := List.filterMap_eq_nil_iff.mpr hms
        cases hr : (O.run e c).res
        · simp only [sem, hpc, hr, ↓reduceIte] at hrun
          simp only [trail, setFrom, hki, ProbeSys.run, sem, hpc, hr, ↓reduceIte,
            List.filterMap_cons, acted]
          rw [hrun]
          obtain ⟨h₁, h₂⟩ := sub kn r' _ hkn
          simp only [trail] at h₁ h₂
          simp only [List.filterMap_append, hnil, List.nil_append]
          exact ee _ h₁ h₂
        all_goals
          simp only [trail, setFrom, hki, ProbeSys.run, sem, hpc, hr, ↓reduceIte,
            List.filterMap_cons, acted, List.filterMap_nil]
          exact ee [] nil₁ List.Pairwise.nil

/-- L-T2.10, order. On every configuration and every frontier, the relations
the walk probes or pulls come in read order: a mark made during the pass at
or before the cursor is never acted on in this pass. -/
theorem t2_10_order (O : Oracle R W) (n : Nat) (c : Cfg R W) :
    (trail F O (setWalk n) c).Pairwise F.le := by
  obtain ⟨kn, r', ms, hkn, hms, hrun⟩ := readNew_shape F O 0
    (fun kn r => setFrom (n + 1) n 0 kn r) c (n + 1) (fun _ => none) 0 (by intro _ _ _ h; cases h)
  have hnil : ms.filterMap acted = [] := List.filterMap_eq_nil_iff.mpr hms
  have := (set_order F O (n + 1) n 0 kn r' c hkn).2
  rw [trail, setWalk, hrun]
  simp only [List.filterMap_append, hnil, List.nil_append]
  exact this

/-- … and no mark is lost: every mark, old or made during the pass, is in the
final evidence list, which is where the next demand's `U_next` (L-T2.11)
reads it. -/
theorem t2_10_kept (O : Oracle R W) (hM : MarksOn F O) (n : Nat) (c : Cfg R W)
    (hL : ListSound F c) :
    ListSound F ((sys F O).run (setWalk n) c).fin ∧
    ∀ j, c.mark j = true → j ∈ ((sys F O).run (setWalk n) c).fin.elist :=
  ⟨run_listSound F O hM (setWalk n) c hL, fun j h =>
    ((run_listSound F O hM (setWalk n) c hL).2.1 j).1 (run_mark_mono F O (setWalk n) c h)⟩

/-! ## Cost -/

private theorem filter_ff {α : Type} (l : List α) : l.filter (fun _ => false) = [] := by
  simp [List.filter_eq_nil_iff]

def isProbe : Act R → Bool
  | .probe _ => true
  | _ => false

def isMember : Act R → Bool
  | .member _ => true
  | _ => false

def isRank : Act R → Bool
  | .rank _ => true
  | _ => false

omit [DecidableEq R] in
theorem readActs_count (r : Nat) : ∀ new : List R,
    ((readActs r new).filter isProbe).length = 0 ∧
    ((readActs r new).filter isPull).length = 0 ∧
    ((readActs r new).filter isMember).length = new.length + 1 ∧
    ((readActs r new).filter isRank).length = new.length
  | [] => by simp [readActs, List.filter_cons, isProbe, isPull, isMember, isRank]
  | _ :: new => by
    have := readActs_count (r + 1) new
    simp only [readActs, List.filter_cons, isProbe, isPull, isMember, isRank, List.length_cons,
      Bool.false_eq_true, ↓reduceIte] at this ⊢
    omega

/-- The number of marked relations on a suffix of the read order. -/
def nMarked (mk : R → Bool) (l : List R) : Nat := (l.filter mk).length

/-- The cost invariant of `setFrom` over the suffix `l` of the read order,
list read up to `r`, against the run's final state. -/
def CostOK (l : List R) (r : Nat) (Rn : Run (Act R) (Tok R) (Cfg R W) Verdict) : Prop :=
  (Rn.acts.filter isProbe).length ≤ nMarked Rn.fin.mark l ∧
  (Rn.acts.filter isPull).length ≤ nMarked Rn.fin.mark l ∧
  (Rn.acts.filter isMember).length + r ≤ Rn.fin.elist.length + (Rn.acts.filter isPull).length ∧
  (Rn.acts.filter isRank).length + r ≤ Rn.fin.elist.length ∧
  Rn.acts.length + 2 * r ≤ 2 * Rn.fin.elist.length + 3 * nMarked Rn.fin.mark l

omit [DecidableEq R] in
theorem filter_cons_len (mk : R → Bool) (e : R) (l : List R) :
    nMarked mk (e :: l) = (if mk e then 1 else 0) + nMarked mk l := by
  simp only [nMarked, List.filter_cons]; split <;> simp; omega

theorem set_cost (O : Oracle R W) (hM : MarksOn F O) (rf : Nat) (hrf : F.len < rf) :
    ∀ (l p : List R) (m : Nat) (known : Todo R) (c : Cfg R W),
      F.order = p ++ l → l.length ≤ m →
      (∀ j, p.length ≤ j → known j = cell F c j) →
      CostOK l c.elist.length ((sys F O).run (setFrom rf m p.length known c.elist.length) c) := by
  intro l
  induction l with
  | nil =>
    intro p m known c hF _ hk
    have hnone : ∀ j, p.length ≤ j → known j = none := by
      intro j hj
      rw [hk j hj, cell]
      have : F.order[j]? = none := by rw [hF]; simp; omega
      rw [this]
    rw [setFrom_none F O rf m p.length known _ c hnone]
    simp [CostOK]
  | cons e l ih =>
    intro p m known c hF hm hk
    obtain ⟨m', rfl⟩ : ∃ m', m = m' + 1 := ⟨m - 1, by simp at hm; omega⟩
    have hF' : F.order = (p ++ [e]) ++ l := by rw [hF]; simp
    have hlen : (p ++ [e]).length = p.length + 1 := by simp
    have hget : F.order[p.length]? = some e := by rw [hF]; simp
    have next : ∀ c' : Cfg R W, (∀ j, p.length ≤ j → known j = cell F c' j) →
        ∀ j, p.length + 1 ≤ j → known j = cell F c' j :=
      fun c' h j hj => h j (by omega)
    have ih' := fun known c => ih (p ++ [e]) m' known c hF' (by simp at hm; omega)
    rw [hlen] at ih'
    have hcell := hk p.length (Nat.le_refl _)
    simp only [cell, hget] at hcell
    -- the visited relation is marked in every final state
    have one : ∀ {V : Type} (σ : Strat (Act R) (Ans R) V) (c₁ : Cfg R W), c₁.mark e = true →
        nMarked ((sys F O).run σ c₁).fin.mark (e :: l) =
          1 + nMarked ((sys F O).run σ c₁).fin.mark l := by
      intro V σ c₁ h₁
      rw [filter_cons_len, run_mark_mono F O σ c₁ h₁]; rfl
    have mono : ∀ mk : R → Bool, nMarked mk l ≤ nMarked mk (e :: l) := by
      intro mk; rw [filter_cons_len]; omega
    cases hmk : c.mark e
    · simp only [hmk, Bool.false_eq_true, ↓reduceIte] at hcell
      simp only [setFrom, hcell]
      obtain ⟨a₁, a₂, a₃, a₄, a₅⟩ := ih' known c (next c hk)
      have := mono ((sys F O).run (setFrom rf m' (p.length + 1) known c.elist.length) c).fin.mark
      exact ⟨by omega, by omega, a₃, a₄, by omega⟩
    · simp only [hmk, ↓reduceIte] at hcell
      cases hpc : c.pending e
      · cases hxc : c.x e
        · obtain ⟨a₁, a₂, a₃, a₄, a₅⟩ := ih' known c (next c hk)
          have e₁ := one (setFrom rf m' (p.length + 1) known c.elist.length) c hmk
          simp only [setFrom, hcell, ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true, ↓reduceIte,
            CostOK, List.filter_cons, isProbe, isPull, isMember, isRank, List.length_cons] at a₁ a₂ a₃ a₄ a₅ ⊢
          exact ⟨by omega, by omega, by omega, by omega, by omega⟩
        · have e₁ := one (.stop Verdict.exec) c hmk
          simp only [ProbeSys.run] at e₁
          simp only [setFrom, hcell, ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true, ↓reduceIte,
            CostOK, List.filter_cons, isProbe, isPull, isMember, isRank, List.filter_nil,
            List.length_cons, List.length_nil]
          exact ⟨by omega, by omega, by omega, by omega, by omega⟩
      · cases hr : (O.run e c).res
        · let new := newOf c.mark (O.run e c).marks
          let c' := (sem F O (.pull e) c).2.1
          have hc' : c'.elist = c.elist ++ new := by simp [c', new, sem, hpc]
          have hm' : c'.mark e = true := sem_mark_mono F O _ c hmk
          have hnl : new.length < rf := Nat.lt_of_le_of_lt (newOf_len F hM e c) hrf
          have hrn := run_readNew F O (p.length + 1)
            (fun kn r => setFrom rf m' (p.length + 1) kn r) c' new c.elist rf known hc' hnl
          have hag' : ∀ j, p.length + 1 ≤ j → absorbAll F (p.length + 1) known new j = cell F c' j :=
            cell_after F O hpc known (p.length + 1) fun j hj => hk j (by omega)
          have hl : c.elist.length + new.length = c'.elist.length := by rw [hc', List.length_append]
          have ih'' := ih' _ c' hag'
          rw [← hl] at ih''
          have e₁ := one (setFrom rf m' (p.length + 1) (absorbAll F (p.length + 1) known new)
            (c.elist.length + new.length)) c' hm'
          obtain ⟨a₁, a₂, a₃, a₄, a₅⟩ := ih''
          obtain ⟨b₁, b₂, b₃, b₄⟩ := readActs_count (R := R) c.elist.length new
          have b₅ := readActs_len (R := R) c.elist.length new
          generalize (sys F O).run (setFrom rf m' (p.length + 1) (absorbAll F (p.length + 1) known new)
            (c.elist.length + new.length)) c' = Rn at a₁ a₂ a₃ a₄ a₅ e₁ hrn
          simp only [c', setFrom, hcell, ProbeSys.run, sem, hpc, hr, ↓reduceIte, List.nil_append] at hrn ⊢
          rw [hrn]
          simp only [CostOK, List.filter_cons, isProbe, isPull, isMember, isRank, List.filter_append,
            List.length_append, List.length_cons, ↓reduceIte, Bool.false_eq_true] at b₁ b₂ b₃ b₄ ⊢
          refine ⟨by omega, by omega, by omega, by omega, by omega⟩
        all_goals
          have e₁ := one (.stop Verdict.exec) (sem F O (.pull e) c).2.1
            (sem_mark_mono F O _ c hmk)
          obtain ⟨l', hl'⟩ := sem_elist F O (.pull e) c
          simp only [ProbeSys.run] at e₁
          simp only [sem, hpc, ↓reduceIte] at e₁ hl'
          simp only [setFrom, hcell, ProbeSys.run, sem, hpc, hr, CostOK, List.filter_cons,
            isProbe, isPull, isMember, isRank, List.filter_nil, List.length_cons, List.length_nil,
            Bool.false_eq_true, ↓reduceIte, List.nil_append]
          rw [hl', List.length_append]
          exact ⟨by omega, by omega, by omega, by omega, by omega⟩

/-- Under `ListSound`, the number of marked relations is the list's length. -/
theorem marked_card (c : Cfg R W) (h : ListSound F c) :
    (F.order.filter c.mark).length = c.elist.length := by
  apply Nat.le_antisymm
  · exact R2a.length_le_of_cover _ _ (F.nodup.sublist List.filter_sublist)
      (fun j hj => (h.2.1 j).1 (List.mem_filter.1 hj).2)
  · exact R2a.length_le_of_cover _ _ h.1
      (fun j hj => List.mem_filter.2 ⟨h.2.2 j hj, (h.2.1 j).2 hj⟩)

/-- L-T2.10, cost, on `M_ranked`. For every frontier with at most `n`
relations, let `k` be the size of the evidence at the end of the pass (the
initial `S` plus the relations first marked during it; the list only grows at
its end). The walk makes at most `k` state probes, at most `k` pulls, at most
`k` rank reads, at most `k + 1 + #pulls` list reads, so at most `5k + 1`
actions. No `Faithful` or soundness premise; only that marks name relations
of `v`. -/
theorem t2_10_cost (O : Oracle R W) (hM : MarksOn F O) (n : Nat) (hn : F.len ≤ n) (c : Cfg R W)
    (hL : ListSound F c) :
    let Rn := (sys F O).run (setWalk n) c
    let k := Rn.fin.elist.length
    (∃ l, Rn.fin.elist = c.elist ++ l) ∧
    (F.order.filter Rn.fin.mark).length = k ∧
    (Rn.acts.filter isProbe).length ≤ k ∧
    (Rn.acts.filter isPull).length ≤ k ∧
    (Rn.acts.filter isRank).length ≤ k ∧
    (Rn.acts.filter isMember).length ≤ k + 1 + (Rn.acts.filter isPull).length ∧
    Rn.acts.length ≤ 5 * k + 1 := by
  intro Rn k
  have hc := set_cost F O hM (n + 1) (by omega) F.order [] n _ c (by simp) hn (enum_cell F c hL)
  have hcard := marked_card F _ (run_listSound F O hM (setWalk n) c hL)
  refine ⟨run_elist F O (setWalk n) c, hcard, ?_⟩
  have hW := run_setWalk F O n c hL hn
  obtain ⟨b₁, b₂, b₃, b₄⟩ := readActs_count (R := R) 0 c.elist
  have b₅ := readActs_len (R := R) 0 c.elist
  simp only [Rn, k]
  rw [hW] at hcard ⊢
  simp only [List.filter_append, List.length_append] at hcard ⊢
  simp only [List.length_nil] at hc
  generalize (sys F O).run (setFrom (n + 1) n 0 (absorbAll F 0 (fun _ => none) c.elist)
    c.elist.length) c = R' at hc hcard ⊢
  obtain ⟨a₁, a₂, a₃, a₄, a₅⟩ := hc
  simp only [nMarked] at a₁ a₂ a₅
  rw [hcard] at a₁ a₂ a₅
  exact ⟨by omega, by omega, by omega, by omega, by omega⟩

end QuantEvidence.R2b
