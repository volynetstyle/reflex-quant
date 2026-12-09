import QuantEvidence.Abstract
import QuantEvidence.Probe
import QuantEvidence.Machine
import QuantEvidence.Identity

/-!
# `M_R2a` (L-D9, R2a part)

Spec: §9.1–§9.2. A computed `v` with committed relations in read order, every
source already settled. The only unknown is, per relation, whether its source
committed a change since the relation's observation (P1).

Relations have opaque identities of a type `R` (`Identity.lean`, gate
G-identity). The read order is a `Frontier R`, a parameter of the model like
the records themselves. A position is reached only through the machine's
steps (`head`, `next`, `jump`, `rank`), under its capabilities. A
configuration gives a change fact to every identity, and only the frontier's
relations count: every concretization constrains members only.

The strategies built here (`walk`, `ref`, and those of `Address.lean`) are
defined without the frontier. Their theorems hold for every frontier, so they
learn the order only through the machine. Lower bounds quantify over every
strategy, including those built from the frontier, which only makes them
stronger. The calibration against the positional model (`R = Fin d`) is in
`Calibration.lean`.
-/

namespace QuantEvidence.R2a

variable {R : Type} [DecidableEq R] {V : Type}

/-- A configuration: `x e` is the change fact of relation `e`. -/
abbrev Cfg (R : Type) := R → Bool

variable (F : Frontier R)

/-- `Q_∃`: some relation's source changed (exec), or none did (cutoff). -/
def Qex (x : Cfg R) : Prop := ∃ e ∈ F.order, x e = true

/-- `Q_first`: the first changed relation in read order, if any. -/
def Qfirst (x : Cfg R) : Option R := F.order.find? (x ·)

/-! ## Abstractions (§9.2) -/

/-- The cause-evidence abstractions of §9.2. Their parameters are identities;
`Interval` and `Prefix` mean something only relative to a read order. -/
inductive Abs (R : Type) where
  | top
  | clean
  | single (w : R)
  /-- exact or conservative: `S` contains every relation a change could have
  reached -/
  | set (S : List R)
  /-- the relations from `lo` to `hi` in the read order -/
  | interval (lo hi : R)
  /-- the continuation `Prefix(lo)`: relations from `lo` to the end -/
  | prefixFrom (lo : R)

/-- The unproved region `U` of each abstraction, relative to the frontier. -/
def Abs.region : Abs R → R → Prop
  | .top, _ => True
  | .clean, _ => False
  | .single w, j => j = w
  | .set S, j => j ∈ S
  | .interval lo hi, j => F.le lo j ∧ F.le j hi
  | .prefixFrom lo, j => F.le lo j

/-- `γ_U = { x | xⱼ = 0 for every relation j ∉ U }`. -/
def dom : AbsDom (Cfg R) (Abs R) := ⟨fun a x => ∀ j ∈ F.order, x j = true → a.region F j⟩

/-! ## Records of `M_R2a` and their probes

The node `v` is held at the start. The relation records form one intrusive
list in read order. Evidence fields (`Rep`) hold pointers, words and bits;
their content is the same for every configuration consistent with one
evidence value, because it *is* that evidence. -/

/-- A machine word: a position or a count up to `d`. A scalar field holds one
word, as in the record base of §3.1; it is not an unbounded integer. -/
abbrev Word (d : Nat) := Fin (d + 1)

/-- The evidence fields, in bounded slots: `P` pointer fields and `N` word
fields on `v`, one link and one bit on each relation record. `P` and `N` are
fixed by the representation and do not grow with the frontier or with the
evidence. Which content is allowed in the slots is stated by a representation
predicate (below), never by this structure. -/
structure Rep (R : Type) (d P N : Nat) where
  vptr : Fin P → Option R
  vword : Fin N → Word d
  /-- one evidence link per relation record -/
  rptr : R → Option R
  /-- one evidence bit per relation record -/
  rbit : R → Bool

