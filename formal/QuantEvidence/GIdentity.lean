import QuantEvidence.R2a.Calibration
import QuantEvidence.R2b.SetWalk
import QuantEvidence.R4.T4

/-!
# Gate G-identity: closure

Spec §9.1, §13. Until this gate, a relation in R2 *was* its read-order
position (`Fin d`), so every model had rank access for free and was
`M_ranked`/`M_dense` by construction. Now relation identity is an opaque type
with equality only (`Identity.lean`), the read order is an explicit object
(`Frontier`), and a position reaches a strategy only as the answer to a
machine step. This file proves the machine side of that and lists where each
closure criterion is discharged.

* **GID-T1 (R2a)** `gid_t1_a`: a run legal on `M_linked` contains no `rank`
  and no `jump`. The only answer that carries a position is `rank`'s
  (`ans_pos`), so on `M_linked` a strategy learns order only by `head` and
  `next` (traversal).
* **GID-T1 (R2b)** `legal_iff`, `gid_t1_b`: legality is exactly "every act of
  the run is allowed"; on `M_linked`, exactly "the run reads no rank". Again
  `rank` is the only act whose answer is a position (`sem_pos`).
* `legal_ranked`, `setWalk_ranked`: on `M_ranked` every R2b strategy is legal,
  L-T2.10's walk included. `setWalk_not_linked`: the walk is **not** legal on
  `M_linked` as soon as the evidence list is nonempty: its first entry is an
  identity, and the walk asks its rank. No bound for ordering a sparse set on
  `M_linked` is claimed (H-ord).

## Closure checklist (spec §13, G-identity)

1. Relation identity in R2 is opaque: `R2a/Model.lean`, `R2b/Model.lean` and
   their theorems are generic in `R` with `[DecidableEq R]` only; the grep
   gate in the README checks that no file of the generic model uses `Fin`
   arithmetic, `Fin.val`, `finRange`, or an order instance on `R`.
2. The read order is an explicit object: `Frontier` (`Identity.lean`);
   `rankOf`, `head`, `next` are meta-functions of it.
3. No strategy obtains a rank except through `rankAccess` or traversal:
   `ans_pos`, `sem_pos`, `gid_t1_a`, `gid_t1_b`.
4. R2a/R2b semantic results survive: L-T2.1 – L-T2.11 are restated and
   proved over `Frontier R`; the calibration `R = Fin d` recovers the
   positional `Q∃`, `Q_first`, regions, `dom`, `head`/`next`, the reference
   and L-T2.1 (`R2a/Calibration.lean`: `cal_Qex`, `cal_Qfirst`, `cal_region`,
   `cal_dom`, `cal_head`, `cal_next`, `ans_rank`, `cal_ref`, `cal_t2_1`).
5. L-T2.10 pays for rank reads on `M_ranked`: `t2_10_cost` (≤ k rank reads)
   and `setWalk_ranked` / `setWalk_not_linked` here.
6. No cost bound for ordering a sparse Set on `M_linked` is claimed: nothing
   here or in R2b bounds it (H-ord stays "not claimed").
7. R4-T4's dual-order necessity is stated over the same opaque identity
   model: `R4.t4_orders`, `R4.t4_orders_frontier`, `R4.t4_residual`.
-/

namespace QuantEvidence.GIdentity

variable {R : Type} [DecidableEq R] {V : Type} (F : Frontier R)

/-! ## R2a -/

section R2a

variable {d P N : Nat}

/-- An R2a act that reads the order by position: `rank` or `jump`. -/
def positionalA : R2a.Act R P N → Bool
  | .rank _ => true
  | .jump _ => true
  | _ => false

/-- Only `rank` answers with a position. -/
theorem ans_pos (rep : R2a.Rep R d P N) (a : R2a.Act R P N) (x : R2a.Cfg R) (p : Option Nat)
    (h : R2a.ans F rep a x = .pos p) : ∃ e, a = .rank e := by
  cases a <;> simp [R2a.ans] at h ⊢

omit [DecidableEq R] in
theorem pre_linked_a (held : List R) (a : R2a.Act R P N) (h : R2a.pre M_linked held a) :
    positionalA a = false := by
  cases a <;> simp_all [R2a.pre, M_linked, positionalA]

