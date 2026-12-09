/-!
# Semantic frame (L-D1, L-D2)

Spec: `research/EVIDENCE-ALGEBRA.md` §2.1–§2.3, with the Phase 1 corrections
recorded in §2.7: the environment belongs to the continuation, never to the
history.

Nothing in this file is specific to Quant. A frame is the contract's
reference semantics, given abstractly.
-/

namespace QuantEvidence

/-- L-D1. A callback body as a deterministic interaction with the kernel.

It returns a value, throws an error, or issues a kernel call and continues
with the answer. Hidden JavaScript state is not threaded here: a callback is a
function `Hid → Interaction …`, and the hidden value is supplied by the
environment when the callback is entered (see `Frame.Env`). -/
inductive Interaction (Call Ans Err R : Type) : Type where
  | ret (r : R)
  | throw (err : Err)
  | call (c : Call) (k : Ans → Interaction Call Ans Err R)

/-- L-D2. A semantic frame.

* `Prog` is program code: callbacks and their structure. Hidden state is not
  part of it.
* `Env P` is a resolved external context for one stimulus of `P`: the
  hidden-state values callbacks draw while that stimulus is processed, and the
  host's scheduling choices. A continuation may pair its stimuli with any
  sequence of environments. This is a deliberate adversarial model of the
  outside world: it does not require that the sequence could arise from one
  persistent hidden state evolving under the program. Claims about a
  particular persistent state would restrict the admissible continuations
  later (for example by a predicate on history and continuation).
* `step P h e a` is the reference semantics (CONTRACT): from the history `h`,
  under environment `e`, the stimulus `a` and every event up to quiescence.
  `none` means the run leaves the admissible domain (A1–A5). That `step` is a
  function at all is assumption I3 (kernel determinacy given the environment).

A history is a trace of events. The reference semantics reads the whole
history; any evidence a runtime keeps is a function of it. -/
structure Frame where
  Prog : Type
  Env : Prog → Type
  Stim : Type
  Ev : Type
  Out : Type
  /-- The observable part of an event (callback entries and their arguments,
  values and errors returned to callers). Kernel internals map to `none`. -/
  out : Ev → Option Out
  step : (P : Prog) → List Ev → Env P → Stim → Option (List Ev)

namespace Frame

variable (F : Frame) (P : F.Prog)

/-- Observable projection of a trace (`obs`, §2.3). -/
def outs (t : List F.Ev) : List F.Out := t.filterMap F.out

/-- A continuation: stimuli, each with the environment it runs under. -/
abbrev Cont := List (F.Stim × F.Env P)

/-- The extension a continuation produces from history `h`, or `none` when it
leaves the admissible domain. -/
def cont : List F.Ev → F.Cont P → Option (List F.Ev)
  | _, [] => some []
  | h, (a, e) :: c =>
    match F.step P h e a with
    | none => none
    | some w => (cont (h ++ w) c).map (w ++ ·)

/-- Quiescent histories of `P`: reached from creation by whole stimuli. -/
inductive Reach : List F.Ev → Prop
  | nil : Reach []
  | step {h w : List F.Ev} {a : F.Stim} {e : F.Env P} :
      Reach h → F.step P h e a = some w → Reach (h ++ w)

/-- Partial histories: prefixes of quiescent ones. A runtime's evidence is
updated on every event of these (§2.8). -/
def IsPartial (h : List F.Ev) : Prop := ∃ t, F.Reach P t ∧ h <+: t

/-- `Allowed(P, H, u)` (§2.3): every observable outcome of the stimuli `u`
from `h`, over all environments.

This ranges over hidden-state draws as well as host policy, so it is the
outcome set of the whole system, not of the kernel's freedom alone. The
relational notions in `Evidence.lean` are stated over an abstract outcome
family and do not depend on this choice. -/
def Allowed (h : List F.Ev) (u : List F.Stim) (o : List F.Out) : Prop :=
  ∃ es : List (F.Env P), es.length = u.length ∧
    ∃ w, F.cont P h (u.zip es) = some w ∧ o = F.outs w

end Frame

end QuantEvidence
