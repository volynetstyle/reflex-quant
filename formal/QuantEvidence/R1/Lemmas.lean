import QuantEvidence.R1.Model

/-!
# R1: the reference semantics as folds

The reference judgement `owes` is defined over the history by splitting it at
the last `enter` and the first `read` after it. This file proves that it is
also a fold, `refFold`, over the same trace, for every trace. All later
invariants are then fold invariants, proved event by event.

It also fixes the shape of one stimulus's response (`stepOut`).
-/

set_option linter.unusedSimpArgs false

namespace QuantEvidence.R1

/-! ## Lists -/

theorem prefix_cons_cases {α : Type} {x : List α} {a : α} {w : List α}
    (h : x <+: a :: w) : x = [] ∨ ∃ x', x = a :: x' ∧ x' <+: w := by
  obtain ⟨t, ht⟩ := h
  cases x with
  | nil => exact Or.inl rfl
  | cons y ys =>
    simp only [List.cons_append, List.cons.injEq] at ht
    exact Or.inr ⟨ys, by rw [ht.1], ⟨t, ht.2⟩⟩

theorem prefix_append_cases {α : Type} {t h w : List α} (hp : t <+: h ++ w) :
    t <+: h ∨ ∃ x, x <+: w ∧ t = h ++ x := by
  induction h generalizing t with
  | nil => exact Or.inr ⟨t, by simpa using hp, rfl⟩
  | cons a h ih =>
    rcases prefix_cons_cases (by simpa using hp) with rfl | ⟨t', rfl, ht'⟩
    · exact Or.inl ⟨a :: h, rfl⟩
    · rcases ih ht' with hl | ⟨x, hx, rfl⟩
      · exact Or.inl (by obtain ⟨u, hu⟩ := hl; exact ⟨u, by simp [hu]⟩)
      · exact Or.inr ⟨x, hx, rfl⟩

/-- Induction from the right end of a list. -/
theorem snoc_ind {α : Type} {P : List α → Prop} (nil : P [])
    (snoc : ∀ t e, P t → P (t ++ [e])) : ∀ l, P l := by
  intro l
  rw [← List.reverse_reverse l]
  induction l.reverse with
  | nil => exact nil
  | cons a l ih => rw [List.reverse_cons]; exact snoc _ _ ih

/-! ## The value of `s` -/

def svalStep (v : Bool) (e : Ev) : Bool := (writeVal e).getD v

theorem sval_append (h w : List Ev) : sval (h ++ w) = w.foldl svalStep (sval h) := by
  simp only [sval, List.foldl_append]; rfl

theorem sval_snoc (h : List Ev) (e : Ev) : sval (h ++ [e]) = svalStep (sval h) e := by
  simp [sval_append]

/-! ## Snoc behaviour of the splits -/

def isEnter : Ev → Bool
  | .enter => true
  | _ => false

def isRead : Ev → Bool
  | .read _ => true
  | _ => false

theorem splitLastEnter_snoc (t : List Ev) (e : Ev) :
    splitLastEnter (t ++ [e]) =
      if isEnter e then some (t ++ [e], [])
      else (splitLastEnter t).map fun pr => (pr.1, pr.2 ++ [e]) := by
  induction t with
  | nil => cases e <;> simp [splitLastEnter, isEnter]
  | cons x t ih =>
    simp only [List.cons_append, splitLastEnter, ih]
    cases he : isEnter e with
    | true => simp
    | false =>
      cases hs : splitLastEnter t with
      | none => simp
      | some pr => simp

theorem splitFirstRead_snoc (r : List Ev) (e : Ev) :
    splitFirstRead (r ++ [e]) =
      match splitFirstRead r with
      | some pr => some (pr.1, pr.2 ++ [e])
      | none => if isRead e then some (r ++ [e], []) else none := by
  induction r with
  | nil => cases e <;> simp [splitFirstRead, isRead]
  | cons x r ih =>
    cases x with
    | read v => simp [splitFirstRead]
    | _ =>
      simp only [List.cons_append, splitFirstRead, ih]
      cases hs : splitFirstRead r with
      | none => cases isRead e <;> simp
      | some pr => simp

