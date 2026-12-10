import QuantEvidence.R4.T4

/-!
# Gate G-representation: what an open execution stores beyond `C` and the cursor

Spec §10.1, §13. R4-T4 says the open order `T` is information while running
(`t4_residual`); it does not say how much of it a representation must store.
A runtime already has the committed list `C` and the cursor of the tracking
walk, `κ = |T|`. This file measures the residual beyond that base.

* `Aligned C T`: `T` is a prefix of `C` (semantic). `ResidualFree C κ T`:
  `T` is the prefix of `C` the cursor selects (relative to the base). With
  `κ = |T|` they coincide (`gr_t1`).
* The canonical residual `resid C T` is `T` after its longest common prefix
  with `C`; `C`, `κ` and it decode `T` (`decode_resid`), and it is empty
  exactly on aligned states (`resid_nil_iff`).
* GR-T1 `gr_t1`, `read_aligned`: while first reads follow `C`, `T` is
  recovered from `C` and `κ`, and an in-order read writes no residual.
* GR-T2 `first_divergence`, `reads_keep_divergence`, `gr_t2`: the first
  read out of `C`'s order (or of a relation not next in `C`) breaks
  alignment, later reads never restore it, and from then on any residual
  sufficient over `(C, κ)` separates the state from the aligned one with
  the same base.
* GR-T3 `gr_t3`: the representation `Tr` (phase, `C`, `κ`, `Δ`) is sufficient
  for the decisions: equal representations, indistinguishable histories.
* GR-T4 `gr_t4`: at a fixed `C` and `κ`, every sufficient residual is
  injective in `T` (from `t4_orders`).
* GR-T5 `gr_t5`: `Tr.push` maintains the canonical residual through `start`,
  `read`, `ok`, `fail`, `unlink`, `dispose`. At `fail` the order dies: the
  residual is kept only as a set. `unlink` re-normalizes and can empty the
  residual (`unlink_realigns`).

Nothing here counts steps or bytes: how `resid` is recomputed after an
`unlink`, or how `s ∈ T` is decided at a read, is not costed (G-compute).
-/

namespace QuantEvidence.R4

variable {S : Type} [DecidableEq S]

/-! ## Alignment and the canonical residual -/

/-- The length of the longest common prefix of `C` and `T`. -/
def alignLen : List S → List S → Nat
  | a :: l, b :: m => if a = b then alignLen l m + 1 else 0
  | _, _ => 0

/-- The open order is a prefix of the committed one: no second order yet. -/
def Aligned (C T : List S) : Prop := T <+: C

/-- Relative to a base: the cursor `κ` selects `T` from `C`. -/
def ResidualFree (C : List S) (κ : Nat) (T : List S) : Prop := T = C.take κ

/-- The canonical residual: `T` after its longest common prefix with `C`. -/
def resid (C T : List S) : List S := T.drop (alignLen C T)

/-- Decoding: the prefix of `C` the cursor and the residual leave, then the
residual. -/
def decodeT (C : List S) (κ : Nat) (Δ : List S) : List S := C.take (κ - Δ.length) ++ Δ

theorem alignLen_le : ∀ (C T : List S), alignLen C T ≤ T.length
  | a :: l, b :: m => by
    simp only [alignLen]
    split
    · have := alignLen_le l m; simp; omega
    · simp
  | [], _ => by simp [alignLen]
  | _ :: _, [] => by simp [alignLen]

theorem take_alignLen : ∀ (C T : List S), T.take (alignLen C T) = C.take (alignLen C T)
  | a :: l, b :: m => by
    simp only [alignLen]
    split
    · next h => subst h; simp [take_alignLen l m]
    · simp
  | [], _ => by simp [alignLen]
  | _ :: _, [] => by simp [alignLen]

