/-!
# Opaque relation identity (gate G-identity)

Spec §3.1, §9, gate G-identity. A relation's identity is a value of a type
`R` that has decidable equality and nothing else: no order, no number, no
enumeration. The consumer's read order is a separate object, a `Frontier`:
a duplicate-free list of identities. Two orders over the same identities are
two frontiers (R4-T4: `C = [a, b]`, `T = [b, a]`), and `a`, `b` stay the same
relations in both.

The position of a relation is the meta-function `rankOf`. Semantics and
proofs use it. A strategy gets it only through a machine step: `rank` on a
machine with `rankAccess = O(1)`, or by walking `head` and `next`
(`rankAccess = scan`).

Discipline for the generic R2 models (a grep gate checks it, see the README):

* identities are of a type variable with `[DecidableEq _]` and no other
  instance; `Fin` is never the identity type;
* `Fin` appears only for slot indices, bounded words, positions inside a
  frontier, the calibration `R = Fin d` (`Frontier.fin`), and concrete
  counterexamples at a fixed type (L-T2.9 at `Fin 2`);
* a constructive strategy is defined without the frontier, so its theorems
  read `∀ F` after the strategy is fixed: it is chosen before the order is.
-/

namespace QuantEvidence

section Lists

variable {R R' : Type} [DecidableEq R] [DecidableEq R']

/-- The position of `e` in a list, if it occurs. -/
def rankIn : List R → R → Option Nat
  | [], _ => none
  | a :: l, e => if a = e then some 0 else (rankIn l e).map (· + 1)

/-- The element after `e` in a list, if any. -/
def nextIn : List R → R → Option R
  | [], _ => none
  | a :: l, e => if a = e then l.head? else nextIn l e

theorem get_of_rankIn : ∀ {l : List R} {e : R} {n : Nat}, rankIn l e = some n → l[n]? = some e
  | [], _, _, h => by simp [rankIn] at h
  | a :: l, e, n, h => by
    unfold rankIn at h
    by_cases ha : a = e
    · simp only [ha, ↓reduceIte, Option.some.injEq] at h
      subst h; simp [ha]
    · simp only [ha, ↓reduceIte, Option.map_eq_some_iff] at h
      obtain ⟨m, hm, rfl⟩ := h
      simpa using get_of_rankIn hm

theorem rankIn_of_get :
    ∀ {l : List R} {e : R} {n : Nat}, l.Nodup → l[n]? = some e → rankIn l e = some n
  | [], _, _, _, h => by simp at h
  | a :: l, e, 0, _, h => by simp at h; simp [rankIn, h]
  | a :: l, e, m + 1, hn, h => by
    simp only [List.getElem?_cons_succ] at h
    have hne : a ≠ e := by
      rintro rfl; exact (List.nodup_cons.1 hn).1 (List.mem_of_getElem? h)
    simp [rankIn, hne, rankIn_of_get (List.nodup_cons.1 hn).2 h]

theorem rankIn_eq_none : ∀ {l : List R} {e : R}, rankIn l e = none ↔ e ∉ l
  | [], _ => by simp [rankIn]
  | a :: l, e => by
    unfold rankIn
    by_cases ha : a = e
    · simp [ha]
    · have := rankIn_eq_none (l := l) (e := e)
      simp only [ha, ↓reduceIte, Option.map_eq_none_iff, this, List.mem_cons, not_or]
      exact ⟨fun h => ⟨fun h' => ha h'.symm, h⟩, fun h => h.2⟩

theorem mem_iff_rankIn {l : List R} {e : R} : e ∈ l ↔ ∃ n, rankIn l e = some n := by
  constructor
  · intro h
    cases hr : rankIn l e with
    | none => exact absurd h (rankIn_eq_none.1 hr)
    | some n => exact ⟨n, rfl⟩
  · rintro ⟨n, hn⟩; exact List.mem_of_getElem? (get_of_rankIn hn)

theorem rankIn_lt {l : List R} {e : R} {n : Nat} (h : rankIn l e = some n) : n < l.length := by
  have := get_of_rankIn h
  rw [List.getElem?_eq_some_iff] at this
  exact this.1

theorem rankIn_inj {l : List R} {a b : R} {n : Nat} (ha : rankIn l a = some n)
    (hb : rankIn l b = some n) : a = b := by
  have := (get_of_rankIn ha).symm.trans (get_of_rankIn hb)
  simpa using this

theorem nextIn_of_rankIn :
    ∀ {l : List R} {e : R} {n : Nat}, rankIn l e = some n → nextIn l e = l[n + 1]?
  | [], _, _, h => by simp [rankIn] at h
  | a :: l, e, n, h => by
    unfold rankIn at h
    unfold nextIn
    by_cases ha : a = e
    · subst ha
      simp only [↓reduceIte, Option.some.injEq] at h
      subst h; simp [List.head?_eq_getElem?]
    · simp only [ha, ↓reduceIte, Option.map_eq_some_iff] at h ⊢
      obtain ⟨m, hm, rfl⟩ := h
      rw [nextIn_of_rankIn hm]; simp

