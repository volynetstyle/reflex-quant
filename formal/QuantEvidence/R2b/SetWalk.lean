import QuantEvidence.R2b.Continuation
import QuantEvidence.R2b.Temporal
import QuantEvidence.R2a.LB

/-!
# R2b: L-T2.10 (validation over enumerable evidence)

Spec §9.4. The evidence is a set `S` of marked relations, `|S| = k`, kept by
the kernel as a list (`elist`, appended in mark order, no relation twice) with
`O(1)` rank per entry. The strategy is the one the earlier theorems force:

1. **enumerate**: read the list (`member 0, 1, …` until it ends);
2. **order by rank**: the todo is the set of ranks still ahead of the cursor;
3. **validate in D1 order** (L-T2.8): take the least rank in the todo, read
   its state, pull it if pending, stop on a change or a throw.

Marks keep arriving during step 3 (L-T2.9: ahead marks cannot be ignored).
After every pull that answers `unchanged`, the strategy reads the entries the
pull appended and applies one rule (`absorb`): a mark at a rank **after** the
cursor joins the current todo; a mark at or **before** the cursor does not,
since the walk never goes back. It stays in the kernel's evidence, which is
where L-T2.11 needs it (the next demand's `U_next`).

Proved here:

* `t2_10_correct`: from any configuration whose evidence is sound
  (`SoundFrom 0`: every unmarked relation is settled and unchanged) and whose
  list is the mark set (`ListSound`), the walk gives the reference's verdict,
  observable trace and final state. It is simulated step by step by `evFrom`
  (`set_ev`), which `ev_equiv` already ties to `σ_ref`.
* `t2_10_cost`: with `k` the size of the evidence at the end of the pass (the
  initial `S` plus the relations first marked during it), at most `k` state
  probes, at most `k` pulls, at most `k + 1 + #pulls` list reads, so at most
  `4k + 1` actions.

What the query model does not see: ordering. Identities here are read-order
positions, so the rank of an entry is its identity and "sort by rank" asks
the configuration nothing; it is strategy-internal work. The `O(k log k)`
(heap) or `O(d)` (bitmap) cost of keeping the todo ordered is RAM work, and
this model charges only probes. The todo is kept as its characteristic
function above the cursor, which is what both data structures implement.
-/

namespace QuantEvidence.R2b

variable {d : Nat} {W : Type}

/-! ## The kernel's evidence list -/

theorem mem_newOf : ∀ (mk : Fin d → Bool) (ms : List (Fin d)) (j : Fin d),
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

theorem nodup_newOf : ∀ (mk : Fin d → Bool) (ms : List (Fin d)), (newOf mk ms).Nodup := by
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

theorem nodup_length_le (l : List (Fin d)) (h : l.Nodup) : l.length ≤ d := by
  have := R2a.length_le_of_cover l (List.finRange d) h (fun j _ => List.mem_finRange j)
  simpa using this

/-- The kernel invariant: the list holds each marked relation once, and
nothing else. -/
def ListSound (c : Cfg d W) : Prop := c.elist.Nodup ∧ ∀ j, c.mark j = true ↔ j ∈ c.elist

theorem sem_listSound (O : Oracle d W) (a : Act d) (c : Cfg d W) (h : ListSound c) :
    ListSound (sem O a c).2.1 := by
  cases a with
  | probe i => exact h
  | readMark i => exact h
  | member k => exact h
  | pull i =>
    simp only [sem]
    split
    · refine ⟨?_, fun j => ?_⟩
      · show (c.elist ++ newOf c.mark (O.run i c).marks).Nodup
        refine List.nodup_append.mpr ⟨h.1, nodup_newOf _ _, ?_⟩
        intro a ha b hb hab
        subst hab
        have := ((mem_newOf _ _ _).1 hb).1
        rw [(h.2 a).2 ha] at this; contradiction
      · show (c.mark j || (O.run i c).marks.contains j) = true ↔
          j ∈ c.elist ++ newOf c.mark (O.run i c).marks
        rw [List.mem_append, mem_newOf, ← h.2 j]
        cases c.mark j <;> simp
    · exact h

theorem sem_mark_mono (O : Oracle d W) (a : Act d) (c : Cfg d W) {j : Fin d}
    (h : c.mark j = true) : (sem O a c).2.1.mark j = true := by
  cases a with
  | pull i =>
    simp only [sem]
    split
    · show (c.mark j || _) = true
      rw [h]; rfl
    · exact h
  | _ => exact h

theorem sem_elist (O : Oracle d W) (a : Act d) (c : Cfg d W) :
    ∃ l, (sem O a c).2.1.elist = c.elist ++ l := by
  cases a with
  | pull i =>
    simp only [sem]
    split
    · exact ⟨_, rfl⟩
    · exact ⟨[], by simp⟩
  | _ => exact ⟨[], by simp [sem]⟩

theorem run_listSound {V : Type} (O : Oracle d W) (σ : Strat (Act d) Ans V) (c : Cfg d W)
    (h : ListSound c) : ListSound ((sys O).run σ c).fin := by
  induction σ generalizing c with
  | stop v => exact h
  | ask a k ih => simp only [ProbeSys.run]; exact ih _ _ (sem_listSound O a c h)

theorem run_mark_mono {V : Type} (O : Oracle d W) (σ : Strat (Act d) Ans V) (c : Cfg d W)
    {j : Fin d} (h : c.mark j = true) : ((sys O).run σ c).fin.mark j = true := by
  induction σ generalizing c with
  | stop v => exact h
  | ask a k ih => simp only [ProbeSys.run]; exact ih _ _ (sem_mark_mono O a c h)

/-- The evidence list only grows, at its end. -/
theorem run_elist {V : Type} (O : Oracle d W) (σ : Strat (Act d) Ans V) (c : Cfg d W) :
    ∃ l, ((sys O).run σ c).fin.elist = c.elist ++ l := by
  induction σ generalizing c with
  | stop v => exact ⟨[], by simp [ProbeSys.run]⟩
  | ask a k ih =>
    simp only [ProbeSys.run]
    obtain ⟨l₁, h₁⟩ := sem_elist O a c
    obtain ⟨l₂, h₂⟩ := ih _ (sem O a c).2.1
    exact ⟨l₁ ++ l₂, by rw [h₂, h₁, List.append_assoc]⟩

/-! ## The strategy -/

/-- Put the entry of rank `n` into the todo if it lies at or after `lo`;
otherwise leave the todo alone. -/
def absorb (lo : Nat) (known : Fin d → Bool) (n : Nat) : Fin d → Bool :=
  fun j => known j || (decide (lo ≤ j.val) && decide (j.val = n))

/-- Read the evidence list from entry `r` to its end (at most `fuel` reads),
absorbing each entry with bound `lo`; then continue with the todo and the
read count. -/
def readNew {V : Type} (lo : Nat) : Nat → (Fin d → Bool) → Nat →
    ((Fin d → Bool) → Nat → Strat (Act d) Ans V) → Strat (Act d) Ans V
  | 0, known, r, k => k known r
  | f + 1, known, r, k =>
    .ask (.member r) fun a =>
      match a with
      | .mem (some n) => readNew lo f (absorb lo known n) (r + 1) k
      | _ => k known r

/-- D1 validation over the todo from cursor `i`: skip what is not in the
todo; for a relation in it, act as `σ_ref`; after an `unchanged` pull, read
the entries the pull appended and absorb them with bound `i + 1`. -/
def setFrom (i : Nat) (known : Fin d → Bool) (r : Nat) : Strat (Act d) Ans Verdict :=
  if h : i < d then
    if known ⟨i, h⟩ then
      .ask (.probe ⟨i, h⟩) fun a =>
        match a with
        | .st .pending =>
          .ask (.pull ⟨i, h⟩) fun res =>
            match res with
            | .res .changed => .stop .exec
            | .res .threw => .stop .threw
            | _ => readNew (i + 1) (d + 1) known r fun known' r' => setFrom (i + 1) known' r'
        | .st (.settled true) => .stop .exec
        | _ => setFrom (i + 1) known r
    else setFrom (i + 1) known r
  else .stop .cutoff
termination_by d - i

/-- The L-T2.10 strategy: enumerate the evidence, then validate it in rank
order. -/
def setWalk : Strat (Act d) Ans Verdict :=
  readNew 0 (d + 1) (fun _ => false) 0 fun known r => setFrom 0 known r

/-! ## Reading the list -/

/-- Absorbing a list of entries. -/
def absorbAll (lo : Nat) (known : Fin d → Bool) (l : List (Fin d)) : Fin d → Bool :=
  l.foldl (fun kn j => absorb lo kn j.val) known

theorem absorbAll_apply (lo : Nat) : ∀ (l : List (Fin d)) (known : Fin d → Bool) (j : Fin d),
    absorbAll lo known l j = (known j || (decide (lo ≤ j.val) && decide (j ∈ l))) := by
  intro l
  induction l with
  | nil => intro known j; simp [absorbAll]
  | cons a l ih =>
    intro known j
    show absorbAll lo (absorb lo known a.val) l j = _
    rw [ih]
    simp only [absorb, List.mem_cons, Fin.val_inj]
    by_cases h₂ : j = a
    · subst h₂; cases known j <;> by_cases h₁ : lo ≤ j.val <;> simp [h₁]
    · cases known j <;> simp [h₂]

/-- Reading `new`, the tail of the list after `pre`, costs `|new| + 1`
`member` reads, changes nothing and emits nothing. -/
theorem run_readNew {V : Type} (O : Oracle d W) (lo : Nat)
    (k : (Fin d → Bool) → Nat → Strat (Act d) Ans V) (c : Cfg d W) :
    ∀ (new pre : List (Fin d)) (f : Nat) (known : Fin d → Bool),
      c.elist = pre ++ new → new.length < f →
      (sys O).run (readNew lo f known pre.length k) c =
        { (sys O).run (k (absorbAll lo known new) (pre.length + new.length)) c with
          acts := (List.range' pre.length (new.length + 1)).map Act.member ++
            ((sys O).run (k (absorbAll lo known new) (pre.length + new.length)) c).acts } := by
  intro new
  induction new with
  | nil =>
    intro pre f known hc hf
    obtain ⟨g, rfl⟩ : ∃ g, f = g + 1 := ⟨f - 1, by simp at hf; omega⟩
    have he : c.elist[pre.length]? = none := by rw [hc]; simp
    simp only [readNew, ProbeSys.run, sem, he, Option.map_none, List.nil_append]
    simp [absorbAll]
  | cons a new ih =>
    intro pre f known hc hf
    obtain ⟨g, rfl⟩ : ∃ g, f = g + 1 := ⟨f - 1, by simp at hf; omega⟩
    have he : c.elist[pre.length]? = some a := by rw [hc]; simp
    have := ih (pre ++ [a]) g (absorb lo known a.val) (by rw [hc]; simp)
      (by simp at hf; omega)
    simp only [List.length_append, List.length_singleton] at this
    simp only [readNew, ProbeSys.run, sem, he, Option.map_some, List.nil_append]
    rw [this]
    have e : pre.length + 1 + new.length = pre.length + (new.length + 1) := by omega
    simp only [List.length_cons, e, List.range'_succ, List.map_cons, List.cons_append]
    rfl

/-! ## Correctness: the walk is `evFrom`, step for step -/

theorem set_ev (O : Oracle d W) :
    ∀ n i (known : Fin d → Bool) (c : Cfg d W), d - i = n →
      (∀ j : Fin d, i ≤ j.val → known j = c.mark j) →
      ((sys O).run (setFrom i known c.elist.length) c).dec = ((sys O).run (evFrom i) c).dec ∧
      ((sys O).run (setFrom i known c.elist.length) c).obs = ((sys O).run (evFrom i) c).obs ∧
      ((sys O).run (setFrom i known c.elist.length) c).fin = ((sys O).run (evFrom i) c).fin := by
  intro n
  induction n with
  | zero =>
    intro i known c hn _
    rw [setFrom, evFrom]
    simp [show ¬ i < d by omega]
  | succ n ih =>
    intro i known c hn hag
    have hi : i < d := by omega
    have next : ∀ j : Fin d, i + 1 ≤ j.val → known j = c.mark j :=
      fun j hj => hag j (by omega)
    rw [setFrom, evFrom]
    simp only [hi, ↓reduceDIte]
    cases hk : known ⟨i, hi⟩
    · -- not in the todo: unmarked, and `evFrom` passes it by its mark bit
      have hmk : c.mark ⟨i, hi⟩ = false := by rw [← hag _ (Nat.le_refl _)]; exact hk
      simp only [Bool.false_eq_true, ↓reduceIte, ProbeSys.run, sem, hmk, List.nil_append]
      exact ih (i + 1) known c (by omega) next
    · have hmk : c.mark ⟨i, hi⟩ = true := by rw [← hag _ (Nat.le_refl _)]; exact hk
      cases hpc : c.pending ⟨i, hi⟩
      · cases hxc : c.x ⟨i, hi⟩
        · simp only [↓reduceIte, ProbeSys.run, sem, hmk, hpc, hxc, Bool.false_eq_true,
            List.nil_append]
          exact ih (i + 1) known c (by omega) next
        · simp [ProbeSys.run, sem, hmk, hpc, hxc]
      · cases hr : (O.run ⟨i, hi⟩ c).res
        · -- unchanged: read what the pull appended, then go on from the next cursor
          let new := newOf c.mark (O.run ⟨i, hi⟩ c).marks
          let c' := (sem O (.pull ⟨i, hi⟩) c).2.1
          have hc' : c'.elist = c.elist ++ new := by simp [c', new, sem, hpc]
          have hlen : new.length < d + 1 := by
            have := nodup_length_le new (nodup_newOf c.mark (O.run ⟨i, hi⟩ c).marks); omega
          have hrn := run_readNew O (i + 1) (fun kn r => setFrom (i + 1) kn r) c' new c.elist
            (d + 1) known hc' hlen
          have hag' : ∀ j : Fin d, i + 1 ≤ j.val → absorbAll (i + 1) known new j = c'.mark j := by
            intro j hj
            rw [absorbAll_apply, next j hj]
            simp only [c', new, sem, hpc, ↓reduceIte, mem_newOf]
            cases c.mark j <;> simp [hj]
          have hl : c.elist.length + new.length = c'.elist.length := by rw [hc', List.length_append]
          have := ih (i + 1) _ c' (by omega) hag'
          rw [← hl] at this
          have hrn' : (sys O).run (readNew (i + 1) (d + 1) known c.elist.length
              fun kn r => setFrom (i + 1) kn r) c' =
            { (sys O).run (setFrom (i + 1) (absorbAll (i + 1) known new)
                (c.elist.length + new.length)) c' with
              acts := (List.range' c.elist.length (new.length + 1)).map Act.member ++
                ((sys O).run (setFrom (i + 1) (absorbAll (i + 1) known new)
                  (c.elist.length + new.length)) c').acts } := hrn
          simp only [c', ↓reduceIte, ProbeSys.run, sem, hmk, hpc, hr, List.nil_append] at this hrn' ⊢
          rw [hrn']
          exact ⟨this.1, by rw [this.2.1], this.2.2⟩
        · simp [ProbeSys.run, sem, hmk, hpc, hr]
        · simp [ProbeSys.run, sem, hmk, hpc, hr]

/-- L-T2.10, correctness. From a configuration whose evidence is sound and
whose list is its mark set, enumerate-then-validate gives the reference's
verdict, observable trace and final state, for every faithful oracle,
whatever marks its callbacks make during the pass. -/
theorem t2_10_correct (O : Oracle d W) (hF : Faithful O) (c : Cfg d W)
    (hL : ListSound c) (hS : SoundFrom 0 c) :
    ((sys O).run setWalk c).dec = ((sys O).run ref c).dec ∧
    ((sys O).run setWalk c).obs = ((sys O).run ref c).obs ∧
    ((sys O).run setWalk c).fin = ((sys O).run ref c).fin := by
  have hrn := run_readNew O 0 (fun kn r => setFrom 0 kn r) c c.elist [] (d + 1)
    (fun _ => false) (by simp) (by have := nodup_length_le _ hL.1; omega)
  have hag : ∀ j : Fin d, 0 ≤ j.val → absorbAll 0 (fun _ => false) c.elist j = c.mark j := by
    intro j _
    rw [absorbAll_apply]
    cases h : c.mark j <;> simp [← (hL.2 j), h]
  have h₁ := set_ev O _ 0 _ c rfl hag
  have h₂ := ev_equiv O hF _ 0 c rfl hS
  simp only [List.length_nil, Nat.zero_add] at hrn
  simp only [setWalk, hrn]
  exact ⟨h₁.1.trans h₂.1, h₁.2.1.trans h₂.2.1, h₁.2.2.trans h₂.2.2⟩

/-- L-T2.10 as a task statement: the walk is correct on every configuration
with sound evidence held in a sound list. -/
theorem t2_10_task (O : Oracle d W) (hF : Faithful O) :
    (sys O).Correct (task O) (fun c => ListSound c ∧ SoundFrom 0 c) setWalk := by
  intro c hc
  obtain ⟨h₁, h₂, h₃⟩ := t2_10_correct O hF c hc.1 hc.2
  exact ⟨h₂, h₁, by rw [h₃]; rfl, trivial⟩

/-! ## The cursor never goes back -/

/-- Whatever the list holds, reading it acts on no relation, changes nothing
and continues with some todo and read count. -/
theorem readNew_shape {V : Type} (O : Oracle d W) (lo : Nat)
    (k : (Fin d → Bool) → Nat → Strat (Act d) Ans V) (c : Cfg d W) :
    ∀ f known r, ∃ kn r' ms, (∀ a ∈ ms, pos a = none) ∧
      (sys O).run (readNew lo f known r k) c =
        { (sys O).run (k kn r') c with acts := ms ++ ((sys O).run (k kn r') c).acts } := by
  intro f
  induction f with
  | zero => intro known r; exact ⟨known, r, [], by simp, rfl⟩
  | succ f ih =>
    intro known r
    cases h : c.elist[r]? with
    | none =>
      refine ⟨known, r, [.member r], by simp [pos], ?_⟩
      simp [readNew, ProbeSys.run, sem, h]
    | some j =>
      obtain ⟨kn, r', ms, hms, hrun⟩ := ih (absorb lo known j.val) (r + 1)
      refine ⟨kn, r', .member r :: ms, ?_, ?_⟩
      · intro a ha
        rcases List.mem_cons.mp ha with rfl | ha
        · rfl
        · exact hms a ha
      · simp only [readNew, ProbeSys.run, sem, h, Option.map_some, List.nil_append]
        rw [hrun]; rfl

/-- The read-order positions of a run's actions, `member` reads left out. -/
def trail (O : Oracle d W) (σ : Strat (Act d) Ans Verdict) (c : Cfg d W) : List (Fin d) :=
  ((sys O).run σ c).acts.filterMap pos

private theorem cons_at {i : Nat} (a : Act d) (j₀ : Fin d) (ha : pos a = some j₀)
    (hj₀ : j₀.val = i) (l : List (Act d))
    (hb : ∀ j ∈ l.filterMap pos, i ≤ j.val)
    (hp : (l.filterMap pos).Pairwise (fun a b : Fin d => a.val ≤ b.val)) :
    (∀ j ∈ (a :: l).filterMap pos, i ≤ j.val) ∧
      ((a :: l).filterMap pos).Pairwise (fun a b : Fin d => a.val ≤ b.val) := by
  rw [List.filterMap_cons_some ha]
  refine ⟨fun j hj => ?_, List.pairwise_cons.mpr ⟨fun b hb' => by rw [hj₀]; exact hb b hb', hp⟩⟩
  rcases List.mem_cons.mp hj with rfl | hj
  · omega
  · exact hb j hj

/-- From cursor `i`, the walk acts only at positions at or after `i`, in
nondecreasing order. -/
theorem set_order (O : Oracle d W) :
    ∀ n i (known : Fin d → Bool) (r : Nat) (c : Cfg d W), d - i = n →
      (∀ j ∈ trail O (setFrom i known r) c, i ≤ j.val) ∧
      (trail O (setFrom i known r) c).Pairwise (fun a b : Fin d => a.val ≤ b.val) := by
  intro n
  induction n with
  | zero =>
    intro i known r c hn
    rw [trail, setFrom]
    simp [show ¬ i < d by omega, ProbeSys.run]
  | succ n ih =>
    intro i known r c hn
    have hi : i < d := by omega
    have step : ∀ kn r' c',
        (∀ j ∈ trail O (setFrom (i + 1) kn r') c', i ≤ j.val) ∧
        (trail O (setFrom (i + 1) kn r') c').Pairwise (fun a b : Fin d => a.val ≤ b.val) := by
      intro kn r' c'
      obtain ⟨h₁, h₂⟩ := ih (i + 1) kn r' c' (by omega)
      exact ⟨fun j hj => Nat.le_of_succ_le (h₁ j hj), h₂⟩
    have nil : (∀ j ∈ ([] : List (Act d)).filterMap pos, i ≤ j.val) ∧
        (([] : List (Act d)).filterMap pos).Pairwise (fun a b : Fin d => a.val ≤ b.val) := by
      simp
    have at_i : ∀ l : List (Act d), (∀ j ∈ l.filterMap pos, i ≤ j.val) →
        (l.filterMap pos).Pairwise (fun a b : Fin d => a.val ≤ b.val) →
        (∀ j ∈ (.probe ⟨i, hi⟩ :: l).filterMap pos, i ≤ j.val) ∧
          ((.probe ⟨i, hi⟩ :: l).filterMap pos).Pairwise (fun a b : Fin d => a.val ≤ b.val) :=
      fun l hb hp => cons_at (.probe ⟨i, hi⟩) ⟨i, hi⟩ rfl rfl l hb hp
    have at_i₂ : ∀ l : List (Act d), (∀ j ∈ l.filterMap pos, i ≤ j.val) →
        (l.filterMap pos).Pairwise (fun a b : Fin d => a.val ≤ b.val) →
        (∀ j ∈ (.probe ⟨i, hi⟩ :: .pull ⟨i, hi⟩ :: l).filterMap pos, i ≤ j.val) ∧
          ((.probe ⟨i, hi⟩ :: .pull ⟨i, hi⟩ :: l).filterMap pos).Pairwise
            (fun a b : Fin d => a.val ≤ b.val) := by
      intro l hb hp
      obtain ⟨hb', hp'⟩ := cons_at (.pull ⟨i, hi⟩) ⟨i, hi⟩ rfl rfl l hb hp
      exact at_i _ hb' hp'
    rw [trail, setFrom]
    simp only [hi, ↓reduceDIte]
    cases hk : known ⟨i, hi⟩
    · simp only [Bool.false_eq_true, ↓reduceIte]
      exact step known r c
    · cases hpc : c.pending ⟨i, hi⟩
      · cases hxc : c.x ⟨i, hi⟩
        · simp only [↓reduceIte, ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true]
          exact at_i _ (step known r c).1 (step known r c).2
        · simp only [↓reduceIte, ProbeSys.run, sem, hpc, hxc]
          exact at_i _ nil.1 nil.2
      · obtain ⟨kn, r', ms, hms, hrun⟩ := readNew_shape O (i + 1)
          (fun kn r => setFrom (i + 1) kn r) (sem O (.pull ⟨i, hi⟩) c).2.1 (d + 1) known r
        have hnil : ms.filterMap pos = [] := List.filterMap_eq_nil_iff.mpr hms
        cases hr : (O.run ⟨i, hi⟩ c).res
        · simp only [sem, hpc, hr, ↓reduceIte] at hrun
          simp only [↓reduceIte, ProbeSys.run, sem, hpc, hr]
          rw [hrun]
          have := step kn r' (sem O (.pull ⟨i, hi⟩) c).2.1
          simp only [trail, sem, hpc, hr, ↓reduceIte] at this
          refine at_i₂ _ ?_ ?_ <;> rw [List.filterMap_append, hnil, List.nil_append]
          · exact this.1
          · exact this.2
        all_goals
          simp only [↓reduceIte, ProbeSys.run, sem, hpc, hr]
          exact at_i₂ _ nil.1 nil.2

/-- L-T2.10, order. The walk's read-order positions never decrease: a mark
made during the pass at a rank at or before the cursor is never acted on in
this pass. -/
theorem t2_10_order (O : Oracle d W) (c : Cfg d W) :
    (trail O setWalk c).Pairwise (fun a b : Fin d => a.val ≤ b.val) := by
  obtain ⟨kn, r', ms, hms, hrun⟩ := readNew_shape O 0 (fun kn r => setFrom 0 kn r) c
    (d + 1) (fun _ => false) 0
  have hnil : ms.filterMap pos = [] := List.filterMap_eq_nil_iff.mpr hms
  have := (set_order O _ 0 kn r' c rfl).2
  rw [trail, setWalk, hrun]
  simp only [List.filterMap_append, hnil, List.nil_append]
  exact this

/-- … and it is not lost: every mark, old or made during the pass, is in the
final evidence list, which is where the next demand's `U_next` (L-T2.11)
reads it. -/
theorem t2_10_kept (O : Oracle d W) (c : Cfg d W) (hL : ListSound c) :
    ListSound ((sys O).run setWalk c).fin ∧
    ∀ j, c.mark j = true → j ∈ ((sys O).run setWalk c).fin.elist :=
  ⟨run_listSound O setWalk c hL, fun j h =>
    ((run_listSound O setWalk c hL).2 j).1 (run_mark_mono O setWalk c h)⟩

/-! ## Cost -/

private theorem filter_ff {α : Type} (l : List α) : l.filter (fun _ => false) = [] := by
  simp [List.filter_eq_nil_iff]

private theorem filter_tt {α : Type} (l : List α) : l.filter (fun _ => true) = l :=
  List.filter_eq_self.mpr (by simp)

def isProbe : Act d → Bool
  | .probe _ => true
  | _ => false

def isMember : Act d → Bool
  | .member _ => true
  | _ => false

/-- The relations marked in `m` at or after position `i`, in rank order. -/
def markedFrom (m : Fin d → Bool) (i : Nat) : List (Fin d) :=
  if h : i < d then (if m ⟨i, h⟩ then [⟨i, h⟩] else []) ++ markedFrom m (i + 1) else []
termination_by d - i

theorem mem_markedFrom (m : Fin d → Bool) :
    ∀ n i, d - i = n → ∀ j : Fin d, j ∈ markedFrom m i ↔ i ≤ j.val ∧ m j = true := by
  intro n
  induction n with
  | zero =>
    intro i hn j
    rw [markedFrom]
    simp only [show ¬ i < d by omega, ↓reduceDIte, List.not_mem_nil, false_iff, not_and]
    intro h; have := j.isLt; omega
  | succ n ih =>
    intro i hn j
    have hi : i < d := by omega
    rw [markedFrom]
    simp only [hi, ↓reduceDIte, List.mem_append, ih (i + 1) (by omega) j]
    by_cases hj : j.val = i
    · have e : j = ⟨i, hi⟩ := Fin.ext hj
      subst e
      cases m ⟨i, hi⟩ <;> simp
    · have e : j ≠ ⟨i, hi⟩ := fun e => hj (by rw [e])
      split <;> simp [e] <;> omega

theorem nodup_markedFrom (m : Fin d → Bool) :
    ∀ n i, d - i = n → (markedFrom m i).Nodup := by
  intro n
  induction n with
  | zero => intro i hn; rw [markedFrom]; simp [show ¬ i < d by omega]
  | succ n ih =>
    intro i hn
    have hi : i < d := by omega
    rw [markedFrom]
    simp only [hi, ↓reduceDIte]
    refine List.nodup_append.mpr ⟨by split <;> simp, ih (i + 1) (by omega), ?_⟩
    intro a ha b hb hab
    subst hab
    have h₁ : a = ⟨i, hi⟩ := by split at ha <;> simp_all
    have h₂ := ((mem_markedFrom m _ (i + 1) rfl a).1 hb).1
    rw [h₁] at h₂; simp only at h₂; omega

theorem markedFrom_step (m : Fin d → Bool) (i : Nat) (hi : i < d) :
    (markedFrom m i).length =
      (if m ⟨i, hi⟩ then 1 else 0) + (markedFrom m (i + 1)).length := by
  rw [markedFrom]
  simp only [hi, ↓reduceDIte, List.length_append]
  split <;> simp

/-- Under `ListSound`, the number of marked relations is the list's length. -/
theorem markedFrom_card (c : Cfg d W) (h : ListSound c) :
    (markedFrom c.mark 0).length = c.elist.length := by
  have hm := mem_markedFrom c.mark _ 0 rfl
  apply Nat.le_antisymm
  · exact R2a.length_le_of_cover _ _ (nodup_markedFrom c.mark _ 0 rfl)
      (fun j hj => (h.2 j).1 ((hm j).1 hj).2)
  · exact R2a.length_le_of_cover _ _ h.1
      (fun j hj => (hm j).2 ⟨Nat.zero_le _, (h.2 j).2 hj⟩)

/-- The cost invariant of `setFrom` from cursor `i`, list read up to `r`,
against the run's final state. -/
def CostOK (i r : Nat) (R : Run (Act d) (Tok d) (Cfg d W) Verdict) : Prop :=
  (R.acts.filter isProbe).length ≤ (markedFrom R.fin.mark i).length ∧
  (R.acts.filter isPull).length ≤ (markedFrom R.fin.mark i).length ∧
  (R.acts.filter isMember).length + r ≤ R.fin.elist.length + (R.acts.filter isPull).length ∧
  R.acts.length + r ≤ R.fin.elist.length + 3 * (markedFrom R.fin.mark i).length

theorem set_cost (O : Oracle d W) :
    ∀ n i (known : Fin d → Bool) (c : Cfg d W), d - i = n →
      (∀ j : Fin d, i ≤ j.val → known j = c.mark j) →
      CostOK i c.elist.length ((sys O).run (setFrom i known c.elist.length) c) := by
  intro n
  induction n with
  | zero =>
    intro i known c hn _
    rw [setFrom]
    simp [show ¬ i < d by omega, ProbeSys.run, CostOK]
  | succ n ih =>
    intro i known c hn hag
    have hi : i < d := by omega
    have next : ∀ j : Fin d, i + 1 ≤ j.val → known j = c.mark j :=
      fun j hj => hag j (by omega)
    have mono : ∀ m : Fin d → Bool,
        (markedFrom m (i + 1)).length ≤ (markedFrom m i).length := by
      intro m; rw [markedFrom_step m i hi]; omega
    rw [setFrom]
    simp only [hi, ↓reduceDIte]
    cases hk : known ⟨i, hi⟩
    · simp only [Bool.false_eq_true, ↓reduceIte]
      obtain ⟨a₁, a₂, a₃, a₄⟩ := ih (i + 1) known c (by omega) next
      have := mono ((sys O).run (setFrom (i + 1) known c.elist.length) c).fin.mark
      exact ⟨by omega, by omega, a₃, by omega⟩
    · have hmk : c.mark ⟨i, hi⟩ = true := by rw [← hag _ (Nat.le_refl _)]; exact hk
      -- the visited relation is marked in every final state
      have one : ∀ {V : Type} (σ : Strat (Act d) Ans V) (c₁ : Cfg d W), c₁.mark ⟨i, hi⟩ = true →
          (markedFrom ((sys O).run σ c₁).fin.mark i).length =
            1 + (markedFrom ((sys O).run σ c₁).fin.mark (i + 1)).length := by
        intro V σ c₁ h₁
        rw [markedFrom_step _ i hi, run_mark_mono O σ c₁ h₁]; rfl
      cases hpc : c.pending ⟨i, hi⟩
      · cases hxc : c.x ⟨i, hi⟩
        · obtain ⟨a₁, a₂, a₃, a₄⟩ := ih (i + 1) known c (by omega) next
          have e := one (setFrom (i + 1) known c.elist.length) c hmk
          simp only [↓reduceIte, ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true,
            CostOK, List.filter_cons, isProbe, isPull, isMember, List.length_cons] at a₁ a₂ a₃ a₄ ⊢
          exact ⟨by omega, by omega, by omega, by omega⟩
        · have e := one (.stop Verdict.exec) c hmk
          simp only [ProbeSys.run] at e
          simp only [↓reduceIte, ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true, CostOK, List.filter_cons,
            isProbe, isPull, isMember, List.filter_nil, List.length_cons, List.length_nil]
          exact ⟨by omega, by omega, by omega, by omega⟩
      · cases hr : (O.run ⟨i, hi⟩ c).res
        · let new := newOf c.mark (O.run ⟨i, hi⟩ c).marks
          let c' := (sem O (.pull ⟨i, hi⟩) c).2.1
          have hc' : c'.elist = c.elist ++ new := by simp [c', new, sem, hpc]
          have hm' : c'.mark ⟨i, hi⟩ = true := sem_mark_mono O _ c hmk
          have hlen : new.length < d + 1 := by
            have := nodup_length_le new (nodup_newOf c.mark (O.run ⟨i, hi⟩ c).marks); omega
          have hrn := run_readNew O (i + 1) (fun kn r => setFrom (i + 1) kn r) c' new c.elist
            (d + 1) known hc' hlen
          have hag' : ∀ j : Fin d, i + 1 ≤ j.val → absorbAll (i + 1) known new j = c'.mark j := by
            intro j hj
            rw [absorbAll_apply, next j hj]
            simp only [c', new, sem, hpc, ↓reduceIte, mem_newOf]
            cases c.mark j <;> simp [hj]
          have hl : c.elist.length + new.length = c'.elist.length := by rw [hc', List.length_append]
          have ih' := ih (i + 1) _ c' (by omega) hag'
          rw [← hl] at ih'
          have e := one (setFrom (i + 1) (absorbAll (i + 1) known new)
            (c.elist.length + new.length)) c' hm'
          obtain ⟨a₁, a₂, a₃, a₄⟩ := ih'
          have hrn' : (sys O).run (readNew (i + 1) (d + 1) known c.elist.length
              fun kn r => setFrom (i + 1) kn r) c' =
            { (sys O).run (setFrom (i + 1) (absorbAll (i + 1) known new)
                (c.elist.length + new.length)) c' with
              acts := (List.range' c.elist.length (new.length + 1)).map Act.member ++
                ((sys O).run (setFrom (i + 1) (absorbAll (i + 1) known new)
                  (c.elist.length + new.length)) c').acts } := hrn
          generalize (sys O).run (setFrom (i + 1) (absorbAll (i + 1) known new)
            (c.elist.length + new.length)) c' = R at a₁ a₂ a₃ a₄ e hrn'
          simp only [c', ↓reduceIte, ProbeSys.run, sem, hpc, hr, List.nil_append] at hrn' ⊢
          rw [hrn']
          simp only [CostOK, List.filter_cons, isProbe, isPull, isMember, List.filter_append,
            List.filter_map, Function.comp_def, filter_ff, filter_tt,
            List.map_nil, List.length_map, List.length_range', List.length_append,
            List.length_cons, List.nil_append, ↓reduceIte, Bool.false_eq_true]
          exact ⟨by omega, by omega, by omega, by omega⟩
        all_goals
          have e := one (.stop Verdict.exec) (sem O (.pull ⟨i, hi⟩) c).2.1
            (sem_mark_mono O _ c hmk)
          obtain ⟨l, hl⟩ := sem_elist O (.pull ⟨i, hi⟩) c
          simp only [ProbeSys.run] at e
          simp only [sem, hpc, ↓reduceIte] at e hl
          simp only [↓reduceIte, ProbeSys.run, sem, hpc, hr, CostOK, List.filter_cons,
            isProbe, isPull, isMember, List.filter_nil, List.length_cons, List.length_nil,
            Bool.false_eq_true, List.nil_append]
          rw [hl, List.length_append]
          exact ⟨by omega, by omega, by omega, by omega⟩

/-- L-T2.10, cost. Let `k` be the size of the evidence at the end of the pass
(the initial `S` plus the relations first marked during it; the list only
grows at its end). The walk makes at most `k` state probes, at most `k` pulls,
at most `k + 1 + #pulls` list reads, so at most `4k + 1` actions. No
`Faithful` or soundness premise: the bound holds for every oracle. -/
theorem t2_10_cost (O : Oracle d W) (c : Cfg d W) (hL : ListSound c) :
    let R := (sys O).run setWalk c
    let k := R.fin.elist.length
    (∃ l, R.fin.elist = c.elist ++ l) ∧
    (markedFrom R.fin.mark 0).length = k ∧
    (R.acts.filter isProbe).length ≤ k ∧
    (R.acts.filter isPull).length ≤ k ∧
    (R.acts.filter isMember).length ≤ k + 1 + (R.acts.filter isPull).length ∧
    R.acts.length ≤ 4 * k + 1 := by
  intro R k
  have hrn := run_readNew O 0 (fun kn r => setFrom 0 kn r) c c.elist [] (d + 1)
    (fun _ => false) (by simp) (by have := nodup_length_le _ hL.1; omega)
  have hag : ∀ j : Fin d, 0 ≤ j.val → absorbAll 0 (fun _ => false) c.elist j = c.mark j := by
    intro j _
    rw [absorbAll_apply]
    cases h : c.mark j <;> simp [← (hL.2 j), h]
  have hc := set_cost O _ 0 _ c rfl hag
  simp only [List.length_nil, Nat.zero_add] at hrn
  have hcard := markedFrom_card _ (run_listSound O setWalk c hL)
  refine ⟨run_elist O setWalk c, hcard, ?_⟩
  have hW : (sys O).run setWalk c = _ := hrn
  simp only [R, k]
  rw [hW] at hcard ⊢
  simp only [List.filter_append, List.filter_map, Function.comp_def, isProbe, isPull, isMember,
    filter_ff, filter_tt, List.map_nil, List.length_map, List.length_range',
    List.length_append, List.nil_append] at hcard ⊢
  generalize (sys O).run (setFrom 0 (absorbAll 0 (fun _ => false) c.elist)
    c.elist.length) c = R' at hc hcard ⊢
  obtain ⟨a₁, a₂, a₃, a₄⟩ := hc
  rw [hcard] at a₁ a₂ a₄
  exact ⟨by omega, by omega, by omega, by omega⟩

end QuantEvidence.R2b
