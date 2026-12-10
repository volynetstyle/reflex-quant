import QuantEvidence.R4.VComp

/-!
# Gate G-refinement: the kernel's fields against the joint evidence

Spec §10.1, §13. `VComp.lean` gives the joint evidence `J` (trial order and
staleness) that one watcher's decisions need. This file writes a **shadow**
of the kernel (`src/kernel.ts`, `src/host.ts`) for one watcher over signal
sources and compares the two.

The shadow `K` keeps the kernel's fields that this path touches:
* the dependency list in its one physical order (`nextDep`/`prevDep`);
* per edge, its source, `Edge.ver` and whether its `gen` is the next
  generation (tentative);
* the cursor as the number of accepted edges;
* the watcher's flags `Busy`, `Stale`, `Dirty`, `Woken`;
* the sources' versions.

`witness` is not a field: on these paths the kernel never writes it for a
watcher over signals (it is written for a computed's cause in `mark`, and as
a slot only in an indexed pass, `index`/`slot`). The shadow models the hit,
the repeat of the cursor's own source, the attach of an absent source and
the tail move of `miss`; every other path of `miss` (skip, near, lookup,
index), `unlink` and `dispose` give `none`. Generations are a bit, not a
counter (no wrap). A source without subscribers is not bumped, as in
`write`.

* GRF-T1 `grf_t1`: while reads follow the committed list (the hit path), the
  list keeps its order and the cursor alone separates the accepted prefix:
  no order state beyond list and cursor (GR-T1 on the kernel).
* GRF-T2 `grf_t2_hit`, `grf_t2_attach`: a first read stamps the edge with the
  current version, which is HVC-T2's per-relation step, and leaves the
  watcher's flags as they are: the node-level `Stale` set by an earlier
  write is not consumed.
* GRF-T3 `grf_t3`: two admissible histories with committed orders `[a, b, c]`
  and `[c, a, b]` and the same open read `c` reach the **same** shadow state
  (the tail move makes no marker), yet no continuation-independent evidence
  identifies them (`¬ Indist3`). No sufficient evidence is a function of the
  kernel's state (`grf_t3_no_refinement`): `C`'s order is lost at the first
  splice, not hidden in another field.
* GRF-T4 `grf_t4`: the F3 history `commit [t, s]; change t; run: read t,
  change s, read s, throw`. The per-relation staleness of the edges equals
  the reference's stale set (empty) before and after `fail`, but the kernel's
  run decision (`kruns`, from `deliver` and `check`) says run, and the
  reference (`E3.due`) says no. The wrong step is the boundary projection:
  `fail` sets `Dirty` and keeps a `Stale` that the first read should have
  consumed. `grf_t4_sanity`: with the change after the read, both say run.
-/

namespace QuantEvidence.R4

variable {S : Type} [DecidableEq S]

/-! ## The shadow -/

structure KE (S : Type) where
  src : S
  ver : Nat
  tent : Bool

structure K (S : Type) where
  w : S → Nat
  L : List (KE S)
  κ : Nat
  busy : Bool
  stale : Bool
  dirty : Bool
  woken : Bool

def K.srcs (k : K S) : List S := k.L.map (·.src)

def insertAt (L : List α) (i : Nat) (x : α) : List α := L.take i ++ x :: L.drop i

/-- `read`/`track` and the modelled part of `miss`, during a run. -/
def kread (k : K S) (s : S) : Option (K S) :=
  match k.L[k.κ]? with
  | some e =>
    -- the edge after the cursor: hit
    if e.src = s then some { k with L := k.L.set k.κ { e with ver := k.w s }, κ := k.κ + 1 }
    -- the cursor's own source again: a repeat keeps its first observation
    else if 0 < k.κ ∧ (k.L[k.κ - 1]?.map (·.src)) = some s then some k
    -- a source with no subscriber: attach at the cursor
    else if s ∉ k.srcs then
      some { k with L := insertAt k.L k.κ ⟨s, k.w s, true⟩, κ := k.κ + 1 }
    -- the last edge, beyond the one after `next`: the tail move (no marker)
    else if (k.L[k.κ + 1]?.map (·.src)) ≠ some s ∧ k.κ + 2 < k.L.length ∧
        (k.L.getLast?.map (·.src)) = some s then
      match k.L.getLast? with
      | some x => some { k with L := insertAt k.L.dropLast k.κ { x with ver := k.w s }, κ := k.κ + 1 }
      | none => none
    else none
  | none =>
    if 0 < k.κ ∧ (k.L[k.κ - 1]?.map (·.src)) = some s then some k
    else if s ∉ k.srcs then
      some { k with L := insertAt k.L k.κ ⟨s, k.w s, true⟩, κ := k.κ + 1 }
    else none

