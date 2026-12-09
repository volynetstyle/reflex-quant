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
words and bits; their content is the same for every configuration consistent
with one evidence value, because it *is* that evidence. -/

/-- A machine word: a position or a count up to `d`. A scalar field holds one
word, as in the record base of §3.1; it is not an unbounded integer. -/
abbrev Word (d : Nat) := Fin (d + 1)

/-- The evidence fields of `M_R2a(d)`, in bounded slots: `P` pointer fields
and `N` word fields on `v`, one link and one bit on each relation record.
`P` and `N` are fixed by the representation and do not grow with `d` or with
the evidence. Which content is allowed in the slots is stated by a
representation predicate (below), never by this structure. -/
structure Rep (d P N : Nat) where
  vptr : Fin P → Option (Fin d)
  vword : Fin N → Word d
  /-- one evidence link per relation record -/
  rptr : Fin d → Option (Fin d)
  /-- one evidence bit per relation record -/
  rbit : Fin d → Bool

/-- One step of the record machine. -/
inductive Act (d P N : Nat) where
  /-- `v`'s first relation -/
  | head
  /-- the relation after a held `eᵢ` -/
  | next (i : Fin d)
  /-- `eᵢ` by its position (`randomEdgeAccess`) -/
  | jump (i : Fin d)
  /-- the change fact of a held `eᵢ`: the one pure probe that reads `x` -/
  | probe (i : Fin d)
  /-- follow pointer slot `k` of `v` (`edgeIdentity`) -/
  | vptr (k : Fin P)
  /-- read word slot `k` of `v` -/
  | vword (k : Fin N)
  /-- follow the evidence link of a held `eᵢ` (`edgeIdentity`) -/
  | rptr (i : Fin d)
  /-- read the evidence bit of a held `eᵢ` -/
  | rbit (i : Fin d)
  /-- read the position of a held `eᵢ` (`rankAccess = O(1)`) -/
  | rank (i : Fin d)

inductive Ans (d : Nat) where
  | bit (b : Bool)
  | ptr (p : Option (Fin d))
  | word (w : Word d)

variable {P N : Nat}

/-- The successor of position `i`, if any. -/
def succ (i : Fin d) : Option (Fin d) := if h : i.val + 1 < d then some ⟨i.val + 1, h⟩ else none

/-- The first relation, if any. -/
def first : Option (Fin d) := if h : 0 < d then some ⟨0, h⟩ else none

/-- The answer to a probe. Only `probe` reads the configuration. -/
def ans (rep : Rep d P N) : Act d P N → Cfg d → Ans d
  | .head, _ => .ptr first
  | .next i, _ => .ptr (succ i)
  | .jump i, _ => .ptr (some i)
  | .probe i, x => .bit (x i)
  | .vptr k, _ => .ptr (rep.vptr k)
  | .vword k, _ => .word (rep.vword k)
  | .rptr i, _ => .ptr (rep.rptr i)
  | .rbit i, _ => .bit (rep.rbit i)
  | .rank i, _ => .word i.castSucc

/-- `M_R2a(d)` as a probe system: every probe is pure (§9.1). -/
abbrev sys (rep : Rep d P N) : ProbeSys where
  Cfg := Cfg d
  Act := Act d P N
  Ans := Ans d
  Obs := Empty
  sem a x := (ans rep a x, x, [])

/-! ## Legality on a machine -/

/-- What a step requires: a held record, and the capability it uses. -/
def pre (c : Caps) (held : List (Fin d)) : Act d P N → Prop
  | .head => True
  | .next i => i ∈ held
  | .jump _ => c.randomEdgeAccess = true
  | .probe i => i ∈ held
  | .vptr _ => c.edgeIdentity = true
  | .vword _ => True
  | .rptr i => c.edgeIdentity = true ∧ i ∈ held
  | .rbit i => i ∈ held
  | .rank i => c.rankAccess = .o1 ∧ i ∈ held

/-- A pointer answer puts its record in hand. -/
def gainOf : Ans d → List (Fin d)
  | .ptr p => p.toList
  | _ => []

