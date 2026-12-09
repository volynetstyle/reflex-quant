import QuantEvidence.Evidence

/-!
# R1 model `M_R1` (L-D9, first part)

Spec: §8. One signal `s : Bool` and one computed `c`. The body of `c` chooses
a mode from hidden state that the kernel never sees:

* `N`: read s; read s; return 0
* `A`: read s; write s ← ¬s; read s; return 0
* `B`: write s ← ¬s; read s; read s; return 0

The body returns 0 in every mode, so histories differ only in the execution
obligation, never in a value.

The reference semantics is stated over the history (P1, P5, D6), never through
an evidence encoding: `owes` reads the trace directly. The evidence maps at the
end of the file are the objects R1 compares. They are not used by the
semantics.

Out of scope here: failure (D2, F1–F4), watchers, more than one source,
topology change. The executable spec does not cover writes inside a
computation, so this fragment fixes its own reference semantics (O12).
-/

namespace QuantEvidence.R1

/-! ## Program -/

inductive Mode | N | A | B
  deriving DecidableEq, Repr

/-- Kernel calls the body may make: a tracked read of `s`, or `s ← ¬s`. -/
inductive Call | read | toggle
  deriving DecidableEq, Repr

/-- The body of `c`, by hidden mode. Answers are the value read or written. -/
def body : Mode → Interaction Call Bool Nat
  | .N => .call .read fun _ => .call .read fun _ => .ret 0
  | .A => .call .read fun _ => .call .toggle fun _ => .call .read fun _ => .ret 0
  | .B => .call .toggle fun _ => .call .read fun _ => .call .read fun _ => .ret 0

/-! ## Events -/

/-- Top-level stimuli: read `c`, or write `s`. -/
inductive Stim
  | demand
  | write (v : Bool)
  deriving DecidableEq, Repr

/-- Events, as the kernel sees them. Mode choices are not events. -/
inductive Ev
  /-- a top-level stimulus; `stim (.write v)` commits `v` to `s` -/
  | stim (a : Stim)
  /-- the body of `c` is entered (observable: the callback count) -/
  | enter
  /-- a tracked read of `s` inside the body, returning `v` -/
  | read (v : Bool)
  /-- a write of `v` to `s` from inside the body -/
  | write (v : Bool)
  /-- the body returned `r`; `c` commits `r` -/
  | exit (r : Nat)
  /-- `r` is returned to the top-level reader (observable) -/
  | value (r : Nat)
  deriving DecidableEq, Repr

/-- Observables (§2.3): body entries and values returned to the top level. -/
inductive Out
  | entered
  | returned (r : Nat)
  deriving DecidableEq, Repr

def out : Ev → Option Out
  | .enter => some .entered
  | .value r => some (.returned r)
  | _ => none

/-! ## Reference semantics, over the history -/

/-- The value an event writes to `s`, if it writes. -/
def writeVal : Ev → Option Bool
  | .stim (.write v) => some v
  | .write v => some v
  | _ => none

/-- Current value of `s` after a trace (initially `false`). -/
def sval (h : List Ev) : Bool :=
  h.foldl (fun v e => (writeVal e).getD v) false

/-- P1: an event appended after `pre` is a committed change of `s` when it
writes a value different (by `Object.is`, here `≠`) from the current one. -/
def isChange (pre : List Ev) (e : Ev) : Bool :=
  match writeVal e with
  | some v => v != sval pre
  | none => false

/-- Some event of `w`, appended after `pre`, is a change of `s`. -/
def anyChange : List Ev → List Ev → Bool
  | _, [] => false
  | pre, e :: w => isChange pre e || anyChange (pre ++ [e]) w

/-- Split at the last `enter`: (everything up to and including it, the rest). -/
def splitLastEnter : List Ev → Option (List Ev × List Ev)
  | [] => none
  | e :: t =>
    match splitLastEnter t with
    | some (p, r) => some (e :: p, r)
    | none => if e = .enter then some ([e], t) else none

/-- Split at the first `read`: (everything up to and including it, the rest). -/
def splitFirstRead : List Ev → Option (List Ev × List Ev)
  | [] => none
  | e :: t =>
    match e with
    | .read _ => some ([e], t)
    | _ => (splitFirstRead t).map fun (p, r) => (e :: p, r)

/-- Reference judgement (P1, P5, D6): the next demand of `c` must execute.