theorem splitLastEnter_append {t p r : List Ev} (h : splitLastEnter t = some (p, r)) :
    p ++ r = t := by
  induction t generalizing p r with
  | nil => simp [splitLastEnter] at h
  | cons x t ih =>
    cases hs : splitLastEnter t with
    | none =>
      simp only [splitLastEnter, hs] at h
      by_cases hx : x = .enter
      · simp [hx] at h; obtain ⟨rfl, rfl⟩ := h; simp [hx]
      · simp [hx] at h
    | some pr =>
      obtain ⟨p', r'⟩ := pr
      simp only [splitLastEnter, hs] at h
      simp at h
      obtain ⟨rfl, rfl⟩ := h
      simp [ih hs]

theorem splitFirstRead_append {r q r' : List Ev} (h : splitFirstRead r = some (q, r')) :
    q ++ r' = r := by
  induction r generalizing q r' with
  | nil => simp [splitFirstRead] at h
  | cons x r ih =>
    cases x with
    | read v => simp [splitFirstRead] at h; obtain ⟨rfl, rfl⟩ := h; rfl
    | _ =>
      simp only [splitFirstRead, Option.map_eq_some_iff] at h
      obtain ⟨⟨a, b⟩, hab, he⟩ := h
      simp at he
      obtain ⟨rfl, rfl⟩ := he
      simp [ih hab]

theorem anyChange_snoc (pre r : List Ev) (e : Ev) :
    anyChange pre (r ++ [e]) = (anyChange pre r || isChange (pre ++ r) e) := by
  induction r generalizing pre with
  | nil => simp [anyChange]
  | cons x r ih => simp [anyChange, ih, Bool.or_assoc]

/-! ## `owes` as a fold -/

/-- The reference judgement, carried along the trace:
`es` an `enter` has occurred; `ar` the last attempt has read `s`;
`ow` the value of `owes`; `sv` the value of `s`. -/
structure Ref where
  es : Bool := false
  ar : Bool := false
  ow : Bool := true
  sv : Bool := false
  deriving DecidableEq, Repr

def Ref.push (x : Ref) (e : Ev) : Ref :=
  match e with
  | .enter => { x with es := true, ar := false, ow := false }
  | .read _ => { x with ar := x.es, ow := if x.es then (x.ar && x.ow) else true }
  | .stim (.write v) | .write v =>
    { x with ow := if x.es then (x.ow || (x.ar && (v != x.sv))) else true, sv := v }
  | _ => x

def refFold (h : List Ev) : Ref := h.foldl Ref.push {}

/-- The last attempt has read `s`. -/
def attemptRead (h : List Ev) : Bool :=
  match splitLastEnter h with
  | none => false
  | some (_, r) => (splitFirstRead r).isSome

theorem isChange_eq (pre : List Ev) (e : Ev) :
    isChange pre e = match writeVal e with | some v => v != sval pre | none => false := rfl

