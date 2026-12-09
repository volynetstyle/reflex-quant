import QuantEvidence.Probe

/-!
# `M_R2b(d)` (L-D9, R2b part)

Spec §9.4. A computed `v` with committed relations `e₀ … e_{d-1}` in read
order. A relation's source is either settled (its change fact is read by one
pure probe) or pending (its fact is learned only by `pull`, which runs user
code). The pull oracle is supplied by the adversary.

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
  flag), so the list never holds a relation twice. `member k` reads the
  rank of the `k`-th entry; ranks are read-order positions, so rank access is
  `O(1)` per entry (`M_ranked`).

Not modelled yet: disposal of `v` by a callback, the payload of a throw, and
addressing (any relation can be probed or pulled; addressing was R2a's
question). Relations are numbered from 0.
-/

namespace QuantEvidence.R2b

variable {d : Nat} {W : Type}

/-- The answer of a pull with respect to the relation that pulled. -/
inductive Res where
  | unchanged
  | changed
  | threw
  deriving DecidableEq, Repr

/-- Observable tokens. Probe identity and observable identity are kept apart:
`enter i` is what a program may emit when the callback of source `i` runs;
`out n` is any other output. -/
inductive Tok (d : Nat) where
  | enter (i : Fin d)
  | out (n : Nat)
  deriving DecidableEq, Repr

/-- A configuration: pending flags, change facts of settled relations, the
evidence's mark bits and its list of marked relations, and the oracle's hidden
world state. `mark` and `elist` are evidence, not `K₀`. -/
structure Cfg (d : Nat) (W : Type) where
  pending : Fin d → Bool
  x : Fin d → Bool
  mark : Fin d → Bool
  elist : List (Fin d)
  w : W

/-- What running a pending source's callbacks did: the answer, the
configuration after them, the observable trace, and the marks. -/
structure Step (d : Nat) (W : Type) where
  res : Res
  cfg : Cfg d W
  obs : List (Tok d)
  marks : List (Fin d)

/-- The pull oracle: the effect of running the pending source `i`'s
callbacks from a configuration. -/
structure Oracle (d : Nat) (W : Type) where
  run : Fin d → Cfg d W → Step d W

def upd (f : Fin d → Bool) (i : Fin d) (b : Bool) : Fin d → Bool :=
  fun j => if j = i then b else f j

/-- The relations a list of marks appends to the evidence list whose mark bits
are `mk`: each one not yet marked, once. -/
def newOf (mk : Fin d → Bool) : List (Fin d) → List (Fin d)
  | [] => []
  | j :: ms => if mk j then newOf mk ms else j :: newOf (upd mk j true) ms

/-- The configuration after a pull of the pending source `i` answered `r`,
from the oracle's configuration `c`. On `changed` / `unchanged` the fact
records the answer and the oracle's pending flag for `i` stands (settled, or
owed again after a self-invalidating write). On `threw` the source is pending
again and its fact is kept. -/
def settle (i : Fin d) (r : Res) (c : Cfg d W) : Cfg d W :=
  match r with
  | .unchanged => { c with x := upd c.x i false }
  | .changed => { c with x := upd c.x i true }
  | .threw => { c with pending := upd c.pending i true }

/-- The oracle settles every source it runs (no self-invalidation). -/
def Settles (O : Oracle d W) : Prop := ∀ i c, (O.run i c).cfg.pending i = false

/-- No change behind the evidence's back. While source `i` runs, a settled
relation `j ≠ i` keeps its state unless it is marked; and if the run leaves
`i` itself owed (a self-invalidating write, answer not `threw`), `i` is
marked. Pending relations are unproved anyway and may change freely. -/
def Faithful (O : Oracle d W) : Prop :=
  ∀ i c,
    (∀ j, j ≠ i → c.pending j = false →
      ((O.run i c).cfg.pending j = false ∧ (O.run i c).cfg.x j = c.x j) ∨
      j ∈ (O.run i c).marks) ∧
    ((O.run i c).res ≠ .threw → (O.run i c).cfg.pending i = true → i ∈ (O.run i c).marks)