/-- One step of the record machine. -/
inductive Act (R : Type) (P N : Nat) where
  /-- `v`'s first relation -/
  | head
  /-- the relation after a held `e` -/
  | next (e : R)
  /-- the relation at position `i` (`randomEdgeAccess`) -/
  | jump (i : Nat)
  /-- the change fact of a held `e`: the one pure probe that reads `x` -/
  | probe (e : R)
  /-- follow pointer slot `k` of `v` (`edgeIdentity`) -/
  | vptr (k : Fin P)
  /-- read word slot `k` of `v` -/
  | vword (k : Fin N)
  /-- follow the evidence link of a held `e` (`edgeIdentity`) -/
  | rptr (e : R)
  /-- read the evidence bit of a held `e` -/
  | rbit (e : R)
  /-- read the position of a held `e` (`rankAccess = O(1)`) -/
  | rank (e : R)

inductive Ans (R : Type) (d : Nat) where
  | bit (b : Bool)
  | ptr (p : Option R)
  | word (w : Word d)
  /-- a position, the answer of `rank` -/
  | pos (r : Option Nat)

variable {d P N : Nat}

/-- The answer to a probe. Only `probe` reads the configuration; only `head`,
`next`, `jump` and `rank` read the order. -/
def ans (rep : Rep R d P N) : Act R P N → Cfg R → Ans R d
  | .head, _ => .ptr F.head
  | .next e, _ => .ptr (F.next e)
  | .jump i, _ => .ptr F.order[i]?
  | .probe e, x => .bit (x e)
  | .vptr k, _ => .ptr (rep.vptr k)
  | .vword k, _ => .word (rep.vword k)
  | .rptr e, _ => .ptr (rep.rptr e)
  | .rbit e, _ => .bit (rep.rbit e)
  | .rank e, _ => .pos (F.rankOf e)

/-- `M_R2a` as a probe system: every probe is pure (§9.1). -/
abbrev sys (rep : Rep R d P N) : ProbeSys where
  Cfg := Cfg R
  Act := Act R P N
  Ans := Ans R d
  Obs := Empty
  sem a x := (ans F rep a x, x, [])

/-! ## Legality on a machine -/

/-- What a step requires: a held record, and the capability it uses. -/
def pre (c : Caps) (held : List R) : Act R P N → Prop
  | .head => True
  | .next e => e ∈ held
  | .jump _ => c.randomEdgeAccess = true
  | .probe e => e ∈ held
  | .vptr _ => c.edgeIdentity = true
  | .vword _ => True
  | .rptr e => c.edgeIdentity = true ∧ e ∈ held
  | .rbit e => e ∈ held
  | .rank e => c.rankAccess = .o1 ∧ e ∈ held

/-- A pointer answer puts its record in hand. -/
def gainOf : Ans R d → List R
  | .ptr p => p.toList
  | _ => []

/-- Run-relative legality: along the run from `x`, each step has its record
in hand and uses only capabilities of `c`. Only the answers actually given are
followed; branches for answers that cannot occur are not constrained. -/
def LegalRun (c : Caps) (rep : Rep R d P N) (x : Cfg R) :
    List R → Strat (Act R P N) (Ans R d) V → Prop
  | _, .stop _ => True
  | held, .ask a k =>
    pre c held a ∧ LegalRun c rep x (held ++ gainOf (ans F rep a x)) (k (ans F rep a x))

/-- A strategy is legal on machine `c` under evidence `γ` when its run from
every configuration of `γ` is legal. -/
def Legal (c : Caps) (rep : Rep R d P N) (γ : Cfg R → Prop)
    (σ : Strat (Act R P N) (Ans R d) V) : Prop :=
  ∀ x, γ x → LegalRun F c rep x [] σ

/-! ## Representation predicates (§9.3)