theorem aligned_iff_alignLen : ∀ (C T : List S), Aligned C T ↔ alignLen C T = T.length
  | _, [] => by simp [Aligned, alignLen]
  | [], b :: m => by simp [Aligned, alignLen]
  | a :: l, b :: m => by
    simp only [Aligned, List.cons_prefix_cons, alignLen, List.length_cons]
    by_cases h : a = b
    · subst h; simp only [↓reduceIte, true_and, Nat.add_right_cancel_iff]
      exact aligned_iff_alignLen l m
    · simp [h]; intro e; exact absurd e.symm h

theorem decode_resid (C T : List S) : decodeT C T.length (resid C T) = T := by
  unfold decodeT resid
  have h := alignLen_le C T
  rw [List.length_drop, show T.length - (T.length - alignLen C T) = alignLen C T by omega,
    ← take_alignLen, List.take_append_drop]

theorem resid_nil_iff (C T : List S) : resid C T = [] ↔ Aligned C T := by
  rw [aligned_iff_alignLen, resid, List.drop_eq_nil_iff]
  have := alignLen_le C T
  omega

/-- A read appended to `T`: alignment grows by one iff it was complete and the
read is the next relation of `C`. -/
theorem alignLen_snoc : ∀ (C T : List S) (s : S),
    alignLen C (T ++ [s]) =
      if alignLen C T = T.length ∧ C[T.length]? = some s then T.length + 1 else alignLen C T
  | [], T, s => by cases T <;> simp [alignLen]
  | a :: l, [], s => by
    by_cases h : a = s <;> simp [alignLen, h]
  | a :: l, b :: m, s => by
    have ih := alignLen_snoc l m s
    simp only [List.cons_append, alignLen, List.length_cons]
    by_cases h : a = b
    · simp only [h, ↓reduceIte, ih, List.getElem?_cons_succ, Nat.add_right_cancel_iff]
      split <;> rfl
    · simp [h]

theorem resid_snoc (C T : List S) (s : S) :
    resid C (T ++ [s]) = if resid C T = [] ∧ C[T.length]? = some s then [] else resid C T ++ [s] := by
  have hle := alignLen_le C T
  have hn : resid C T = [] ↔ alignLen C T = T.length := by
    rw [resid_nil_iff, aligned_iff_alignLen]
  unfold resid
  rw [alignLen_snoc]
  by_cases hc : alignLen C T = T.length ∧ C[T.length]? = some s
  · have : T.drop (alignLen C T) = [] ∧ C[T.length]? = some s := ⟨(hn.2 hc.1), hc.2⟩
    simp only [hc, and_self, ↓reduceIte]
    simp at this ⊢
  · have : ¬ (T.drop (alignLen C T) = [] ∧ C[T.length]? = some s) := fun h' => hc ⟨hn.1 h'.1, h'.2⟩
    simp only [hc, ↓reduceIte, this]
    exact List.drop_append_of_le_length hle

/-! ## GR-T1: aligned states need no residual -/

/-- GR-T1. With the cursor `κ = |T|` as base, "aligned" and "residual-free"
are the same condition. -/
theorem gr_t1 (C T : List S) : Aligned C T ↔ ResidualFree C T.length T := by
  rw [aligned_iff_alignLen, ResidualFree]
  constructor
  · intro h
    have := take_alignLen C T
    rw [h, List.take_length] at this
    exact this
  · intro h
    have hp : T <+: C := by rw [h]; exact List.take_prefix _ _
    exact (aligned_iff_alignLen C T).1 hp

/-- A first read in `C`'s order keeps alignment, and the residual stays empty. -/
theorem read_aligned (C T : List S) (s : S) (h : Aligned C T) (hs : C[T.length]? = some s) :
    Aligned C (T ++ [s]) ∧ resid C (T ++ [s]) = [] := by
  have h0 := (resid_nil_iff C T).2 h
  have hr : resid C (T ++ [s]) = [] := by simp only [resid_snoc, h0, hs, and_self, ↓reduceIte]
  exact ⟨(resid_nil_iff C _).1 hr, hr⟩

/-! ## GR-T2: the first divergence -/