def kbump (w : S → Nat) (s : S) : S → Nat := fun t => if t = s then w t + 1 else w t

def kstep (k : K S) : VEv S → Option (K S)
  -- `write`: only a subscribed source is bumped; a running watcher gets
  -- STALE, an idle one DIRTY and WOKEN
  | .write s =>
    if s ∈ k.srcs then
      if k.busy then some { k with w := kbump k.w s, stale := true }
      else some { k with w := kbump k.w s, dirty := true, woken := true }
    else some k
  -- `exec`: clear the pending marks, BUSY, cursor at the start
  | .ev .start => some { k with busy := true, stale := false, dirty := false, woken := false, κ := 0 }
  | .ev (.read s) => if k.busy then kread k s else some k
  -- success: cut the unread suffix, commit the generation
  | .ev .ok =>
    if k.busy then some { k with L := (k.L.take k.κ).map ({ · with tent := false }), busy := false }
    else some k
  -- failure: DIRTY (owed), drop unread tentative edges (`fail`)
  | .ev .fail =>
    if k.busy then
      some { k with L := k.L.take k.κ ++ (k.L.drop k.κ).filter (fun e => !e.tent), busy := false,
                    dirty := true }
    else some k
  | .ev (.unlink _) => none
  | .ev .dispose => none

def k0 : K S := ⟨fun _ => 0, [], 0, false, false, false, false⟩

def kst (h : List (VEv S)) : Option (K S) := h.foldlM kstep k0

/-- `deliver` and `check` for an idle watcher over signals: woken at all, and
then either only by signals (WOKEN without STALE), or already owed (DIRTY),
or some committed edge's version moved. -/
def kruns (k : K S) : Bool :=
  (k.stale || k.woken) && (!k.stale || k.dirty || k.L.any (fun e => e.ver != k.w e.src))

/-- The per-relation staleness the edges encode. -/
def kD (k : K S) : List S := (k.L.filter (fun e => e.ver != k.w e.src)).map (·.src)

/-! ## GRF-T1, GRF-T2 -/

/-- The hit step. -/
def khit (k : K S) (e : KE S) : K S :=
  { k with L := k.L.set k.κ { e with ver := k.w e.src }, κ := k.κ + 1 }

theorem kread_hit (k : K S) (e : KE S) (he : k.L[k.κ]? = some e) :
    kread k e.src = some (khit k e) := by
  simp [kread, he, khit]

/-- GRF-T1. On the hit path the list keeps its sources in order and the cursor
moves by one: an aligned run needs no order state beyond list and cursor. -/
theorem grf_t1 (k : K S) (e : KE S) (he : k.L[k.κ]? = some e) :
    kread k e.src = some (khit k e) ∧ (khit k e).srcs = k.srcs ∧ (khit k e).κ = k.κ + 1 ∧
      (khit k e).srcs.take (khit k e).κ = k.srcs.take k.κ ++ [e.src] := by
  have hlt : k.κ < k.L.length := (List.getElem?_eq_some_iff.1 he).1
  have hs : (k.L.map (·.src)).set k.κ e.src = k.L.map (·.src) := by
    apply List.ext_getElem?
    intro j
    rw [List.getElem?_set]
    by_cases hj : k.κ = j
    · subst hj; simp [hlt, (List.getElem?_eq_some_iff.1 he).2]
    · simp [hj]
  refine ⟨kread_hit k e he, ?_, rfl, ?_⟩
  · simp only [K.srcs, khit, List.map_set]; exact hs
  · simp only [K.srcs, khit, List.map_set]
    rw [hs, List.take_add_one, List.getElem?_map, he]
    simp

omit [DecidableEq S] in
/-- GRF-T2 (hit). A first read stamps its edge with the current version and
leaves every flag: STALE from an earlier write survives the read. -/
theorem grf_t2_hit (k : K S) (e : KE S) (he : k.L[k.κ]? = some e) :
    (khit k e).L[k.κ]? = some { e with ver := k.w e.src } ∧
      (khit k e).w = k.w ∧ (khit k e).stale = k.stale ∧ (khit k e).dirty = k.dirty ∧
      (khit k e).woken = k.woken := by
  have hlt : k.κ < k.L.length := (List.getElem?_eq_some_iff.1 he).1
  refine ⟨?_, rfl, rfl, rfl, rfl⟩
  simp [khit, hlt]

