# Evidence algebra: Phase 0 specification

Status: **Phase 0, accepted 2026-12-09.** No runtime, test, contract or
Lean change accompanies this document. It defines the objects that a later
Lean model will formalize, and it lists the theorems that model must carry.
The first Lean stage is limited to the definitions and the R1 calibration
(§13).

## 0. Object of study and what is frozen

**Frozen inputs** (blob hashes of the working tree on 2026-12-09, equal to
`HEAD` 48185b0):

| file | last commit | blob |
|---|---|---|
| `CONTRACT.md` | fa49b27 | 468e8991bbd240c99b8d3338e975a94a235064b2 |
| `ARCHITECTURE.md` | 6e0d457 | fe14e3d9476b5d3369bc3a5cb5fc564083a6acb2 |
| `AGENTS.md` | a4a5571 | fd4b53747ba854e733dbab9daf601e918aca2ba0 |

**Sources of truth.**

- `CONTRACT.md` is the only source of semantic obligations and structural
  bounds.
- `AGENTS.md` gives the research frame: a mechanism enters only on a
  contract violation or a provable structural or asymptotic problem.
- `ARCHITECTURE.md` gives the admission rule, the cost discipline and the
  chain *semantic necessity → runtime evidence → asymptotic separation →
  empirical viability*.

**Not sources.** The current `src/` is one known encoding of evidence. Field
and flag names (`Node.ver`, `Edge.ver`, `witness`, `UNCERTIFIED`, …) appear
below only in columns marked *current encoding*, for orientation. No
obligation is derived from them. Other runtimes are counterexample
generators only.

**Earlier results.** This specification does not redefine previously
recorded proof results about the kernel. Where it reuses one as an
instance, it says so and does not restate the proof.

**Names.** In this document **C1** always means CONTRACT's precondition
("no demand on an evaluation in progress"). R1–R4 are this document's
research items. They are not CONTRACT items.

**The object.** For a fixed contract, this document studies two things.

- **Semantic layer.** Which information about the past every correct
  runtime must keep.
- **Probe layer.** What it costs to decide the contract's questions from a
  given piece of evidence, when the state is not free to inspect.

The abstract-interpretation layer connects the two: evidence is an abstract
value, and a shortcut is allowed when the decision is constant on that
value's concretization.

---

## 1. Interpretive assumptions

These are readings of the frozen text. Every later result depends on them,
and each is open to review (§12).

- **I1 (version as history).** P1 says "change is a version fact. Decided by
  `Object.is` at commit". This document reads *version* as the committed
  change history of a source, not as a numeric counter. Numeric counters are
  one encoding of it.
- **I2 (D6 extensionally).** D6 says a relation "keeps the version of its
  source's first successful observation". This document reads it
  extensionally: the relation's evidence must answer every later question
  exactly as that version would. If the literal reading is intended, any
  other encoding needs a contract wording change through CONTRACT's own
  adoption procedure. This document proposes no such change.
- **I3 (kernel determinacy).** Inside the admissible domain (§2.2), once the
  host's scheduling choices are fixed, the contract fixes every kernel
  choice (D1, D2, D6–D8 resolve the cases the invariants leave open). The
  only freedom left is host policy and the conventions ARCHITECTURE names,
  such as sibling order. **Assumption, to be audited item by item.**

---

## 2. Semantic evidence layer

### 2.1 Programs

A **program** `P = (Init, Cb)` consists of:

- `Init`, the top-level driver: a finite sequence of top-level API calls,
  issued from outside any callback;
- `Cb`, a finite family of callbacks: computed bodies, watcher bodies,
  cleanups, batch bodies, `update` functions, `untracked` bodies.

A callback is a **deterministic interaction** with the kernel. Given the
hidden state `σ ∈ Σ` and the answers to its kernel calls so far, it does one
of three things:

- issues its next kernel call: read, write, peek, dispose, batch, effect
  creation, untracked;
- returns a value;
- throws.

It may also update `σ`.

`Σ` models hidden JavaScript state. The kernel cannot see it, and CONTRACT
(Failure) says it supplies no evidence. Nondeterminism in real JavaScript is
modelled by the choice of the initial `σ`.

### 2.2 Histories, continuations, admissible domain

**Events.** The event alphabet `Ev` has two kinds of event.

- **Top-level stimuli** `Stim ⊂ Ev`: create a node, read or peek a node,
  write a signal, dispose, batch open and close, `effect()` call. Each is
  issued by the driver.
- **Internal events**: callback entry and exit (with value or error), and
  kernel calls made inside callbacks.

Kernel decisions are not events. Their consequences are: which callbacks
enter, with what arguments, and what values and errors return.

**Runs.** `Runs(P, pol)` is the set of complete event sequences that P can
produce under host scheduling policy `pol` and that satisfy every CONTRACT
invariant. CONTRACT defines this set. `test/support/contract-spec.ts` and the
API tests are partial oracles for it.

**History.** A finite prefix of a run. A history is **quiescent** when no
callback is active at its end.

**Continuation.** A finite sequence `u ∈ Stim*` of top-level stimuli. The
responses to `u` (callbacks, values, errors) are not part of `u`.

**Policies.** `Pol` is the set of host scheduling strategies the contract
allows: when to deliver, and in which order among siblings. A policy may
depend on the history. A continuation is evaluated under any policy that is
consistent with the choices already in H.

**Admissible domain `Adm`.** A triple `(P, H, u)` is admissible when, for
every `pol ∈ Pol` consistent with H, every run extending H by `u` satisfies
all of the following:

- **A1.** C1 holds. A program that breaks C1 is excluded: production gives
  it no defined result.
- **A2.** Execution is synchronous and single-threaded.
- **A3.** No native stack exhaustion occurs, which is CONTRACT's failure
  boundary.
- **A4.** The host satisfies ARCHITECTURE's non-reentrant wake
  precondition.
- **A5.** Only the public API is used.

### 2.3 Observables and `Allowed`

`obs(ρ)` projects a run onto what user code and the driver can observe:

