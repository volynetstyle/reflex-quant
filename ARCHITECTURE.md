# Quant architecture and research rules

## Research objective

Quant is an experiment in deriving the **smallest known runtime architecture implied by the Quant contract**.

It is not:

- a feature-complete signals library;
- a smaller clone of any existing runtime;
- an Alien Signals compatibility layer;
- a collection of useful reactive features;
- a framework runtime.

The research question is:

> Given the frozen Quant contract (semantic invariants plus structural bounds), what is the smallest known mechanism set that realizes them?

“Smallest” is always relative to the declared contract, structural bounds, and machine model. It does not mean minimum line count, minimum API surface, or minimum object size in isolation.

The frozen obligations are in [CONTRACT.md](CONTRACT.md).

## Order of evidence

1. Semantic invariants, as executed by `test/support/contract-spec.ts`.
2. Structural bounds, as encoded by graph-integrity, complexity, allocation, stack-depth, and bounded-work tests.
3. Research evidence in `research/LOG.md` and `research/REPORT.md`.
4. Performance evidence from controlled benchmarks and structural counters.
5. Other runtimes (Alien Signals, Vue, Preact, Solid, proposed standards).

Other runtimes are counterexample generators and workload sources. They create no obligations.

## Architectural boundary

Quant separates four concerns.

### 1. Kernel mechanism

The kernel consists of the graph representation in `src/graph.ts` and the
machine in `src/kernel.ts` and `src/write.ts`. The graph holds node and edge types, flags and
local intrusive-list operations. The machine owns execution context,
dependency tracking, propagation and validation, including the work stack.
`src/write.ts` holds the first step of a propagation, `write`, and in front of it the
public `set`, which delivers what the write scheduled. `set` belongs to the host and
is the only caller of `write`, so both stand in one module above the host, `set`
first ("What a build may change"). `write` itself uses nothing of the host.
The release build bundles these into a standalone module per format, with
research instrumentation and development diagnostics eliminated; a separate
development build keeps the diagnostics. The release check verifies these
properties and that only the development build diagnoses a precondition. It also
verifies that every binding nothing assigns is a constant in the bundle
(`scripts/bundle.mjs`), which the engine folds.

The kernel mechanism owns facts intrinsic to maintaining the reactive dependency graph and satisfying the selected contract:

- dependency relations and graph integrity;
- exact dynamic dependency tracking;
- relation uniqueness;
- invalidation evidence;
- lazy validation and recomputation;
- change/cutoff detection;
- failure bookkeeping required to preserve committed reactive evidence;
- graph-safe disposal primitives;
- bounded traversal and stack-safety;
- notification of the host when externally scheduled work becomes eligible.

A mechanism belongs here only when a semantic or structural obligation forces some mechanism of that kind.

#### State lifetime in the current construction

Persistent state must carry a fact needed after the current phase that cannot
be reconstructed from graph topology, execution context or committed evidence
within the structural bounds. A recoverable phase fact does not need a node
field (research/LOG.md, entry 43). It may be a flag where a flag is what the
kernel already tests at that point: `Indexed` shares one mask with what else a
run may leave to do.

