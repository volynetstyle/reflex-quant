import QuantEvidence.Abstract
import QuantEvidence.Probe
import QuantEvidence.Machine

/-!
# `M_R2a(d)` (L-D9, R2a part)

Spec: §9.1–§9.2. A computed `v` with committed relations in read order, every
source already settled. The only unknown is, per relation, whether its source
committed a change since the relation's observation (P1).

Relations are numbered from 0 here (`Fin d`); the spec numbers them from 1.
-/

namespace QuantEvidence.R2a

variable {d : Nat} {V : Type}

/-- A configuration: `x i` is the change fact of relation `i`. -/
abbrev Cfg (d : Nat) := Fin d → Bool

/-- `Q_∃`: some relation's source changed (exec), or none did (cutoff). -/
def Qex (x : Cfg d) : Prop := ∃ i, x i = true

/-- `Q_first`: the first changed relation in read order, if any. -/
def Qfirst (x : Cfg d) : Option (Fin d) := (List.finRange d).find? (x ·)

/-! ## Abstractions (§9.2) -/

/-- The cause-evidence abstractions of §9.2. -/
inductive Abs (d : Nat) where
  | top
  | clean
  | single (w : Fin d)
  /-- exact or conservative: `S` contains every relation a change could have
  reached -/
  | set (S : List (Fin d))
  | interval (lo hi : Fin d)
  /-- the continuation `Prefix(lo)`: relations `lo …` to the end -/
  | prefixFrom (lo : Fin d)

/-- The unproved region `U` of each abstraction. -/
def Abs.region : Abs d → Fin d → Prop
  | .top, _ => True
  | .clean, _ => False
  | .single w, j => j = w
  | .set S, j => j ∈ S
  | .interval lo hi, j => lo ≤ j ∧ j ≤ hi
  | .prefixFrom lo, j => lo ≤ j

/-- `γ_U = { x | xⱼ = 0 ∀ j ∉ U }`. -/
def dom : AbsDom (Cfg d) (Abs d) := ⟨fun a x => ∀ j, x j = true → a.region j⟩

/-! ## Records of `M_R2a(d)` and their probes

The node `v` is held at the start. The relation records `e₀ … e_{d-1}` form
one intrusive list in read order. Evidence fields (`Rep`) hold pointers,
scalars and bits; their content is the same for every configuration consistent
with one evidence value, because it *is* that evidence. -/

/-- The evidence fields of `M_R2a(d)`. Every representation of §9.3 is an
instance: a pointer to `w` (`vptr 0`); `k` pointers or an intrusive list
through the members (`vptr`, `rptr`); membership bits (`rbit`); pointers to
`lo` and `hi`; positions only (`vnat`). -/
structure Rep (d : Nat) where
  /-- pointer fields of `v` (finitely many are used) -/
  vptr : Nat → Option (Fin d)
  /-- scalar fields of `v` -/
  vnat : Nat → Nat
  /-- one evidence link per relation record -/
  rptr : Fin d → Option (Fin d)
  /-- one evidence bit per relation record -/
  rbit : Fin d → Bool

/-- One step of the record machine. -/
inductive Act (d : Nat) where
  /-- `v`'s first relation -/
  | head
  /-- the relation after a held `eᵢ` -/
  | next (i : Fin d)
  /-- `eᵢ` by its position (`randomEdgeAccess`) -/
  | jump (i : Fin d)
  /-- the change fact of a held `eᵢ`: the one pure probe that reads `x` -/
  | probe (i : Fin d)
  /-- follow pointer field `k` of `v` (`edgeIdentity`) -/
  | vptr (k : Nat)
  /-- read scalar field `k` of `v` -/
  | vnat (k : Nat)
  /-- follow the evidence link of a held `eᵢ` (`edgeIdentity`) -/
  | rptr (i : Fin d)
  /-- read the evidence bit of a held `eᵢ` -/
  | rbit (i : Fin d)
  /-- read the position of a held `eᵢ` (`rankAccess = O(1)`) -/
  | rank (i : Fin d)

inductive Ans (d : Nat) where
  | bit (b : Bool)
  | ptr (p : Option (Fin d))
  | nat (n : Nat)

/-- The successor of position `i`, if any. -/
def succ (i : Fin d) : Option (Fin d) := if h : i.val + 1 < d then some ⟨i.val + 1, h⟩ else none

/-- The first relation, if any. -/
def first : Option (Fin d) := if h : 0 < d then some ⟨0, h⟩ else none

/-- The answer to a probe. Only `probe` reads the configuration. -/
def ans (rep : Rep d) : Act d → Cfg d → Ans d
  | .head, _ => .ptr first
  | .next i, _ => .ptr (succ i)
  | .jump i, _ => .ptr (some i)
  | .probe i, x => .bit (x i)
  | .vptr k, _ => .ptr (rep.vptr k)
  | .vnat k, _ => .nat (rep.vnat k)
  | .rptr i, _ => .ptr (rep.rptr i)
  | .rbit i, _ => .bit (rep.rbit i)
  | .rank i, _ => .nat i.val

/-- `M_R2a(d)` as a probe system: every probe is pure (§9.1). -/
def sys (rep : Rep d) : ProbeSys where
  Cfg := Cfg d
  Act := Act d
  Ans := Ans d
  Obs := Empty
  sem a x := (ans rep a x, x, [])

/-- What a step requires: a held record, and the capability it uses. -/
def pre (c : Caps) (held : List (Fin d)) : Act d → Prop
  | .head => True
  | .next i => i ∈ held
  | .jump _ => c.randomEdgeAccess = true
  | .probe i => i ∈ held
  | .vptr _ => c.edgeIdentity = true
  | .vnat _ => True
  | .rptr i => c.edgeIdentity = true ∧ i ∈ held
  | .rbit i => i ∈ held
  | .rank i => c.rankAccess = .o1 ∧ i ∈ held

/-- The record a step puts in hand. It does not depend on the configuration. -/
def gain (rep : Rep d) : Act d → Option (Fin d)
  | .head => first
  | .next i => succ i
  | .jump i => some i
  | .vptr k => rep.vptr k
  | .rptr i => rep.rptr i
  | _ => none

/-- A strategy is legal on machine `c` when every step it can take has its
record in hand and uses only capabilities of `c`. -/
def Legal (c : Caps) (rep : Rep d) : List (Fin d) → Strat (Act d) (Ans d) V → Prop
  | _, .stop _ => True
  | held, .ask a k => pre c held a ∧ ∀ r, Legal c rep (held ++ (gain rep a).toList) (k r)

/-! ## The reference strategy (D1) -/

/-- D1's ordered walk from position `i`: probe each relation in read order and
stop at the first change. -/
def walkFrom (i : Nat) : Strat (Act d) (Ans d) Bool :=
  if h : i < d then
    .ask (.probe ⟨i, h⟩) fun r =>
      match r with
      | .bit true => .stop true
      | _ => if i + 1 < d then .ask (.next ⟨i, h⟩) fun _ => walkFrom (i + 1) else .stop false
  else .stop false
termination_by d - i

/-- `σ_ref` for computed validation in R2a. -/
def ref : Strat (Act d) (Ans d) Bool := .ask .head fun _ => walkFrom 0

/-- The validation task. Every probe is pure, so `K₀` is untouched and no
evidence transition happens; the history-free part is trivial. -/
def task (rep : Rep d) : (sys rep).Task Bool where
  ref := ref
  K₀ := Unit
  πK₀ _ := ()
  soundLeft _ := True

end QuantEvidence.R2a
