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
def body : Mode → Interaction Call Bool Unit Nat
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
def runBody (pre : List Ev) : Interaction Call Bool Unit Nat → Option (List Ev)
  | .ret r => some [.exit r, .value r]
  | .throw _ => none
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
abbrev frame : Frame where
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

/-- State decision: the next demand of `c` executes its body. This is the
readout for `Q_exec`; it reads the state reached, not how it was reached.

That it matches what an observer sees (the next demand enters the body, under
every mode) is lemma L-T1.0. -/
def execNow (h : List Ev) : Verdict :=
  if owes h then .exec else .cutoff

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

/-! ## Base `K₀` and residual evidence (§3.2, §8.2)

`K₀` is the history-free state the contract names (§3.2): the value of `s`,
the committed value of `c`, whether `c` has run (its relation set is `{s}`
once it has), and the current activation with its reads so far.

Evidence is studied over this base: a residual map only has to separate
histories that `K₀` does not. -/

/-- The base `K₀`. -/
structure K0 where
  s : Bool := false
  cval : Nat := 0
  hasRun : Bool := false
  /-- an activation of `c` is in progress -/
  busy : Bool := false
  /-- the current activation has read `s` (false when no activation) -/
  readNow : Bool := false
  deriving DecidableEq, Repr

/-- `K₀` after one more event. It reads only `K₀`. -/
def k0Step (k : K0) (e : Ev) : K0 :=
  match e with
  | .stim (.write v) => { k with s := v }
  | .write v => { k with s := v }
  | .enter => { k with hasRun := true, busy := true, readNow := false }
  | .read _ => { k with readNow := k.busy }
  | .exit r => { k with cval := r, busy := false, readNow := false }
  | _ => k

/-! ## The one-bit residual of §8.3

Over `K₀`, the residual evidence for `Q_exec` is one bit `b`:

* busy, `s` read: `b` = "a change of `s` after the first read" (read-changed
  against read-unchanged);
* busy, `s` unread: `b` is irrelevant (D6) and kept `false`;
* quiet: `b` = owes, for a `c` that has run; a `c` that never ran owes by
  `K₀.hasRun`.

The three in-attempt states unread / read-unchanged / read-changed are
`(K₀.readNow, b)`; the unread state is base information. -/

/-- Update of the bit. It reads the base before the event: `K₀.s` to judge
`Object.is`, `K₀.busy` and `K₀.readNow` to place the event. -/
def bStep (k : K0) (b : Bool) (e : Ev) : Bool :=
  match e with
  | .enter => false
  | .stim (.write v) | .write v =>
    if v != k.s then (if k.busy then b || k.readNow else true) else b
  | _ => b

/-! ## All evidence in one fold

`Full` carries the base, the bit and the version statistics the other
residual maps read. Versions count committed changes of `s` (I1: a version is
a committed change history; a counter is one encoding of it). -/

structure Full where
  k : K0 := {}
  b : Bool := false
  /-- number of committed changes of `s` so far -/
  ver : Nat := 0
  /-- version at the most recent read of `s` -/
  lastObs : Nat := 0
  /-- version at the first read of the most recent attempt that has read `s` -/
  firstObs : Nat := 0
  /-- the current (or last) attempt has read `s` -/
  readInAttempt : Bool := false
  /-- some write reached `s` while the current (or last) attempt was running -/
  wroteInAttempt : Bool := false
  deriving DecidableEq, Repr

def verStep (k : K0) (ver : Nat) (e : Ev) : Nat :=
  match writeVal e with
  | some v => if v != k.s then ver + 1 else ver
  | none => ver

def lastObsStep (ver lastObs : Nat) : Ev → Nat
  | .read _ => ver
  | _ => lastObs

def firstObsStep (readInAttempt : Bool) (ver firstObs : Nat) : Ev → Nat
  | .read _ => if readInAttempt then firstObs else ver
  | _ => firstObs