- Nodes and edges retain graph relations, semantic state, observed versions
  and committed/tentative evidence (the low bit of `Edge.ver` and, at rest, its
  tag; [lemma](CONTRACT.md#implementation-lemma-for-births)). A read writes over
  the tag, so a run after a failure holds the tagged edges on the shared work
  stack. That is a fact of one run, and it ends with the run.
- `Fell` says that a node's last run failed. No edge of a watcher tells whether
  a failed run left a committed computed pending, so the fact is kept.
- `active` and `cursor` belong to one execution, and `cursor` is its first
  unread edge. Nested execution saves and
  restores both on success and failure; `untracked` suspends `active` while
  preserving the enclosing cursor.
- An indexed pass owns the slots of all sources in its list, which `Indexed`
  says while it runs. The displaced-edge stack restores the slots of an
  enclosing execution before that one resumes.
- All remaining `UNREAD` edges form a continuous dependency suffix. An `UNREAD`
  edge therefore certifies that everything after it is marked as well: a read
  asks the edge at the cursor, and a marking walk ends at the first one it meets.
  Consuming, moving or inserting an edge preserves this shape; failure prunes
  tentative edges without breaking it.
- Once the live pair is identified, its `SKIPPED` tag certifies that it is
  unread in the current execution, even after a failure or its source's
  version wrap.
  [Implementation lemma](CONTRACT.md#implementation-lemma-for-skipped)
- The shared work stack stores an existing `Edge` for each suspended walk,
  displaced slot or held tentative edge. `edge.from` already identifies the
  displaced source, and `edge.to` tells a held edge of the running node from a
  displaced slot, which belongs to another reader.

These are implementation lemmas of the current construction, not a proof that
every correct runtime must use this representation. `Edge.ver` carries an
observed version or a marker, and with a version the bit that says whether the
run which observed it made the edge. Watcher delivery remains a
separate kernel/host protocol: `Woken` and `Queued` are not merged by these
tracking lemmas.

### 2. Reference host policy

`src/host.ts` owns policy required to realize the selected watcher contract:

- watcher delivery;
- queue ownership and draining;
- cleanup execution lifecycle;
- retry delivery required by the contract;
- batching where the contract says batching defers watcher execution.

Here **cleanup lifecycle** means only the observable lifecycle of one watcher required by the selected contract: when its previously returned cleanup is consumed, whether it runs tracked or untracked, and its ordering relative to rerun or disposal.

It does **not** mean ownership of multiple effects, cleanups, resources, components, or scopes. Deciding that a component, scope, or parent effect owns other reactive objects is framework/lifecycle policy and remains outside the Quant boundary.

The host may decide **when** eligible watcher work runs. The kernel decides only **what reactive evidence exists** and when the host must be notified.

**Host precondition: the wake hook is not reentrant.** The kernel calls the hook installed with `onWake` from inside `write` and `mark`, in the middle of a propagation whose flags, witnesses and work stack are not yet consistent. The hook must run no user code and call no kernel operation (read, write, validation, execution, disposal) synchronously; it may only record the watcher for later delivery, as `host.ts` `wake` does. Every soundness argument for the certificate and every tracking bound treats `mark` as one step that user code cannot interleave. The public API installs only the reference host, so no program can break this; a different host must keep it. The development build does not diagnose it.

Do not move scheduling, ownership, or lifecycle policy into the kernel merely because another runtime does so.

### 3. Surface API

`src/index.ts` exposes the existing machine through handles and convenience operations.

The surface must not invent new reactive semantics.

An ergonomic API difference is not evidence for a new kernel mechanism.

### 4. Framework and application policy

The following are outside the Quant research boundary unless a new contract or structural obligation explicitly brings them in:

- effect scopes;
- nested-effect ownership;
- component or subtree lifetime;
- ownership of groups of effects, cleanups, or resources;
- DOM/render scheduling;
- framework execution contexts;
- asynchronous resource semantics;
- loading, pending, or blocker protocols;
- retry delays, backoff, authentication, or error UI policy;
- transactional/forked application state;
- manual invalidation APIs for mutable containers;
- automatic liveness or dependency-cone suspension.

A watcher executing its own previous cleanup according to the selected contract belongs to the reference host. A framework deciding **which larger owner controls that watcher or cleanup** does not.

These may be good designs. That does not make them consequences of the Quant contract.

## Admission rule for a core mechanism

A new persistent field, state bit, relation field, index, edge class, global register, traversal phase, lifecycle rule, or algorithmic subsystem counts as a **mechanism**.

Do not add a mechanism unless all of the following are recorded:

1. **Obligation**  
   Name the semantic invariant or structural bound that must hold.

2. **Witness**  
   Provide a minimized program, graph, or workload that violates the obligation without the mechanism.
   A window that opens only when the engine refuses a call (native stack exhaustion) is not a witness: that state lies outside the contract. Such a window is evidence for a research probe only.

3. **Failure mode**  
   Show exactly what breaks: observable semantics, graph integrity, uniqueness, asymptotic work, retained memory, allocation bound, or stack-depth bound.

4. **Alternatives**  
   Consider simpler repairs. A mutant killed by a test proves that the current implementation needs a replacement for that behavior; it does **not** prove that the removed implementation mechanism is uniquely necessary.

5. **Minimal repair**  
   Prefer the smallest known mechanism satisfying the obligation under Quant's machine and cost model.

6. **Layer**  
   State why the repair belongs in the kernel rather than the host, surface, or framework layer.

7. **Evidence**  
   Add the test, structural counter, proof argument, or benchmark that keeps the claim falsifiable.

### Admission on asymptotic separation

A mechanism whose removal breaks no invariant and no bound S1–S8 has no obligation in the sense of item 1. It is not admitted as a consequence of an existing bound, and its record must not present it as one. It may enter the kernel on one ground only:

> There is a semantically admissible family of graphs, the one the mechanism is meant for, on which the runtime evidence it keeps avoids a repeated search or a repeated validation of dependencies, and on which the baseline and the candidate have different asymptotic cost.

- The separation is proved, not measured: an upper bound for the candidate, and a lower bound or an explicit worst case for the baseline, with the input size, the unit of work and what is excluded.
- An experimental advantage at fixed graph sizes is not enough on its own.
- The kernel stays correct without the mechanism, and its record says so.
- Benchmarks answer the next question: whether constant overheads, including those on the negative controls, have eaten the separation in this implementation.

Items 2–7 still apply, with the asymptotic family in place of the obligation. The chain of evidence is: semantic necessity (what the contract makes the runtime decide) → runtime evidence (what must be kept to decide it cheaply) → asymptotic separation (a proved difference in cost on the admissible family) → empirical viability (benchmarks and negative controls).

Example: the causal certificate. On a computed with d committed dependencies whose STALE comes from one marked edge, the ordered D1 walk checks Θ(d) edges, and without the identity of that edge any validator needs d inspections in the worst case. With the certificate the walk at that node does O(1) checks in the number of other, settled dependencies (at most 4 in the current kernel's accounting, an implementation remark rather than the claim). Removing it leaves the kernel correct (research/LOG.md, "Causal certificate" and "Certificate soundness and contract wording").

If no semantic or structural witness exists, reject the mechanism from the derived core.

## Semantic-neutral optimizations

A local optimization may be accepted without being a derived mechanism when it:

- preserves the exact semantic contract;
- lets what the runtime knows (a mark, a version, a certificate) change what an answer costs, never which answer it is or which callbacks run for it;
- preserves all structural bounds;
- introduces no new observable lifecycle or ownership semantics;
- introduces no new persistent semantic state unless independently justified;
- has repeated measurement evidence for a material improvement.

Examples include bounded fast paths, proven absence shortcuts, pointer cleanup that prevents garbage retention, and equivalent machine-code reshaping.

Such optimizations must be classified as **optimization**, not counted as mechanisms forced by the contract.

A benchmark win can choose between admissible implementations. It cannot expand the semantic contract.

## Truthful transient state

A transient flag says what is true at every point of normal execution:
BUSY while an activation exists, QUEUED while a watcher holds a queue slot.
Where two normal-path orders cost the same, store the flag before the call
that could fail, not after it. A failed body ends its activation (BUSY off,
the owed run stored) before `fail` cleans up. A woken watcher grows the
ring and takes its slot before it is flagged QUEUED. A delivered watcher
leaves the ring and loses QUEUED before the delivery runs user code.

These are **conventions**, not a recovery guarantee. They also leave the
runtime less stranded when an operation is interrupted, but only because
they cost nothing. Robustness after a failure outside the contract never
justifies a hot-path branch, a `try/finally`, a queue hop, a continuation
or a field. Each of those needs a semantic or structural obligation under
the admission rule. `research/stack-commit-points.mjs` observes how the
runtime degrades at the native stack limit; it is no admission criterion
(research/LOG.md, "RQ6 closed").

### Hot-path access discipline

Resolve a decision from the cheapest evidence already available: local
values and comparisons first, then fields of a node or edge already in hand,
then dependent pointer loads, bounded searches, whole-list walks and allocation.
This is a design order to verify on the target engine, not a universal CPU
cost table.

Reuse a loaded field or known relation while it remains valid. Check whether
a traversal already holds a node before chasing another edge back to it. Avoid testing
a field twice when the first result can directly select the action. Keep
extra work for misses out of the stable read path.

A user callback, nested evaluation, wake hook or cleanup can mutate the graph,
flags and cached values. Reload mutable facts after those boundaries unless
an invariant proves the saved value is still valid. Do not move a sibling load
before a callback that can unlink that sibling.

Count source accesses and inspect emitted/optimized code separately: an engine
may already eliminate a repeated load, while an extra local or parameter can
change compilation. Compare production bundles repeatedly, including narrow
stable reads and negative controls, before accepting a hot-path reshape.
Record regressions and rejected candidates with the evidence for the result.

### What a build may change

An application minifies the published file again. That changes no answer, and it
may still change the time: by an allocation that was not there, by a function that
is small enough to inline now, by a comparison the engine has no short form for
(research/LOG.md, "What an application's minifier does to a write"). So the
properties a hot path was built for have to outlive the usual tools: esbuild,
terser, swc and rolldown with their defaults. No other transformation is promised
anything.

- **A function with one caller stands after it, or is part of it.** A minifier may
  put a function that is declared first into its only caller, as a closure made at
  every call. It cannot do that with a constant which the caller names before it
  exists.
- **A comparison costs the same loosened.** `x !== x` becomes `x != x`. Where values
  of several types come by, ask for the type first.
- **A function that has to stay a call stays one after it has been shortened.** V8
  offers no other way to say so than its size, so the size is checked after the
  minifiers, and it comes from code the function needs, never from padding.

`npm run test:bench` checks this in five steps, each apart from the others: the same
answers, no function made inside another, no byte more allocated in any operation,
the sizes, and the room in a caller. Time is measured (`bench/engines`), not
guarded.

### Who pays for an asymptotic mechanism

**If a mechanism improves the asymptotics, try to charge its overhead only
where the asymptotics have already collapsed.** There a constant is small next
to the work saved. Everywhere else it is a pure tax.

- Keep the general path as it was without the mechanism. Consult the mechanism
  only where there is work it can skip.
- Move unavoidable bookkeeping from the general path to the moment of use.
- Measure negative controls: workloads where the mechanism cannot help.

Example: a causal certificate lets validation skip settled sources. `pull`
walks from `firstDep` and asks for the certificate only after a settled
source that has more sources after it. Chains and single-source nodes
never ask. An ablation put the remaining price in `mark`, which recorded the
cause for every computed (research/LOG.md, "Certificate on demand"). `mark` now
skips the cause of a node with one dependency, read off the marking edge's own
neighbours (research/LOG.md, "T1").

## Conventions

An implementation choice may remain for determinism or reproducibility even when the contract does not require it.

Examples include unspecified sibling ordering.

Classify these as **conventions**.

A convention:

- is not a semantic invariant;
- is not evidence of a required mechanism;
- must not be counted in the derived mechanism basis;
- may be changed if semantic and structural obligations remain intact.

Tests that intentionally pin a convention must be identified as representation or convention tests, not semantic proofs.

## External runtimes

Treat Alien Signals, Vue, Preact, Solid, TC39 Signals, and other systems as **counterexample generators and alternative-design evidence**, not specifications.

When another runtime has a feature Quant lacks:

1. identify the problem the feature solves;
2. express that problem as a minimal witness;
3. determine whether the witness lies inside Quant's selected contract or structural model;
4. if it does not, make no architectural change;
5. if it does, derive the smallest repair independently.

Do not import a solution before establishing that Quant has the problem.

Feature parity is explicitly not a goal.

## Contract boundary

Only behavior stated in the Quant contract, or a declared structural bound, creates an obligation. A feature existing elsewhere does not.

Distinguish:

- reactive graph semantics;
- observable watcher semantics in the contract;
- structural/runtime constraints;
- host scheduling policy;
- integration helpers;
- framework policy.

## Minimality claims

Use precise language.

A successful ablation means:

> this implementation, with this mechanism removed and no replacement, violates a named obligation.

It does not by itself mean:

> every correct implementation must contain this exact mechanism.

Prefer claims such as:

- “required by the current architecture under the stated cost model”;
- “smallest known repair for this witness”;
- “the contract requires equivalent information”;
- “a per-relation fact is required by the lower-bound argument”.

Reserve stronger necessity claims for cases with an actual lower-bound or representation-independent argument.

## Classification of changes

Every nontrivial change should be classified as one of:

- **semantic mechanism** — required by the selected observable contract;
- **structural mechanism** — required by a graph/resource/asymptotic bound;
- **optimization** — semantics-preserving constant-factor improvement;
- **convention** — deterministic representation choice not required by the contract;
- **implementation lemma** — needed only by the chosen construction, not by the contract;
- **safety contract** — chosen guarantee against lost execution, graph corruption, or stack death;
- **development diagnostic** — detects the breach of a precondition in the development build only; compiled out of the production build, so it is no mechanism and is not counted in the mechanism basis;
- **host policy** — scheduling or single-watcher lifecycle realization outside graph semantics;
- **surface API** — exposes existing semantics only;
- **framework/application policy** — ownership or behavior not implied by the selected contract;
- **out of scope** — useful behavior unrelated to the research question.

Do not silently promote an optimization, convention, host policy, or framework policy into a derived mechanism.

## Research workflow

Before implementing a proposed mechanism:

- locate or construct its witness;
- identify its exact semantic source or structural obligation;
- classify the violated obligation;
- test the simpler machine without it;
- consider alternative repairs;
- implement the smallest surviving repair;
- add the evidence to `research/LOG.md`;
- update `research/REPORT.md` if the mechanism basis or architectural claim changes;
- add or update semantic/structural tests before using benchmarks as evidence.

`research/mutants.mjs` is evidence about necessity within the tested architecture. It is not an oracle of universal architectural necessity.

## Performance rule

Performance work happens **inside** the admissible semantic and structural design space.

Do not:

- weaken semantics to win a benchmark;
- add framework semantics to match a competitor benchmark;
- introduce an index, cache, ownership model, or lifecycle rule solely because another runtime uses it;
- treat a competitor's faster behavior as evidence that Quant is missing a feature.

First determine whether the performance problem exists under Quant's own obligations. Then optimize that problem.

> Benchmarks select among admissible implementations; they do not define the admissible semantics.

### Exceptional paths

> Exceptional paths must be correct and free of pathological complexity, but they must not dictate the design of the hot path.

An exceptional path is one that programs do not live on: a run that throws, the
same run throwing again, recovery, disposal inside a run.

- **Correct** without exception: the contract holds there as it does everywhere.
- **No pathological complexity:** its work is bounded by what the exceptional runs
  themselves have read or made, it retains nothing, and it gives back the
  capacity it took. Counters and tests hold this, not timings.
- **No say in the hot path:** no field, load, test or store is added to a usual
  read, write or run to make an exceptional path faster. If only correctness needs
  one, the admission rule applies.

A constant factor lost there is recorded and not repaired. Example: a run after a
failure holds each tentative edge in a slot of the work stack. Holding them in
rows made wide repeated failures faster and was taken out again: it cost a flag, a
second walk and one more rule, and nothing was wrong without it
(research/LOG.md, "Tentative edges on the work stack").

## Examples

`effectScope` and nested-effect ownership solve lifetime-management problems. They are not implied by Quant's dependency-graph contract.

A watcher running the cleanup returned by its own previous successful execution is different: cleanup ordering is part of the selected watcher contract and is therefore implemented by the reference host.

Transactional pending writes change the semantics of batching and source commitment. They are not an optimization of Quant's current write semantics.

A generic “became unwatched” event may be useful in other signal systems, but usefulness alone does not admit it. The Quant contract admits retained dependency subscriptions; Quant needs an independent semantic or structural witness before introducing liveness semantics.

Clearing pointers from detached edges does not add reactive semantics. If stale intrusive pointers retain garbage across collections, severing them is a structural/resource-correctness repair.

A cheap exact fast path that avoids an expensive fallback without changing any answer is an optimization, not a new semantic mechanism.

## Working principle

> Competitors are sources of counterexamples, not sources of obligations.

## Non-goal

Do not make Quant more capable merely because capability is available.

The experiment succeeds when unnecessary machinery can be removed while the declared obligations remain true.