/-- GRF-T2 (attach). A first read of an absent source records the current
version on a tentative edge, and leaves every flag. -/
theorem grf_t2_attach (k : K S) (s : S) (hn : k.L[k.κ]? = none) (hs : s ∉ k.srcs)
    (hr : ¬ (0 < k.κ ∧ (k.L[k.κ - 1]?.map (·.src)) = some s)) :
    kread k s = some { k with L := insertAt k.L k.κ ⟨s, k.w s, true⟩, κ := k.κ + 1 } ∧
      (⟨s, k.w s, true⟩ : KE S) ∈ insertAt k.L k.κ ⟨s, k.w s, true⟩ := by
  refine ⟨?_, by simp [insertAt]⟩
  simp only [kread, hn]
  rw [ite_eq_right_of_eq_false _ _ (eq_false hr), ite_eq_left_of_eq_true _ _ (eq_true hs)]

/-! ## GRF-T3: the splice collision -/

def col₁ (a b c : S) : List (VEv S) :=
  [.ev .start, .ev (.read a), .ev (.read b), .ev (.read c), .ev .ok, .write a, .ev .start,
   .ev (.read c)]

def col₂ (a b c : S) : List (VEv S) :=
  [.ev .start, .ev (.read c), .ev (.read a), .ev (.read b), .ev .ok, .write a, .ev .start,
   .ev (.read c)]

theorem col_adm {a b c : S} (hab : a ≠ b) (hac : a ≠ c) (hbc : b ≠ c) :
    Adm3 (col₁ a b c) ∧ Adm3 (col₂ a b c) := by
  have hba : b ≠ a := fun h => hab h.symm
  have hca : c ≠ a := fun h => hac h.symm
  have hcb : c ≠ b := fun h => hbc h.symm
  constructor
  · have := adm3_of_admB3 (col₁ a b c) [] Adm3.nil (by
      simp [admB3, col₁, legal3, rm, RM.step, RM.zero, RM.due, changed, snap, keys, bump,
        hba, hca, hcb])
    simpa using this
  · have := adm3_of_admB3 (col₂ a b c) [] Adm3.nil (by
      simp [admB3, col₂, legal3, rm, RM.step, RM.zero, RM.due, changed, snap, keys, bump,
        hac, hbc, hba, hca])
    simpa using this

/-- The two histories reach one shadow state. -/
theorem col_same {a b c : S} (hab : a ≠ b) (hac : a ≠ c) (hbc : b ≠ c) :
    kst (col₁ a b c) = kst (col₂ a b c) ∧ (kst (col₁ a b c)).isSome := by
  have hba : b ≠ a := fun h => hab h.symm
  have hca : c ≠ a := fun h => hac h.symm
  have hcb : c ≠ b := fun h => hbc h.symm
  constructor <;>
    simp [kst, col₁, col₂, kstep, kread, k0, K.srcs, insertAt, kbump, hab, hac, hbc, hba, hca, hcb]

/-- GRF-T3. The two histories reach one shadow state, but they differ in their
committed order, which the decisions read after a failure: they are not
indistinguishable. -/
theorem grf_t3 {a b c : S} (hab : a ≠ b) (hac : a ≠ c) (hbc : b ≠ c) :
    kst (col₁ a b c) = kst (col₂ a b c) ∧ (kst (col₁ a b c)).isSome ∧
      (ev3 (col₁ a b c)).e.C = [a, b, c] ∧ (ev3 (col₂ a b c)).e.C = [c, a, b] ∧
      ¬ Indist3 (col₁ a b c) (col₂ a b c) := by
  have hba : b ≠ a := fun h => hab h.symm
  have hca : c ≠ a := fun h => hac h.symm
  have hcb : c ≠ b := fun h => hbc h.symm
  obtain ⟨A₁, A₂⟩ := col_adm hab hac hbc
  have e₁ : (ev3 (col₁ a b c)).e.C = [a, b, c] := by
    simp [ev3, col₁, E3.push, E3.zero, E.push, E.relv, track, hab, hac, hba, hca, hcb]
  have e₂ : (ev3 (col₂ a b c)).e.C = [c, a, b] := by
    simp [ev3, col₂, E3.push, E3.zero, E.push, E.relv, track, hab, hac, hbc, hba]
  refine ⟨(col_same hab hac hbc).1, (col_same hab hac hbc).2, e₁, e₂, fun hI => ?_⟩
  have := ((t3_nerode A₁ A₂).1 hI).1.2.1
  rw [e₁, e₂] at this
  simp [hac] at this