/-- Run-relative legality: along the run from `x`, each step has its record
in hand and uses only capabilities of `c`. Only the answers actually given are
followed; branches for answers that cannot occur are not constrained. -/
def LegalRun (c : Caps) (rep : Rep d P N) (x : Cfg d) :
    List (Fin d) → Strat (Act d P N) (Ans d) V → Prop
  | _, .stop _ => True
  | held, .ask a k =>
    pre c held a ∧ LegalRun c rep x (held ++ gainOf (ans rep a x)) (k (ans rep a x))

/-- A strategy is legal on machine `c` under evidence `γ` when its run from
every configuration of `γ` is legal. -/
def Legal (c : Caps) (rep : Rep d P N) (γ : Cfg d → Prop)
    (σ : Strat (Act d P N) (Ans d) V) : Prop :=
  ∀ x, γ x → LegalRun c rep x [] σ

/-! ## Representation predicates (§9.3)

Each row of the §9.3 table is a predicate on the slots, relative to the
abstraction it represents. A theorem about a representation assumes its
predicate, and the predicate says what the slots may *not* carry. -/

/-- The evidence list starting at an optional link: `ListFrom rep p l` says that
following `rptr` from `p` visits exactly `l` and then ends. -/
inductive ListFrom (rep : Rep d P N) : Option (Fin d) → List (Fin d) → Prop
  | nil : ListFrom rep none []
  | cons {a : Fin d} {l : List (Fin d)} : ListFrom rep (rep.rptr a) l → ListFrom rep (some a) (a :: l)

/-- `Single(w)`: pointer slot `s` of `v` names `w`. -/
def SinglePtr (s : Fin P) (w : Fin d) (rep : Rep d P N) : Prop := rep.vptr s = some w

/-- `Set(S)` as an intrusive list: slot `s` of `v` points to the first member,
and each member's link to the next. Bounded fields per record. A list of `k`
pointer slots in `v` is not this representation: with `k` growing it breaks
bounded fields, and as a separate array it is an auxiliary index with its own
cost. -/
def IntrusiveList (s : Fin P) (S : List (Fin d)) (rep : Rep d P N) : Prop :=
  ∃ l, l.Nodup ∧ (∀ j, j ∈ l ↔ j ∈ S) ∧ ListFrom rep (rep.vptr s) l

/-- `Set(S)` as membership bits only, as a family of representations: the bit
of each relation record is its membership, and nothing else depends on `S`.
This is what forbids a hidden index in `v`'s slots. -/
def BitsOnly (R : List (Fin d) → Rep d P N) : Prop :=
  (∀ S S', (R S).vptr = (R S').vptr ∧ (R S).vword = (R S').vword ∧ (R S).rptr = (R S').rptr) ∧
  ∀ S j, (R S).rbit j = decide (j ∈ S)

/-- `Interval(lo, hi)` by pointers to `lo` and `hi`. -/
def IntervalPtrs (slo shi : Fin P) (lo hi : Fin d) (rep : Rep d P N) : Prop :=
  rep.vptr slo = some lo ∧ rep.vptr shi = some hi

/-- `Interval(lo, hi)` by positions only. -/
def IntervalPos (wlo whi : Fin N) (lo hi : Fin d) (rep : Rep d P N) : Prop :=
  rep.vword wlo = lo.castSucc ∧ rep.vword whi = hi.castSucc

/-- `Prefix(lo)` by a pointer to `lo`. -/
def PrefixPtr (s : Fin P) (lo : Fin d) (rep : Rep d P N) : Prop := rep.vptr s = some lo

/-! ## The reference strategy (D1) -/

/-- D1's ordered walk from position `i`: probe each relation in read order and
stop at the first change. -/
def walkFrom (i : Nat) : Strat (Act d P N) (Ans d) Bool :=
  if h : i < d then
    .ask (.probe ⟨i, h⟩) fun r =>
      match r with
      | .bit true => .stop true
      | _ => if i + 1 < d then .ask (.next ⟨i, h⟩) fun _ => walkFrom (i + 1) else .stop false
  else .stop false
termination_by d - i

/-- `σ_ref` for computed validation in R2a. -/
def ref : Strat (Act d P N) (Ans d) Bool := .ask .head fun _ => walkFrom 0

/-- The validation task. Every probe is pure, so `K₀` is untouched and no
evidence transition happens; the history-free part is trivial. -/
def task (rep : Rep d P N) : (sys rep).Task Bool where
  ref := ref
  K₀ := Unit
  πK₀ _ := ()
  soundLeft _ := True

end QuantEvidence.R2a
