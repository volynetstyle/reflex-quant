/-!
# Probe / query-cost layer (L-D7, generic part)

Spec: §3.3–§3.6. A probe system is a set of configurations and the probes a
strategy may make on them. A strategy is an interactive system that sees only
the answers it has received. Cost is the number of probes.

The machine itself (records, capabilities) is in `Machine.lean`. This file
knows nothing about records: a probe is any action with an answer, a successor
configuration and an observable trace.
-/

namespace QuantEvidence

/-- A strategy for a decision task: a well-founded interactive tree. It asks
a probe and continues with the answer, or stops with a decision. A node may
have infinitely many branches (one per answer) and branches may have
different depths; what the inductive type guarantees is that no execution
path descends forever, so every run ends.

This is the interactive transition system of §3.4 with its knowledge `κ` made
implicit: the subtree reached is a function of the answers so far, and of
nothing else. In particular it is never a function of unread fields: the
evidence `B` is part of the configuration and is read only by probes.

The model deliberately considers total well-founded strategies only. -/
inductive Strat (Act Ans V : Type) : Type where
  | stop (v : V)
  | ask (a : Act) (k : Ans → Strat Act Ans V)

namespace Strat

variable {Act Ans V W : Type}

/-- Post-process the decision. The probes are unchanged. -/
def map (f : V → W) : Strat Act Ans V → Strat Act Ans W
  | .stop v => .stop (f v)
  | .ask a k => .ask a fun r => map f (k r)

end Strat

/-- A probe system (§3.3). `sem a c` is the answer to probe `a` on
configuration `c`, the configuration after it, and the observable trace it
emits. A pure probe changes nothing and emits nothing (`Pure`); an effectful
probe (`pull`) may do both. -/
structure ProbeSys where
  Cfg : Type
  Act : Type
  Ans : Type
  Obs : Type
  sem : Act → Cfg → Ans × Cfg × List Obs

/-- One run of a strategy. `acts` is the probe sequence; its length is the
cost under unit weights (§3.6), and a sub-count by probe kind is a filter of
it. -/
structure Run (Act Obs Cfg V : Type) where
  dec : V
  acts : List Act
  obs : List Obs
  fin : Cfg

namespace ProbeSys

variable (M : ProbeSys) {V : Type}

/-- A pure probe (§3.3): no change of configuration, no observable. -/
def Pure (a : M.Act) : Prop := ∀ c, (M.sem a c).2.1 = c ∧ (M.sem a c).2.2 = []

/-- The run of `σ` from configuration `c`. -/
def run : Strat M.Act M.Ans V → M.Cfg → Run M.Act M.Obs M.Cfg V
  | .stop v, c => ⟨v, [], [], c⟩
  | .ask a k, c =>
    let r := M.sem a c
    let R := run (k r.1) r.2.1
    ⟨R.dec, a :: R.acts, r.2.2 ++ R.obs, R.fin⟩

/-- `Cost(σ, c)`: the number of probes, unit weights. Work inside an
effectful probe is charged to the pulled node, not here (§3.3). -/
def cost (σ : Strat M.Act M.Ans V) (c : M.Cfg) : Nat := (M.run σ c).acts.length

/-- A task (§3.5): the contract's reference strategy, the history-free part of
a configuration, and what "the evidence left behind is sound" means. -/
structure Task (V : Type) where
  ref : Strat M.Act M.Ans V
  K₀ : Type
  πK₀ : M.Cfg → K₀
  soundLeft : M.Cfg → Prop

/-- Correctness relative to the reference strategy, on the configurations `γ`
consistent with the evidence (§3.5). -/
def Correct (T : M.Task V) (γ : M.Cfg → Prop) (σ : Strat M.Act M.Ans V) : Prop :=
  ∀ c, γ c →
    (M.run σ c).obs = (M.run T.ref c).obs ∧
    (M.run σ c).dec = (M.run T.ref c).dec ∧
    T.πK₀ (M.run σ c).fin = T.πK₀ (M.run T.ref c).fin ∧
    T.soundLeft (M.run σ c).fin

/-- `WC(σ, F) ≥ n`: some configuration of `F` costs at least `n`. The supremum
itself is not needed; bounds are stated in both directions. -/
def WCAtLeast (σ : Strat M.Act M.Ans V) (F : M.Cfg → Prop) (n : Nat) : Prop :=
  ∃ c, F c ∧ n ≤ M.cost σ c

/-- `WC(σ, F) ≤ n`. -/
def WCAtMost (σ : Strat M.Act M.Ans V) (F : M.Cfg → Prop) (n : Nat) : Prop :=
  ∀ c, F c → M.cost σ c ≤ n

/-- `C_T(a, F) ≥ n`: every correct strategy under evidence `γ` costs at least
`n` in the worst case over `γ ∩ F`. -/
def CAtLeast (T : M.Task V) (γ F : M.Cfg → Prop) (n : Nat) : Prop :=
  ∀ σ, M.Correct T γ σ → M.WCAtLeast σ (fun c => γ c ∧ F c) n

/-- `C_T(a, F) ≤ n`: some correct strategy costs at most `n` on `γ ∩ F`. -/
def CAtMost (T : M.Task V) (γ F : M.Cfg → Prop) (n : Nat) : Prop :=
  ∃ σ, M.Correct T γ σ ∧ M.WCAtMost σ (fun c => γ c ∧ F c) n

end ProbeSys

end QuantEvidence