/-- GRF-T3, as a refinement failure: no evidence sufficient for the decisions
is a function of the kernel's state. -/
theorem grf_t3_no_refinement {a b c : S} (hab : a ≠ b) (hac : a ≠ c) (hbc : b ≠ c)
    {X : Type} (Φ : K S → X) :
    ¬ (∀ h h' k k', Adm3 h → Adm3 h' → kst h = some k → kst h' = some k' → Φ k = Φ k' →
        Indist3 h h') := by
  intro hΦ
  obtain ⟨hs, hsome, -, -, hn⟩ := grf_t3 hab hac hbc
  obtain ⟨A₁, A₂⟩ := col_adm hab hac hbc
  obtain ⟨k, hk⟩ := Option.isSome_iff_exists.1 hsome
  exact hn (hΦ _ _ k k A₁ A₂ hk (hs ▸ hk) rfl)

/-! ## GRF-T4: the failure projection (F3) -/

/-- Commit `[t, s]`; a change to `t` starts a run, which reads `t`, sees `s`
change, reads `s` (its first observation, after the change) and throws. -/
def f3 (t s : S) : List (VEv S) :=
  [.ev .start, .ev (.read t), .ev (.read s), .ev .ok, .write t, .ev .start, .ev (.read t),
   .write s, .ev (.read s), .ev .fail]

/-- The same with the change after the read. -/
def f3' (t s : S) : List (VEv S) :=
  [.ev .start, .ev (.read t), .ev (.read s), .ev .ok, .write t, .ev .start, .ev (.read t),
   .ev (.read s), .write s, .ev .fail]

/-- GRF-T4. Before and after `fail`, the edges' per-relation staleness is the
reference's stale set (empty: the first read of `s` saw the change). The
kernel still runs the watcher again, because `fail` sets DIRTY and keeps the
node's STALE from the write; the reference does not. -/
theorem grf_t4 {t s : S} (hts : t ≠ s) :
    Adm3 (f3 t s) ∧
    (kst (f3 t s).dropLast).map (fun k => (kD k, k.stale)) = some ([], true) ∧
    (ev3 (f3 t s).dropLast).D = [] ∧
    (kst (f3 t s)).map (fun k => (kD k, k.stale, k.dirty, kruns k)) = some ([], true, true, true) ∧
    (ev3 (f3 t s)).D = [] ∧ (ev3 (f3 t s)).due = false ∧ (rm (f3 t s)).due = false := by
  have hst : s ≠ t := fun h => hts h.symm
  refine ⟨?_, ?_, ?_, ?_, ?_, ?_, ?_⟩
  · have := adm3_of_admB3 (f3 t s) [] Adm3.nil (by
      simp [admB3, f3, legal3, rm, RM.step, RM.zero, RM.due, changed, snap, keys, bump, hst])
    simpa using this
  · simp [kst, f3, kstep, kread, k0, K.srcs, insertAt, kbump, kD, hts, hst]
  · simp [ev3, f3, E3.push, E3.zero, E.push, E.relv, track, hts, hst]
  · simp [kst, f3, kstep, kread, k0, K.srcs, insertAt, kbump, kD, kruns, hts, hst]
  · simp [ev3, f3, E3.push, E3.zero, E.push, E.relv, track, hts, hst]
  · simp [ev3, f3, E3.push, E3.zero, E.push, E.relv, E3.due, track, hts, hst]
  · simp [rm, f3, RM.step, RM.zero, RM.due, changed, snap, keys, bump, merge, hts, hst]

/-- GRF-T4, sanity: with the change after the read, the change is owed, and
kernel and reference agree that the watcher runs again. -/
theorem grf_t4_sanity {t s : S} (hts : t ≠ s) :
    Adm3 (f3' t s) ∧ (kst (f3' t s)).map kruns = some true ∧ (ev3 (f3' t s)).due = true := by
  have hst : s ≠ t := fun h => hts h.symm
  refine ⟨?_, ?_, ?_⟩
  · have := adm3_of_admB3 (f3' t s) [] Adm3.nil (by
      simp [admB3, f3', legal3, rm, RM.step, RM.zero, RM.due, changed, snap, keys, bump, hst])
    simpa using this
  · simp [kst, f3', kstep, kread, k0, K.srcs, insertAt, kbump, kruns, hts, hst]
  · simp [ev3, f3', E3.push, E3.zero, E.push, E.relv, E3.due, track, hts, hst]

end QuantEvidence.R4