def readInAttemptStep (r : Bool) : Ev → Bool
  | .enter => false
  | .read _ => true
  | _ => r

def wroteInAttemptStep (w : Bool) : Ev → Bool
  | .enter => false
  | .write _ => true
  | _ => w

def Full.push (f : Full) (e : Ev) : Full :=
  { k := k0Step f.k e
    b := bStep f.k f.b e
    ver := verStep f.k f.ver e
    lastObs := lastObsStep f.ver f.lastObs e
    firstObs := firstObsStep f.readInAttempt f.ver f.firstObs e
    readInAttempt := readInAttemptStep f.readInAttempt e
    wroteInAttempt := wroteInAttemptStep f.wroteInAttempt e }

def full (h : List Ev) : Full := h.foldl Full.push {}

def πK₀ (h : List Ev) : K0 := (full h).k

/-- The one-bit residual. -/
def ρBit (h : List Ev) : Bool := (full h).b

/-- Residual: last observed version + current version. -/
def ρLast (h : List Ev) : Nat × Nat := ((full h).lastObs, (full h).ver)

/-- Residual: `ρLast` + "a write reached `s` during the attempt". -/
def ρLastBusy (h : List Ev) : (Nat × Nat) × Bool := (ρLast h, (full h).wroteInAttempt)

/-- Residual version evidence: first observed version of the current (or
last) attempt + current version. Its "unread" case is carried by
`K₀.readNow`. -/
def ρVer (h : List Ev) : Nat × Nat := ((full h).firstObs, (full h).ver)

/-- `K₀` without the activation's reads so far. Used only to show what the
first-observation number needs from the base (L-T1.2). -/
def πK₀NoReads (h : List Ev) : Bool × Nat × Bool × Bool :=
  let k := πK₀ h; (k.s, k.cval, k.hasRun, k.busy)

/-! ## Sanity runs (evaluation, not proof) -/

#eval step pre₀ .A .demand == some (H₁.drop pre₀.length)
#eval step pre₀ .B .demand == some (H₂.drop pre₀.length)

-- `Q_exec(H, ε)`: exec for H₁, cutoff for H₂.
#eval (frame.Q () execNow H₁ [], frame.Q () execNow H₂ [])

-- Observational witness: the next demand enters the body after H₁, under every mode,
-- and never after H₂ (number of `enter` events in the response).
#eval [Mode.N, .A, .B].map fun m =>
  ((step H₁ m .demand).map (·.count .enter), (step H₂ m .demand).map (·.count .enter))

-- Merged by the base and by the weaker residuals; separated by ρVer and the bit.
#eval (πK₀ H₁ == πK₀ H₂, ρLast H₁ == ρLast H₂, ρLastBusy H₁ == ρLastBusy H₂,
       ρVer H₁ == ρVer H₂, ρBit H₁ == ρBit H₂)

/-- A first demand that executes and leaves `c` clean. -/
def g₁ : List Ev := [.stim .demand, .enter, .read false, .read false, .exit 0, .value 0]
/-- `g₁` then a demand that cuts off: the same state, reached another way. -/
def g₂ : List Ev := g₁ ++ [.stim .demand, .value 0]

-- `execNow` does not remember how a state was reached.
#eval (step g₁ .N .demand == some (g₂.drop g₁.length), execNow g₁, execNow g₂,
       frame.Q () execNow g₁ [(.write true, .N), (.demand, .A)],
       frame.Q () execNow g₂ [(.write true, .N), (.demand, .A)])

-- Global quotient is not two classes: clean with s = false against clean with s = true
-- under `write false; demand`.
def g₃ : List Ev := g₁ ++ [.stim (.write true), .stim .demand, .enter, .read true,
                            .read true, .exit 0, .value 0]
#eval (execNow g₁, execNow g₃,
       frame.Q () execNow g₁ [(.write false, .N)],
       frame.Q () execNow g₃ [(.write false, .N)])

end QuantEvidence.R1