* never executed: owes;
* otherwise, take the last attempt and its first read of `s`. It owes exactly
  when some committed change of `s` happened after that first read, inside the
  attempt or after it. A change before the first read owes nothing (D6); a
  later reread does not discharge a change (P5); a write of an equal value is
  not a change (P1).
* an attempt that never read `s` has no sources and never owes again (T1). -/
def owes (h : List Ev) : Bool :=
  match splitLastEnter h with
  | none => true
  | some (p, r) =>
    match splitFirstRead r with
    | none => false
    | some (q, r') => anyChange (p ++ q) r'

/-- The last committed value of `c` (0 before the first execution). -/
def lastValue (h : List Ev) : Nat :=
  h.foldl (fun v e => match e with | .exit r => r | _ => v) 0

/-- Run the body from trace `pre`, answering reads and writes from the history.
`throw` is outside `M_R1`. -/
def runBody (pre : List Ev) : Interaction Call Bool Nat → Option (List Ev)
  | .ret r => some [.exit r, .value r]
  | .throw => none
  | .call .read k =>
    let v := sval pre
    (runBody (pre ++ [.read v]) (k v)).map (.read v :: ·)
  | .call .toggle k =>
    let v := !sval pre
    (runBody (pre ++ [.write v]) (k v)).map (.write v :: ·)

/-- One stimulus to quiescence. The environment of a stimulus is the mode the
body draws if it runs. -/
def step (h : List Ev) (m : Mode) : Stim → Option (List Ev)
  | .write v => some [.stim (.write v)]
  | .demand =>
    if owes h then
      let pre := h ++ [.stim .demand, .enter]
      (runBody pre (body m)).map ([.stim .demand, .enter] ++ ·)
    else
      some [.stim .demand, .value (lastValue h)]

/-- `M_R1` as a frame. One program; the environment is a mode. -/
def frame : Frame where
  Prog := Unit
  Env := fun _ => Mode
  Stim := Stim
  Ev := Ev
  Out := Out
  out := out
  step := fun _ h m a => step h m a

/-! ## The decision `Q_exec` -/

inductive Verdict | exec | cutoff
  deriving DecidableEq, Repr

def isStim : Ev → Bool
  | .stim _ => true
  | _ => false

/-- Readout: did the response to the last stimulus enter the body? -/
def execReadout (t : List Ev) : Verdict :=
  if (t.reverse.takeWhile (fun e => !isStim e)).contains .enter then .exec else .cutoff

/-! ## The two histories of §8.1 -/

/-- `create s = 0; create c; demand (mode N); write s ← 1`. -/
def pre₀ : List Ev :=
  [.stim .demand, .enter, .read false, .read false, .exit 0, .value 0,
   .stim (.write true)]

/-- `H₁`: `pre₀ · demand` under mode `A`. -/
def H₁ : List Ev :=
  pre₀ ++ [.stim .demand, .enter, .read true, .write false, .read false,
             .exit 0, .value 0]

/-- `H₂`: `pre₀ · demand` under mode `B`. -/
def H₂ : List Ev :=
  pre₀ ++ [.stim .demand, .enter, .write false, .read false, .read false,
             .exit 0, .value 0]

/-! ## Evidence maps compared in §8.2

Statistics over a trace, computed by one fold. Each projection below keeps
some of them. Versions count committed changes of `s` (I1: a version is a
committed change history; a counter is one encoding of it). -/

structure Stats where
  /-- current value of `s` -/
  s : Bool := false
  /-- number of committed changes of `s` so far -/
  ver : Nat := 0
  /-- last committed value of `c` -/
  cval : Nat := 0
  /-- `c` has executed at least once -/
  hasRun : Bool := false
  /-- version at the most recent read of `s` -/
  lastObs : Nat := 0
  /-- version at the first read of the most recent attempt that has read `s` -/
  firstObs : Nat := 0
  /-- the current (or last) attempt has read `s` -/
  readInAttempt : Bool := false
  /-- some write reached `s` while the current (or last) attempt was running -/
  wroteInAttempt : Bool := false
  deriving DecidableEq, Repr

def Stats.push (st : Stats) (e : Ev) : Stats :=
  let st :=
    match writeVal e with
    | some v =>
      if v != st.s then { st with s := v, ver := st.ver + 1 } else st
    | none => st
  match e with
  | .enter => { st with hasRun := true, readInAttempt := false, wroteInAttempt := false }
  | .read _ =>
    { st with
      lastObs := st.ver,
      firstObs := if st.readInAttempt then st.firstObs else st.ver,
      readInAttempt := true }
  | .write _ => { st with wroteInAttempt := true }
  | .exit r => { st with cval := r }
  | _ => st

def stats (h : List Ev) : Stats := h.foldl Stats.push {}

/-- `K₀`: the history-free graph state (§3.2): the value of `s`, the committed
value of `c`, and whether `c` has run (its relation set is `{s}` once it has). -/
def πK₀ (h : List Ev) : Bool × Nat × Bool :=
  let st := stats h; (st.s, st.cval, st.hasRun)

/-- `K₀` + last observed version + current version. -/
def πLast (h : List Ev) : (Bool × Nat × Bool) × Nat × Nat :=
  let st := stats h; (πK₀ h, st.lastObs, st.ver)

/-- `πLast` + "a write reached `c` during its attempt". -/
def πLastBusy (h : List Ev) : ((Bool × Nat × Bool) × Nat × Nat) × Bool :=
  (πLast h, (stats h).wroteInAttempt)

/-- `K₀` + (first observed version of the attempt, or unread) + current
version. With the phase marker (`none` = unread in this attempt). -/
def πFirst (h : List Ev) : (Bool × Nat × Bool) × Option Nat × Nat :=
  let st := stats h
  (πK₀ h, if st.readInAttempt then some st.firstObs else none, st.ver)

/-- The same without the phase marker: the stored first-observation number,
possibly left over from an earlier attempt. -/
def πFirstNoPhase (h : List Ev) : (Bool × Nat × Bool) × Nat × Nat :=
  let st := stats h; (πK₀ h, st.firstObs, st.ver)

/-! ## The three-state evidence of §8.3 -/

/-- Per-relation state inside an attempt. -/
inductive Rel3 | unread | readUnchanged | readChanged
  deriving DecidableEq, Repr

/-- Quiescent: owes or not. Busy: the state of the relation `(s, c)`. -/
inductive Phase
  | quiet (owes : Bool)
  | busy (r : Rel3)
  deriving DecidableEq, Repr

/-- The evidence: the `K₀` value of `s` (needed to judge `Object.is`) and the
phase. -/
structure E3 where
  s : Bool
  phase : Phase
  deriving DecidableEq, Repr

/-- The update table of §8.3. -/
def δ3 (x : E3) (e : Ev) : E3 :=
  match e with
  | .stim (.write v) =>
    match x.phase with
    | .quiet o => { s := v, phase := .quiet (o || v != x.s) }
    | .busy _ => { x with s := v }  -- not reachable: stimuli arrive at quiescence
  | .stim .demand =>
    match x.phase with
    | .quiet true => { x with phase := .busy .unread }
    | _ => x
  | .read _ =>
    match x.phase with
    | .busy .unread => { x with phase := .busy .readUnchanged }
    | _ => x
  | .write v =>
    let changed := v != x.s
    match x.phase with
    | .busy .readUnchanged =>
      { s := v, phase := .busy (if changed then .readChanged else .readUnchanged) }
    | p => { s := v, phase := p }
  | .exit _ =>
    match x.phase with
    | .busy r => { x with phase := .quiet (r == .readChanged) }
    | p => { x with phase := p }
  | .enter | .value _ => x

/-- Never run: owes. -/
def e3Init : E3 := { s := false, phase := .quiet true }

def π3 (h : List Ev) : E3 := h.foldl δ3 e3Init

/-! ## Sanity runs (evaluation, not proof) -/

#eval step pre₀ .A .demand == some (H₁.drop pre₀.length)
#eval step pre₀ .B .demand == some (H₂.drop pre₀.length)
-- `Q_exec(H, demand)` under each mode: exec for H₁, cutoff for H₂, every mode.
#eval [Mode.N, .A, .B].map fun m =>
  (frame.Q () execReadout H₁ [(.demand, m)], frame.Q () execReadout H₂ [(.demand, m)])
#eval (πK₀ H₁ == πK₀ H₂, πLast H₁ == πLast H₂, πLastBusy H₁ == πLastBusy H₂,
       πFirst H₁ == πFirst H₂, π3 H₁ == π3 H₂)
#eval (π3 H₁, π3 H₂)

end QuantEvidence.R1