/-- `owes` is the fold `refFold`, on every trace. -/
theorem refFold_eq (h : List Ev) :
    refFold h = { es := (splitLastEnter h).isSome, ar := attemptRead h,
                  ow := owes h, sv := sval h } := by
  refine snoc_ind (P := fun h =>
    refFold h = Ref.mk (splitLastEnter h).isSome (attemptRead h) (owes h) (sval h)) rfl ?_ h
  intro t e ih
  simp only [refFold, List.foldl_append, List.foldl_cons, List.foldl_nil] at ih ⊢
  rw [ih]
  simp only [attemptRead, owes, splitLastEnter_snoc]
  cases hl : splitLastEnter t with
  | none =>
    cases e with
    | stim a => cases a <;> simp [Ref.push, isEnter, sval_snoc, svalStep, writeVal]
    | _ => simp [Ref.push, isEnter, splitFirstRead, sval_snoc, svalStep, writeVal]
  | some pr =>
    obtain ⟨p, r⟩ := pr
    have hpr := splitLastEnter_append hl
    simp only [Option.map_some]
    cases e with
    | enter => simp [Ref.push, isEnter, splitFirstRead, anyChange, sval_snoc, svalStep, writeVal]
    | read v =>
      simp only [isEnter, Bool.false_eq_true, ↓reduceIte, splitFirstRead_snoc]
      cases hf : splitFirstRead r with
      | none => simp [Ref.push, isRead, anyChange, sval_snoc, svalStep, writeVal]
      | some qr =>
        obtain ⟨q, r'⟩ := qr
        simp [Ref.push, anyChange_snoc, isChange, writeVal, sval_snoc, svalStep]
    | stim a =>
      cases a with
      | demand =>
        simp only [isEnter, Bool.false_eq_true, ↓reduceIte, splitFirstRead_snoc]
        cases hf : splitFirstRead r with
        | none => simp [Ref.push, isRead, sval_snoc, svalStep, writeVal]
        | some qr =>
          simp [Ref.push, anyChange_snoc, isChange, writeVal, sval_snoc, svalStep]
      | write v =>
        simp only [isEnter, Bool.false_eq_true, ↓reduceIte, splitFirstRead_snoc]
        cases hf : splitFirstRead r with
        | none => simp [Ref.push, isRead, sval_snoc, svalStep, writeVal]
        | some qr =>
          obtain ⟨q, r'⟩ := qr
          have hqr := splitFirstRead_append hf
          simp [Ref.push, anyChange_snoc, isChange, writeVal, sval_append, svalStep,
                List.foldl_append, ← hqr, ← hpr]
    | write v =>
      simp only [isEnter, Bool.false_eq_true, ↓reduceIte, splitFirstRead_snoc]
      cases hf : splitFirstRead r with
      | none => simp [Ref.push, isRead, sval_snoc, svalStep, writeVal]
      | some qr =>
        obtain ⟨q, r'⟩ := qr
        have hqr := splitFirstRead_append hf
        simp [Ref.push, anyChange_snoc, isChange, writeVal, sval_append, svalStep,
              List.foldl_append, ← hqr, ← hpr]
    | exit n =>
      simp only [isEnter, Bool.false_eq_true, ↓reduceIte, splitFirstRead_snoc]
      cases hf : splitFirstRead r with
      | none => simp [Ref.push, isRead, sval_snoc, svalStep, writeVal]
      | some qr => simp [Ref.push, anyChange_snoc, isChange, writeVal, sval_snoc, svalStep]
    | value n =>
      simp only [isEnter, Bool.false_eq_true, ↓reduceIte, splitFirstRead_snoc]
      cases hf : splitFirstRead r with
      | none => simp [Ref.push, isRead, sval_snoc, svalStep, writeVal]
      | some qr => simp [Ref.push, anyChange_snoc, isChange, writeVal, sval_snoc, svalStep]

theorem owes_eq_fold (h : List Ev) : owes h = (refFold h).ow := by
  rw [refFold_eq]

theorem sval_eq_fold (h : List Ev) : sval h = (refFold h).sv := by
  rw [refFold_eq]

/-! ## The shape of one stimulus's response -/

/-- The body's trace, by the value of `s` at entry and the mode. -/
def bodyTrace (v : Bool) : Mode → List Ev
  | .N => [.read v, .read v, .exit 0, .value 0]
  | .A => [.read v, .write (!v), .read (!v), .exit 0, .value 0]
  | .B => [.write (!v), .read (!v), .read (!v), .exit 0, .value 0]

theorem runBody_body (pre : List Ev) (m : Mode) :
    runBody pre (body m) = some (bodyTrace (sval pre) m) := by
  cases m <;> simp [body, runBody, bodyTrace, sval_append, svalStep, writeVal]

/-- The response to one stimulus, as a function of `owes`, `s` and the
committed value. -/
def stepOut (ow v : Bool) (n : Nat) (m : Mode) : Stim → List Ev
  | .write v' => [.stim (.write v')]
  | .demand => if ow then [.stim .demand, .enter] ++ bodyTrace v m else [.stim .demand, .value n]

theorem step_eq (h : List Ev) (m : Mode) (a : Stim) :
    step h m a = some (stepOut (owes h) (sval h) (lastValue h) m a) := by
  cases a with
  | write v => rfl
  | demand =>
    unfold step stepOut
    cases owes h with
    | true =>
      simp only [↓reduceIte, runBody_body, Option.map_some]
      simp [sval_append, svalStep, writeVal]
    | false => simp

end QuantEvidence.R1