theorem rankIn_map (f : R → R') (hf : ∀ a b, f a = f b → a = b) :
    ∀ (l : List R) (e : R), rankIn (l.map f) (f e) = rankIn l e
  | [], _ => rfl
  | a :: l, e => by
    have hiff : f a = f e ↔ a = e := ⟨hf a e, fun h => h ▸ rfl⟩
    simp only [List.map_cons, rankIn, hiff, rankIn_map f hf l e]

theorem nextIn_map (f : R → R') (hf : ∀ a b, f a = f b → a = b) :
    ∀ (l : List R) (e : R), nextIn (l.map f) (f e) = (nextIn l e).map f
  | [], _ => rfl
  | a :: l, e => by
    have hiff : f a = f e ↔ a = e := ⟨hf a e, fun h => h ▸ rfl⟩
    simp only [List.map_cons, nextIn, hiff]
    split
    · simp [List.head?_map]
    · exact nextIn_map f hf l e

end Lists

/-- A read order: a duplicate-free list of opaque identities. Identity exists
apart from it; a frontier only arranges identities. -/
structure Frontier (R : Type) where
  order : List R
  nodup : order.Nodup

namespace Frontier

variable {R R' : Type} [DecidableEq R] [DecidableEq R'] (F : Frontier R)

/-- The number of relations. -/
def len : Nat := F.order.length

/-- The first relation (the machine's `head` step). -/
def head : Option R := F.order.head?

/-- The relation after `e` (the machine's `next` step). -/
def next (e : R) : Option R := nextIn F.order e

/-- The position of `e`: a meta-function. A strategy reads it only through a
machine step that the machine's capabilities allow. -/
def rankOf (e : R) : Option Nat := rankIn F.order e

/-- The relation at a position. Positions are `Fin F.len`; identities are not. -/
def get (i : Fin F.len) : R := F.order[i.val]'i.isLt

/-- `a` comes at or before `b` in this order; both are on the frontier. -/
def leB (a b : R) : Bool :=
  match F.rankOf a, F.rankOf b with
  | some i, some j => decide (i ≤ j)
  | _, _ => false

def le (a b : R) : Prop := F.leB a b = true

instance (a b : R) : Decidable (F.le a b) := inferInstanceAs (Decidable (_ = true))

variable {F}

theorem le_iff {a b : R} : F.le a b ↔ ∃ i j, F.rankOf a = some i ∧ F.rankOf b = some j ∧ i ≤ j := by
  unfold le leB
  cases ha : F.rankOf a <;> cases hb : F.rankOf b <;> simp

theorem mem_iff_rankOf {e : R} : e ∈ F.order ↔ ∃ n, F.rankOf e = some n := mem_iff_rankIn

theorem get_of_rankOf {e : R} {n : Nat} (h : F.rankOf e = some n) : F.order[n]? = some e :=
  get_of_rankIn h

theorem rankOf_of_get {e : R} {n : Nat} (h : F.order[n]? = some e) : F.rankOf e = some n :=
  rankIn_of_get F.nodup h

theorem rankOf_lt {e : R} {n : Nat} (h : F.rankOf e = some n) : n < F.len := rankIn_lt h

theorem rankOf_inj {a b : R} {n : Nat} (ha : F.rankOf a = some n) (hb : F.rankOf b = some n) :
    a = b := rankIn_inj ha hb

theorem rankOf_eq_none {e : R} : F.rankOf e = none ↔ e ∉ F.order := rankIn_eq_none

theorem next_eq {e : R} {n : Nat} (h : F.rankOf e = some n) : F.next e = F.order[n + 1]? :=
  nextIn_of_rankIn h

omit [DecidableEq R] in
theorem head_eq : F.head = F.order[0]? := List.head?_eq_getElem?

theorem le_refl {e : R} (h : e ∈ F.order) : F.le e e := by
  obtain ⟨n, hn⟩ := mem_iff_rankOf.1 h
  exact le_iff.2 ⟨n, n, hn, hn, Nat.le_refl _⟩

theorem le_trans {a b c : R} (h₁ : F.le a b) (h₂ : F.le b c) : F.le a c := by
  obtain ⟨i, j, ha, hb, hij⟩ := le_iff.1 h₁
  obtain ⟨j', k, hb', hc, hjk⟩ := le_iff.1 h₂
  rw [hb] at hb'; cases hb'
  exact le_iff.2 ⟨i, k, ha, hc, Nat.le_trans hij hjk⟩

theorem le_mem_left {a b : R} (h : F.le a b) : a ∈ F.order := by
  obtain ⟨i, _, ha, _, _⟩ := le_iff.1 h; exact mem_iff_rankOf.2 ⟨i, ha⟩

theorem le_mem_right {a b : R} (h : F.le a b) : b ∈ F.order := by
  obtain ⟨_, j, _, hb, _⟩ := le_iff.1 h; exact mem_iff_rankOf.2 ⟨j, hb⟩

theorem le_total {a b : R} (ha : a ∈ F.order) (hb : b ∈ F.order) : F.le a b ∨ F.le b a := by
  obtain ⟨i, hi⟩ := mem_iff_rankOf.1 ha
  obtain ⟨j, hj⟩ := mem_iff_rankOf.1 hb
  rcases Nat.le_total i j with h | h
  · exact Or.inl (le_iff.2 ⟨i, j, hi, hj, h⟩)
  · exact Or.inr (le_iff.2 ⟨j, i, hj, hi, h⟩)

theorem le_antisymm {a b : R} (h₁ : F.le a b) (h₂ : F.le b a) : a = b := by
  obtain ⟨i, j, ha, hb, hij⟩ := le_iff.1 h₁
  obtain ⟨j', i', hb', ha', hji⟩ := le_iff.1 h₂
  rw [ha] at ha'; cases ha'
  rw [hb] at hb'; cases hb'
  exact rankOf_inj ha (by rw [hb]; congr 1; omega)

variable (F)

theorem get_inj (i j : Fin F.len) (h : F.get i = F.get j) : i = j := by
  have hi : F.rankOf (F.get i) = some i.val := rankOf_of_get (List.getElem?_eq_getElem _)
  have hj : F.rankOf (F.get j) = some j.val := rankOf_of_get (List.getElem?_eq_getElem _)
  rw [h, hj] at hi
  exact Fin.ext (Option.some.inj hi).symm

/-! ## Renaming -/

/-- Rename the identities by an injective map. -/
def map (f : R → R') (hf : ∀ a b, f a = f b → a = b) : Frontier R' :=
  ⟨F.order.map f, List.Pairwise.map f (fun a b hab h => hab (hf a b h)) F.nodup⟩

theorem map_rankOf (f : R → R') (hf : ∀ a b, f a = f b → a = b) (e : R) :
    (F.map f hf).rankOf (f e) = F.rankOf e := rankIn_map f hf F.order e

theorem map_next (f : R → R') (hf : ∀ a b, f a = f b → a = b) (e : R) :
    (F.map f hf).next (f e) = (F.next e).map f := nextIn_map f hf F.order e

omit [DecidableEq R] [DecidableEq R'] in
theorem map_head (f : R → R') (hf : ∀ a b, f a = f b → a = b) :
    (F.map f hf).head = F.head.map f := by
  simp [map, head, List.head?_map]

/-! ## Calibration: `R = Fin d` with the read order `0, …, d - 1`

The models before G-identity took `Fin d` as the identity type, so a
relation's identity was its position. That is the instance below, and nothing
else: every frontier is a renaming of it (`eq_map_fin`). -/

/-- The positional frontier. -/
def fin (d : Nat) : Frontier (Fin d) := ⟨List.finRange d, List.nodup_finRange d⟩

theorem fin_get? {d : Nat} (i : Fin d) : (List.finRange d)[i.val]? = some i := by
  rw [List.getElem?_eq_some_iff]
  exact ⟨by simp, by simp⟩

theorem fin_rankOf {d : Nat} (i : Fin d) : (fin d).rankOf i = some i.val :=
  rankOf_of_get (fin_get? i)

theorem fin_next {d : Nat} (i : Fin d) :
    (fin d).next i = if h : i.val + 1 < d then some ⟨i.val + 1, h⟩ else none := by
  rw [next_eq (fin_rankOf i)]
  split
  · next h => exact fin_get? ⟨i.val + 1, h⟩
  · next h => simp only [fin]; rw [List.getElem?_eq_none_iff]; simp; omega

theorem fin_head {d : Nat} : (fin d).head = if h : 0 < d then some ⟨0, h⟩ else none := by
  rw [head_eq]
  split
  · next h => exact fin_get? ⟨0, h⟩
  · next h => simp only [fin]; rw [List.getElem?_eq_none_iff]; simp; omega

theorem fin_le {d : Nat} (a b : Fin d) : (fin d).le a b ↔ a ≤ b := by
  rw [le_iff, fin_rankOf, fin_rankOf, Fin.le_def]
  constructor
  · rintro ⟨i, j, hi, hj, h⟩; cases hi; cases hj; exact h
  · intro h; exact ⟨_, _, rfl, rfl, h⟩

/-- Every frontier is the positional one with its identities renamed. -/
theorem eq_map_fin : (fin F.len).map F.get F.get_inj = F := by
  obtain ⟨o, hn⟩ := F
  simp only [map, fin, mk.injEq]
  apply List.ext_getElem
  · rw [List.length_map, List.length_finRange]; rfl
  · intro n h₁ h₂; simp [get]

end Frontier

end QuantEvidence