/-- A first read that is not the next relation of `C` breaks alignment. -/
theorem first_divergence (C T : List S) (s : S) (_h : Aligned C T) (hs : C[T.length]? ≠ some s) :
    ¬ Aligned C (T ++ [s]) := by
  intro h'
  have := ((gr_t1 C _).1 h')
  rw [ResidualFree, List.length_append, List.length_singleton, List.take_add_one] at this
  cases hc : C[T.length]? with
  | none =>
    rw [hc] at this
    have := congrArg List.length this
    simp at this
    omega
  | some t =>
    rw [hc, Option.toList_some] at this
    have := List.append_inj_right' this rfl
    simp only [List.cons.injEq, and_true] at this
    exact hs (by rw [hc, this])

omit [DecidableEq S] in
/-- Reads never restore alignment. -/
theorem reads_keep_divergence (C T : List S) (s : S) (h : ¬ Aligned C T) :
    ¬ Aligned C (T ++ [s]) := fun h' => h (List.IsPrefix.trans (List.prefix_append T [s]) h')

/-- A residual `δ` is sufficient over the base `(C, κ)` when, with the
committed order and the cursor, it decides every running state. -/
def SuffOver {X : Type} (δ : List (Ev S) → X) : Prop :=
  ∀ h h', Adm h → Adm h' → (ev h).phase = .running → (ev h').phase = .running →
    (ev h).C = (ev h').C → (ev h).T.length = (ev h').T.length → δ h = δ h' → Indist h h'

omit [DecidableEq S] in
private theorem nodup_take (C : Frontier S) (n : Nat) : (C.order.take n).Nodup :=
  List.Pairwise.sublist (List.take_sublist _ _) C.nodup

/-- GR-T2. Once `T` has diverged (and is no longer than `C`), every residual
sufficient over `(C, κ)` separates it from the aligned state with the same
base. -/
theorem gr_t2 {X : Type} (δ : List (Ev S) → X) (hδ : SuffOver δ) (C T : Frontier S)
    (hT : ¬ Aligned C.order T.order) (hk : T.len ≤ C.len) :
    δ (hist C.order T.order) ≠ δ (hist C.order (C.order.take T.len)) := by
  intro h
  have e₁ := hist_ev C.nodup T.nodup
  have e₂ := hist_ev C.nodup (nodup_take C T.len)
  have hI := hδ _ _ (hist_adm _ _) (hist_adm _ _) (by rw [e₁]) (by rw [e₂]) (by rw [e₁, e₂])
    (by rw [e₁, e₂]; simp only [List.length_take]; exact (Nat.min_eq_left hk).symm) h
  have := ((t4_orders C.nodup T.nodup C.nodup (nodup_take C T.len)).1 hI).2
  exact hT ((gr_t1 _ _).2 this)

/-! ## GR-T4: necessity -/

/-- GR-T4. At a fixed committed order and cursor, every sufficient residual is
injective in the open order. -/
theorem gr_t4 {X : Type} (δ : List (Ev S) → X) (hδ : SuffOver δ) (C T₁ T₂ : Frontier S)
    (hl : T₁.len = T₂.len) (h : δ (hist C.order T₁.order) = δ (hist C.order T₂.order)) :
    T₁ = T₂ := by
  have e₁ := hist_ev C.nodup T₁.nodup
  have e₂ := hist_ev C.nodup T₂.nodup
  have hI := hδ _ _ (hist_adm _ _) (hist_adm _ _) (by rw [e₁]) (by rw [e₂]) (by rw [e₁, e₂])
    (by rw [e₁, e₂]; exact hl) h
  exact ((t4_orders_frontier C T₁ C T₂).1 hI).2

/-! ## The representation and its lifecycle (GR-T3, GR-T5) -/

/-- The trial representation: the phase, the committed list, the cursor and
the residual. At idle `Δ` holds the failed attempt's extra relations, as a
set; the cursor is unused. -/
structure Tr (S : Type) where
  phase : Phase
  C : List S
  κ : Nat
  Δ : List S

def Tr.T (r : Tr S) : List S := decodeT r.C r.κ r.Δ

def Tr.push (r : Tr S) : Ev S → Tr S
  | .start => ⟨.running, r.C, 0, []⟩
  | .read s =>
    if r.phase = .running then
      if s ∈ r.T then r
      else if r.Δ = [] ∧ r.C[r.κ]? = some s then ⟨.running, r.C, r.κ + 1, []⟩
      else ⟨.running, r.C, r.κ + 1, r.Δ ++ [s]⟩
    else r
  | .ok => if r.phase = .running then ⟨.idle, r.T, 0, []⟩ else r
  -- the open order dies; the residual stays as the set of extra relations
  | .fail => if r.phase = .running then ⟨.idle, r.C, 0, r.Δ⟩ else r
  -- re-normalize: an unlink can restore alignment
  | .unlink s =>
    if r.phase = .running then
      ⟨.running, r.C.filter (· != s), (r.T.filter (· != s)).length,
        resid (r.C.filter (· != s)) (r.T.filter (· != s))⟩
    else ⟨r.phase, r.C.filter (· != s), 0, r.Δ.filter (· != s)⟩
  | .dispose => ⟨.disposed, [], 0, []⟩

def trial (h : List (Ev S)) : Tr S := h.foldl Tr.push ⟨.idle, [], 0, []⟩

/-- The representation stands for R4-T1's evidence: same phase and `C`; while
running the cursor is `|T|` and the residual is canonical; at idle `C` and
the residual cover the set `C ∪ T`. -/
def TrSim (r : Tr S) (x : E S) : Prop :=
  r.phase = x.phase ∧ r.C = x.C ∧
  (x.phase = .running → r.κ = x.T.length ∧ r.Δ = resid x.C x.T) ∧
  (x.phase = .idle → ∀ s, (s ∈ x.C ∨ s ∈ x.T) ↔ (s ∈ r.C ∨ s ∈ r.Δ))

theorem trSim_T {r : Tr S} {x : E S} (h : TrSim r x) (hr : x.phase = .running) : r.T = x.T := by
  obtain ⟨-, hC, hR, -⟩ := h
  obtain ⟨hk, hd⟩ := hR hr
  rw [Tr.T, hC, hk, hd, decode_resid]

theorem TrSim.mk' {r : Tr S} {x : E S} (hp : r.phase = x.phase) (hC : r.C = x.C)
    (hR : x.phase = .running → r.κ = x.T.length ∧ r.Δ = resid x.C x.T)
    (hI : x.phase = .idle → ∀ s, (s ∈ x.C ∨ s ∈ x.T) ↔ (s ∈ r.C ∨ s ∈ r.Δ)) : TrSim r x :=
  ⟨hp, hC, hR, hI⟩

theorem trSim_push {r : Tr S} {x : E S} (h : TrSim r x) (e : Ev S) :
    TrSim (r.push e) (x.push e) := by
  obtain ⟨p, C, T⟩ := x
  obtain ⟨q, C', κ, Δ⟩ := r
  obtain ⟨hp, hC, hR, hI⟩ := h
  simp only at hp hC hR hI
  subst hp hC
  cases e with
  | start =>
    apply TrSim.mk' rfl rfl
    · intro _; simp [Tr.push, E.push, resid, alignLen]
    · intro h; cases h
  | dispose =>
    apply TrSim.mk' rfl rfl
    · intro h; cases h
    · intro h; cases h
  | read s =>
    cases q with
    | running =>
      obtain ⟨hk, hd⟩ := hR rfl
      have hTr : decodeT C' κ Δ = T := by rw [hk, hd, decode_resid]
      have key := resid_snoc C' T s
      rw [← hd, ← hk] at key
      by_cases hs : s ∈ T
      · have e₁ : (Tr.mk .running C' κ Δ).push (.read s) = ⟨.running, C', κ, Δ⟩ := by
          simp [Tr.push, Tr.T, hTr, hs]
        have e₂ : (E.mk .running C' T).push (.read s) = ⟨.running, C', T⟩ := by
          simp [E.push, track, hs]
        rw [e₁, e₂]
        exact TrSim.mk' rfl rfl (fun _ => ⟨hk, hd⟩) (by intro h; cases h)
      · have e₂ : (E.mk .running C' T).push (.read s) = ⟨.running, C', T ++ [s]⟩ := by
          simp [E.push, track, hs]
        have e₁ : (Tr.mk .running C' κ Δ).push (.read s) =
            ⟨.running, C', κ + 1, if Δ = [] ∧ C'[κ]? = some s then [] else Δ ++ [s]⟩ := by
          simp only [Tr.push, Tr.T, hTr, hs, ↓reduceIte]
          split <;> rfl
        rw [e₁, e₂]
        refine TrSim.mk' rfl rfl (fun _ => ⟨by simp [hk], key.symm⟩) (by intro h; cases h)
    | idle =>
      have e₁ : (Tr.mk .idle C' κ Δ).push (.read s) = ⟨.idle, C', κ, Δ⟩ := by simp [Tr.push]
      have e₂ : (E.mk .idle C' T).push (.read s) = ⟨.idle, C', T⟩ := by simp [E.push]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (by intro h; cases h) hI
    | disposed =>
      have e₁ : (Tr.mk .disposed C' κ Δ).push (.read s) = ⟨.disposed, C', κ, Δ⟩ := by simp [Tr.push]
      have e₂ : (E.mk .disposed C' T).push (.read s) = ⟨.disposed, C', T⟩ := by simp [E.push]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (by intro h; cases h) (by intro h; cases h)
  | ok =>
    cases q with
    | running =>
      obtain ⟨hk, hd⟩ := hR rfl
      have hTr : decodeT C' κ Δ = T := by rw [hk, hd, decode_resid]
      have e₁ : (Tr.mk .running C' κ Δ).push .ok = ⟨.idle, T, 0, []⟩ := by simp [Tr.push, Tr.T, hTr]
      have e₂ : (E.mk .running C' T).push .ok = ⟨.idle, T, []⟩ := by simp [E.push]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (by intro h; cases h) (fun _ _ => Iff.rfl)
    | idle =>
      have e₁ : (Tr.mk .idle C' κ Δ).push .ok = ⟨.idle, C', κ, Δ⟩ := by simp [Tr.push]
      have e₂ : (E.mk .idle C' T).push .ok = ⟨.idle, C', T⟩ := by simp [E.push]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (by intro h; cases h) hI
    | disposed =>
      have e₁ : (Tr.mk .disposed C' κ Δ).push .ok = ⟨.disposed, C', κ, Δ⟩ := by simp [Tr.push]
      have e₂ : (E.mk .disposed C' T).push .ok = ⟨.disposed, C', T⟩ := by simp [E.push]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (by intro h; cases h) (by intro h; cases h)
  | fail =>
    cases q with
    | running =>
      obtain ⟨hk, hd⟩ := hR rfl
      have hTr : decodeT C' κ Δ = T := by rw [hk, hd, decode_resid]
      have e₁ : (Tr.mk .running C' κ Δ).push .fail = ⟨.idle, C', 0, Δ⟩ := by simp [Tr.push]
      have e₂ : (E.mk .running C' T).push .fail = ⟨.idle, C', T⟩ := by simp [E.push]
      rw [e₁, e₂]
      refine TrSim.mk' rfl rfl (by intro h; cases h) (fun _ t => ?_)
      show t ∈ C' ∨ t ∈ T ↔ t ∈ C' ∨ t ∈ Δ
      rw [← hTr, decodeT]
      constructor
      · rintro (h | h)
        · exact Or.inl h
        · rcases List.mem_append.1 h with h | h
          · exact Or.inl (List.mem_of_mem_take h)
          · exact Or.inr h
      · rintro (h | h)
        · exact Or.inl h
        · exact Or.inr (List.mem_append_right _ h)
    | idle =>
      have e₁ : (Tr.mk .idle C' κ Δ).push .fail = ⟨.idle, C', κ, Δ⟩ := by simp [Tr.push]
      have e₂ : (E.mk .idle C' T).push .fail = ⟨.idle, C', T⟩ := by simp [E.push]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (by intro h; cases h) hI
    | disposed =>
      have e₁ : (Tr.mk .disposed C' κ Δ).push .fail = ⟨.disposed, C', κ, Δ⟩ := by simp [Tr.push]
      have e₂ : (E.mk .disposed C' T).push .fail = ⟨.disposed, C', T⟩ := by simp [E.push]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (by intro h; cases h) (by intro h; cases h)
  | unlink s =>
    cases q with
    | running =>
      obtain ⟨hk, hd⟩ := hR rfl
      have hTr : decodeT C' κ Δ = T := by rw [hk, hd, decode_resid]
      have e₁ : (Tr.mk .running C' κ Δ).push (.unlink s) =
          ⟨.running, C'.filter (· != s), (T.filter (· != s)).length,
            resid (C'.filter (· != s)) (T.filter (· != s))⟩ := by simp [Tr.push, Tr.T, hTr]
      have e₂ : (E.mk .running C' T).push (.unlink s) =
          ⟨.running, C'.filter (· != s), T.filter (· != s)⟩ := by simp [E.push, track]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (fun _ => ⟨rfl, rfl⟩) (by intro h; cases h)
    | idle =>
      have e₁ : (Tr.mk .idle C' κ Δ).push (.unlink s) =
          ⟨.idle, C'.filter (· != s), 0, Δ.filter (· != s)⟩ := by simp [Tr.push]
      have e₂ : (E.mk .idle C' T).push (.unlink s) =
          ⟨.idle, C'.filter (· != s), T.filter (· != s)⟩ := by simp [E.push, track]
      rw [e₁, e₂]
      refine TrSim.mk' rfl rfl (by intro h; cases h) (fun _ t => ?_)
      have := hI rfl t
      show t ∈ C'.filter (· != s) ∨ t ∈ T.filter (· != s) ↔
        t ∈ C'.filter (· != s) ∨ t ∈ Δ.filter (· != s)
      simp only [List.mem_filter]
      constructor
      · rintro (⟨h1, h2⟩ | ⟨h1, h2⟩)
        · exact Or.inl ⟨h1, h2⟩
        · rcases this.1 (Or.inr h1) with h3 | h3
          · exact Or.inl ⟨h3, h2⟩
          · exact Or.inr ⟨h3, h2⟩
      · rintro (⟨h1, h2⟩ | ⟨h1, h2⟩)
        · exact Or.inl ⟨h1, h2⟩
        · rcases this.2 (Or.inr h1) with h3 | h3
          · exact Or.inl ⟨h3, h2⟩
          · exact Or.inr ⟨h3, h2⟩
    | disposed =>
      have e₁ : (Tr.mk .disposed C' κ Δ).push (.unlink s) =
          ⟨.disposed, C'.filter (· != s), 0, Δ.filter (· != s)⟩ := by simp [Tr.push]
      have e₂ : (E.mk .disposed C' T).push (.unlink s) =
          ⟨.disposed, C'.filter (· != s), T.filter (· != s)⟩ := by simp [E.push, track]
      rw [e₁, e₂]
      exact TrSim.mk' rfl rfl (by intro h; cases h) (by intro h; cases h)

/-- GR-T5. On every history (admissible or not) the representation stands for
R4-T1's evidence, with the canonical residual while running. -/
theorem gr_t5 (h : List (Ev S)) : TrSim (trial h) (ev h) := by
  have : ∀ (u : List (Ev S)) (r : Tr S) (x : E S), TrSim r x →
      TrSim (u.foldl Tr.push r) (u.foldl E.push x) := by
    intro u
    induction u with
    | nil => intro r x h; exact h
    | cons e u ih => intro r x h; exact ih _ _ (trSim_push h e)
  exact this h _ _ (TrSim.mk' rfl rfl (by intro h; cases h) (fun _ _ => Iff.rfl))

/-- While running, the residual is empty exactly on aligned states. -/
theorem gr_t5_aligned (h : List (Ev S)) (hr : (ev h).phase = .running) :
    (trial h).Δ = [] ↔ Aligned (ev h).C (ev h).T := by
  rw [((gr_t5 h).2.2.1 hr).2, resid_nil_iff]

/-- GR-T3. The representation is sufficient: equal representations give
indistinguishable histories. -/
theorem gr_t3 {h h' : List (Ev S)} (hA : Adm h) (hA' : Adm h') (he : trial h = trial h') :
    Indist h h' := by
  rw [t1_nerode hA hA']
  obtain ⟨p₁, c₁, r₁, i₁⟩ := gr_t5 h
  obtain ⟨p₂, c₂, r₂, i₂⟩ := gr_t5 h'
  have hp : (ev h).phase = (ev h').phase := by rw [← p₁, ← p₂, he]
  refine ⟨hp, by rw [← c₁, ← c₂, he], fun hi s => ?_, fun hr => ?_⟩
  · rw [i₁ hi s, i₂ (hp ▸ hi) s, he]
  · rw [← trSim_T (gr_t5 h) hr, ← trSim_T (gr_t5 h') (hp ▸ hr), he]

/-- The canonical residual is itself a sufficient residual over `(C, κ)`, so
GR-T2 and GR-T4 apply to it. -/
theorem resid_suff : SuffOver (fun h => (trial h).Δ : List (Ev S) → List S) := by
  intro h h' hA hA' hr hr' hC hk hd
  apply gr_t3 hA hA'
  obtain ⟨p₁, c₁, r₁, -⟩ := gr_t5 h
  obtain ⟨p₂, c₂, r₂, -⟩ := gr_t5 h'
  have e₁ : trial h = ⟨(trial h).phase, (trial h).C, (trial h).κ, (trial h).Δ⟩ := rfl
  have e₂ : trial h' = ⟨(trial h').phase, (trial h').C, (trial h').κ, (trial h').Δ⟩ := rfl
  rw [e₁, e₂, p₁, p₂, hr, hr', c₁, c₂, hC, (r₁ hr).1, (r₂ hr').1, hk]
  simp only at hd
  rw [hd]

/-- `unlink` can restore alignment. `C = [a, b]` with `T = [b]` has residual
`[b]`; after `unlink a`, `C = [b] = T` and the residual is empty. -/
theorem unlink_realigns {a b : S} (hab : a ≠ b) :
    (trial (hist [a, b] [b])).Δ = [b] ∧ (trial (hist [a, b] [b] ++ [.unlink a])).Δ = [] := by
  have n₁ : [a, b].Nodup := by simp [hab]
  have e := hist_ev n₁ (List.pairwise_singleton _ b)
  have h₁ := gr_t5 (hist [a, b] [b])
  have h₂ := gr_t5 (hist [a, b] [b] ++ [.unlink a])
  rw [e] at h₁
  have e₂ : ev (hist [a, b] [b] ++ [.unlink a]) = (ev (hist [a, b] [b])).push (.unlink a) := by
    simp [ev, List.foldl_append]
  rw [e₂, e] at h₂
  refine ⟨?_, ?_⟩
  · rw [(h₁.2.2.1 rfl).2]; simp [resid, alignLen, hab]
  · rw [(h₂.2.2.1 rfl).2]
    have hf : ([b] : List S).filter (fun t => t != a) = [b] := by simp [Ne.symm hab]
    have hf' : ([a, b] : List S).filter (fun t => t != a) = [b] := by simp [Ne.symm hab]
    simp only [E.push, track, hf, hf', resid, alignLen, ↓reduceIte]
    rfl

end QuantEvidence.R4
