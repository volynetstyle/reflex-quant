/-!
# R4-D1: reference provenance model

Spec §10.1. One consumer `c` (a computed or an established watcher, W5) and
sources of a type `S`. The reference is stated over the history, as in R1: every quantity is
read off the event list, never through an encoding. No versions (R1's
dimension, R4-T3), no writes (they do not change provenance; decisions about
a write are stated for a source), no nesting.

Interpretive assumptions R4-A1 to R4-A4 are in §10.1. A `read` is a
successful semantic read: a read of a computed that throws is not a
dependency and not retry evidence (F2; rule 4 of the executable spec), so it
is no event here. A relation enters provenance only through a successful
read.

Nothing here is an evidence encoding. The finite-state evidence that
maintains these quantities is R4-T1's object.
-/

namespace QuantEvidence.R4

variable {S : Type} [DecidableEq S]

/-! ## Events and histories -/

inductive Ev (S : Type) where
  /-- an execution of `c` begins -/
  | start
  /-- `c` reads `s` successfully in the open execution; a read that threw
  is no event (R4-A1) -/
  | read (s : S)
  /-- the open execution returns and commits -/
  | ok
  /-- the open execution throws -/
  | fail
  /-- the pair `(s, c)` is removed by an externally established removal
  (teardown, disposal). Not tentative pruning of an old committed frontier
  during tracking: a branch switch happens only at `ok` (R4-A3) -/
  | unlink (s : S)
  /-- `c` is disposed -/
  | dispose
  deriving DecidableEq, Repr

namespace Ev

def isStart : Ev S → Bool | .start => true | _ => false
def isOk : Ev S → Bool | .ok => true | _ => false
def isEnd : Ev S → Bool | .ok => true | .fail => true | _ => false
def isBoundary : Ev S → Bool | .start => true | .ok => true | .fail => true | _ => false
def isUnlink : Ev S → Bool | .unlink _ => true | _ => false
def isDispose : Ev S → Bool | .dispose => true | _ => false

end Ev

/-- The last event satisfying `p`, with what comes before and after it. -/
def splitLast (p : Ev S → Bool) : List (Ev S) → Option (List (Ev S) × Ev S × List (Ev S))
  | [] => none
  | e :: es =>
    match splitLast p es with
    | some (pre, x, post) => some (e :: pre, x, post)
    | none => if p e then some ([], e, es) else none

/-- One step of "the sources read, in first-read order, minus unlinked pairs":
a repeat read adds nothing (T2). -/
def track (acc : List S) : Ev S → List S
  | .read s => if s ∈ acc then acc else acc ++ [s]
  | .unlink s => acc.filter (fun t => t != s)
  | _ => acc

/-- The sources a segment of history read, in first-read order, minus the
pairs it unlinked. -/
def tracked (seg : List (Ev S)) : List S := seg.foldl track []

/-- The events of the execution that ends a prefix: those after its last
`start`. -/
def attemptOf (pre : List (Ev S)) : List (Ev S) :=
  match splitLast Ev.isStart pre with
  | some (_, _, post) => post
  | none => pre

/-! ## Reference quantities -/

def disposed (h : List (Ev S)) : Bool := h.any Ev.isDispose

/-- An execution is open: the last of `start`, `ok`, `fail` is a `start`. -/
def openAt (h : List (Ev S)) : Bool :=
  match splitLast Ev.isBoundary h with
  | some (_, .start, _) => true
  | _ => false

inductive Phase where
  | idle
  | running
  | disposed
  deriving DecidableEq, Repr

def phase (h : List (Ev S)) : Phase :=
  if disposed h then .disposed else if openAt h then .running else .idle

/-- The reads of the last execution that ended in `ok`, in first-read order,
minus pairs unlinked since (T1, D1). -/
def committed (h : List (Ev S)) : List S :=
  if disposed h then [] else
  match splitLast Ev.isOk h with
  | some (pre, _, post) => tracked (attemptOf pre ++ post.filter Ev.isUnlink)
  | none => []