Each row of the §9.3 table is a predicate on the slots, relative to the
abstraction it represents. A theorem about a representation assumes its
predicate, and the predicate says what the slots may *not* carry. -/

/-- The evidence list starting at an optional link: `ListFrom rep p l` says that
following `rptr` from `p` visits exactly `l` and then ends. -/
inductive ListFrom (rep : Rep R d P N) : Option R → List R → Prop
  | nil : ListFrom rep none []
  | cons {a : R} {l : List R} : ListFrom rep (rep.rptr a) l → ListFrom rep (some a) (a :: l)

/-- `Single(w)`: pointer slot `s` of `v` names `w`. -/
def SinglePtr (s : Fin P) (w : R) (rep : Rep R d P N) : Prop := rep.vptr s = some w

/-- `Set(S)` as an intrusive list: slot `s` of `v` points to the first member,
and each member's link to the next. Bounded fields per record. A list of `k`
pointer slots in `v` is not this representation: with `k` growing it breaks
bounded fields, and as a separate array it is an auxiliary index with its own
cost. -/
def IntrusiveList (s : Fin P) (S : List R) (rep : Rep R d P N) : Prop :=
  ∃ l, l.Nodup ∧ (∀ j, j ∈ l ↔ j ∈ S) ∧ ListFrom rep (rep.vptr s) l

/-- `Set(S)` as membership bits only, as a family of representations: the bit
of each relation record is its membership, and nothing else depends on `S`.
This is what forbids a hidden index in `v`'s slots. -/
def BitsOnly (Rp : List R → Rep R d P N) : Prop :=
  (∀ S S', (Rp S).vptr = (Rp S').vptr ∧ (Rp S).vword = (Rp S').vword ∧
    (Rp S).rptr = (Rp S').rptr) ∧
  ∀ S j, (Rp S).rbit j = decide (j ∈ S)

/-- `Interval(lo, hi)` by pointers to `lo` and `hi`. -/
def IntervalPtrs (slo shi : Fin P) (lo hi : R) (rep : Rep R d P N) : Prop :=
  rep.vptr slo = some lo ∧ rep.vptr shi = some hi

/-- `Interval(lo, hi)` by positions only. The words are positions in `F`. -/
def IntervalPos (wlo whi : Fin N) (lo hi : R) (rep : Rep R d P N) : Prop :=
  F.rankOf lo = some (rep.vword wlo).val ∧ F.rankOf hi = some (rep.vword whi).val

/-- `Prefix(lo)` by a pointer to `lo`. -/
def PrefixPtr (s : Fin P) (lo : R) (rep : Rep R d P N) : Prop := rep.vptr s = some lo

/-! ## The reference strategy (D1)

D1's ordered walk: from the head, probe each relation and stop at the first
change; otherwise step to the next relation. It knows no position: it reaches
each relation through `head` or `next`, and learns that the list ended from
`next`'s answer. `n` is fuel; any `n ≥ F.len` suffices (`ref_dec`). -/

/-- The walk from the relation a pointer answer gave. -/
def walk : Nat → Ans R d → Strat (Act R P N) (Ans R d) Bool
  | 0, _ => .stop false
  | n + 1, .ptr (some e) =>
    .ask (.probe e) fun r =>
      match r with
      | .bit true => .stop true
      | _ => .ask (.next e) (walk n)
  | _ + 1, _ => .stop false

/-- `σ_ref` for computed validation in R2a, with fuel `n`. -/
def ref (n : Nat) : Strat (Act R P N) (Ans R d) Bool := .ask .head (walk n)

/-- The validation task. Every probe is pure, so `K₀` is untouched and no
evidence transition happens; the history-free part is trivial. The
reference's fuel is the number of relations, a count, not an order. -/
def task (rep : Rep R d P N) : (sys F rep).Task Bool where
  ref := ref F.len
  K₀ := Unit
  πK₀ _ := ()
  soundLeft _ := True

end QuantEvidence.R2a
