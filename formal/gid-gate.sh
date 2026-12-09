#!/bin/sh
# Gate G-identity (spec §13): the generic R2 model treats relation identity
# as opaque. Run from this folder: sh gid-gate.sh
#
# The generic files are parametric in the identity type R. Lean then rules
# out order, arithmetic and Fin.val on identities by itself, provided R
# carries no class but DecidableEq and is never instantiated at Fin. That is
# what this checks. Fin stays allowed for slot indices, bounded words,
# positions (Fin F.len), the calibration R = Fin d (R2a/Calibration.lean and
# the calibration section of Identity.lean) and the concrete counterexamples
# of L-T2.9 (R2b/Temporal.lean: F₂, blind, at R = Fin 2).
set -u
Q=QuantEvidence
GENERIC="$Q/R2a/Model.lean $Q/R2a/LB.lean $Q/R2a/Semantics.lean $Q/R2a/Address.lean
$Q/R2b/Model.lean $Q/R2b/Order.lean $Q/R2b/Temporal.lean $Q/R2b/Continuation.lean
$Q/R2b/SetWalk.lean"
# Identity.lean up to its calibration section.
IDHEAD=$(sed '/^\/-! ## Calibration/,$d' "$Q/Identity.lean")
fail=0
check() { # rule, pattern, exclusion
  hits=$( { grep -nE "$2" $GENERIC; printf '%s\n' "$IDHEAD" | grep -nE "$2" | sed 's/^/Identity.lean(head):/'; } \
    | grep -vE "${3:-^$}")
  if [ -n "$hits" ]; then echo "G-identity gate, $1:"; echo "$hits"; fail=1; fi
}
# 1. R carries no class but DecidableEq.
check "a class on R other than DecidableEq" '\[[A-Za-z]+ R\]' '\[DecidableEq R\]'
# 2. No order or enumeration instance on R.
check "an order instance on R" 'instance[^:]*: *(LT|LE|Ord|Fintype|LinearOrder|Preorder|PartialOrder|Max|Min) R\b'
# 3. The model is never instantiated at Fin (witnesses of L-T2.9 excepted).
check "R instantiated at Fin" '(Frontier|Cfg|Act|Ans|Oracle|Rep|Abs|Tok) \(Fin\b' 'R2b/Temporal\.lean'
# 4. No enumeration of a Fin identity type.
check "finRange" 'finRange'
if [ "$fail" = 0 ]; then echo "G-identity gate: ok"; fi
exit $fail