/-- GID-T1 for R2a: a run legal on `M_linked` reads no rank and jumps nowhere. -/
theorem gid_t1_a (rep : R2a.Rep R d P N) (x : R2a.Cfg R) :
    ∀ (σ : Strat (R2a.Act R P N) (R2a.Ans R d) V) (held : List R),
      R2a.LegalRun F M_linked rep x held σ →
      ∀ a ∈ ((R2a.sys F rep).run σ x).acts, positionalA a = false := by
  intro σ
  induction σ with
  | stop v => intro _ _ a ha; simp [ProbeSys.run] at ha
  | ask b k ih =>
    intro held hL a ha
    simp only [ProbeSys.run, List.mem_cons] at ha
    rcases ha with rfl | ha
    · exact pre_linked_a held a hL.1
    · exact ih _ _ hL.2 a ha

end R2a

/-! ## R2b -/

section R2b

variable {W : Type}

/-- An R2b act that reads a rank. -/
def rankAct : R2b.Act R → Bool
  | .rank _ => true
  | _ => false

/-- Only `rank` answers with a position; `member` answers an identity. -/
theorem sem_pos (O : R2b.Oracle R W) (a : R2b.Act R) (c : R2b.Cfg R W) (p : Option Nat)
    (h : (R2b.sem F O a c).1 = .pos p) : ∃ e, a = .rank e := by
  cases a with
  | rank e => exact ⟨e, rfl⟩
  | pull i =>
    simp only [R2b.sem] at h
    split at h <;> simp at h
  | _ => simp [R2b.sem] at h

/-- Legality is exactly: every act of the run is allowed. -/
theorem legal_iff (c : Caps) (O : R2b.Oracle R W) :
    ∀ (σ : Strat (R2b.Act R) (R2b.Ans R) V) (cfg : R2b.Cfg R W),
      R2b.LegalRun F c O σ cfg ↔ ∀ a ∈ ((R2b.sys F O).run σ cfg).acts, R2b.pre c a := by
  intro σ
  induction σ with
  | stop v => intro _; simp [R2b.LegalRun, ProbeSys.run]
  | ask b k ih =>
    intro cfg
    simp only [R2b.LegalRun, ProbeSys.run, List.forall_mem_cons]
    rw [ih]

omit [DecidableEq R] in
theorem pre_linked_b (a : R2b.Act R) : R2b.pre M_linked a ↔ rankAct a = false := by
  cases a <;> simp [R2b.pre, M_linked, rankAct]

/-- GID-T1 for R2b: on `M_linked` a run is legal iff it reads no rank. -/
theorem gid_t1_b (O : R2b.Oracle R W) (σ : Strat (R2b.Act R) (R2b.Ans R) V)
    (cfg : R2b.Cfg R W) :
    R2b.LegalRun F M_linked O σ cfg ↔
      ∀ a ∈ ((R2b.sys F O).run σ cfg).acts, rankAct a = false := by
  rw [legal_iff]
  exact forall_congr' fun a => imp_congr_right fun _ => pre_linked_b a

/-- On `M_ranked` every R2b strategy is legal. -/
theorem legal_ranked (O : R2b.Oracle R W) (σ : Strat (R2b.Act R) (R2b.Ans R) V)
    (cfg : R2b.Cfg R W) : R2b.LegalRun F M_ranked O σ cfg :=
  (legal_iff F M_ranked O σ cfg).2 fun a _ => by cases a <;> simp [R2b.pre, M_ranked]

/-- L-T2.10's walk is legal on `M_ranked`, where it pays one rank read per
entry (`t2_10_cost`). -/
theorem setWalk_ranked (O : R2b.Oracle R W) (n : Nat) (cfg : R2b.Cfg R W) :
    R2b.LegalRun F M_ranked O (R2b.setWalk n) cfg :=
  legal_ranked F O _ cfg

/-- … and not legal on `M_linked` once the evidence list is nonempty: the
first entry answers an identity, and the walk asks its rank. -/
theorem setWalk_not_linked (O : R2b.Oracle R W) (n : Nat) (cfg : R2b.Cfg R W) (e : R)
    (l : List R) (h : cfg.elist = e :: l) :
    ¬ R2b.LegalRun F M_linked O (R2b.setWalk n) cfg := by
  intro hL
  simp [R2b.setWalk, R2b.readNew, R2b.LegalRun, R2b.sem, h, R2b.pre, M_linked] at hL

end R2b

end QuantEvidence.GIdentity