- callback entries, with their arguments (for example a computed's `prev`);
- the values and errors returned to callers;
- errors that reach top level;
- top-level return values.

Kernel internals, timing and memory are not observable.

```text
Allowed(P, H, u) = { obs(ρ after H) | pol ∈ Pol consistent with H,
                                      ρ ∈ Runs(P, pol) extends H by u }
```

By I3, the elements of `Allowed` differ only through host policy and
conventions.

### 2.4 Kernel decisions

A **kernel decision** is a partial deterministic function

```text
Q : (P, H, u) ⇀ V
```

It is defined only where `(P, H, u) ∈ Adm` **and** its value is the same
under every admissible policy. Host policy is therefore excluded by
construction (§2.6). Examples:

| decision | value |
|---|---|
| `Q_exec(c)` | in the state reached after `u`: will the next demand of `c` execute its body (`exec`) or return its committed value (`cutoff`)? |
| `Q_pulls(c)` | the sequence of source pulls that the next validation of `c` performs, and its outcome |
| `Q_rel(s, c)` | at a tracked read of `s` in the current attempt of `c`: the live relation for the pair, or `none` (T2) |
| `Q_wake(w)` | the set of sources whose committed change makes watcher `w` eligible for delivery |

Graph-integrity obligations (T2, S4) are decisions over the kernel's graph
update, not over observables. Their correctness is the invariant itself.

**Decisions are about state, not about the path.** A decision reads the
state a history has reached. It must not report how that state was reached,
for example "the response to the last stimulus entered the body". Such a
readout separates histories that reached the same state, and evidence would
then be charged for remembering the path. That a state decision is
observable (for example, that `Q_exec = exec` means the next demand enters
the body) is a separate lemma per decision (Phase 1a correction,
2026-12-09).

### 2.5 Evidence as projection

An **evidence map** is any function `π : Hist → A_π`. It merges two
histories when

```text
H₁ ≡_π H₂  ⟺  π(H₁) = π(H₂)
```

Classes are `[H]_π`. The document compares evidence maps, never fields.

**Base-relative evidence.** Evidence is measured over a base
`β : Hist → B`, the history-free state `K₀` of §3.2: current values,
committed values, relations, live activations and their reads so far. `K₀`
is ordinary state, not memory about the past. A **residual** map `ρ` is
sufficient over `β` when the pair `(β, ρ)` is sufficient. `ρ₁` refines `ρ₂`
over `β` on a domain `D` when, among histories of `D` with equal `β`, equal
`ρ₁` forces equal `ρ₂`. Minimality claims are about residuals: a minimal
automaton that re-stores the current value of a signal is not the
object.

### 2.6 Sufficiency

**Deterministic, one step.** `π` is sufficient for `Q` on a set `D` when

```text
∀ H₁, H₂ ∈ D. π(H₁) = π(H₂) ⇒ Q(P,H₁,ε) = Q(P,H₂,ε)
```

**Deterministic, along continuations (Q-sufficiency).** For all histories of
the same `P`:

```text
H₁ ≡_π H₂  ⇒  ∀ u. ( adm(H₁,u) ⇔ adm(H₂,u) )
                 ∧ ( adm ⇒ Q(P,H₁,u) = Q(P,H₂,u) )
```

**Scheduler-uniform (the kernel notion).** The kernel does not choose the
policy, so its evidence must suffice for every policy. Let `Q_pol` be the
deterministic decision under a fixed policy. The kernel notion is
Q-sufficiency for the combined decision `(pol, u) ↦ Q_pol(P, H, u)`. A
continuation is then a pair `(pol, u)`.

**Relational (the whole-system notion).** A class `C` is sufficient when

```text
∀ u.  ⋂ { Allowed(P, H, u) | H ∈ C }  ≠  ∅
```

and `π` is relationally sufficient when every one of its classes is.

- If two histories of a class have **disjoint** `Allowed` sets for some `u`,
  the class is insufficient. That is a sufficient counterexample.
- It is **not** a complete criterion. Three histories with `Allowed` sets
  `{a,b}`, `{b,c}`, `{a,c}` intersect pairwise, but not all three together
  (§2.7).

**Sequential consistency (open).** The relational condition picks a common
outcome for each `u` on its own. A runtime must pick prefix-consistently: its
response to `u·u′` must extend its response to `u`. Define **strategic
sufficiency** as the existence of a response policy
`R : A_π × Stim* → traces` that is prefix-consistent, with
`R(π(H), u) ∈ Allowed(P, H, u)` for every H. Strategic sufficiency implies
per-`u` sufficiency. The converse is expected to fail, and a counterexample
is to be constructed (§12, O3).

### 2.7 Observational equivalence and the coarsest congruence

For a deterministic `Q`, define

```text
H₁ ≈_Q H₂  ⟺  ∀ u. ( adm(H₁,u) ⇔ adm(H₂,u) ) ∧ ( adm ⇒ Q(P,H₁,u) = Q(P,H₂,u) )
```

**Proposition N1 (deterministic: exists and is unique).**

1. `≈_Q` is an equivalence.
2. It is a right congruence for stimuli: if `H₁ ≈_Q H₂` and `a ∈ Stim`,
   then `H₁′ ≈_Q H₂′` for any completions `H₁′` of `H₁·a` and `H₂′` of
   `H₂·a`.
3. It refines `ker Q(·, ε)` and admissibility.
4. Every equivalence with properties 2 and 3 is contained in `≈_Q`.

So `≈_Q` is the unique coarsest such equivalence, and any Q-sufficient
evidence refines it.

*Proof sketch.*

- (1) holds by definition.
- (2) Q is policy-independent where it is defined, so `Q(P,H′,u)` equals
  `Q(P,H,a·u)` for every completion `H′`. The equivalence then follows.
- (3) Take `u = ε`.
- (4) Induct on `|u|`. A right congruence that refines `ker Q(·,ε)` keeps
  agreeing after each stimulus.

**Corollary N1′ (kernel).** The scheduler-uniform notion is deterministic
over `(pol, u)`. Its unique coarsest congruence is `⋂_pol ≈_{Q_pol}`. This
is the notion used for kernel evidence in the rest of this document.

**Phase 1 correction (2026-12-09).** As stated above, step (2) of N1 is
false whenever a stimulus has more than one completion.

*Counterexample.* Take `H₁ = H₂ = H`. A callback that runs during `a` draws
from hidden state, so `H·a` has two completions `H′` and `H″` that differ
in what the callback returned. Nothing forces `H′ ≈_Q H″`. The same
happens with two host policies.

The proof sketch fails at "`Q(P,H′,u)` equals `Q(P,H,a·u)`": the right-hand
side may be undefined while the left-hand side is defined.

*Correction.* The environment moves from the history into the continuation.

- A continuation is a sequence of pairs `(a, e)`: a stimulus and the
  environment it runs under (hidden-state draws and host policy for that
  stimulus), drawn fresh for each stimulus.
- With `e` fixed, the completion is unique (I3), so `Q(P, H, c)` is a total
  function into `V ∪ {inadmissible}`.
- `≈_Q` quantifies over all such `c`. Right congruence is stated for the same
  `(a, e)` on both sides.

N1 is then Myhill–Nerode over the alphabet `Stim × Env`, and N1′ is no
longer a separate corollary: policy is part of `e`.

`Env` is a resolved external context for one stimulus, and the frame
permits arbitrary sequences of environments. This is a deliberate
adversarial model of the outside world. It does not ensure that a sequence
`e₁, e₂, e₃` could arise from one persistent hidden state evolving under the
program. Claims about a particular persistent state would restrict the
admissible continuations later, for example by a predicate on history and
continuation. The Lean frame (`formal/QuantEvidence/Frame.lean`) uses this
form.

**The inadmissible sink.** `none` totalizes the decision. It gives the meta
theorem a unique coarsest congruence (Lean: `CompletedNerodeEq`). It is not
an observable of Quant, and it creates no obligation. **Rule:** two
histories that differ only in whether some future program leaves the
admissible domain (C1, A1–A5) are no evidence of semantic necessity. A
witness of necessity must have both decisions defined and different (Lean:
`Distinguishes`). Where admissibility is decided by `K₀` (for C1, the
activation stack), residual evidence never pays for it.

**Proposition N2 (relational: no canonical coarsest).** For relational
sufficiency, the sufficient partitions have no unique coarsest element in
general.

*Counterexample.* Take three histories, one continuation, and `Allowed`
sets `{a,b}`, `{b,c}`, `{a,c}`.

- Each of `{H₁,H₂ | H₃}`, `{H₂,H₃ | H₁}` and `{H₁,H₃ | H₂}` is sufficient
  and maximal.
- Merging all three is insufficient.

So Myhill–Nerode is **not** transferred to relational `Allowed`. Whether
Quant's actual contract contains such a triple is open (O2). Kernel
evidence does not need it, by N1′.

### 2.8 Online maintenance

A runtime sees internal events, not just stimuli at quiescent points.
Evidence `π` is **maintainable** over an alphabet `Ev′` when some `δ`
satisfies

```text
π(H·e) = δ(π(H), e)    for every admissible H·e, e ∈ Ev′
```

Maintainability implies that `≡_π` is a right congruence over `Ev′`. The
converse needs `δ` to be built on the reachable evidence values and chosen
freely on the others; it is not claimed until Lean fixes its premises. Here
`e` is the event as the kernel sees it: never `σ`.

- The coarsest *Q-sufficient* evidence (N1) is a congruence only for
  whole stimuli, at quiescent points.
- Evidence a runtime can maintain must be a congruence over internal events
  too. It may therefore have to be strictly finer inside activations. R1
  (§8) shows such a case.
- The cost of `δ` belongs to the probe layer.

---

## 3. Probe / query-cost layer

### 3.1 Machine models (a parameter of every cost theorem)

ARCHITECTURE's admission rule requires an asymptotic claim to declare "the
input size, the unit of work and what is excluded". **Neither CONTRACT nor
ARCHITECTURE fixes a machine.** This document therefore fixes no single
"machine of Quant". Every cost claim names its machine `M`, and its lower
bounds read

```text
M ⊨ LB(Q, E, F)        (task Q, evidence E, family F, under machine M)
```

never as a bound on every possible implementation.

**Common base.** The kernel-visible state is a finite set of **records**:
nodes, relations, a bounded number of global registers, and a work stack.

- Each record has a bounded number of fields.
- A field holds a scalar or a pointer.
- One step reads or writes one field of a record already held, through a
  pointer in hand or a register.
- Every aggregate fact over histories (a count, a summary, a membership bit,
  a cause) is a field, and so is **part of the evidence under study**, never
  part of the machine.

This base is the model in which ARCHITECTURE's access discipline is phrased
("fields of a node or edge already in hand, then dependent pointer loads,
bounded searches, whole-list walks and allocation").

**Capability record.** A machine is the base plus a record of capabilities.
They concern how relations are *reached*, not what is known about history:

| capability | values | meaning |
|---|---|---|
| `edgeIdentity` | yes / no | a field may hold a pointer to a relation record, so evidence can name a relation directly |
| `rankAccess` | `O(1)` / `scan` / `none` | the position of a relation in its consumer's read order: a field (`O(1)`), computable by walking (`scan`), or unavailable |
| `randomEdgeAccess` | yes / no | the i-th relation of a consumer is reachable in O(1) (dense storage) |
| `pureProbeCost` | 1 | one pure probe (§3.3) costs one unit; fixed |
| `pullEffectful` | yes | `pull` runs user code; fixed by the contract, not a parameter |
| `auxIndex` | none / named | an auxiliary structure over relations, with its maintenance cost stated |

**Named machines.**

| machine | `edgeIdentity` | `rankAccess` | `randomEdgeAccess` | `auxIndex` |
|---|---|---|---|---|
| `M_linked` | yes | `scan` | no | none |
| `M_ranked` | yes | `O(1)` | no | none |
| `M_dense` | yes | `O(1)` | yes | none |

**Capabilities are not free.** A capability must be maintained under the
graph's own updates: relation insert, unlink, reorder and failure-time
pruning (for example ranks under T1 topology change, dense storage under
S4). Its maintenance cost is a cost term of the machine, charged where the
updates happen, and stated with every claim that uses the capability.

**Comparisons are over pairs.** A cost comparison is between pairs
`(M, E)`, for example `(M_linked, Single)` against `(M_ranked, Set)`. A
change of storage layout (for example dense or ranked dependencies) is then
a change of machine capability, after which other evidence algorithms become
available. It is compared as a pair, never as "another data structure" for
the same evidence.

**Scope of a lower bound.** A lower bound states the class of machines it
holds for. R2a-LB (§9.3) holds for every machine in which a pure probe
reveals at most one relation's change fact, because any aggregate over
change facts is evidence. Addressing bounds (§9.3, §9.4) name their
machine.

### 3.2 State split

The full concrete state is `(K₀, Σ)`.

- `K₀` is the **history-free graph state** the contract talks about. For
  each node: its kind, live or disposed, its committed value (the current
  value for a signal), and its committed relations in first-read order. For
  each active activation: its consumer and its reads so far.
- `K₀` contains no versions, flags, causes, ranks or generations. Those are
  evidence.
- `R₀` is the realization of `K₀` as records of M, with no evidence fields:
  nodes, relation records in two intrusive orders, and the activation stack.
- An **evidence set** `B` adds fields to `R₀`. The evidence a runtime keeps
  is the pair `(R₀, B)`.

### 3.3 Probes

- **Pure probe.** Read one field of a held record, including the fields of
  `B`, or follow one pointer. It runs no user code, and `K₀`, `Σ` and `B`
  are unchanged.
- **Effectful probe.** `pull(n)`: demand node n's current value through the
  kernel (its validation and, if owed, its execution).
  - It may run callbacks, which emit an observable trace `τ`.
  - It may change `K₀` and `Σ`, and change `B` through the kernel's own
    evidence transitions, for example marks caused by writes in callbacks.
  - It may dispose nodes.
  - It answers `changed`, `unchanged` or `threw(err)` with respect to the
    relation that pulled it.
  - Within the validation task it is atomic at the validator's level: its
    internal work is charged to n, never to the validator, as ARCHITECTURE
    requires exclusions to be stated. Nested composition of strategies is
    open (O9).

### 3.4 Strategies

A strategy for a decision task is an **interactive transition system** over
configurations `(K₀, Σ, B, κ)`, where `κ` is the strategy's transient
knowledge (its transcript). A step is one of:

```text
(K₀, Σ, B, κ)  --pure ρ / ans-->        (K₀, Σ, B, κ·ans)
(K₀, Σ, B, κ)  --pull n / (ans, τ)-->   (K₀′, Σ′, step#(B, events of τ), κ·ans)
(K₀, Σ, B, κ)  --stop v-->              decision v
```

The next action is a function of `(B as read so far, κ)`. It is never a
function of `Σ` or of unread fields.

### 3.5 Correctness relative to the reference strategy

For each task the contract fixes a **reference strategy** `σ_ref`. For
computed validation, it is D1's ordered walk with D6's judgement times; for
watcher delivery, P4's whole-committed-set validation with D7. A strategy
`σ` is **correct under evidence `a`** when, for every configuration
consistent with `a` (§4):

- `obs(σ) = obs(σ_ref)`;
- both reach the same decision;
- both leave the same `K₀`;
- the evidence left behind is sound (§4.2).

### 3.6 Cost

- `Cost(σ, P, h)`: the number of probes σ makes from the configuration
  reached by `(P, h)`, under unit weights per probe kind, with the stated
  exclusions.
- **Worst case on a family** `F`: `WC(σ, a, F) = sup` of the cost over the
  configurations of `γ(a) ∩ F`.
- **Complexity of evidence `a` for task T**: `C_T(a, F) = inf` over correct
  σ of `WC(σ, a, F)`.
- **Cost(P, h, Q)**, as requested: `Cost(σ, P, h)` for a stated correct σ.
  It is always reported with σ, F, the unit and the exclusions.

### 3.7 Two kinds of recoverability

Both are relative to a **base** evidence set `B`. An unqualified
"recoverable" is not used.

- **Extensional recoverability from B.** `E = f ∘ π_{K₀,B}`: E is a function
  of the history-free graph state plus B. Access is free by definition.
- **Operational recoverability from B at budget c.** Some strategy over
  `(R₀, B)` computes `E(h)` with at most `c` probes **inside a correct
  strategy for the task at hand**. Effectful probes are allowed only where
  `σ_ref` itself makes them, so recovery may not change `obs`.

The two notions differ, as these facts show.

| fact | extensionally recoverable from `R₀` | operationally recoverable from `R₀` |
|---|---|---|
| "a live relation for (s, c) exists" | yes | Θ(d) pure probes per read; with S3 this forces per-pass evidence |
| "source of relation e committed a change since e's observation" | no: it is history (P1, A→B→A) | no |
| "pending computed source n will change when pulled" | no: it depends on `Σ` and future user code | only by `pull(n)`, and only where D1 allows that pull |

### 3.8 Order lemmas for validation

**L-ord-1 (effectful order; L-T2.8).** In the configurations of `γ(a)`,
under programs the adversary chooses, every correct σ makes exactly
`σ_ref`'s **effectful** pulls (pulls of pending sources): the same nodes in
the same order, none skipped. Its list of pull actions need not be
`σ_ref`'s: a second pull of a source already pulled is a pull of a settled
source, runs nothing, and is harmless (`σ_ref` with such duplicates is
correct and pulls more).

*Proof idea.* Choose programs in which every pending source announces its
callback with its own token. An effectful pull σ makes that `σ_ref` does
not, or a swapped pair, then changes `obs`. Pulls that turn out to run no
callback are unobservable, but σ sees only answers and cannot tell such
programs from announcing ones, so the spine is forced on them as well.

- For a computed (D1), the spine is the pending committed sources in read
  order, up to the first that changes or throws.
- For a watcher (P4, D7), it is every pending committed source in read
  order, up to the first that throws.

**L-ord-2 (temporal validity of pure answers; L-T2.9).** Relative to the
walk's cursor `i` at `pull(eᵢ)`:

- (a) Pure probes commute: they change neither `K₀`, nor `Σ`, nor `B`.
- (b) Passed, `j < i`: the walk does not reopen `eⱼ` (D6); its judgement for
  this pass was "unchanged" and stands. A write to `eⱼ` during the pull is
  owed to the next demand.
- (c) The pulled relation, `j = i`: the pull's answer judges it for this
  pass. A write its own callbacks make to its dependencies is owed to the
  next demand, as in (b).
- (d) Ahead, `j > i`: for every such pair some program's `pull(eᵢ)` changes
  the pure answer about `eⱼ`. So a pre-pull answer about a relation ahead
  can be carried across a pull only with evidence that no change reached it
  during the pull. This is an adversarial statement, not "the answer always
  becomes stale".

*Counterexample to blind reuse.* `pull(e₀)` runs a callback that writes the
source of `e₁`. σ probed `e₁` before the pull and reuses "unchanged"; its
effectful pulls are exactly D1's, and it still decides cutoff where `σ_ref`
executes. This is D6's second case, and it shows that L-ord-1 and L-ord-2 are
independent: the right effectful order does not give the right temporal
validity.

**D1 constrains the order of effectful probes. It does not constrain pure
probes, except through (d).**

---

## 4. Abstract-interpretation layer

### 4.1 Domains

- **Concrete domain C.** Admissible `(P, H)`. For the probe layer, the
  configurations `(K₀, Σ)` they reach.
- **Abstract domain A.** Evidence values, with `γ : A → 𝒫(C)`.
  - For an exact projection, `γ(a) = π⁻¹(a)`.
  - For approximate evidence (cause set, interval, prefix), `γ` is its own
    concretization (§9).
- **Order.** `a₁ ⊑ a₂ ⟺ γ(a₁) ⊆ γ(a₂)`. A smaller concretization is more
  precise.
  - `⊤` is the least precise value, with `γ(⊤)` = all of C (or of the
    task's family).
  - `⊥` is the most precise, with `γ(⊥) = ∅`.

### 4.2 Transitions and soundness

The concrete step is

```text
step(X, e) = { H·e | H ∈ X, H·e admissible }
```

An abstract transition `step# : A × Ev → A` is **sound** when

```text
step(γ(a), e) ⊆ γ(step#(a, e))
```

### 4.3 Shortcut criteria

- **Deterministic `Q`.** A shortcut that decides `Q` from `a` with no
  further probes is allowed iff `Q` is constant and defined on `γ(a)`.
- **Kernel (scheduler-uniform).** The same, for `Q_pol` under every `pol`.
- **Relational (whole system).** For every `u`, the intersection
  `⋂_{H ∈ γ(a)} Allowed(P, H, u)` is nonempty. The strategic version
  replaces "for every u" by a prefix-consistent response policy on abstract
  states (§2.6).
- **Partial shortcut.** If `Q` is not constant on `γ(a)`, the evidence
  narrows the family the probe strategy must resolve. Its value is then a
  cost (§3.6), not a decision.

### 4.4 Operation vocabulary

| operation | form | soundness condition |
|---|---|---|
| **acquire** | `a ↦ a′`, `a′ ⊏ a` | justified by a concrete fact the event establishes. Example: a completed validation proves every relation settled. |
| **refine** | narrow by a probe answer | `γ(a′) ⊇ { x ∈ γ(a) | x consistent with the answer }` |
| **merge (join)** | `a ⊔ b` | `γ(a ⊔ b) ⊇ γ(a) ∪ γ(b)` |
| **meet** | `a ⊓ b` | `γ(a ⊓ b) ⊇ γ(a) ∩ γ(b)`. Only when both `a` and `b` are sound for the same state. |
| **preserve** | `step#(a, e) = a` | `step(γ(a), e) ⊆ γ(a)` |
| **revoke / widen** | `step#(a, e) = a′ ⊒ a` | always at least as sound as `a`; it costs precision only |
| **consume** | a decision reads `a`; the next evidence follows from the decision's concrete effect | soundness of the next value |

**Rule N (no false refinement).** A transition with
`γ(step#(a,e)) ⊊ γ(a)` must name the concrete fact carried by `e` that
excludes the dropped configurations. Formally this is a consequence of
soundness (§4.2): a transition that drops a reachable successor is unsound.
The stronger epistemic reading, "never become more precise without a new
concrete fact", does not follow from soundness. An event may itself exclude
concrete states, and a sound transition may then narrow without a probe.

*Example of a violation.* "Retract staleness when a source returns to its
old value" narrows without justification. Under P1, A→B→A is a change, so
value equality excludes nothing.

---

## 5. Status vocabulary

Statuses describe **information and cost**, never a mechanism. "The current
implementation uses it" is not a status.

| status | meaning |
|---|---|
| **semantically required** | Without equivalent information, two admissible histories that the evidence does not distinguish (and that the base `K₀` does not distinguish, §2.5) need different answers from a deterministic (kernel) decision. Shown by a distinguishing pair or set with one continuation after which both decisions are defined and differ; a difference in admissibility alone does not count (§2.7). |
| **sufficient** | The evidence makes the decision constant on its concretization (§4.3), and it is maintainable (§2.8). No minimality is claimed. |
| **extensionally recoverable (from B)** | `E = f ∘ π_{K₀,B}` (§3.7). |
| **operationally recoverable (from B, at budget c)** | A correct strategy recovers E within c probes (§3.7). |
| **structurally / asymptotically required** | Semantics stays correct without the evidence, but cost differs. Two sub-cases: |
| — *bound-required* | Without it, a CONTRACT bound S1–S8 fails (for example S3, S5). This is a contract obligation. |
| — *separation-admitted* | No bound fails, but an asymptotic separation is proved on an admissible family under a named machine M (§3.1): an upper bound for the candidate, a lower bound or explicit worst case for the baseline (ARCHITECTURE, "Admission on asymptotic separation"). |
| **hypothesis** | A candidate for coarser or cheaper evidence, without a complete proof or without the gate audit (§6). |

---

## 6. Gates a claim must pass before any representation work

1. **Distinguishability.** For a *required* claim: a minimal distinguishing
   pair (or set, for relational claims) and one continuation.
2. **Sufficiency.** The predicate the evidence guarantees, plus every event
   that could break it: write, second mark, nested execution, topology
   change, failure, unlink, interrupted validation, disposal. For each
   event, either the invariant is preserved or the evidence is revoked.
3. **No false refinement.** Rule N for every narrowing transition.
4. **Fallback.** A correct path when the evidence is lost or widened. Its
   cost separates *semantic* from *structural* necessity.
5. **Adversarial composition.** Check against repeat reads, ABA, writes
   during a body, writes during a validation before and after the walk
   position, nested activations, failure before and after an established
   obligation, committed and tentative relations, unlink of a relation the
   evidence names, and disposal.

---

## 7. Map: obligation → decision → evidence → probe cost

Statuses marked **(R1)** are established in §8. Every other row is a
**candidate classification** that has to pass §6.

| obligation | decision Q (or integrity predicate) | information and status | current encoding (orientation only) | probe-cost claim |
|---|---|---|---|---|
| **T1** exact tracking | `Q_wake`, `Q_exec`: which committed changes concern c | The source set of c's last successful attempt (∪ the last attempt for watchers, F3). It is part of `K₀` because the contract names relations. Semantically required. Sketch: a branch on hidden state reads `a` or `b` with equal `K₀` values otherwise; `write(b); demand(c)` executes in one history only. | relation records, two intrusive orders | O(1) per relation reached from a change |
| **T2** uniqueness, **S2** | `Q_rel(s,c)` at a read | Extensionally recoverable from `R₀`. Operationally Θ(d) per read by scan. Bound-required per-pass evidence (S3). | cursor, tags, temporary index | O(d + r) per attempt (the S3 bound; no new claim here) |
| **T3** nesting, **S6** | the activation that receives a read | The activation stack and per-activation read position, in `K₀`. S6 bounds its save and restore. | `active`, `cursor`, work stack | O(1) save/restore per nesting |
| **P1** change is a version fact | `Q_chg(e)`: has e's source committed a change since e's observation? | Per relation, "changed since observation". Not extensionally recoverable: A→B→A against no write, with equal `K₀`. **Semantically required** (R1 family). | `Node.ver` and the observed version on the relation | Version: O(1) write at the producer, one pure probe per relation. Per-relation bit: O(fan-out) per change. The choice is open (O7). |
| **P2** cutoff | `Q_exec` after a computed source re-ran to an equal value | `Q_chg` at computed sources, plus the committed value (in `K₀`) | as P1 | as P1 |
| **P3** glitch freedom | Is c's committed value possibly stale at a read? | "Some transitive source changed since c's last validation". Not extensionally recoverable. **Hypothesis H-P3:** push invalidation (marks) is *separation-admitted*, not semantically required, given P1 evidence. A full ordered cone validation at every read, and polling of every watcher, are expected to be observationally equivalent. Needs a proof. | Stale, Dirty, marks | Θ(cone) per read without it, O(1) per clean read with it |
| **P4** validate is not execute | `Q_pulls(w)` for a delivery | The committed set (provenance, R4) and read order | generations | Pulls of every pending committed source are unavoidable (L-ord-1); settled ones can be skipped only with evidence |
| **P5 + D6** | `Q_exec(c)` after an attempt | Per relation, "changed after this attempt's first observation". **Semantically required (R1).** One residual bit over `K₀` suffices; the phase "read in this attempt?" is base information (`K₀` names the current attempt's reads), and the first-version encoding relies on it (R1, §8.3). | first observed version, unread tags, cursor | one update per first read, none per repeat |
| **D1** existential validation | `Q_pulls(c)`, `Q_exec(c)` | The region of relations not proved settled. Cause evidence is *separation-admitted*. The singleton form is the current encoding; its soundness is not re-proved here. k-cause forms are in §9. | `witness`, Uncertified | §9 |
| **D2 / F1** failed computed | `Q_exec` after a failed body | One bit per node, "last attempt failed ⇒ owes execution". Semantically required. Pair: an attempt that read exactly the committed set and threw, against no attempt. `K₀` is equal; `demand` executes only in the first. | Dirty after failure | O(1) |
| **F2** failed read | Does a read that threw create a relation? | No evidence: an ordering of operations (resolve, then record) | — | — |
| **F3** failed watcher wake set | `Q_wake(w)` after failure | Per relation, committed or last-attempt (provenance). Required jointly with S5. | generations | R4 |
| **F4** obligation survives | `Q_exec` | Expected to need no new class beyond P1/P5 and D2. Candidate. | — | — |
| **D7** watcher validation barrier | the next delivery's validation set | Per-watcher owed execution (as F4). Scheduling is host policy (excluded). | — | — |
| **D8** interrupted validation | `Q_exec`, `Q_pulls` at the next demand | **Dependent on P3 evidence.** In a no-push model every read validates fully, so no bit is needed. With push invalidation, an "unproved" marker is needed. D8's last sentence is the soundness side condition of a propagation shortcut ("stop at an already pending node"). | Unverified | §9.5: continuation evidence |
| **F5** first error | per operation | Transient, host/operation-level | — | — |
| **W1, W4, W5** | host lifecycle | Host policy, or surface plus kernel detach. Excluded from kernel decisions. | host | — |
| **W2** self-invalidation | redelivery owed | P5 at watcher level; exact cutoff by P1 | — | — |
| **W3** disposal | `Q_live(n)` | Live or disposed, in `K₀` | `fn = null` | O(1) |
| **S1** | stable read path | Tracking evidence must answer `Q_rel` for in-order reads with no allocation and no lookup | cursor | O(1) per stable read |
| **S3** | tracking | Bound-required per-pass evidence | — | O(d + r) |
| **S4** | graph size | Every evidence store must be O(live relations). This constrains §9's sets and ranks. | — | — |
| **S5** | repeated failures | Provenance (R4) | generations | — |
| **S7** | walks | Any evidence walk, including H-P3's full cone, must be iterative | work stack | — |
| **S8** | host queue | Host | — | — |
| **C1** | — | Defines `Adm` (A1). Not a decision. | dev diagnostic | — |

---

## 8. R1 calibration (P5, D6)

R1 checks the definitions. Its distinguishing pair is a known witness. The
new content is the base-relative projection table (§8.2) and the
maintainability analysis (§8.3). Lean: `formal/QuantEvidence/R1/Model.lean`.

### 8.1 Model `M_R1`

- One signal `s` with values in {0, 1}, and one computed `c`.
- **Program `P_R1`.** The body of `c` draws a mode from its environment
  (hidden state). The kernel cannot see the mode.
  - **N:** `read s; read s; return 0`
  - **A:** `read s; write s ← 1−s; read s; return 0`
  - **B:** `write s ← 1−s; read s; read s; return 0`
- The body returns **0 in every mode**, so histories differ in the
  execution obligation, never in a value.
- **Observables:** body entries (the callback count) and values returned to
  top-level reads.
- **Stimuli:** `demand` (a top-level read of c) and `write(s)`.

**Histories.** Both share the prefix
`create s=0; create c; demand (mode N); write s←1`. Then:

```text
H₁ = prefix · demand · exec(c)[ R(s) · W(s) · R(s) · ret 0 ]     (mode A)
H₂ = prefix · demand · exec(c)[ W(s) · R(s) · R(s) · ret 0 ]     (mode B)
```

Both end quiescent. The program is the same; only the drawn mode differs.

**Decision.** `Q_exec` is a **state decision**: "the next demand of `c`
executes its body". It reads the state the history has reached, never how it
was reached (§2.4).

- `Q_exec(H₁, ε) = exec` by P5: a change after the first observation, and a
  reread does not discharge it.
- `Q_exec(H₂, ε) = cutoff`. D6 validates an execution as of its start, and
  its first observation saw the written version; then P2 and D1 apply.
  CONTRACT states this side only through D6's first sentence.

The distinguishing continuation for `Q_exec` is therefore `ε`.

**Observational witness.** The difference is observable. After `demand`,
under every mode, the callback count grows by 1 after `H₁` and by 0 after
`H₂`; the value is 0 in both. In general, the link between the state
decision and the observable is a separate lemma (L-T1.0):

```text
Q_exec(H, ε) = exec  ⟺  under every environment, the response to demand enters the body
```

### 8.2 Projections, relative to the base

**Base.** `K₀` is the history-free state of §3.2, specialized to `M_R1`:

- the value of `s`;
- the committed value of `c`;
- whether `c` has run (its relation set is `{s}` once it has);
- the current activation of `c`, if any, with its reads so far (here: has
  it read `s`?).

The question is which **residual** evidence `ρ` makes `(K₀, ρ)` sufficient.
`K₀` is not counted as evidence: it is ordinary state.

| residual ρ (over `K₀`) | `(K₀, ρ)(H₁) = (K₀, ρ)(H₂)`? | `(K₀, ρ)` sufficient for `Q_exec`? |
|---|---|---|
| none (`K₀` alone) | equal: same value, same committed value, relation {s} | no |
| last observed version + current version | equal | no |
| the above + "a write reached `s` during the attempt" | equal: the write reached a busy subscriber in both | no |
| first observed version of the attempt + current version | differs (one change after it against none) | yes |
| one bit `b` (§8.3) | differs | yes |

**Minimal required difference.** For the relation `(s, c)`, whether `s`
committed a change after the attempt's first successful read of `s`. Status:
**semantically required** (equivalent information). The numeric version is
not required.

### 8.3 Congruence and update obligation

Events: `R(s)` (a tracked read), `W(s)` (a committed write, top-level or from
the body), `enter`, `commit` (the body returns).

**The one-bit residual.** Over `K₀`, one bit `b` suffices at every point:

| `K₀` phase | meaning of `b` |
|---|---|
| busy, `s` read in this attempt | a change of `s` after the first read |
| busy, `s` unread | irrelevant (D6: a change before the first observation owes nothing); kept 0 |
| quiet, `c` has run | owes |
| quiet, `c` never ran | irrelevant: `K₀` already says "owes" |

Update table. `δ` reads the base before the event: `K₀.s` to judge
`Object.is`, and the activation phase.

| event | update of `b` |
|---|---|
| `enter` | `b := 0` |
| `W(s)` with a changed value, busy, `s` read | `b := 1` |
| `W(s)` with a changed value, busy, `s` unread | unchanged (D6) |
| `W(s)` with a changed value, quiet | `b := 1` |
| `W(s)` with an equal value | unchanged (P1) |
| `R(s)`, `commit`, others | unchanged (P5: a reread does not discharge) |

A bounded run over every reachable history of up to five stimuli (all
modes and all writes, 1818 histories) agrees with the reference judgement:
`owes = ¬hasRun ∨ b`. That run was an evaluation. L-T1.3 now proves the
formula on every partial history (see below).

**Phase invariant (L-T1.3).** The proof does not unfold whole stimuli. It
keeps one invariant over partial histories, the prefixes of reachable
histories. Each event gets its own local preservation proof:

- not busy: `b` is the historical obligation;
- busy and `s` unread: `b = 0`;
- busy and `s` read: `b` is "a change after the first read of the current
  activation".

The quiescent formula is the first case. Preservation needs one
**sufficient placement invariant**, which is not a grammar of the trace
language: a read happens only in an activation, and an exit happens only
after a read. The model proves that every partial history satisfies it, so
the invariant needs no extra hypothesis.

**The three in-attempt states are base × residual.** The states
`{unread, read-unchanged, read-changed}` are `(K₀.readNow, b)`. The
"unread" state is base information: the contract already names the reads
of the current attempt (T1, T2). So, for a fixed `K₀`, the residual has at
most two classes, in an attempt and at quiescence alike.

**What the first-observation number needs from the base.** Take two
in-attempt histories that agree on everything except the activation's reads
so far, and on the stored first-version number. In one, `s` was already
read in this attempt. In the other, the number is left from an earlier
attempt. On `R(s)`, the first must keep its value and the second must
overwrite it, so no `δ` exists. The first-version residual is therefore
maintainable over `K₀`, which carries the reads so far, and not
maintainable over a base without them. The phase marker is not extra
evidence. It is the part of `K₀` that the first-version encoding relies on.

**Quotients for `Q_exec`.**

- **Global.** The quiescent quotient of `≈_{Q_exec}` is **not** two classes.
  Take two clean histories, one with `s = 0` and one with `s = 1`. After
  `write(0)`, the first stays clean and the second owes. The global
  quiescent classes are indexed by `(s, owes)`: four classes. A history
  where `c` never ran falls into `owes` for its `s`. It is separated from a
  run-and-owing history only by the full observable (the `prev`
  argument).
- **Residual over `K₀`.** For a fixed `K₀` value, the quiescent residual has
  two classes, `{clean, owes}`, when `c` has run, and one class when it
  has not.

**Versions are a strict refinement.** The pair (first observed version,
current version) is maintainable over `K₀` and sufficient. It also
separates histories by the number of changes, which `Q_exec` never needs.
Choosing it over the bit is a cost-layer decision (write cost at the
producer against fan-out), outside Phase 0 (O7).

### 8.4 Template carried to Lean

The template is:

1. Model: events, program, σ.
2. Admissibility.
3. A deterministic state decision `Q`, and the lemma linking it to an
   observable.
4. A distinguishing pair: two histories and one continuation with both
   decisions defined.
5. The base `K₀`, and a table of residual projections over it, each with a
   "merges / separates" witness.
6. A maintainability check over the base: a δ table, or a non-congruence
   pair.
7. The quotients, global and residual over `K₀`.

---

## 9. R2: query complexity of cause-evidence abstractions

### 9.1 Submodel R2a: every source already settled, pure probes only

- A computed `v` has committed relations `e₁ … e_d` in read order.
- Every source is settled: no pull is ever needed, and no callback runs
  during validation.
- The concrete fact per relation is `xᵢ ∈ {0,1}`: "the source of `eᵢ`
  committed a change since `eᵢ`'s observation" (P1).
- The configuration is `x ∈ {0,1}^d`.
- **Identity is not position (gate G-identity).** A relation's identity is
  an opaque value with equality and nothing else. The read order is a
  separate object, the frontier (`e₁ … e_d` as a duplicate-free list of
  identities), and the index i in `eᵢ` is a meta-level name for "the
  relation at position i". A strategy learns positions only through the
  machine (`head` / `next`, `jump` under `randomEdgeAccess`, `rank` under
  `rankAccess = O(1)`). The positional model (identity = `Fin d`) is the
  calibration instance (`R2a/Calibration.lean`).

Decisions:

```text
Q_∃(x)     = [∃ i. xᵢ = 1]                    (exec / cutoff)
Q_first(x) = min { i | xᵢ = 1 }  or none
```

**Lemma R2a-obs.** In R2a no callback runs during validation, so a
validation's observable is `Q_∃` alone. `Q_first` is not observable: every
correct strategy only needs `Q_∃`. Order costs can appear only with
effectful probes (§9.4).

**Probes (machines of §3.1).**

- `probe(eᵢ)` reveals `xᵢ` and costs 1. It needs the record in hand.
- Following a pointer costs 1, so walking the relation list from its head
  reaches `eᵢ` after i steps.
- Under `M_dense`, `eᵢ` is also reachable in 1 step by its position.

### 9.2 Abstractions and concretizations

| abstraction | `γ` |
|---|---|
| `⊤` | `{0,1}^d` |
| `Clean` | `{0}` |
| `Single(w)` | `{ x | xⱼ = 0 ∀ j ≠ w }` |
| `Set(S)` (exact or conservative: S ⊇ the relations a change could have reached) | `{ x | xⱼ = 0 ∀ j ∉ S }` |
| `Interval(lo, hi)` | `Set({lo, …, hi})` |
| `Prefix(lo)` (continuation) | `Set({lo, …, d})` |

**Precision.** For `w ∈ S`:
`Single(w) ⊑ Set(S) ⊑ Interval(min S, max S) ⊑ ⊤`, and `Prefix(lo) ⊑ ⊤`.
All of them are instances of one family, the **unproved region**
`γ_U = { x | xⱼ = 0 ∀ j ∉ U }`. They differ only in how `U` is represented,
and that difference is where cost enters.

**Transitions on a mark through relation e.** Concretely, a mark announces
that `x_e` may now be 1, and leaves every other coordinate unchanged.

| abstraction | on a mark through e | precision lost against `Set` |
|---|---|---|
| Current Quant (singleton or top) | `Clean → Single(e)`; `Single(e) → Single(e)`; `Single(w), e ≠ w → ⊤` | `d − 2` at k = 2 |
| `Set` | `S ∪ {e}` | 0 |
| `Interval` | `[min(lo, r(e)), max(hi, r(e))]` | `span − k` |

All three transitions are **sound**: `step(γ(a), mark e) ⊆ γ(step#(a,e))`.
They differ in precision only.

**Revoke on unlink of e.**

- `Set(S) ↦ Set(S ∖ {e})` over the new D. If S becomes empty, the result is
  `Clean`, *within R2a*. Survivors keep their identities, so this is a
  filter. No reindexing is involved: the positional model needed one,
  because there an unlink shifted every later identity.
- Current Quant clears the cause and validates from the first relation
  (`⊤`): sound but less precise.
- Whether the narrower result survives §6 gate 5 is open, because P5
  obligations inside an attempt must then be in S or must widen (O8).

### 9.3 Cost in R2a

**Theorem R2a-LB (any U-region).** For every S, every correct strategy for
`Q_∃` under `Set(S)` makes at least `|S|` probes in the worst case over
`γ(Set(S))`.

*Adversary.*

1. Answer `0` to every probe.
2. If σ stops with some `j ∈ S` unprobed, then `x = 0` and `x = 1_j` both
   lie in `γ`, both agree with every answer, and they have different
   `Q_∃`.

∎ For every machine in which a pure probe reveals at most one `xᵢ`
(§3.1), so for all three named machines. It depends on the abstraction, not
on a representation.

The adversary's worst case is the all-clean configuration: certifying "no
change" under `Set(S)` already costs `|S|` probes.

- With `S = D` (that is, `⊤`) this gives `d`, the known no-evidence
  bound.
- With `Single`, it gives 1.

**Upper bounds depend on how `U` is addressed, and on the machine:**

| representation of U | machine | cost of `Q_∃` | lower bound |
|---|---|---|---|
| ⊤ (no evidence) | any (no capability needed) | ≤ 2d + 1: the reference walk, `head` then `next`, learning the end from `next`'s answer (2d when identities were positions) | d (R2a-LB) |
| `Single(w)`, a pointer to w | any (`edgeIdentity`) | 1 | 1 |
| `Set`: an intrusive list through the members (a head pointer in `v`, one link per member) | any (`edgeIdentity`) | k probes + (k + 1) pointer steps | k |
| `Set`: a membership bit on each member only | all three, no `auxIndex` | Θ(d): the members must be found | d, already at S = ∅ and x = 0: an unvisited record may be a member with x = 1, so the bits alone are evidence `⊤` until read |
| `Interval`: pointers to lo and hi (or lo plus hi's rank) | any (`edgeIdentity`) | Θ(span), walking lo → hi | Ω(span) (R2a-LB with S = [lo, hi]) |
| `Interval`: positions only, no pointer to lo | `M_linked`, `M_ranked` | Θ(hi): reach lo from the head | position-dependent |
| `Interval`: positions only | `M_dense` | Θ(span) | Ω(span) |

`k` pointer slots in `v` are not a representation of this machine: with `k`
growing they break the bounded-fields base (§3.1). As a separate array they
are an auxiliary index, with its own addressing and maintenance cost. Every
representation is stated as a predicate on bounded slots (pointer slots and
word slots on `v`, one link and one bit per relation record), and the
predicate says what the slots may not carry.
| `Prefix(lo)`, a pointer to lo | any (`edgeIdentity`) | Θ(d − lo + 1) | Ω(d − lo + 1) |

**Separation in R2a.** On the family "d relations, at most k marked,
k = o(d)", an enumerable `Set` costs Θ(k) and `⊤` costs Θ(d).

- `Interval` gives no worst-case separation at k ≥ 2: span can be Θ(d).
  Like a cause counter, its cost is position-dependent.
- A membership bit alone gives no separation.

**Maintenance cost (charged to marks; a viability question, not part of
Phase 0):**

- `Set` needs a per-relation membership bit, to stop a repeated mark
  through the same relation, and a list link or a per-node array.
- `Interval` needs `rankAccess = O(1)` **at mark time**, to compare `r(e)`
  with lo and hi, plus two pointers per node. So it is a pair with
  `M_ranked` or `M_dense`, and it pays for rank maintenance (§3.1).
- Both stay within S4.

### 9.4 Submodel R2b: effectful pulls

**Configuration.** Per relation: settled (`xᵢ` known by one pure probe) or
pending (`xᵢ` is learned only by `pull(eᵢ)`). A pull runs callbacks. It may
throw, write sources (which changes `x` and marks `v`), or dispose `v`.

**Reference strategy (computed, D1).**

```text
for i = 1..d:
  if pendingᵢ: r = pull(eᵢ)
               if r = threw: interrupt (D8); propagate
               if r = changed: execute v
  else if xᵢ = 1: execute v
cutoff
```

When a pull's callbacks write, D6 judges relations at or after the walk
position at their version then. Relations already passed keep their
judgement, and the change is owed to the next demand.

**Consequences, from L-ord-1 and L-ord-2.**

- Under `Set(S)` evidence, where S contains every relation not proved
  settled and unchanged, a correct σ must handle S **in read order**: pull
  the pending members and stop at the first change.
- Cost at v's level is at most `|S|` pure probes, plus at most `|S|` pulls
  (their internal work excluded), plus `Ord(S)`, the cost of producing S in
  read order:

| pair `(M, E)` | `Ord(S)` |
|---|---|
| `(M_ranked, Set)` or `(M_dense, Set)` | O(k log k) by sorting at use; O(k + t log k) with a heap, where t is the number of members processed. Ω(k) is trivial. Whether O(k) is reachable with integer ranks in [0, d) is open. |
| `(M_linked, Set)` | A walk from the head until all k members are seen costs Θ(max position). Bidirectional walks from the members still cost Θ(d) at k = 2 with members at d/3 and 2d/3. **No lower bound over all strategies is claimed (H-ord).** This is the order-maintenance query problem on an unlabelled list, so it would be a statement about `M_linked` only. |
| `(M_ranked, Interval)` with lo and hi pointers | free: the interval is a contiguous ordered segment, walked in order in Θ(span) |

The two need ranks at different times:

- `Set` needs ranks **at use**, to order the members.
- `Interval` needs ranks **at mark time**, to maintain lo and hi.

Ranks assigned at first acceptance are monotone along the committed list
after a successful attempt. After a failed attempt, the list mixes the last
attempt's prefix with older committed relations, so rank order is invalid
there, and the evidence widens to `⊤` (O6; this composes with R4).

**Marks during the walk.** A mark through e at walk position i splits in
two:

- `r(e) > i`, **ahead**: e joins the current region. That is a heap insert
  for `Set`, or `hi := max(hi, r(e))` for `Interval`.
- `r(e) ≤ i`, **passed**: by D6 it is not reopened for this demand. It must
  be kept for the next demand.

So the evidence is a **pair** of regions, `(U_now, U_next)`.

**What the reference itself carries (L-T2.9).** The reference walk needs the
world (pending flags and facts) and the cursor, nothing more. Every relation
the walk has passed was judged "unchanged", because the walk stops at the
first change, so the current-pass judgement of a passed relation carries no
information. One fact vector then holds "judged unchanged now" and "owed
next" at once, given the cursor: `U_next` is the passed relations whose fact
or pending flag is set, `U_now` the relations at or after the cursor not
proved settled and unchanged. The pair is needed by *evidence*, which cannot
recompute these sets cheaply (R2a), and whose mark transition must know the
cursor at mark time. Current Quant
widens `U_now` to the ordered rest of the walk and keeps a fresh cause only
when the walk ends clean after a single mark.

**Enumerable evidence (L-T2.10).** In the formal model the pair is split
between the strategy and the kernel. The evidence list holds identities:
`member` answers which relation an entry is, never where it stands. Its
position is a separate step, `rank`, legal only with `rankAccess = O(1)`.
`U_now` is the strategy's todo: the identities it has read from the list,
keyed by the ranks it then read, that lie after the cursor. `U_next` is the
kernel's list itself: every mark, made before the pass or during it, stays
there. After each `unchanged` pull the strategy reads what the pull appended,
with its ranks, and applies one rule: rank after the cursor, into the todo;
rank at or before it, left to the list. With this the walk is the reference
(verdict, `obs`, final state), the relations it probes or pulls come in read
order, and on `M_ranked` it costs at most `k` state probes, `k` pulls, `k`
rank reads and `k + 1 + #pulls` list reads, where `k` is the evidence size at
the end of the pass. Marks made during the pass count in `k`: an ahead mark
must be validated (L-T2.9), so no bound in the initial `|S|` alone can hold.
Ordering is paid by the `k` rank reads. What stays free is work on the
numbers the ranks returned (finding the least position in the todo): the
`Ord(S)` column above is RAM work, which the probe model does not charge
(gate G-compute). On `M_linked` the walk is not legal, and how cheaply `k`
enumerated identities can be put in read order there is open (H-ord).

### 9.5 Continuation (D8) in the same family

If `pull(eᵢ)` throws, the relations before i were judged unchanged as of
when they were passed. The next-demand region is

```text
U_next = { relations of the old region at or after i } ∪ { marked relations }
```

In the ⊤-started walk this is `Prefix(i) ∪ marks`. "Marks" is the current
accumulated mark set, including marks made during the pass and any made
before it; the model has no epoch, and needs none.

*Equivalence (L-T2.11, proved).* Starting the next demand from `U_next`,
rather than from the head as D8 describes, is observationally equivalent.
Along the reference pass every relation below the cursor is marked since or
settled and unchanged, and a pull at the cursor keeps that, whatever it
answers. So the skipped relations are settled and unchanged, and the
reference would probe them purely, find them unchanged, and pull nothing.
Marks made during the next demand are added to the region as they come.

This needs one premise that the model must state: **a settled relation
changes only together with a mark** (`Faithful`). The oracle of `M_R2b`
therefore returns its marks separately from `obs`, and the evidence field is
the kernel's, updated only from marks. Without that premise the equivalence
fails for a reason unrelated to D8: a program could change a passed relation
without the evidence learning of it.

So `(U_now, U_next)` is derived operationally from two things: the cursor and
the mark stream.

**Claim (hypothesis, R2-U).** Singleton, cause set, interval, prefix
continuation and `⊤` are representations of one object: **the part of D1
order not yet proved settled**, split into its current-pass and next-demand
parts. The current two markers (lost uniqueness; interrupted proof) are then
two reasons for widening this one object, not two independent kinds of
evidence.

### 9.6 What R2 adds beyond the no-evidence bound

1. A lower bound for **every** U-region (R2a-LB), not only for `⊤`.
2. Addressing as part of the model. "One bit per relation buys nothing" is
   now a theorem for all three named machines without `auxIndex` (the
   membership-bit row), not only an argument (the
   tracked note `research/APP-TOPOLOGIES.md` states the argument).
3. `Q_first` is unobservable without effectful probes. D1's order costs
   exist only in R2b.
4. Ranks are needed at use for `Set` and at mark time for `Interval`. Their
   validity after a failed attempt is a composition question with R4. A
   rank is a machine step, never part of a relation's identity (G-identity).
5. In-walk marks split into ahead and passed regions (D6).
6. Continuation (D8) belongs to the same family.
7. The unranked ordering bound is explicitly **not** claimed (H-ord).

---

## 10. R4: third stage (open; R4-D1 defined, R4-T1 to R4-T4 proved)

The question: does the algebra compose **orthogonal** evidence dimensions
correctly?

**Dimensions.**

- **Identity and liveness:** is there a live relation for (s, c)? This
  serves T1, T2 and S4.
- **Provenance:** is the relation committed, or from the last attempt? This
  serves F1, F3, P4 and S5.

**Targets.**

- Is the product abstraction `A_id × A_prov` sound and sufficient for these
  decisions?
  - `Q_wake` after a failure (F3);
  - the pruning decision at a failure (S5);
  - the watcher's validation set after a failure (P4: committed only).
- Do read, commit, fail and unlink act componentwise, or are there
  cross-dimension transitions? Two cases to settle:
  - a new relation is an identity *acquire* together with a provenance
    *tentative*;
  - a repeat read of a committed relation inside a failed attempt.
- **Three-way composition with R1 and R2.**
  - First-observation values that a failed attempt writes into committed
    relations: which observation does a watcher's post-failure validation
    compare against?
  - Rank validity after a failed attempt, which depends on provenance.
- **Success criterion.** Either the product is sound with componentwise
  transitions, or there is an explicit cross-term with its own gate audit.

### 10.1 R4-D1: reference provenance model

One consumer `c` (a computed or an **established** watcher: W5, a watcher
whose `effect()` call threw is not one), sources from a type `S` with
decidable equality. No versions, no writes, no nesting: versions are R1's
dimension and enter at the composition step (R4-T3); writes do not change
provenance, so decisions about a write are stated for a source, not as
events. As in R1, the reference is stated over the **history**, not
through an encoding.

**Events.** `start` (an execution of `c` begins), `read s` (a successful
semantic read), `ok` (the execution returns and commits), `fail` (it
throws), `unlink s` (the pair `(s, c)` is removed by teardown or disposal),
`dispose` (of `c`). A read of a computed that throws is no event: it is
neither a dependency nor retry evidence. A relation enters provenance only
through a successful read, so identity and observation are not fully
independent.

**Admissible histories.** `start` only when no execution is open and `c` is
not disposed; `read`, `ok`, `fail` only inside an open execution; `dispose`
once. A disposed `c` may still finish an open execution (W3).

**Reference quantities**, each read off the history:

| quantity | meaning | contract |
|---|---|---|
| `committed h` | the reads of the last execution that ended in `ok`, in first-read order, minus pairs unlinked since | T1, D1, P4, D8 |
| `lastFailed h` | the reads of the last finished execution if it ended in `fail`, minus pairs unlinked since; empty if it ended in `ok` | F3 |
| `current h` | the reads of the open execution so far, in first-read order | P5, T1 |
| `phase h` | idle, running (an execution is open), or disposed | F1, W3 |

All three lists are empty once `c` is disposed. Repeat reads do not add an
entry (T2).

**Relation set**, by phase: the pairs some decision may still need.

| phase | `rel` |
|---|---|
| idle | `committed ∪ lastFailed` |
| running | `committed ∪ current` |
| disposed | ∅ |

`lastFailed` stays defined as a history quantity during an execution, but it
is consumed at re-entry and is not in `rel` (R4-A4).

**Decisions** the evidence must support:

| decision | definition | contract |
|---|---|---|
| `Q_wake(s)` | idle, and `s ∈ committed ∪ lastFailed` | F3; T1 after `ok` |
| `Q_owe(s)` | running, and `s ∈ current`: a committed change to `s` now leaves `c` owing another execution | P5, W2 |
| `Q_val` | `committed`, in order | P4, D7, D8 |
| commit | `committed := current` | T1 |
| failure | `committed` kept, `lastFailed := current` | F1, F3 |

S5 is a structural bound: whatever a representation keeps for `c` must be
O(`|committed| + |lastFailed| + |current|`), independent of the number of
failures.

**Interpretive assumptions** (reviewed 2026-12-09):

- **R4-A1 (revised).** `read` is a successful semantic read. A read of a
  computed that throws is not a dependency and not retry evidence: F2, the
  failure section's "a failure alone establishes no … evidence", and rule 4
  of the executable spec (it stabilizes a computed before it tracks it).
  F3's "last-attempt reads" are the successful reads the failed attempt
  made. (The first draft counted a thrown read as a read; that was wrong.)
- **R4-A2.** A failed execution keeps an execution obligation already
  established (F4). The cold gate is not that obligation, and keeping the
  obligation schedules no delivery (F4, D7). This does not extend to a
  failed *validation* that had not established a change (D7, F4). In R4-D1
  every `start … fail` is an execution attempt; the obligation itself is
  R1's dimension.
- **R4-A3.** `unlink s` is an externally established removal of the pair
  (teardown, disposal; W3: no ghost relations), and then the pair is in no
  component. It is not tentative pruning of an old committed frontier during
  tracking: a failed attempt has no right to remove committed pairs (F1),
  and a branch switch happens only at `ok`, where `committed := current`.
- **R4-A4 (replaced).** At re-entry the previous failed attempt is consumed:
  the executable spec clears the retry evidence when the cold gate opens,
  before validating the committed frontier, and a failure after that
  snapshots `committed ∪ current` afresh. R4-D1 has no validation events, so
  re-entry coincides with `start`. A validation failure between re-entry and
  execution (D7) is outside R4-D1.

**R4-T1 (proved).** The decisions, with the phase as base, are maintained by
`E = (phase, C, T)` with one slot `T`: the last failed attempt's reads at
idle, the open execution's reads while running; `start` empties it. The
Nerode classes are exactly:

| phase | what must be kept |
|---|---|
| idle | `C` in order (`Q_val`), and the set `C ∪ T` (`Q_wake`) |
| running | `C` in order, and `T` in order (`ok` makes it the frontier) |
| disposed | nothing |

So per relation: three classes at idle (committed, failed-only, none) and
four while running (`C ∩ T`, `T ∖ C`, `C ∖ T`, none); no attempt
generation. The last failed attempt is dead once an execution is open, and a
committed relation re-read by an attempt that then fails needs no memory of
that attempt. These are statements about the decisions of R4-D1, which have
no versions: the composition with R1 (R4-T3) can still add a distinction.

**R4-T2 (proved).** Identity is not an independent evidence dimension at
this layer: `rel` is `Live` of the provenance evidence (`C ∪ T` while live,
∅ once disposed), and it is constant on Nerode classes, so it adds no
information; provenance is strictly finer (a committed and a failed-only
relation have the same identity and different futures). `A_id × A_prov`
is therefore the reduced product `{(I, P) | I = Live P}`.

Being a projection, identity's transition is always induced by
provenance's. What R4-T2 settles is where it is **autonomous**, that is
fixed by the identity view and the phase alone:

| event | identity | autonomous |
|---|---|---|
| `read s` (running) | acquires `s` | yes |
| `fail` | unchanged: the attempt's pairs stay as retry relations | yes |
| `unlink s` | drops `s` | yes |
| `dispose` | drops all | yes |
| `start` (re-entry) | keeps `C`, drops the failed-only pairs (S5) | **no** |
| `ok` | keeps `T`, drops the committed pairs not re-read (T1) | **no** |

The two non-autonomous events are separated by reachable histories, and
each needs one provenance membership per pair (`∈ C` at `start`, `∈ T` at
`ok`). So the cross-term is exactly the two pruning points, and `fail`
prunes nothing. A physical identity (edges, links, subscriber membership)
is still needed for T2, S4 and cost; what R4-T2 says is that its state
must be a faithful materialization of `Live P`, updated by `stepI`, which
reads provenance only at those two events.

**R4-T3 (proved): versions with provenance.** R4-D1 is extended by
`write s`, a committed change to a source (a no-op write is no event, P1),
in every phase: P3 and P5 admit a write during an execution. The scope is an
established watcher; a computed's re-entry differs (D2) and is not covered.
The reference is a machine for one watcher. On programs the executable
contract spec can express (no write during an execution) it follows that
spec; for a write during an execution it follows R4-A5:

| field | meaning | version |
|---|---|---|
| `dep` | `dependencies`: the committed frontier with the versions it observed | v_C |
| `startv` | the committed frontier's versions when the open execution started | v_S |
| `next` | the open execution's frontier with each source's first observation (D6) | v_T |
| `retry` | the cold watcher's baselines: `next`, and `startv` for committed sources not read | v_F |
| `pend`, `init` | `executionPending`, `initialized` | — |

Its decision `due` is `prepareWatcherRun`: whether a flush now starts an
execution. A flush that is not due is no event, and `start` is admissible
only when `due` holds. After the cold gate opens the machine validates `dep`
against v_C, as the spec does. The readout is R4-T1's (phase, `Q_wake`,
`Q_owe`, `Q_val`) and `due`.

- **R4-A5 (decided 2026-12-10; CONTRACT F3).** A failed run keeps what it
  observed (P3). During an execution a committed source is judged from the
  start of the execution until the execution first reads it; that read
  replaces the baseline with the first observation (D6). A change after the
  current baseline is owed (P5), and a failure does not discharge it (F4). A
  change that a first read came after is consumed by that read. The first
  draft took the executable spec's retry snapshot, sampled at failure, which
  lets a failure consume every change made during the run. Four readings
  were compared (failure time; after a read only; P3; the runtime's) and the
  P3 reading was adopted (research/REPORT.md). `test/contract/semantics.test.ts`
  ("F3 with P3") executes the four cases. The runtime deviates on one of
  them.
- **R4-A6.** `unlink s` drops the pair's version with the pair (W3, no
  ghost relation): a change to `s` before the unlink no longer makes the
  watcher due.

The evidence is `E3 = (E, D, fresh)`: R4-T1's `E`; `D`, the relations
whose source changed since their baseline; `fresh`, no execution has
started. It computes the reference readout on every admissible history
(`t3_spec`). Its Nerode classes are exact (`t3_nerode`): R4-T1's classes;
at idle the same `fresh`; and, while running or at idle when not fresh, the
same set `D`. Every distinction is separated at once, after one `ok`, after
unlinking some sources, or after unlinking some sources and one `fail`.
Per relation:

| phase | classes |
|---|---|
| idle (not fresh) | none; committed, clean or changed; failed-only, clean or changed |
| running | none; `C ∖ T`, clean or changed; `T ∖ C`, clean or stale; `C ∩ T`, clean or stale |

So versions enter the decisions as one bit per relation, against one
baseline (`t3_versions`): two machines that agree on the provenance keys, on
`fresh` and on which relations are stale are indistinguishable whatever
versions they store. Which stored version is live:

| phase | live baseline | dead |
|---|---|---|
| idle after `ok` | v_C | — |
| running, before the first read of `s` | v_S (committed `s`) | v_C |
| running, after it | v_T | v_C, v_S |
| idle after `fail` | v_F: v_T where read, v_S otherwise | v_C |

The live baseline of a relation is picked by provenance and by the position
of the first read, not by the phase alone. A relation in `C ∩ T` carries
v_S until its first read, then v_T, never both.

Witnesses on reachable histories:

- `t3_committed_dead_running`: a relation in `C ∩ T` whose committed version
  is current and one whose committed version is out of date are
  indistinguishable. An overlap relation carries no committed shadow.
- `t3_committed_dead_cold`: after the failure, the spec's validation finds
  `a` unchanged in one history and changed in the other, and no
  continuation tells them apart.
- `t3_tentative_live`: a change after the first observation is owed after
  `ok` (P5, W2).
- `t3_retry_live`: after a failure, a change to a read source makes the
  watcher due.
- R4-A5's four cases: `t3_owed_survives` (read, change, fail: owed),
  `t3_seen_consumed` (committed, change, read, fail: consumed),
  `t3_unread_survives` (committed, never read, change, fail: owed),
  `t3_new_seen` (new source, change, read, fail: consumed).

v_C is dead from `start` on because every execution starts with the
obligation established, and the obligation survives the failure (R4-A2,
F4). The execution then either commits, and `dep` is replaced by `next`, or
fails, and the cold gate judges the baselines the execution held. The
spec's comparison against v_C after the gate opens can only set an
obligation that is already set. A representation may keep a version and
compute the bit when needed. R4-T3 says that at most one version per
relation is live at any time. At `start` the baselines of the committed
relations move to v_S, and each first read moves one of them to v_T.
`fail` keeps them. How a representation does this, and at what cost, is a
representation question that is not claimed here.

The runtime's reading differs on one case: it keeps v_S for a committed
source after the execution's first read has seen a change. That reading
would need two live versions on such a relation. This is an argument, not
a theorem here.

**R4-T4 (proved): rank with provenance (O6).** Which ordered coordinates
must a relation carry, when order is kept as ranks compared at use (§9.4,
`M_ranked`) rather than as a list? R4-D1's ordered decision is `valSet`:
the committed sources in read order (D1; D6 "in D1 order"; P4, D7). After
`ok` that is `T` in its order. After `fail` it is still `C` in `C`'s order:
the failed attempt's reads are not committed sources, and they only wake
the watcher (F3, D7). The executable spec walks the same set: once the cold
gate opens it validates the committed frontier in its order, and its
retry snapshot is only compared, never walked.

The evidence `RE` keeps per relation a membership in `C` and in `T` and two
ranks: `rC`, the position in the committed frontier, and `rT`, the position
in the open execution, assigned from a counter at the first read. `ok`
makes `rT` the committed rank; `fail` keeps `rC` and leaves `rT` unread.
`RE` represents R4-T1's evidence on every history (`rep_ev`): `rC` ranks
`C`, and while running `rT` ranks `T`. The decisions see only comparisons
of ranks, never their values. Two admissible histories are
indistinguishable exactly when their rank evidences agree on the phase, on
`C`, on every comparison of `rC` inside `C`, on `C ∪ T` at idle, and while
running on `T` and every comparison of `rT` inside `T` (`t4_nerode`). Per
relation:

| phase | relation | ranks the decisions read |
|---|---|---|
| idle | committed | `rC` |
| idle | failed-only | none: membership only |
| running | `C ∖ T` | `rC` |
| running | `T ∖ C` | `rT` |
| running | `C ∩ T` | `rC` and `rT` |

`t4_dual` is the witness: run `C = [a, b]` and `T = [b, a]`. The history
is told apart from the one with `C` reversed (after `fail`, `valSet` is
`[a, b]`) and from the one with `T` reversed (after `ok`, `valSet` is
`[b, a]`), and no single rank per relation orders both `C` and `T`. So an
evidence with one rank field, overwritten at a relation's first acceptance
in each attempt, holds `T`'s order on `C ∩ T` once the run has re-read
them, and after a failure it must widen to `⊤` or validate in the wrong
order. The dual order is transient (`t4_idle_one_rank`): at idle `rT` is
never read, so it dies at `ok` (it became `rC`) and at `fail`, and a
relation only the failed attempt read needs no rank. This answers O6: order
by (phase, rank), with `C`'s rank kept through the run, and no widening.

The theorem counts comparisons, not fields. Its general form is stated over
opaque identities (G-identity): relations have equality and nothing else,
and the two orders are two frontiers over them. Over the same relations, a
running history is determined by its committed order and its open order
(`t4_orders`: the history that committed `C₁` and has read `T₁` is
indistinguishable from the one with `C₂`, `T₂` iff `C₁ = C₂` and
`T₁ = T₂`), so `k` relations give `(k!)²` running classes. Fix `C`: any
evidence sufficient for the decisions still separates every two open orders
of the same relations (`t4_residual`). A machine that already keeps `C`, for
example as the intrusive list, must still carry an injective image of `T`'s
order, `k!` values. That is information, not a layout: the theorem does not
say the second order needs `k` pointers, a second list, a rank field, or
`Ω(d)` steps on `M_linked` (H-ord). A representation may keep one order as a
list and the other as a field, recover the open order from the tracking
prefix, or keep only where the two differ; which, and at what cost, is the
next stage's question (G-representation, §13) and is not claimed here.

For a computed the second coordinate is not needed: a failed computed
executes on its next demand without validating (D2), so `C`'s order is never
read after a failure, and while running only `T`'s order is live. R4-D1 has
one consumer kind, so this is stated, not proved. For an established
watcher P4 and D7 validate `C` after the failure even though the execution
is already owed (F4), so the validation still has effects: the order of
pulls (L-ord-1) and which error is reported.

**A second runtime deviation.** The runtime validates `C ∩ T` after a
failed watcher run in the failed attempt's order: a re-read relation moves
into the attempt's prefix, and the frontier's own order for it is not kept.
Program: a watcher reads `t`, then computeds `A` and `B`; a run after a
change to `t` reads `t`, `B`, `A` and throws; then the sources of `A` and
`B` change so that both throw. The executable spec's delivery reports `A`'s
error and the runtime reports `B`'s. Unlike F3's case, the contract and the
executable spec already decide this one, so no contract wording is needed.
`test/contract/semantics.test.ts` ("failed watcher retry preserves
committed validation order and first error") executes it as `it.fails`
until the runtime changes. It is `t4_dual` on running code: one rank
coordinate per relation cannot keep both orders.

**Where the second order lives (gate G-representation; GR-T1 to GR-T5
proved, `R4/Trial.lean`).** R4-T4 says the open order is information while
running; it does not say how much of it a representation must store. Three
classes are named, and none is chosen on cost:

- **A, explicit coordinate.** Each relation read by the open execution
  carries its place in `T` (a rank `rT`, a second link, a counter value)
  next to `C`'s structure.
- **B, reconstruction.** No second coordinate: `T`'s order is recovered
  when needed from something the runtime keeps anyway, such as the open
  execution's tracking prefix.
- **C, residual only.** Keep `C` and store only where `T` departs from it.

The measure is the residual **beyond state the runtime already has**. A
runtime keeps `C` and the cursor of its tracking walk, `κ = |T|`. Counting
the cursor as new storage would charge for it twice; leaving it out of the
base would make it free magic. So the base is `(C, κ)`, and two predicates
replace the earlier `Diverged(C, T) :≡ C ≠ T`. That predicate was wrong
while running: a run that re-reads `C` in order has `T ≠ C` until its last
read, yet no second order exists.

- `Aligned(C, T) :≡ T is a prefix of C` (semantic).
- `ResidualFree(C, κ, T) :≡ T = take κ C` (relative to the base).

Alignment alone does not fix the state: at a fixed `C`, `T = []`, `[a]`,
`[a, b]` are different open states (`t4_residual`). The cursor
distinguishes them. So `T = decode(C, κ, Δ)`, not `decode(C, Δ)`.

- **GR-T1** (`gr_t1`, `read_aligned`). With `κ = |T|`, `Aligned` and
  `ResidualFree` coincide: an aligned state needs no residual, and a first
  read of the next relation of `C` keeps it aligned and writes nothing.
- **GR-T2** (`first_divergence`, `reads_keep_divergence`, `gr_t2`). A first
  read that is not the next relation of `C` (a relation out of order, or one
  not in `C`) breaks alignment, and later reads never restore it. From then
  on every residual `δ` that is sufficient over `(C, κ)` (`SuffOver`: with
  `C` and `κ` it decides every running state) separates the state from the
  aligned state with the same `C` and `κ`, whenever `|T| ≤ |C|`. When
  `|T| > |C|` no state of that length is aligned, and only GR-T4 applies.
- **GR-T3** (`decode_resid`, `gr_t3`). The canonical residual
  `resid(C, T)` is `T` after its longest common prefix with `C`; it is empty
  exactly on aligned states, and `C`, `κ` and it decode `T`. The
  representation `Tr = (phase, C, κ, Δ)` is sufficient: equal
  representations give indistinguishable histories. So `resid` is itself a
  sufficient residual (`resid_suff`), and GR-T2 and GR-T4 apply to it.
- **GR-T4** (`gr_t4`). At a fixed `C` and `κ`, every sufficient residual is
  injective in `T`. This is R4-T4 restated over the base.
- **GR-T5** (`gr_t5`, `gr_t5_aligned`, `unlink_realigns`). `Tr.push`
  maintains the canonical residual on every history:
  - `start`: `κ = 0`, `Δ = []`.
  - `read`: an in-order first read moves only the cursor. Any other first
    read appends to `Δ`, and a re-read changes nothing.
  - `ok`: `decode` becomes the new `C`.
  - `fail`: the cursor and the order die, and `Δ` is kept only as a set,
    covering `C ∪ T` with `C`.
  - `unlink`: re-normalizes. It can shorten `Δ` or empty it: `C = [a, b]`
    and `T = [b]` have `Δ = [b]`; after `unlink a`, `C = [b] = T` and
    `Δ = []`. So alignment is monotone under reads but not under the
    lifecycle, and the residual's lifecycle includes revocation, as the
    evidence lifecycle of L-T2.12 does.

What this does not show:
- the cost of maintaining the representation: deciding `s ∈ T` at a read,
  and recomputing `resid` after an `unlink` (G-compute);
- a lower bound on the residual's size beyond injectivity;
- that class C beats A or B.

The kernel, as the second runtime deviation above describes it, splices a
re-read relation into the attempt's prefix and does not keep `C`'s order
for it. On this scale that is a base `(T, κ)` without `C`, the opposite
loss to the one `t4_residual_C` forbids.

**Composition with versions (H-vcomp; HVC-T1 to HVC-T5 proved,
`R4/VComp.lean`).** Order and versions are not independent coordinates.
`fail` rules that out: the open order dies there, and the failure baselines
stay live (`t3_retry_live`). They form a **reduced product with one shared
coordinate, the first read**. While running there is one live baseline per
relation, `B(s) = v_T(s)` for `s ∈ T` and `v_S(s)` for `s ∈ C \ T`
(R4-T3's `RM.base`, `merge next startv`). No tag says which is active:
membership in `T` decides it.

- **HVC-T1** (`hvc_t1`), shared coordinate. On every admissible running
  state, `(s, v)` is a live baseline iff either `s ∈ T` and `v` is its
  first observation, or `s ∈ C \ T` and `v` is its start version. No live
  start version on `T`, no first observation off `T`.
- **HVC-T2** (`hvc_t2_first`, `hvc_t2_reread`), fused first read. A first
  read of `s` replaces exactly the baseline of `s` by the current version
  (a `v_S` dies if `s ∈ C`, a `v_T` appears if not) and changes no other
  baseline. In the same step the order part extends `T`. A re-read changes
  nothing (P5: first observation).
- **HVC-T3** (`hvc_t3`), failure projection. `fail` keeps the live baseline
  list unchanged as the retry baseline (`v_F = B`, nothing recomputed). It
  drops the first-observation and start-version lists, so after `fail` the
  machine no longer records where each baseline came from. The order and
  the cursor die (GR-T5).
- **HVC-T4** (`hvc_t4`), success projection. `ok` makes the first
  observations the committed baseline, which is `B` restricted to `T`;
  `T` becomes `C`.
- **HVC-T5** (`hvc_t5_sim`, `hvc_t5`, `hvc_compat`), exact reduced product.
  The joint evidence `J` is `Tr` plus R4-T3's stale list `D` and `fresh`,
  with one test (`s` running and not yet in the decoded `T`) driving both
  parts of a read. It represents R4-T3's evidence on every history:
  - its order part projects to GR (the representation of R4-T1's `E`);
  - its version part is `D` and `fresh` literally.

  Equal joint evidences give indistinguishable histories, so no coordinate
  beyond `Tr` and the staleness set is needed. Reachable states satisfy a
  compatibility relation (every stale relation is live in its phase), so
  the joint space is a proper part of the naive product. Not shown: that
  every compatible pair is reachable.
- **Cross-dimensional witness** (`unlink_keeps_baseline`, on the admissible
  history `wit`, `wit_adm`). The run commits `[a, b]`; a write to `a`
  starts a run with start versions `a ↦ 1`, `b ↦ 0`; `b` is written and
  then read first (`b ↦ 1`). This gives `C = [a, b]`, `T = [b]` and order
  residual `[b]`. After `unlink a`, `C = [b] = T` and the residual is `[]`.
  The live baseline is still `[(b, 1)]` and `b` is not stale, while the
  start version `(b, 0)` is still stored, unused. Normalizing the order
  does not roll the version back.

So the first read creates one trial distinction with two projections:
order (`C → (C, T)`) and observation baseline (`v_S → v_T`). At `fail` the
order projection dies and the baseline projection stays. At `ok` both are
absorbed into the committed state. The two runtime deviations in this
section are each a wrong boundary projection of this one distinction:
- F3's case (`K`, the kernel's start-time rerun) rolls the observation
  projection back at `fail`;
- the validation-order case drops `C`'s order at the first splice.

This is stated, not proved against the runtime.

Whether this becomes one physical record per relation (seen, order
residual, baseline) is an **implementation hypothesis, not a result**:
- `seen` is already derivable from `(C, κ, Δ)`;
- `Δ` need not be a per-relation field (it can be sparse, and transient on
  the splice path);
- the baseline may already live in the runtime's edge version.

That is the next stage's question (G-refinement, §13).

**G-refinement (GRF-T1 to GRF-T4 proved, `R4/Refine.lean`).** The kernel is
compared with the joint evidence through a **shadow**: one watcher over
signal sources, with the fields its path touches:
- the dependency list in its one physical order;
- per edge, the source, `Edge.ver` and whether `gen` is the next generation
  (tentative);
- the cursor as a count;
- the flags `Busy`, `Stale`, `Dirty`, `Woken`;
- source versions, a source without subscribers not bumped.

The shadow models these paths of `read`/`miss`: the hit, the repeat of the
cursor's own source, the attach of an absent source, and the tail move. It
also models `exec`, `fail`, the commit, `write`, and the run decision of
`deliver`/`check`. Every other path (skip, near, lookup, index), `unlink`
and `dispose` is left out. Generations are a bit, not a counter. `witness`
is not a field: on this path the kernel never writes it for a watcher over
signals. The probe below confirms it is null.

- **GRF-T1** (`grf_t1`). On the hit path the list keeps its sources in
  order and only the cursor moves: an aligned run carries no order state
  beyond list and cursor. This is GR-T1 on the kernel, and why the stable
  path is cheap.
- **GRF-T2** (`grf_t2_hit`, `grf_t2_attach`). A first read stamps its edge
  with the current version (HVC-T2's per-relation step) and leaves every
  flag. In particular a `Stale` set by an earlier write survives the read
  that observed the write.
- **GRF-T3** (`grf_t3`, `grf_t3_no_refinement`), the splice collision.
  Take committed `[a, b, c]` with `c` read first, and committed `[c, a, b]`
  with `c` read first. Both are admissible and reach the same shadow state:
  the tail move of `miss` puts `c` in front and leaves no marker. Yet they
  are not indistinguishable (their `C` differs, which the decisions read
  after a failure). So no evidence sufficient for the decisions is a
  function of the kernel's state: `C`'s order is lost at the first splice,
  not kept in another field. A probe of the current `src` (bundled, run
  outside the repository) shows the two physical states equal: list
  `c a b`, every `ver`, every `gen` offset, the flags, and `witness` null on
  every source.

  The swap example `[a, b]` vs `[b, a]` with `b` read first does not
  collide: the skip path marks the passed edge `SKIPPED`, so one bit of the
  move survives (also probed). Whether such markers could keep `C` in
  general is not claimed; the tail path keeps nothing.
- **GRF-T4** (`grf_t4`, `grf_t4_sanity`), the failure projection. History:
  commit `[t, s]`, a change to `t`, then a run that reads `t`, sees `s`
  change, reads `s` and throws. That is the `it.fails` F3 witness.
  - Before and after `fail`, the edges' per-relation staleness (`ver` ≠ the
    source's version) equals the reference's stale set: empty.
  - The kernel still decides to run again, because `fail` sets `Dirty` and
    keeps the node's `Stale` from the write, and `check` skips validation
    under `Dirty`. The reference (`E3.due`, `RM.due`) says no.

  With the change after the read, both say run. So the F3 gap is not a
  missing coordinate: the per-relation coordinate is right in the edges. The
  boundary decision reads a node-level bit that over-approximates `D`: it
  is set by any write to a linked source during the run, and no first read
  clears it.

**GRF-T5, what each field carries** (from the code, the shadow and the
probes; a classification, not a theorem):

| field | carries | kind |
|---|---|---|
| cursor | `κ`, the accepted prefix | control state (free base) |
| `nextDep`/`prevDep` | one physical order: `C` while aligned, `T` then the rest after a splice | semantic, lossy after the first marker-free move |
| `Edge.ver` | the per-relation baseline (`v_C` until read, then `v_T`), plus the sentinels `UNREAD`, `SKIPPED`, `EXPIRED` | semantic + encoding bookkeeping |
| `Edge.gen` vs node `gen` | committed or tentative: whether the relation was in `C` | provenance bookkeeping (set membership, not order) |
| `witness` | a slot (indexed-pass addressing) or a computed's cause (R2 `Single`) | addressing / R2 evidence; null on the watcher-over-signals path |
| `Busy` / `Dirty` | phase / the owed run (F4) | control state |
| `Stale` / `Woken` | a wake: node-level, set by a write to any linked source | obligation, coarser than `D` (GRF-T4) |

`gen`'s information in this table is the membership bit `s ∈ C`. Any
representation that keeps `C` across the run has it. Removing `gen` is
therefore an option for a repair that keeps `C`; it is not shown here.

**GRF-T6, the repair obligation** (derived from GRF-T1 to GRF-T4 and HVC-T3;
a specification for the repair, not a proof about one):

1. **Order.** Keep enough to restore `C`'s order from the first splice that
   leaves no marker until the boundary. GRF-T3 shows the current fields do
   not, so some state must be added. GRF-T1 bounds where: the aligned path
   needs none. At idle only `C`'s order and the set are needed
   (`t4_idle_one_rank`). So once `fail` has restored `C`, the added state
   can be transient: it lives only between the first splice and `ok`/`fail`.
   A candidate is an undo journal of destructive moves, replayed at `fail`
   and discarded at `ok`; where it lives (for example the shared work stack)
   is open.
2. **Failure projection.** At `fail`:
   - restore `C`'s order;
   - drop `T`'s order;
   - keep the edges' current versions (first observations) as the retry
     baseline: undoing the order is not undoing the observations (HVC-T3);
   - keep the live set `C ∪ T`.
3. **Obligation.** After a failed run, decide the next run from per-relation
   staleness (an edge whose `ver` differs from its source), which the edges
   already carry (GRF-T4), not from the node's `Stale` and `Dirty`. In the
   witness this needs no new field. That it needs none in general is a
   hypothesis.

The hypothesis to test in the prototype: no new persistent field, transient
order state only between the first splice and the boundary, and `gen`
removable.

---

## 11. Stop-condition check

| condition | finding | verdict |
|---|---|---|
| Relational semantics does not admit a claimed unique coarsest congruence | True in general (N2, counterexample). **This document claims uniqueness only for deterministic and scheduler-uniform decisions** (N1, N1′), which is the kernel notion. | Not triggered. Recorded as a limit. |
| "Recoverable" depends on whether the full state is free | An unqualified notion would. The document defines extensional and operational recoverability, each relative to a base B, and forbids the unqualified word. | Not triggered. |
| The probe model cannot express an effectful pull | It does, as an interactive transition over `(K₀, Σ, B)` with a trace and an evidence step. Limit: a pull is atomic at the validator's level; nested strategies are not composed (O9). | Not triggered, with a limit. |
| The R2 lower bound depends on a representation assumption not following from CONTRACT/ARCHITECTURE | Every cost claim is stated under a named machine (§3.1), as ARCHITECTURE requires. R2a-LB holds for every machine whose pure probe reveals at most one change fact. Addressing bounds name their machine. The only bound specific to `M_linked` (unranked ordering, H-ord) is not claimed. | Not triggered. Resolved by making the machine a theorem parameter (O1, closed). |
| Duplication of earlier recorded results | §8 reuses a known distinguishing pair; R2a-LB at `S = D` equals the known no-evidence bound. Both are named as instances and their proofs are not restated; the new content is stated separately (§8.2–§8.3, §9.6). | Not triggered. |

---

## 12. Open questions and unresolved definitions

- **O1 (closed 2026-12-09).** No single machine is fixed. The machine is a
  parameter of every cost theorem, given as a capability record with named
  instances `M_linked`, `M_ranked` and `M_dense`. Comparisons are over pairs
  `(M, E)` (§3.1).
- **O2.** Does the actual contract contain an N2-type triple? That needs
  host-policy freedom producing pairwise-but-not-jointly compatible
  `Allowed` sets. If not, relational sufficiency collapses to the
  scheduler-uniform one for this contract.
- **O3.** Strategic against per-`u` relational sufficiency: build the
  expected counterexample.
- **O4.** I3 (kernel determinacy): audit every invariant for residual
  choices. "At most once per wave" (P3) and the sibling-order convention are
  the first candidates.
- **O5.** I2 (D6 extensionally): confirm that D6's "keeps the version" is
  read for its information content. Otherwise alternative encodings need a
  contract wording change. This document proposes none.
- **O6 (answered by R4-T4).** Rank validity after a failed attempt: widen
  to `⊤`, or order by (phase, rank)? Order by (phase, rank), provided the
  committed rank survives the run: while running, `C ∩ T` needs both ranks;
  at idle only the committed one.
- **O7.** Version against per-relation "changed" bit: is this a pure cost
  trade-off (producer write against fan-out), with equal information up to
  the strict refinement of §8.3?
- **O8.** Revoke by intersection (`Set(S ∖ {e})`, possibly `Clean`): does
  it survive gate 5 against P5 obligations inside an attempt?
- **O9.** Composing nested strategies: a pull's own validation is a
  strategy with its own evidence. Is query complexity compositional over
  the walk stack?
- **O10.** Is re-using the known R1 witness in §8 acceptable, or should
  §8 use a different minimal pair, for example ABA with a single read?
- **O11.** H-P3: is push invalidation separation-admitted rather than
  semantically required? This needs an observational-equivalence argument
  for full-cone validation and watcher polling.
- **O12.** The definition of `Runs`: the executable spec covers no writes
  inside computations. The Lean model must take its own reference semantics
  for the R1 and R2b fragments, and state where it extends the executable
  spec.

---

## 13. Lean admission list

Phase 0 is accepted. No library choice is made here. For each item:

- **kind**: semantic / query-complexity / abstraction-soundness / meta;
- **if false**: the explicit counterexample expected;
- **finite**: whether a bounded decidable model is to be checked with
  `decide` (kernel-checked; `native_decide` only for search).

### Definitions

| id | definition |
|---|---|
| L-D1 | callback interaction (`ret`, `throw err`, `call`), hidden state supplied by the environment |
| L-D2 | frame: `Prog`, `Env` (resolved external context per stimulus), `Stim`, `Ev`, `out`; reference `step`; continuation as `(Stim × Env)*`; `cont`, `Reach`, partial histories, `Allowed` |
| L-D3 | state decision `Q` as a total function into `Option V`; `none` is the inadmissible sink |
| L-D4 | evidence map; sufficiency along continuations; base-relative sufficiency and refinement over `β = K₀`; relational sufficiency over reachable fibres; strategic sufficiency |
| L-D5 | `CompletedNerodeEq`; `Distinguishes` (both decisions defined and different); right congruence over `(Stim, Env)`; refinement now; maintainability over `Ev`, plain and over a base (`MaintainableOver`: the update may read `β` before the event); non-congruence, plain and over a base |
| L-D6 | abstract domain, `γ`, `⊑`, `step`, `step#`, soundness, the operation vocabulary (no false refinement follows from soundness) |
| L-D7 **(formal: `Probe.lean`, `Machine.lean`)** | machine as a parameter: the record base, the capability record, `M_linked`, `M_ranked`, `M_dense`, capability maintenance cost; pure and effectful probes; strategies as interactive systems; `σ_ref`; correctness; `Cost`, `WC`, `C_T`. In Lean: a strategy is a well-founded interactive tree (ask a probe, continue on its answer, or stop; the model considers total strategies only), so its next step is a function of the answers so far only; legality on a machine is run-relative (only the answers actually given are followed); `run` threads the configuration and collects the probe sequence and `obs`; `WC` and `C_T` are stated as `≥ n` / `≤ n` predicates. Maintenance cost is `upkeep : U → Nat` over the model's graph updates `U`. The record base is realized per model, because the records are the model's own. |
| L-D8 **(formal: `Recover.lean`)** | extensional and operational recoverability relative to `B`. Operational at budget `c`: a strategy returns the task's decision and `E`, its decision part is correct, and its total cost is ≤ `c` |
| L-D9 | `M_R1`; `M_R2a(d)` **(formal: `R2a/Model.lean`: opaque identities `R` with a frontier `F` (`Identity.lean`), configurations, `Q_∃`, `Q_first`, the §9.2 abstractions with `γ_U` (members only; `Interval`, `Prefix` relative to `F`), the record machine with bounded evidence slots `Rep R d P N` (word = position or count up to `d`) and the steps `head`, `next`, `jump`, `rank`, representation predicates per §9.3 row, run-relative legality per capability record, `σ_ref` as a walk by `head` / `next`; calibration against the positional model in `R2a/Calibration.lean`)**; `M_R2b(d)` with a pull oracle supplied by the adversary **(formal: `R2b/Model.lean`: opaque identities over a frontier; `member` answers an entry's identity, and the order is read only by `head`, `next` and `rank` (`rank` illegal on `M_linked`); the reference walk is the contract's D1 over the frontier, a semantics, not a cost claim; the oracle's transition returns the answer, the configuration after the callbacks and the trace; the pulled source is settled; a pull of a settled source runs nothing; tokens `enter i` keep observable identity apart from probe identity. A pull also returns its marks, apart from `obs`; the evidence's mark bits are updated only from them, and `Faithful` forbids changing a settled relation without a mark. After `threw` the source is pending again (F1, D2); after `changed` / `unchanged` the oracle says whether the source is still owed (a self-invalidating write, P5). Not yet modelled: disposal of `v`, throw payloads, addressing)** |

### Theorems

| id | premises | statement | kind | if false | finite |
|---|---|---|---|---|---|
| L-T0.1 **(proved, `formal/QuantEvidence/N1.lean`)** | any frame, any readout | N1 (corrected, §2.7): `CompletedNerodeEq` is an equivalence, a right congruence over `(Stim, Env)`, refines the decision now and one-step admissibility, and contains every relation with these properties | meta | a relation with these properties not contained in it | general proof |
| (absorbed) L-T0.2 | — | N1′ is the special case where policy is part of `Env` | — | — | — |
| L-T0.3 | relational `Allowed` | N2: no unique coarsest sufficient partition, by the explicit triple | meta | — | yes |
| L-T0.4 | the same triple | pairwise disjointness is sufficient but not necessary for insufficiency | meta | — | yes |
| L-T0.5 | relational `Allowed` | per-`u` sufficiency does not imply strategic sufficiency | meta | if no counterexample exists, a proof of the converse instead | yes, once built |
| L-T1.0 **(proved, `formal/QuantEvidence/R1/Theorems.lean`, `t1_0`)** | `M_R1`, any `h` | observational link: for each mode, `execNow h = exec` iff the response to `demand` from `h` enters the body | semantic | an `h` where the state decision and the callback count disagree | general (case analysis on `step`) |
| L-T1.1 **(proved, `formal/QuantEvidence/R1/T1.lean`)** | `M_R1`, `P_R1` | `H₁`, `H₂` are reachable; `K₀` alone, `(K₀, ρLast)` and `(K₀, ρLastBusy)` each merge them; `Distinguishes execNow H₁ H₂ ε` | semantic | a projection in the list that separates them, or equal decisions | yes (closed terms) |
| L-T1.2 **(proved, `R1/Theorems.lean`, `t1_2_*`)** | `M_R1` | the first-version residual is maintainable over `K₀` on all partial histories, and `NonCongruentOver` the base without the activation's reads | semantic / meta | a δ over the reduced base | general; non-congruence by an explicit pair |
| L-T1.3 **(proved, `R1/Invariant.lean`, `R1/Theorems.lean`, `t1_3_*`)** | `M_R1` | the one-bit residual with the §8.3 table is maintainable over `K₀`, and `(K₀, b)` is sufficient for `Q_exec`; on every partial history `owes = ¬hasRun ∨ b` | semantic | a run where `¬hasRun ∨ b` disagrees with `owes` | phase invariant over partial histories, preserved per event (§8.3) |
| L-T1.4 **(proved, `R1/Theorems.lean`, `t1_4_*`)** | `M_R1` | (a) the global quiescent quotient of `≈_{Q_exec}` has exactly four classes, indexed by `(s, owes)`; (b) for a fixed `K₀` with `hasRun`, the residual quotient has exactly two classes, and one without | semantic | (a) a fifth class or a merge of two; (b) a third residual class | general, with explicit representatives |
| L-T1.5 **(proved, `R1/Theorems.lean`, `t1_5_*`)** | `M_R1`, all partial histories | `ρVer` strictly refines the bit over `K₀` (`K₀` carries the control phase and the reads so far); corollaries on busy and on quiescent histories | meta | two histories with equal `K₀` and `ρVer` and different bits; or no pair with equal bit and different `ρVer` | general; strictness by an explicit pair |
| L-T2.1 **(proved, `R2a/LB.lean`)** | `M_R2a(d)`, evidence `Set(S)`, any machine whose pure probe reveals at most one `xᵢ` (`OneFact`: each probe's answer depends on at most one coordinate) | R2a-LB: every correct strategy for `Q_∃` has worst-case cost ≥ \|S\|, attained already at the all-clean configuration. The record machine is in the class for every evidence representation, and legality is not assumed, so the bound holds for all three named machines | query complexity | a strategy with fewer probes that is correct on `γ` | general (adversary); no `decide` |
| L-T2.2 **(proved, `R2a/Semantics.lean`)** | `M_R2a(d)` | R2a-obs, restated: for every correct strategy, the behaviour of validation (its `obs` and its decision) factors through `Q_∃`; and for `d ≥ 2` there are `x`, `y` with `Q_∃(x) = Q_∃(y) = exec` and `Q_first(x) ≠ Q_first(y)`. So the first changed position is a difference no correct validation needs. (The earlier wording, about `obs` alone, was empty: with pure probes `obs` is always `[]`.) | semantic | a configuration where `Q_first` changes the behaviour | general; the witness for every `d ≥ 2` |
| L-T2.3 **(proved, `R2a/Address.lean`)** | `M_R2a(d)`, a machine with `edgeIdentity`, U as an intrusive evidence list (`IntrusiveList`) | a legal, correct strategy with at most \|S\| change-fact probes and at most 2\|S\| + 1 steps in all (the head pointer, then a probe and a link per member) | query complexity | — | general |
| L-T2.4 **(proved, `R2a/Address.lean`)** | `M_R2a(d)`, U as membership bits only (`BitsOnly`: the family of representations over all `S` differs only in the bits, and each bit is membership) | every strategy that decides `Q_∃` for every `S` and every `x ∈ γ(Set(S))` reads every relation record (its change fact or its bit) on `S = ∅`, `x = 0`; so it makes ≥ d steps there. Legality is not assumed and `jump` is allowed, so this holds on `M_dense` too | query complexity | a strategy finding the members in fewer visits | general |
| L-T2.5 **(proved, `R2a/Semantics.lean`)** | `M_R2a(d)` | the precision order `Single ⊑ Set ⊑ Interval ⊑ ⊤`, `Prefix ⊑ ⊤` (γ inclusions) | abstraction soundness | an x in a smaller γ outside a larger one | yes |
| L-T2.6 **(proved, `R2a/Semantics.lean`)** | `M_R2a(d)`, a mark event | soundness of `step#` on a mark for the current-Quant, `Set` and `Interval` transitions (the `Interval` mark compares positions: kernel work, a rank read or a scan); soundness of revoke on unlink, a filter to the surviving frontier (identities do not change, no reindexing) | abstraction soundness | an x reached by a mark that falls outside `γ(step#)` | yes |
| L-T2.7 **(proved, `R2a/Address.lean`)** | `M_R2a(d)` | Interval: every correct strategy costs ≥ span (L-T2.1); with lo and hi pointers a legal, correct strategy costs ≤ 2·span + 1; no worst-case separation from ⊤ at k = 2: for d ≥ 2 the first and last relation are distinct, and their hull is Θ(d), between d and 2d + 1, as is ⊤. The ⊤ upper bound is the reference walk: correct under every γ, legal on every machine, ≤ 2d + 1 steps (`any_ub`, `top_theta`; 2d with positional identities, `R2a/Calibration.lean`) | query complexity | — | general |
| L-T2.8 **(proved, `R2b/Order.lean`)** | `M_R2b(d)`, the adversary's token family (each pending source's callback emits `enter i`, answers a chosen `ans i`, writes nothing) | L-ord-1 as order necessity: a strategy correct for every program of the family makes exactly D1's *effectful* pulls (pulls of pending sources): the pending sources in read order up to the first decisive one, none skipped. The same holds on silent programs, which the strategy cannot tell apart. The literal form, equality of *all* pulls, is false: a second pull of a source already pulled is a pull of a settled source and runs nothing; `σ_ref` with such duplicates is correct for every oracle and pulls more (`dup_correct`, `dup_pulls_ne`) | semantic | a reordered or skipped effectful pull with equal `obs` | general |
| L-T2.9 **(proved, `R2b/Temporal.lean`)** | `M_R2b(d)`, writing programs | L-ord-2: (a) pure probes commute; (b) from cursor `i` the reference never steps below `i` (no reopening); (c) for every `i < j` some program's `pull(eᵢ)` changes the answer about `eⱼ`, and a strategy that reuses its pre-pull answer is incorrect although its effectful pulls are exactly D1's; (d) a write to a passed `eⱼ` leaves the pass's verdict and is owed to the next demand; (e) `j = i`: the answer judges the pass, a self-invalidating write is owed next; after `threw` the next demand runs the source again | semantic | the D6 counterexample, if the "iff" fails | general for (a)–(c); explicit programs at d ≤ 2 for (c)–(e) |
| L-T2.10 **(proved, `R2b/SetWalk.lean`)** | `M_R2b(d)`, the pair `(M_ranked, Set(S))`: the kernel holds S as an enumerable list (`elist`, appended in mark order, a relation appended only if its mark bit was clear, so each relation once, only relations of the frontier: `ListSound`), `member k` answers an entry's **identity**, `rank e` its position; S is sound (every unmarked relation settled and unchanged); marks name relations of `v` (`MarksOn`); for correctness, a `Faithful` oracle | the constructive strategy enumerate (with a rank read per entry) → order by rank → D1 validation, with marks arriving during the walk: after an `unchanged` pull it reads the appended entries and their ranks; a mark at a rank after the cursor joins the todo, one at or before it does not. The strategy is defined without the frontier and holds for every frontier with at most `n` relations. (a) Correct: the reference's verdict, `obs` and final state (`t2_10_correct`, via `evL` and `ev_equiv`). (b) Order: the relations it probes or pulls come in read order, on every configuration (`t2_10_order`); every mark, old or new, is in the final list, where L-T2.11's `U_next` reads it (`t2_10_kept`). (c) Cost: with k the evidence size at the end of the pass (S plus the relations first marked during it), ≤ k state probes, ≤ k pulls, ≤ k rank reads, ≤ k + 1 + #pulls list reads, ≤ 5k + 1 actions (`t2_10_cost`). Ordering is paid by the k rank reads; only work on the numbers they return is free (gate G-compute). The walk is not legal on `M_linked`, and no bound for ordering a sparse Set there is claimed (H-ord) | query complexity | — | general |
| L-T2.11 **(proved, `R2b/Continuation.lean`)** | `M_R2b(d)`, a `Faithful` oracle (a settled relation changes only together with a mark), the reference pass at cursor i, `pull(eᵢ)` | continuation equivalence: validating only `U_next = Prefix(i) ∪ marks`, in read order, with marks added as they come, gives D8's full ordered revalidation's verdict, `obs` and final state. The proof does not use the pull's outcome; D8 is the throw case | semantic + abstraction soundness | a configuration where a skipped relation would have been pulled | general |
| (not admitted) H-ord | `M_linked` | Ω(d) to order k ≥ 2 members | — | — | not claimed; a statement about `M_linked` only |
| (deferred) L-T2.12 | named pairs | comparative cost of `(M_linked, Single)` against `(M_ranked, Set)`, including rank maintenance. Returning to it also requires the **evidence lifecycle**: in `M_R2b` `mark` and `elist` only grow, which proves one validation episode but is not a steady state (over a long life k → d and the sparse bound is lost). Define acquire/mark → validate → consume/revoke, and prove that cleaning the list keeps it sound (it composes with L-T2.6's revoke and O8). Not a separate gate: part of L-T2.12 | query complexity | — | after R4, after gates G-slots, G-identity and G-compute, with the evidence lifecycle |
| R4-D1 **(defined, `formal/QuantEvidence/R4/Model.lean`)** | one consumer, sources `S` | reference provenance model over histories: `committed`, `lastFailed`, `current`, `phase`; decisions `Q_wake`, `Q_owe`, `Q_val`; assumptions R4-A1 to R4-A4 (§10.1) | definition | — | — |
| R4-T1 **(proved, `R4/T1.lean`)** | `R4-D1`, the phase as base | the one-slot evidence `E = (phase, C, T)` (`T`: the failed attempt's reads at idle, the open execution's reads while running; `start` empties it) computes the reference on every admissible history (`ev_spec`). Its Nerode classes are exact (`t1_nerode`): two histories agree on phase, `wake`, `owe` and `valSet` after every common admissible continuation iff same phase, same `C` in order, and at idle the same set `C ∪ T`, while running the same `T` in order; every distinction is separated at once or after one `ok`. Corollaries: while running `lastFailed` is dead (`t1_failed_dead`); at idle, whether a committed relation was re-read by the failed attempt does not matter (`t1_reread_forgettable`) | semantic | a decision that needs a distinction the evidence drops | general |
| R4-T2 **(proved, `R4/T2.lean`)** | `R4-T1` | identity is a projection of provenance: `rel = Live (ev h)` and constant on Nerode classes (`t2_projection`, `t2_no_extra`), provenance strictly finer (`t2_strict`); a materialized identity updated by `stepI` stays `Live` (`t2_materialized`); the identity view is autonomous at `read`, `fail`, `unlink`, `dispose` (`t2_autonomous`; `fail` keeps it unchanged) and not at `start` and `ok`, on reachable histories (`t2_cross_start`, `t2_cross_ok`): the cross-term is exactly the two pruning points | abstraction soundness | — | general |
| R4-T3 **(proved, `R4/T3.lean`)** | `R4-T1`, R1; one established watcher; assumptions R4-A5 (CONTRACT F3), R4-A6 | versions with provenance. The evidence `E3 = (E, D, fresh)` computes the readout of a reference machine (v_C in `dep`, v_S start versions, v_T first observations, v_F cold baselines, `due` = `prepareWatcherRun`) on every admissible history (`t3_spec`); exact Nerode classes (`t3_nerode`); versions enter only as one staleness bit per relation against one baseline (`t3_versions`). The committed version is dead while running, including on `C ∩ T`, and after a failure (`t3_committed_dead_running`, `t3_committed_dead_cold`); the tentative and failure versions are live (`t3_tentative_live`, `t3_retry_live`); R4-A5's four cases (`t3_owed_survives`, `t3_seen_consumed`, `t3_unread_survives`, `t3_new_seen`) | semantic | a decision that needs a second version on one relation | general |
| R4-T4 **(proved, `R4/T4.lean`)** | `R4-T1`, R2 (ranks compared at use, §9.4) | rank with provenance (O6). The evidence `RE` (memberships, `rC`, `rT`, counter) represents R4-T1's evidence on every history (`rep_ev`); exact Nerode classes read through rank comparisons (`t4_nerode`): `rC` inside `C` always, `rT` inside `T` only while running; `rT` is dead at idle (`t4_idle_one_rank`); `C = [a, b]`, `T = [b, a]` needs both orders and no single rank orders both (`t4_dual`). Generalized over opaque identities (G-identity): a running history is determined by the pair (committed order, open order), `(k!)²` classes on `k` relations (`t4_orders`, `t4_orders_frontier`); at a fixed `C` every sufficient evidence is injective in `T`'s order (`t4_residual`). No claim on how or at what cost the second order is stored | semantic | a decision that reads `T`'s order at idle | general |
| (gate) G-slots | asymptotic families of machines and representations | the slot counts `P`, `N` of `Rep d P N` are fixed outside the quantification over `d` (a family is `∀ d. Rep d P N` for constant `P`, `N`). Today this is a meta-condition: each theorem fixes `P`, `N`, but the types do not forbid a family with `P(d) = d`. No result of R2a depends on it (the upper bounds use one or two pointer slots; `BitsOnly` forbids carrying `S` in the slots). It must be made formal before any comparison of families of machines as `d` grows | definition | — | before L-T2.12 |
| (gate) G-identity **(closed 2026-12-10, `Identity.lean`, `GIdentity.lean`)** | `M_linked`, H-ord | before the gate, a relation's identity in `M_R2a`/`M_R2b` was its read-order position, so rank access was free and the model was `M_ranked`/`M_dense` by construction. Closed by: (1) relation identity in R2 is opaque, a type with equality only (the grep gate `formal/gid-gate.sh` checks the generic files); (2) the read order is an explicit object (`Frontier`), `rankOf`/`head`/`next` its meta-functions; (3) no strategy obtains a rank except through `rankAccess` or traversal: only `rank` answers a position (`ans_pos`, `sem_pos`), and a run legal on `M_linked` reads no rank and makes no `jump` (GID-T1: `gid_t1_a`, `gid_t1_b`); (4) L-T2.1 – L-T2.11 hold over opaque identities, and the calibration `R = Fin d` recovers the positional `Q∃`, `Q_first`, regions, `dom`, the reference and L-T2.1 (`R2a/Calibration.lean`); (5) L-T2.10 pays ≤ k rank reads on `M_ranked`, and its walk is not legal on `M_linked` (`setWalk_ranked`, `setWalk_not_linked`); (6) no bound for ordering a sparse Set on `M_linked` is claimed (H-ord); (7) R4-T4's dual-order necessity is stated over the same opaque identities (`t4_orders`, `t4_residual`) | definition | — | before H-ord or L-T2.12 |
| (gate) G-representation **(GR-T1 to GR-T5 proved, `R4/Trial.lean`)** | R4-T1, R4-T4; base `(C, κ)` with `κ = |T|` the tracking cursor | the residual an open execution needs beyond `C` and the cursor (§10.1). `Aligned(C, T)` (prefix) and `ResidualFree(C, κ, T)` coincide at `κ = |T|` (GR-T1); the first out-of-order or new first read breaks alignment, reads never restore it, and any residual sufficient over `(C, κ)` separates a diverged state from the aligned one with the same base (GR-T2, `|T| ≤ |C|`); the canonical residual (`T` after its longest common prefix with `C`) with `(phase, C, κ)` is sufficient (GR-T3) and every sufficient residual is injective in `T` at fixed `(C, κ)` (GR-T4); `start`, `read`, `ok`, `fail`, `unlink`, `dispose` maintain it, `fail` keeps it as a set, `unlink` re-normalizes and can empty it (GR-T5). Classes A, B, C named; none chosen on cost; maintenance cost not claimed (G-compute) | semantic + abstraction soundness | — | before any claim on the cost of keeping both orders |
| H-vcomp **(HVC-T1 to HVC-T5 proved, `R4/VComp.lean`)** | R4-T3, G-representation | order and versions form a reduced product with the first read as shared coordinate (§10.1): membership in `T` selects the live baseline (`v_T` on `T`, `v_S` on `C \ T`), no tag (HVC-T1); a first read replaces exactly that baseline, a re-read nothing (HVC-T2); `fail` keeps the baseline list unchanged as `v_F` and drops its provenance (HVC-T3); `ok` commits `B` restricted to `T` (HVC-T4); the joint evidence `(Tr, D, fresh)` represents R4-T3's evidence, is sufficient, and its reachable states satisfy compatibility (a stale relation is live) (HVC-T5); `unlink` re-normalizes the order residual without rolling the baseline back (`unlink_keeps_baseline`, admissible). Not shown: every compatible pair reachable | semantic + abstraction soundness | a reachable state with a live `v_S` on `T` | general |
| (gate) G-refinement **(GRF-T1 to GRF-T4 proved, `R4/Refine.lean`)** | a shadow of the kernel for one watcher over signals (list order, `Edge.ver`, tentative `gen` bit, cursor, `Busy`/`Stale`/`Dirty`/`Woken`; hit, repeat, attach, tail move; `exec`, `fail`, commit, `write`, `deliver`/`check`) | the aligned path needs no order state beyond list and cursor (GRF-T1); a first read stamps the edge and leaves the flags (GRF-T2); committed `[a, b, c]` and `[c, a, b]` with `c` read first reach one shadow state, are not indistinguishable, so no sufficient evidence is a function of the kernel's state (GRF-T3; the real kernel's states probed equal, `witness` null); in the F3 witness the edges' staleness equals the reference's (empty) while the kernel's flags decide to run again (GRF-T4). GRF-T5 (field classification) and GRF-T6 (repair obligation) are specification text (§10.1) | refinement | — | before the runtime repair |
| (gate) G-compute | `Ord(S)` claims | the probe model charges probes only; strategy-internal work (sorting, heap maintenance) is free in it. A claim such as `Ord(S) = O(k log k)`, or the open `O(k)` question for integer ranks, needs a computation-cost layer: a RAM charge on strategy steps, or the todo as a data structure with charged operations | definition | — | before any `Ord(S)` bound is stated as a theorem |
| (deferred) R4 | — | product soundness and componentwise transitions (§10) | abstraction soundness | — | after R2 |

**Order of formalization.**

1. **First stage (admitted):** L-D1 to L-D6, the `M_R1` part of L-D9,
   L-T0.* and L-T1.*. Nothing else.
2. **After review of the first stage:** L-D7, L-D8, the rest of L-D9, and
   L-T2.*. Interval and other k-cause evidence come only here. Within R2a:
   semantics and `γ` first (L-T2.2, L-T2.5, L-T2.6), then representation and
   legality (L-T2.3, L-T2.4, L-T2.7). R2b (L-T2.8 onward) only after R2a has
   been reviewed. `Word` (a position or count up to `d`) is R2a's scalar; if
   R2b needs logical versions, they get their own type rather than a wider
   `Word`.
3. R4 comes after review of R2. **Status (2026-12-09):** R1 closed; the R2
   semantic and query core (L-T2.1 to L-T2.11) closed; L-T2.12 deferred
   until the machine-family layer (its row); next is R4, from R4-D1
   (§10.1). Within R4: the reference model first, then the failure, wake
   and prune decisions (R4-T1), then the product hypothesis (R4-T2), then
   the compositions with R1 and R2 (R4-T3, R4-T4). R4-T1 to R4-T4 are
   proved. **Runtime conformance (2026-12-10):** one known runtime
   conformance gap against the clarified F3/P3 semantics, and a second
   against the contract as written, found by R4-T4 (validation order and
   first error after a failed watcher run, §10.1). Each is captured by an
   expected-failure contract test. A green CI run does not mean the runtime
   conforms to the contract. **G-identity (2026-12-10):** closed (its
   row): R2 is stated over opaque identities, with the positional model as a
   calibration instance, and R4-T4 over the same identities. Next is
   G-representation: GR-T1 to GR-T5 proved (the residual beyond `C` and
   the cursor; no class chosen on cost). H-vcomp: HVC-T1 to HVC-T5 proved
   (order and versions as a reduced product over the first read).
   G-refinement: GRF-T1 to GRF-T4 proved on a kernel shadow. Both runtime
   gaps are localized: `C`'s order is lost at a marker-free splice, and the
   failure decision reads a node bit instead of per-relation staleness.
   Next is a prototype against the GRF-T6 obligation (the runtime freeze
   still holds; a prototype needs the user's decision). H-ord is not
   claimed.

(`M_R1`, `M_R2a`, `M_R2b` name semantic models; `M_linked`, `M_ranked` and
`M_dense` name machines.)