/-- The reads of the last finished execution if it failed, minus pairs
unlinked since; empty if it ended in `ok` (F3). A history quantity: once an
execution is open again it is consumed (R4-A4), and `rel` does not count it. -/
def lastFailed (h : List (Ev S)) : List S :=
  if disposed h then [] else
  match splitLast Ev.isEnd h with
  | some (pre, .fail, post) => tracked (attemptOf pre ++ post.filter Ev.isUnlink)
  | _ => []

/-- The reads of the open execution so far, in first-read order (P5, T1). -/
def current (h : List (Ev S)) : List S :=
  if disposed h || !openAt h then [] else
  match splitLast Ev.isStart h with
  | some (_, _, post) => tracked post
  | none => []

/-! ## Admissibility -/

/-- Whether event `e` may follow the prefix `pre`. -/
def legal (pre : List (Ev S)) : Ev S → Bool
  | .start => !disposed pre && !openAt pre
  | .read _ => openAt pre
  | .ok => openAt pre
  | .fail => openAt pre
  | .unlink _ => true
  | .dispose => !disposed pre

/-- Admissible histories: every event is legal after the prefix before it. -/
inductive Adm : List (Ev S) → Prop
  | nil : Adm []
  | snoc {h : List (Ev S)} {e : Ev S} : Adm h → legal h e = true → Adm (h ++ [e])

/-! ## Decisions -/

/-- F3 (and T1 after `ok`): an idle `c` is woken by a committed change to
`s`. -/
def wake (h : List (Ev S)) (s : S) : Bool :=
  phase h == .idle && (decide (s ∈ committed h) || decide (s ∈ lastFailed h))

/-- P5, W2: during an execution, a committed change to `s` leaves `c` owing
another execution. -/
def owe (h : List (Ev S)) (s : S) : Bool :=
  phase h == .running && decide (s ∈ current h)

/-- P4, D7, D8: the sources a validation of `c` walks, in order. -/
def valSet (h : List (Ev S)) : List S := committed h

/-- The reference's relation set, by phase: the pairs some decision may still
need. At idle `committed ∪ lastFailed`; while running `committed ∪ current`
(the failed attempt before is consumed at re-entry, R4-A4); none once
disposed. S5 bounds a representation by these sizes. -/
def rel (h : List (Ev S)) (s : S) : Bool :=
  match phase h with
  | .idle => decide (s ∈ committed h) || decide (s ∈ lastFailed h)
  | .running => decide (s ∈ committed h) || decide (s ∈ current h)
  | .disposed => false

/-! ## Sanity runs (not proofs)

`a` is committed; an execution re-reads `a`, reads `b`, and fails. -/

private def h₁ : List (Ev Nat) := [.start, .read 0, .ok, .start, .read 0, .read 1, .fail]

#eval (committed h₁, lastFailed h₁, current h₁, phase h₁)  -- ([0], [0, 1], [], idle)
#eval (wake h₁ 0, wake h₁ 1, wake h₁ 2)                    -- (true, true, false)

/-- A second failure replaces the first one's reads (S5). -/
private def h₂ : List (Ev Nat) := h₁ ++ [.start, .read 2, .fail]

#eval (committed h₂, lastFailed h₂)                        -- ([0], [2])

/-- During an execution: `owe` follows the reads of this execution only. -/
private def h₃ : List (Ev Nat) := h₁ ++ [.start, .read 1]

#eval (current h₃, owe h₃ 0, owe h₃ 1, lastFailed h₃)      -- ([1], false, true, [0, 1])

/-- Re-entry consumes the failed attempt: `1` was read only by it. -/
private def h₅ : List (Ev Nat) := h₁ ++ [.start]

#eval (rel h₅ 0, rel h₅ 1, lastFailed h₅)                  -- (true, false, [0, 1])

/-- Commit replaces the frontier; unlink removes a pair. -/
private def h₄ : List (Ev Nat) := h₃ ++ [.read 0, .ok, .unlink 1]

#eval (committed h₄, lastFailed h₄, valSet h₄)             -- ([0], [], [0])

end QuantEvidence.R4