inductive Act (d : Nat) where
  /-- pure: read whether source `i` is pending, or its fact -/
  | probe (i : Fin d)
  /-- pure: read the evidence's mark bit of relation `i` -/
  | readMark (i : Fin d)
  /-- effectful: demand source `i` through the kernel -/
  | pull (i : Fin d)
  /-- pure: read the rank of the `k`-th entry of the evidence list -/
  | member (k : Nat)
  deriving DecidableEq, Repr

inductive State where
  | pending
  | settled (b : Bool)

inductive Ans where
  | st (s : State)
  | res (r : Res)
  | bit (b : Bool)
  | mem (o : Option Nat)

def factRes (b : Bool) : Res := if b then .changed else .unchanged

def sem (O : Oracle d W) : Act d → Cfg d W → Ans × Cfg d W × List (Tok d)
  | .probe i, c => (.st (if c.pending i then .pending else .settled (c.x i)), c, [])
  | .readMark i, c => (.bit (c.mark i), c, [])
  | .member k, c => (.mem ((c.elist[k]?).map Fin.val), c, [])
  | .pull i, c =>
    if c.pending i then
      let o := O.run i c
      (.res o.res,
       { settle i o.res o.cfg with
         mark := fun j => c.mark j || o.marks.contains j
         elist := c.elist ++ newOf c.mark o.marks },
       o.obs)
    else (.res (factRes (c.x i)), c, [])

/-- `M_R2b(d)` under oracle `O` as a probe system. -/
abbrev sys (O : Oracle d W) : ProbeSys where
  Cfg := Cfg d W
  Act := Act d
  Ans := Ans
  Obs := Tok d
  sem := sem O

inductive Verdict where
  | exec
  | cutoff
  | threw
  deriving DecidableEq, Repr

/-! ## The reference strategy (D1) -/

/-- D1's walk from position `i`: read each source's state in read order; pull
a pending one; stop at the first change (execute) or throw (interrupt, D8). -/
def walkFrom (i : Nat) : Strat (Act d) Ans Verdict :=
  if h : i < d then
    .ask (.probe ⟨i, h⟩) fun a =>
      match a with
      | .st .pending =>
        .ask (.pull ⟨i, h⟩) fun r =>
          match r with
          | .res .changed => .stop .exec
          | .res .threw => .stop .threw
          | _ => walkFrom (i + 1)
      | .st (.settled true) => .stop .exec
      | _ => walkFrom (i + 1)
  else .stop .cutoff
termination_by d - i

def ref : Strat (Act d) Ans Verdict := walkFrom 0

/-- The validation task under oracle `O`. `K₀` is the pending flags and the
facts; the oracle's world state is not part of it. -/
def task (O : Oracle d W) : (sys O).Task Verdict where
  ref := ref
  K₀ := (Fin d → Bool) × (Fin d → Bool)
  πK₀ c := (c.pending, c.x)
  soundLeft _ := True

/-! ## The adversary's oracle families -/

/-- The source `i` settled, nothing else changed. -/
def settled (i : Fin d) (c : Cfg d W) : Cfg d W := { c with pending := upd c.pending i false }

/-- Every pending source's callback announces itself with `enter i`, answers
`ans i`, writes nothing, and leaves its source settled. -/
def tokenOracle (ans : Fin d → Res) : Oracle d W :=
  ⟨fun i c => ⟨ans i, settled i c, [.enter i], []⟩⟩

/-- The same answers, no observable output at all. -/
def silentOracle (ans : Fin d → Res) : Oracle d W := ⟨fun i c => ⟨ans i, settled i c, [], []⟩⟩

theorem token_settles (ans : Fin d → Res) : Settles (tokenOracle (W := W) ans) := by
  intro i c; simp [tokenOracle, settled, upd]

theorem token_faithful (ans : Fin d → Res) : Faithful (tokenOracle (W := W) ans) := by
  intro i c
  refine ⟨fun j hj hp => Or.inl ?_, fun _ h => ?_⟩
  · simp [tokenOracle, settled, upd, hj, hp]
  · simp [tokenOracle, settled, upd] at h

end QuantEvidence.R2b
