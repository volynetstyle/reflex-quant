import QuantEvidence.Probe
import QuantEvidence.Machine
import QuantEvidence.Identity

/-!
# `M_R2b` (L-D9, R2b part)

Spec §9.4. A computed `v` with committed relations in read order. A
relation's source is either settled (its change fact is read by one pure
probe) or pending (its fact is learned only by `pull`, which runs user
code). The pull oracle is supplied by the adversary.

Relations have opaque identities of a type `R` (`Identity.lean`, gate
G-identity); the read order is a frontier `F`, a parameter of the model.

What this file fixes, and what it leaves to the oracle:

* A pull of a pending source runs the oracle. The oracle returns the answer,
  the configuration after the callbacks, and the observable trace. Callback
  writes (changes of other relations' facts or pending state) and hidden world
  state live in that transition, so D6 has a place to live.
* The pulled relation is judged, for the current pass, by the pull's answer.
  After `changed` or `unchanged` its fact records the answer, and the
  oracle's configuration says whether the source is still owed: normally it is
  settled, but a write its own callbacks made to its dependencies leaves it
  owed to the next demand (P5), exactly like a passed relation (D6).
* After `threw` the source is pending again: a failed computed executes on its
  next demand (F1, D2), so a later pull of it runs user code again. Its fact is
  kept.
* A pull of a settled source runs no user code: it answers its fact, changes
  nothing and emits nothing. This is the contract's cutoff, not an oracle
  choice.
* Reactive effects are explicit. A pull also returns the **marks** its
  callbacks caused: the relations of `v` a write reached. Marks are kept apart
  from `obs` (user-visible) and are the only channel through which evidence
  learns of a change. The evidence field `mark` is the kernel's: the oracle
  cannot set it, `sem` adds the marks to it. `Faithful` says the oracle cannot
  change a settled relation behind the evidence's back.
* The evidence is also enumerable: the kernel keeps the marked relations in a
  list `elist`, in the order they were marked. A mark of an already marked
  relation does not append it again (the mark bit is the list's "linked"
  flag), so the list never holds a relation twice. `member k` answers the
  **identity** of the `k`-th entry, never its position.
* The order is read only by `head`, `next` (`rankAccess = scan`) and `rank`
  (`rankAccess = O(1)`). Legality on a machine (`LegalRun`) rules out `rank`
  on `M_linked`.

Not modelled yet: disposal of `v` by a callback, the payload of a throw, and
addressing (any identity a strategy holds can be probed or pulled;
addressing was R2a's question).

The reference walk (`ref F`) is the contract's definition of D1 over the
frontier. It is the semantics every strategy is compared with, not a
strategy whose cost is claimed, so it is allowed to know the order.
-/

namespace QuantEvidence.R2b

variable {R : Type} [DecidableEq R] {W : Type}

/-- The answer of a pull with respect to the relation that pulled. -/
inductive Res where
  | unchanged
  | changed
  | threw
  deriving DecidableEq, Repr

/-- Observable tokens. Probe identity and observable identity are kept apart:
`enter i` is what a program may emit when the callback of source `i` runs;
`out n` is any other output. -/
inductive Tok (R : Type) where
  | enter (i : R)
  | out (n : Nat)
  deriving DecidableEq, Repr

/-- A configuration: pending flags, change facts of settled relations, the
evidence's mark bits and its list of marked relations, and the oracle's hidden
world state. `mark` and `elist` are evidence, not `K₀`. -/
structure Cfg (R : Type) (W : Type) where
  pending : R → Bool
  x : R → Bool
  mark : R → Bool
  elist : List R
  w : W

/-- What running a pending source's callbacks did: the answer, the
configuration after them, the observable trace, and the marks. -/
structure Step (R : Type) (W : Type) where
  res : Res
  cfg : Cfg R W
  obs : List (Tok R)
  marks : List R

/-- The pull oracle: the effect of running the pending source `i`'s
callbacks from a configuration. -/
structure Oracle (R : Type) (W : Type) where
  run : R → Cfg R W → Step R W

def upd (f : R → Bool) (i : R) (b : Bool) : R → Bool :=
  fun j => if j = i then b else f j

/-- The relations a list of marks appends to the evidence list whose mark bits
are `mk`: each one not yet marked, once. -/
def newOf (mk : R → Bool) : List R → List R
  | [] => []
  | j :: ms => if mk j then newOf mk ms else j :: newOf (upd mk j true) ms

/-- The configuration after a pull of the pending source `i` answered `r`,
from the oracle's configuration `c`. On `changed` / `unchanged` the fact
records the answer and the oracle's pending flag for `i` stands (settled, or
owed again after a self-invalidating write). On `threw` the source is pending
again and its fact is kept. -/
def settle (i : R) (r : Res) (c : Cfg R W) : Cfg R W :=
  match r with
  | .unchanged => { c with x := upd c.x i false }
  | .changed => { c with x := upd c.x i true }
  | .threw => { c with pending := upd c.pending i true }

/-- The oracle settles every source it runs (no self-invalidation). -/
def Settles (O : Oracle R W) : Prop := ∀ i c, (O.run i c).cfg.pending i = false

/-- No change behind the evidence's back. While source `i` runs, a settled
relation `j ≠ i` keeps its state unless it is marked; and if the run leaves
`i` itself owed (a self-invalidating write, answer not `threw`), `i` is
marked. Pending relations are unproved anyway and may change freely. -/
def Faithful (O : Oracle R W) : Prop :=
  ∀ i c,
    (∀ j, j ≠ i → c.pending j = false →
      ((O.run i c).cfg.pending j = false ∧ (O.run i c).cfg.x j = c.x j) ∨
      j ∈ (O.run i c).marks) ∧
    ((O.run i c).res ≠ .threw → (O.run i c).cfg.pending i = true → i ∈ (O.run i c).marks)

inductive Act (R : Type) where
  /-- pure: read whether source `i` is pending, or its fact -/
  | probe (i : R)
  /-- pure: read the evidence's mark bit of relation `i` -/
  | readMark (i : R)
  /-- effectful: demand source `i` through the kernel -/
  | pull (i : R)
  /-- pure: read the identity of the `k`-th entry of the evidence list -/
  | member (k : Nat)
  /-- pure: `v`'s first relation -/
  | head
  /-- pure: the relation after `e` in read order -/
  | next (e : R)
  /-- pure: the position of `e` in read order (`rankAccess = O(1)`) -/
  | rank (e : R)
  deriving DecidableEq, Repr

inductive State where
  | pending
  | settled (b : Bool)

inductive Ans (R : Type) where
  | st (s : State)
  | res (r : Res)
  | bit (b : Bool)
  /-- an entry of the evidence list: an identity -/
  | mem (o : Option R)
  /-- a relation reached through the order -/
  | ptr (o : Option R)
  /-- a position -/
  | pos (o : Option Nat)

def factRes (b : Bool) : Res := if b then .changed else .unchanged

variable (F : Frontier R)

def sem (O : Oracle R W) : Act R → Cfg R W → Ans R × Cfg R W × List (Tok R)
  | .probe i, c => (.st (if c.pending i then .pending else .settled (c.x i)), c, [])
  | .readMark i, c => (.bit (c.mark i), c, [])
  | .member k, c => (.mem c.elist[k]?, c, [])
  | .head, c => (.ptr F.head, c, [])
  | .next e, c => (.ptr (F.next e), c, [])
  | .rank e, c => (.pos (F.rankOf e), c, [])
  | .pull i, c =>
    if c.pending i then
      let o := O.run i c
      (.res o.res,
       { settle i o.res o.cfg with
         mark := fun j => c.mark j || o.marks.contains j
         elist := c.elist ++ newOf c.mark o.marks },
       o.obs)
    else (.res (factRes (c.x i)), c, [])

/-- `M_R2b` over frontier `F` under oracle `O` as a probe system. -/
abbrev sys (O : Oracle R W) : ProbeSys where
  Cfg := Cfg R W
  Act := Act R
  Ans := Ans R
  Obs := Tok R
  sem := sem F O

inductive Verdict where
  | exec
  | cutoff
  | threw
  deriving DecidableEq, Repr

/-! ## Legality on a machine

R2b models no addressing, so the only capability a step can lack is the
rank. -/

def pre (c : Caps) : Act R → Prop
  | .rank _ => c.rankAccess = .o1
  | _ => True

/-- Run-relative legality: every step of the run from `cfg` is allowed by
`c`. -/
def LegalRun {V : Type} (c : Caps) (O : Oracle R W) : Strat (Act R) (Ans R) V → Cfg R W → Prop
  | .stop _, _ => True
  | .ask a k, cfg => pre c a ∧ LegalRun c O (k (sem F O a cfg).1) (sem F O a cfg).2.1

/-! ## The reference strategy (D1) -/

/-- D1's walk over a suffix of the read order: read each source's state in
order; pull a pending one; stop at the first change (execute) or throw
(interrupt, D8). -/
def walkL : List R → Strat (Act R) (Ans R) Verdict
  | [] => .stop .cutoff
  | e :: l =>
    .ask (.probe e) fun a =>
      match a with
      | .st .pending =>
        .ask (.pull e) fun r =>
          match r with
          | .res .changed => .stop .exec
          | .res .threw => .stop .threw
          | _ => walkL l
      | .st (.settled true) => .stop .exec
      | _ => walkL l

/-- `σ_ref`: D1 over the whole frontier. -/
def ref : Strat (Act R) (Ans R) Verdict := walkL F.order

/-- The validation task under oracle `O`. `K₀` is the pending flags and the
facts; the oracle's world state is not part of it. -/
def task (O : Oracle R W) : (sys F O).Task Verdict where
  ref := ref F
  K₀ := (R → Bool) × (R → Bool)
  πK₀ c := (c.pending, c.x)
  soundLeft _ := True

/-! ## The adversary's oracle families -/

/-- The source `i` settled, nothing else changed. -/
def settled (i : R) (c : Cfg R W) : Cfg R W := { c with pending := upd c.pending i false }

/-- Every pending source's callback announces itself with `enter i`, answers
`ans i`, writes nothing, and leaves its source settled. -/
def tokenOracle (ans : R → Res) : Oracle R W :=
  ⟨fun i c => ⟨ans i, settled i c, [.enter i], []⟩⟩

/-- The same answers, no observable output at all. -/
def silentOracle (ans : R → Res) : Oracle R W := ⟨fun i c => ⟨ans i, settled i c, [], []⟩⟩

theorem token_settles (ans : R → Res) : Settles (tokenOracle (W := W) ans) := by
  intro i c; simp [tokenOracle, settled, upd]

theorem token_faithful (ans : R → Res) : Faithful (tokenOracle (W := W) ans) := by
  intro i c
  refine ⟨fun j hj hp => Or.inl ?_, fun _ h => ?_⟩
  · simp [tokenOracle, settled, upd, hj, hp]
  · simp [tokenOracle, settled, upd] at h

end QuantEvidence.R2b
