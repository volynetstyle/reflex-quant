/-!
# Machines (L-D7, capability part)

Spec: §3.1. No single "machine of Quant" is fixed. A machine is the common
record base plus a capability record; every cost theorem takes it as a
parameter.

The record base itself (records with a bounded number of fields, one field
access or pointer step per unit) is realized per semantic model, because the
records are the model's own: see `R2a/Model.lean` for `M_R2a(d)`. This file
holds what is shared: the capabilities and their maintenance cost.

Two rows of the spec table are not fields here, because the contract fixes
them: `pureProbeCost = 1` is the unit of `ProbeSys.cost`, and
`pullEffectful = yes` is the `sem` of `pull` (it may change the configuration
and emit an observable trace).
-/

namespace QuantEvidence

/-- How the position of a relation in its consumer's read order is reached. -/
inductive RankAccess where
  /-- a field of the relation record -/
  | o1
  /-- computable by walking the relation list -/
  | scan
  /-- unavailable -/
  | none
  deriving DecidableEq, Repr

/-- The capability record (§3.1). Capabilities concern how relations are
reached, never what is known about history: every aggregate fact over
histories is a field, and so is evidence. -/
structure Caps where
  /-- a field may hold a pointer to a relation record -/
  edgeIdentity : Bool
  rankAccess : RankAccess
  /-- the i-th relation of a consumer is reachable in one step -/
  randomEdgeAccess : Bool
  /-- an auxiliary structure over relations. A named index brings its own
  probes and its own maintenance term; no named machine has one. -/
  auxIndex : Bool := false
  deriving DecidableEq, Repr

def M_linked : Caps := { edgeIdentity := true, rankAccess := .scan, randomEdgeAccess := false }
def M_ranked : Caps := { edgeIdentity := true, rankAccess := .o1, randomEdgeAccess := false }
def M_dense : Caps := { edgeIdentity := true, rankAccess := .o1, randomEdgeAccess := true }

/-- A machine for a semantic model whose graph updates (relation insert,
unlink, reorder, failure-time pruning) are `U`. `upkeep u` is what the
capabilities cost to maintain under `u`, charged where the update happens and
stated with every claim that uses them. A model without graph updates (R2a)
takes `U = Empty`. -/
structure Machine (U : Type) where
  caps : Caps
  upkeep : U → Nat

end QuantEvidence
