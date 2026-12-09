import QuantEvidence.R2a.Address

/-!
# R2a calibration: the positional model is the instance `R = Fin d`

Before gate G-identity, `M_R2a(d)` took `Fin d` as the identity type: a
relation's identity was its position. The definitions of that model are
restated here (`Positional`), as they were. The opaque model at `R = Fin d`
and the frontier `0, …, d - 1` (`Frontier.fin d`) gives the same `Q_∃`,
`Q_first`, concretizations, structure steps and reference verdict. So the
migration changed no semantics; it removed a capability.

What the positional model gave for free is now one machine step: `rank`
answers the position (`ans_rank`), and the positional model answered it the
same way. The difference is legality. In the positional model a strategy
holding `i` also had `i.val`. Here it has only what `rank` answers, and on
`M_linked` it may not ask (`GIdentity.lean`).

The constants of the reference walk differ by one (`2d + 1` against `2d`):
the positional walk skipped the last `next` because it knew `i + 1 = d`. The
opaque walk learns the end from `next`'s answer.
-/

namespace QuantEvidence.R2a

namespace Positional

variable {d : Nat}

/-- The positional `Q_∃`, over every position. -/
def Qex (x : Fin d → Bool) : Prop := ∃ i, x i = true

/-- The positional `Q_first`. -/
def Qfirst (x : Fin d → Bool) : Option (Fin d) := (List.finRange d).find? (x ·)

/-- The positional regions: `Interval` and `Prefix` by comparing positions. -/
def region : Abs (Fin d) → Fin d → Prop
  | .top, _ => True
  | .clean, _ => False
  | .single w, j => j = w
  | .set S, j => j ∈ S
  | .interval lo hi, j => lo ≤ j ∧ j ≤ hi
  | .prefixFrom lo, j => lo ≤ j

/-- The positional successor and first relation. -/
def succ (i : Fin d) : Option (Fin d) := if h : i.val + 1 < d then some ⟨i.val + 1, h⟩ else none
def first : Option (Fin d) := if h : 0 < d then some ⟨0, h⟩ else none

end Positional

variable {d P N : Nat}

theorem fin_mem (i : Fin d) : i ∈ (Frontier.fin d).order := List.mem_finRange i

theorem fin_len : (Frontier.fin d).len = d := List.length_finRange

theorem cal_Qex (x : Cfg (Fin d)) : Qex (Frontier.fin d) x ↔ Positional.Qex x :=
  ⟨fun ⟨i, _, h⟩ => ⟨i, h⟩, fun ⟨i, h⟩ => ⟨i, fin_mem i, h⟩⟩

theorem cal_Qfirst (x : Cfg (Fin d)) : Qfirst (Frontier.fin d) x = Positional.Qfirst x := rfl

theorem cal_region (a : Abs (Fin d)) (j : Fin d) :
    a.region (Frontier.fin d) j ↔ Positional.region a j := by
  cases a <;> simp [Abs.region, Positional.region, Frontier.fin_le]

theorem cal_dom (a : Abs (Fin d)) (x : Cfg (Fin d)) :
    (dom (Frontier.fin d)).γ a x ↔ ∀ j, x j = true → Positional.region a j := by
  constructor
  · intro h j hj; exact (cal_region a j).1 (h j (fin_mem j) hj)
  · intro h j _ hj; exact (cal_region a j).2 (h j hj)

theorem cal_head (rep : Rep (Fin d) d P N) (x : Cfg (Fin d)) :
    ans (Frontier.fin d) rep .head x = .ptr Positional.first := by
  simp [ans, Frontier.fin_head, Positional.first]

theorem cal_next (rep : Rep (Fin d) d P N) (x : Cfg (Fin d)) (i : Fin d) :
    ans (Frontier.fin d) rep (.next i) x = .ptr (Positional.succ i) := by
  simp [ans, Frontier.fin_next, Positional.succ]

/-- The one capability the positional model had in every identity: the
position. Here it is the answer of a `rank` step. -/
theorem ans_rank (rep : Rep (Fin d) d P N) (x : Cfg (Fin d)) (i : Fin d) :
    ans (Frontier.fin d) rep (.rank i) x = .pos (some i.val) := by
  simp [ans, Frontier.fin_rankOf]

/-- The reference verdict is the positional `Q_∃`. -/
theorem cal_ref (rep : Rep (Fin d) d P N) (x : Cfg (Fin d)) :
    ((sys (Frontier.fin d) rep).run (ref d) x).dec = true ↔ Positional.Qex x := by
  rw [ref_dec rep x d (by rw [fin_len]; exact Nat.le_refl _), cal_Qex]

/-- L-T2.1 at the calibration instance, in positional terms. -/
theorem cal_t2_1 (rep : Rep (Fin d) d P N) (S : List (Fin d)) (hS : S.Nodup) :
    (sys (Frontier.fin d) rep).CAtLeast (task (Frontier.fin d) rep)
      (fun x => ∀ j, x j = true → j ∈ S) (fun _ => True) S.length := by
  intro σ hσ
  obtain ⟨x, ⟨hx, _⟩, hc⟩ := t2_1 (Frontier.fin d) rep S hS (fun j _ => fin_mem j) σ
    (fun x hx => hσ x ((cal_dom (.set S) x).1 hx))
  exact ⟨x, ⟨(cal_dom (.set S) x).1 hx, trivial⟩, hc⟩

end QuantEvidence.R2a
