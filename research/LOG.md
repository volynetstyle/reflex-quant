# Design log

One entry per mechanism, in the order the tests forced them. Each entry
names the counterexample (a test, probe or mutant in this package), the
invariant it violates, the repair, the alternative rejected and the cost.
Mutant ids refer to `research/mutants.mjs`; probe ids to
`test/support/probes.ts`.

### 1. Versions on nodes and relations

- **Counterexample:** P6 (direct ABA, 0 → 1 → 0 between runs: the watcher
  must run); `semantics.test.ts` "a write to a not-yet-read source during
  the run adds no rerun".
- **Invariant:** change is a version fact, not a value fact (spec); exact
  cutoff for a push into a running pass (L2, L3).
- **Repair:** `node.version` bumps on every `Object.is`-visible change; each
  relation stores the version its consumer read. Push only marks STALE;
  validation compares versions in read order and stops at the first change.
- **Rejected:** value snapshots (ABA); Reflex's `Changed` on direct push
  plus one-step push, which needs a prefix classifier (stamps) to decide
  whether a push into a running pass hit an already-read source. Mutant
  `direct-dirty-running` is that classifier missing: killed.
- **Cost:** one node field, one relation field, one store per tracked read.

### 2. Read-ordered dependency list with a cursor

- **Measurement:** a stable trace must cost one comparison per read, no
  allocation, no lookup (`structure.test.ts` "stable graph").
- **Invariant (derived):** existential validation does no wasted work only
  if the list order is the last read order: a source is refreshed only when
  every earlier one is unchanged, so a deterministic re-execution would read
  it anyway.
- **Repair:** `deps` in read order, `cursor` = last accepted relation; a
  read compares the next relation's source. Doubly linked, so a relation
  moves to the cursor in O(1).
- **Cost:** `cursor` node field, `prevDep`/`nextDep` relation fields.

### 3. Exact membership: slot index and displaced cells

- **Counterexample:** duplicate after prefix (P0..P127 then P32); old twin
  (a nested pass subscribes to the source between two reads, defeating a
  last-subscriber check); random permutation of 64 shared sources (a scan
  is Θ(d²)); mutants `no-unread`, `no-displaced`.
- **Invariant:** one relation per (source, consumer) pair; graph size
  proportional to live relations; no Θ(d²) tracking.
- **Repair:** on the first miss a cheap check cannot resolve, index the
  consumer once: each relation goes into its source's `slot`, unread ones
  are marked `UNREAD`. Then every read is O(1) and exact: duplicate, move,
  or new. A nested indexed pass saves the cells it displaces on a shared
  stack and restores them at its end; LIFO nesting makes one stack enough.
- **Rejected:** per-consumer `Map`/`Set` (allocation and hashing per pass);
  a rollback field per relation (preact: a permanent field for a transient
  need); a linear scan (Θ(d²) on permutations).
- **Cost:** one node field (`slot`), one transient array, an O(d) walk only
  in passes that need it.

### 4. Prune on success only

- **Counterexample:** P5 (a committed dependency the failed attempt did not
  reach must still wake the watcher); mutant `cut-on-failure`.
- **Invariant:** W3, R2.
- **Repair:** a successful pass removes the unread suffix; a failed pass
  keeps it.
- **Cost:** none.

### 5. Exact retry set: success generation (kernel v0 → v1)

- **Counterexample:** P3 (v0 validated a computed read only by the failed
  attempt, so a validation failure made a plain flush retry) and P4 (v0
  kept the reads of every failed attempt, so a source read only by an
  earlier failure woke the watcher). Reflex shows both behaviours.
  Mutants `validate-tentative`, `keep-tentative`.
- **Invariant:** W2/V3: only the committed set is validated; the wake set is
  committed ∪ the last attempt's reads.
- **Repair:** `node.gen` counts successful passes; a relation is born with
  `gen = node.gen + 1`, so it is tentative exactly while `edge.gen ===
  node.gen + 1`. Watcher validation skips tentative relations; a failed pass
  drops unread tentative ones. Success costs one store, no walk.
- **Rejected:** a committed bit cleared by a walk at every success; a global
  pass clock (same fields plus a register). MODEL LB2 says Ω(m) bits are
  needed once failures rewrite history, so a per-relation field is the floor.
- **Cost:** one node field, one relation field. `research/versions/` keeps
  v0 and v1.

### 6. A failure leaves DIRTY, for watchers too

- **Counterexample:** P9 and the generated witness gen-1366: a failed run
  owes an execution, and a later wake through a computed that comes out
  unchanged must still run it. Reflex returns the watcher to idle
  (INVARIANTS §3) and drops it. Mutant `idle-after-failure`.
- **Invariant:** R2.
- **Repair:** a failed pass sets DIRTY on any node.
- **Cost:** none.

### 7. Failed validation leaves DIRTY; a failed watcher is not left STALE

- **Counterexample:** `semantics.test.ts` "after a failed validation the
  effect is re-delivered when its cause changes". With STALE kept on the
  failed computed or on the watcher, a later push stops there and the
  effect is stranded. Mutants `validation-stale`, `retry-as-stale`.
- **Invariant:** liveness of a scheduled host (L1).
- **Repair:** a computed whose validation throws becomes DIRTY (not STALE),
  so a push passes it. The watcher first got "every push calls the host";
  item 17 replaced that with a host RETRY bit.
- **Cost:** none.

### 8. Clear STALE before the pass, never after

- **Counterexample:** an effect that writes a source it read must converge;
  a computed that writes its own source (F1). Mutant `clear-after`.
- **Repair:** STALE|DIRTY are cleared when the pass starts. A push during
  the pass re-marks the node and versions settle it on the next read. F1
  converges here; in Reflex it is open.
- **Cost:** none.

### 9. Deferred disposal

- **Counterexample:** an effect disposes itself mid-pass and keeps
  reading: an eager unlink leaves the cursor on a detached relation, and a
  new relation hangs off it (ghost subscription, stale slot cells). Mutant
  `eager-dispose`.
- **Repair:** `dispose` of a RUNNING node only clears `fn`; the pass's end
  unlinks.
- **Cost:** none (RUNNING exists for cycles).

### 10. RUNNING: cycle check

- **Counterexample:** `semantics.test.ts` "cycles throw". Mutant
  `no-cycle-check`.
- **Cost:** one bit, in the same mask as STALE|DIRTY on read.

### 11. Host: scheduled runs only inside the drain loop

- **Counterexample:** an effect's first run outside the drain loop wrote its
  own source; the nested flush saw it RUNNING and dropped it (lost
  re-delivery, L1). Mutant `run-direct`.
- **Repair:** `effect()` queues and flushes. Effects created inside a batch
  or another effect run after it.

### 12. Removed: run() guard against a watcher on the stack

- Mutant `no-running-guard` survived the whole suite: no API path can reach
  it, because `flush` is not reentrant and `run` is not public. Removed, and
  kept as a host precondition.

### 13. Optimizations O1, O2 (structural measurement)

- **Measurement:** `bench/structure.mjs`. value-sort indexed 8,224 relations
  per step to perform 63 moves; insert-one and rotate indexed 257 per pass;
  every direct write made the computed re-walk its dependencies first.
- **O1:** before indexing, try two cheap exact answers. (a) The relation
  after `next` is the read's unique relation: move it. (b) The source has
  at most 8 subscribers, none of them this consumer: absence is proven.
  Index walks drop to 0 on rotate, value-sort, insert-one and replace-half,
  and branch-switch lookups to 0. Item 19 generalizes (a).
- **O2:** a write marks direct subscribers DIRTY, except RUNNING ones
  (item 1).
- Mutants `no-suffix-scan`, `no-absence-proof`, `no-direct-dirty` survive
  every semantic test and fail only `structure.test.ts`: optimizations, not
  semantics.

### 14. Kept as a convention: subscribers in birth order

- Mutant `prepend-subs` fails only tests that assert sibling effect order,
  which SEMANTIC_CONTRACT leaves open. `subsTail` stays for deterministic
  FIFO effect order (as in Reflex and alien); it is not an invariant.

### 15. Iterative push and pull (kernel v2 → v3)

- **Request and counterexample:** remove recursion and call overhead. A
  20,000-deep chain, built so that no first evaluation is deep, then one
  write and one read: the recursive v2 kernel throws `RangeError: Maximum
  call stack size exceeded` (`tracking.test.ts` "push and pull are not
  bounded by the call stack"); v3 passes.
- **Repair:** push is a depth-first loop over subscriber lists; a stack
  holds the sibling to resume after a descent. Pull is an existential,
  read-order descent; a frame is the relation descended through
  (`e.to` validates, `e.from` is below), so it costs no frame object. One
  try/catch per refresh marks every node still validating DIRTY on a throw.
  User code that reads a computed still nests, by definition; both stacks
  are LIFO-shared, so nested refreshes run above the outer one's base.
- **Cost:** two transient arrays. Per level: one push and one pop instead
  of two call frames and a try/catch.

### 16. readSignal

- **Measurement:** every signal read loaded and tested `flags` for the
  computed's refresh check, although a signal is never out of date.
- **Repair:** `readSignal` is the tracking half of `read`, with the cursor
  hit inlined in both.

### 17. Delivery on the STALE transition, RETRY for a failed validation

- **Measurement:** fan-out.computeds-1000 delivered the one effect 1,000
  times per write (item 7's "every push calls the host").
- **Repair:** a watcher is delivered only when it becomes STALE, like a
  computed propagates. A watcher whose validation threw gets the host bit
  RETRY instead of keeping STALE: `run()` validates again (V1, mutant
  `no-retry`), and the next push finds it not STALE and re-delivers it
  (mutant `retry-as-stale`).
- **Cost:** one host bit; 999 host calls fewer per write in that shape.

### 18. Watcher validation once an execution is owed

- **Measurement:** five loads per relation in `validateAll`, also when DIRTY
  was already known (fan-in.1024: 1,024 relations per write).
- **Repair:** once owed, versions need no comparison. Tentative relations
  exist only while owed (a failed pass sets DIRTY, only a success clears it
  and commits everything), so their check moves under the dirty-source test.
- **Cost:** none.

### 19. Bounded exact scans before indexing (O1 generalized)

- **Measurement:** reverse-8 indexed every pass (9-relation walk, slot
  traffic, release walk) for 7 moves; an effect's first run over shared
  sources indexed because the sources had more than 8 subscribers.
- **Repair:** on a miss, scan up to 8 relations of the unread suffix (a
  match is the pair's unique relation: move it) and up to 8 of the accepted
  prefix (a match is a duplicate read). Absence needs one side scanned
  completely: the whole consumer list, or the source's subscribers. Only
  then index. Per miss ≤ 24 comparisons, so a pass stays linear.
- **Consequence:** the prefix scan starts behind the cursor, because the
  repeat check compared the cursor already; mutant `no-repeat-check` now
  fails semantic tests (a duplicate relation), no longer only a counter.

### 20. Attribution of Reflex's own differences

- **Measurement:** `test/tools/attribution.test.ts` on 100,000 generated
  programs. Quant differs from Reflex on 775. Quant with Reflex's choices,
  D3 (validate a failed attempt's reads) and D4 (keep every failed
  attempt's reads), differs on 51. Adding D5 in full (a failed watcher
  drops the obligation and treats every change it saw as consumed) brings
  it to 0 (`research/mutants.mjs --emulate-reflex`).
- **Finding:** in quant the execution obligation is partly derived. A change
  the watcher has not consumed stays visible as a version mismatch on its
  relation until a successful read, so R2 holds even if a bit is cleared.
  Reflex keeps that evidence only in state bits, and the failure path that
  clears them erases it.

### 21. WOKEN: a watcher woken by signals only skips its validation

- **Measurement:** CI run 2 (v3): fan-in.1024 at 1.57× the better of
  Reflex and alien. The effect validated all 1,024 producer relations on
  every write, then re-read them. Reflex skips its frontier scan when a
  watcher has `Changed` without `Unknown`.
- **Invariant (exactness):** a watcher that is neither STALE nor RETRY has
  only clean committed computed sources. Anything that makes one STALE or
  DIRTY pushes STALE to the watcher, or happens to a source already STALE,
  and then the watcher became STALE back then. STALE is cleared only by a
  run whose validation refreshes every committed source, and a failed
  refresh sets RETRY. So when only direct signal writes woke it, the
  universal validation is vacuous.
- **Repair:** a direct write to a watcher that is not running sets
  DIRTY|WOKEN; a push through a computed sets STALE. `run()` opens on
  STALE|WOKEN|RETRY and validates only on STALE|RETRY. A running watcher
  still gets STALE (versions decide: mutant `woken-when-running`).
- **Re-emerged:** this is Reflex's `Unknown`/`Changed` split, for watchers
  only. Computeds need no such split: DIRTY makes them execute without
  validating.
- **Cost:** one kernel bit (host bits move up). Mutant `no-woken` fails only
  `structure.test.ts`.

### 22. A source without subscribers is absent before any scan

- **Measurement:** CI run 2: replace-half.256 regressed from 1.04 to 1.40
  after item 19. Each of its 128 fresh sources paid 16 failed scan
  comparisons before the source-side proof.
- **Repair:** `source.subs === null` proves absence at once.
- **Status:** mutant `no-fresh-source` survives every test (no comparison
  counter). A constant factor only; CI timing is its only witness.

### 23. Refactor for V8 and for reading (kernel v4 → v5)

- **Request:** no array methods, no needless allocation, one layer less,
  short clear names, maximum performance; and the V8 rules of the Reflex
  runtime (Smi transitions, ToBoolean).
- **API (written by the owner):** `get`/`set`/`dispose` functions over
  branded handles; the handle is the node, so a signal or computed is one
  allocation and an effect returns its node instead of a closure.
- **One read path:** `read` serves signals too (their flags are 0); the
  `fn === null ? readSignal : read` dispatch in `get` is gone.
- **No array methods:** one LIFO work stack with a manual `top` replaces
  three arrays with `push`/`pop`/`length` (mark's siblings, pull's climb
  edges, displaced slot cells); the host queue keeps a manual `size`.
  Popped slots are cleared, so a dead graph is not retained by the stack.
  After warm-up only nodes and new edges allocate.
- **Shape audit** (`bench/shape.mjs` on the readable bundle, all 18
  scenarios): `--trace-generalization` shows every node and edge field in
  its first representation (Smi fields stay Smi; only const→mutable);
  `--trace-deopt` shows one-time feedback, grow-store and overflow
  bailouts; the repeated `not a Smi` was the benchmark's own sink
  (`out += ...` leaving the Smi range), now bounded for all runtimes.
- **replace-half 4.32× (CI run 41829341839):** not explained by deopts,
  generalization, inlining (the miss path, `link`, `cut`, `unsub` inline
  into TurboFan code) or GC (129/116/122 scavenges, equal promotion for
  quant, Reflex, alien). The work counters equal v3's (1.40×). Left to the
  next CI run on the reshaped code.
- **Names:** `prev`/`next` and `prevSub`/`nextSub` for the two lists, `last`
  for the cursor, `ver`, `pull`, `mark`, `exec`, `check`, `miss`, `link`,
  `move`, `cut`, `unsub`, BUSY, INDEX; host AUTO, QUEUED, RETRY, `wake`.
- **Size:** kernel 542 → 486 lines (423 → 378 code), host 113 → 98.

### 24. An effect's first run opens the drain itself

- **Measurement:** lifecycle.mount-100 was the one CI miss with no measured
  cause (1.36× alien, run 41826712831). Per effect, created and disposed
  (local, Node 25; timing stays on CI): allocation is not it (signal 16 vs
  17.5 ns, computed 28 vs 30, alien pays `bind`), nor first evaluation of
  computeds (equal or faster). An effect with no sources cost 39.8 vs
  32.0 ns: the host route `wake` → queue slot → `flush` → `run` → `check`
  of an empty list → `exec`.
- **Repair:** `start(w)`. With no drain open, no batch and an empty queue,
  `wake(w); flush()` is a drain that opens on `w`; a fresh watcher has no
  sources and no cleanup, so its `run` is `exec`. The drain flag is set
  first, so the run stays inside the drain loop (item 11); otherwise it
  falls back to `wake(w); flush()`. `flush` and `start` share `drain`.
- **Result (local):** effect with no sources 39.8 → 32.4 ns (alien 32.4);
  mount-100 13.16 → 11.32 µs (alien 12.10), median of 5 fresh processes.
- **Status:** mutant `start-outside-drain` (the flag not set) fails the
  same test as `run-direct`.
- **Rejected:** a `subs === null` shortcut from `read` straight to `link`
  (skipping `miss`). Within noise on effects (62.4 vs 63.0 ns, 8 alternating
  runs), as item 23 predicts: `miss` and `link` already inline. The
  remaining 5–8 ns per effect with a source is the first edge and its
  removal: 10-field nodes and 8-field edges (`gen`, `slot` carry exact
  failure and membership) against alien's 7 and 7.

### 25. RETRY replaced by STALE and host-side deduplication (Level 2)

- **Question:** is the RETRY bit forced, or a lemma of the encoding
  (`research/WITNESS-AUDIT.md`)? It exists because the kernel's wake guard
  (`(f & (STALE | WOKEN)) === 0` in `write` and `mark`) treated a failed
  watcher that kept STALE as already handed to the host (item 17).
- **Observation:** the host already deduplicates with QUEUED, so the guard
  restated a fact the host keeps.
- **Repair:** drop RETRY. A failed `check` leaves the watcher STALE, so the
  next `run` checks again (V1). `write` and `mark` call `wake` for every
  watcher they reach; `wake` returns at the QUEUED check. The early-out in
  `mark` stays for computeds.
- **Result:** tests 48/48, differential suites included; one host bit and one
  flag test fewer. Local A/B against the previous kernel (interleaved, 5
  rounds; noise about ±5 %): fan-in.1024 1.00, diamond.8x8 1.03,
  fan-out.computeds-1000 1.02, batch.writes-32 1.00. Timing stays on CI.
- **Status:** mutant `retry-as-stale` is replaced by `wake-guard` (the old
  guard restored); `no-retry` now removes the STALE set after a failed check.
  Both fail the same tests as before. 23 of 24 ablations are killed.
- **Not applied:** replacing `start` by `wake(w); flush()` also passes every
  test, but is the repair of item 24, which measured it; a local A/B agrees
  (lifecycle.mount-100 1.08 and 1.17 slower without it).


### 26. Surface: seeded computed, peek, update (surface API, no mechanism)

- **Question:** which operations does the machine already carry that the
  surface does not expose? Classified as **surface API** (SPEC): no field,
  flag, relation, traversal phase or lifecycle rule is added, and no
  invariant changes.
- **Seeded computed:** `exec` already calls `fn(n.value)` and commits only
  after success, so `n.value` is the last committed value and survives a
  failed run (F1). `computed(fn, initial)` only changes the second argument
  of `node`. Returning `prev` reaches the existing `Object.is` cutoff (P2),
  so equality on a derived value needs no comparator field; sources keep
  P1 as is. A seed is safe for versions: no relation can observe a computed
  before its first commit, because `read` pulls before it tracks.
- **peek:** the refresh half of `read`; the same answers as
  `untracked(() => get(x))` (`surface.test.ts`), without the closure and
  the context swap. Its parameter is named `s`, so the `read` line that
  mutant `no-cycle-check` edits stays unique.
- **update:** `write(s, fn(s.value))`, then `flush`. Decision: `fn` runs
  untracked. An update is a write; with a tracked `fn`, `update(counter, ...)`
  inside a computation would silently subscribe it to whatever `fn` reads.
  Pinned by `surface.test.ts`.
- **Result:** tests 62/62; mutant verdicts unchanged (23 of 24 killed, the
  survivor is still `no-fresh-source`); `read` and every mutant anchor are
  untouched. Bundle 2022 → 2068 bytes gzip.
- **Not exposed:**
  - `materialize(c)` (= `peek`, then `dispose`): the freeze already exists
    and is tested; two calls express it.
  - Manual watcher (`watcher(fn, false)` + `run`): the state exists
    (`Auto`), but `run` outside the drain would change the ordering of the
    watchers it creates (item 11). It needs its own host-policy entry, not a
    surface one.
  - `touch(signal)`, a signal comparator: a change that is not an
    `Object.is`-visible commit is a different P1; manual invalidation of
    mutable containers is outside the boundary (SPEC).
  - Scheduler, priority or owner in a watcher's unused slots (`subs`,
    `lastSub`, `slot`): free in memory, but scheduling and ownership are
    framework policy (SPEC), and the fields would change meaning by node kind.
  - `isDisposed`, `pending`: readable from `fn` and the flags; no witness
    asks for them.

### 27. The write path tests the queue at the call site (host policy, optimization)

- **Observation:** CI run 42252842592, probe `leaf` (`research/COST-MODEL.md`):
  kernel `write` 1.38 ns per write, alien-signals 1.39; public `set` 2.75.
  The 1.37 ns difference is all `flush()`: a call and three register loads
  (draining, depth, size, in that order) after every write, also when the
  write woke nothing.
- **Change:** the host exports its registers (`size`, `depth`, `draining`;
  ES bindings are read-only to importers, so only the host writes them) and
  `drainNow()`. `set` and `update` test `size !== 0 && !draining && depth === 0`
  and call into the host only when there is work. The queue is tested first,
  so a write that woke nothing costs one load and one branch. `flush` keeps
  its guard for `batch`.
- **Classification:** optimization of the host's realization of delivery
  (SPEC: semantics-preserving constant factor). No state, flag or lifecycle
  rule is added. Layering holds: kernel → host → surface; the surface reads
  host state, the host alone writes it.
- **Evidence:** tests 62/62; checksums equal on every suite; mutant verdicts
  unchanged (23 of 24 killed; `run-direct`'s anchor follows the new import).
  Release bundle 2068 → 2086 bytes gzip, `update` carrying the guard too.
- **Status:** adopted on the decision that the guard is host
  implementation. Probe `surface` is the repeated measurement: it times the
  release (`current`) against the previous `set` (`flush-call`), the guard
  order alone (`size-first`) and a host `commit`, on the empty write path
  and on writes that have work to deliver.

### 28. Pairs through subscribers: a marked pass instead of the slot index (optimization)

- **Observation:** `research/COST-MODEL.md`, probe `decompose`: in a global
  reorder the index is the largest cost (25.5 of 59.2 ns per relation at
  N = 4096): two walks over the source set in list order, which is random in
  memory, to fill the slots and to clear them. For a source with few
  subscribers the pair's edge is already in `s.subs`, and the read loads the
  source anyway.
- **Change:** proofs run cheapest first and each result is used once:
  cursor (`read`), previous read, a source nobody reads, the bounded scans of
  the reader's list, then the source's first `SCAN` subscribers (`pair`). A
  completely scanned reader list proves absence without asking the
  subscribers. At the pass's first miss no scan resolved, a pair found among
  the subscribers marks the unread suffix `UNREAD` (`unread`: a walk over
  edges, not sources; flag `Marked`) and is taken at once; the rest of the
  pass finds pairs the same way. Only a source whose budget runs out indexes
  the pass, as before; a marked pass then falls back to the index. A found
  edge, by subscribers or by slot, is classified by one function (`take`): an
  unread edge moves to the cursor, a repeated read keeps its place.
- **Inlining:** `miss` stays under V8's limit for an inlined function (460
  bytes of bytecode): 409 bytes, against 389 before and 447 for a draft that
  kept the slot path inline (13 bytes from the limit). A first research draft
  with the lookup inline in `miss` crossed it (`--trace-turbo-inlining`:
  "exceeds bytecode limit") and, with identical structural work, lost 1.8x on
  track.duplicate-64: every read that misses the cursor paid a call. The
  indexed pass goes to `slot` (67 bytes) at once and after a fallback;
  `pair` 51, `take` 45, `unread` 40 bytes. No inlining refusal on duplicate,
  stable, local-edit, rotate, long-reorder or shared-chaotic workloads.
- **Classification:** optimization (SPEC): same answers, same structural
  work per step on every reorder workload, shared-chaotic included; a
  transient per-pass flag, no persistent state. Flag values are unchanged
  (`Marked = 1 << 8`).
- **Evidence:** tests 63/63. The count-pinning test of 64 shared sources now
  states its bound (at most one walk over the list per pass). New structural
  test: a reader's fully scanned list proves absence where 10 subscribers
  per source exceed the budget (it kills `no-absence-proof`, which the
  subscriber lookup would otherwise have made untested). Mutants: `no-mark`
  is killed by exactness tests (unread edges would be taken for repeats and
  cut); `index-always` (this change undone) survives, a constant factor only
  timing sees. 24 of 26 ablations are killed. Release 2086 → 2162 bytes gzip.
- **Status:** adopted, confirmed on global reorders by two CI runs
  (42269260132, research variant against the index release; 42271998863,
  release against `index-always`): 8–17 % cheaper at N = 256 and 1024,
  where no code-layout mode interferes (`research/COST-MODEL.md`), local
  paths within the `identity` control. One regression: shared-chaotic.64x32,
  +13 % and +5 % (LOG 29).

### 29. Mark a pass only when the pair is the source's first subscriber (optimization)

- **Witness:** shared-chaotic.64x32 (32 readers over the same 64 sources),
  +13 % and +5 % after LOG 28 in two CI runs, with the same structural work.
  A reader whose edge sits at position p among a source's subscribers walks
  p other readers' edges on every read of a marked pass; a slot costs two
  loads.
- **Change:** `begin(c, s, e, next)` decides the pass's lookup from the
  found edge's place: the source's first subscriber (`e === s.subs`, one
  comparison) marks the unread suffix; a deeper pair indexes the pass. Either
  way the found edge is taken at once (the index marks the suffix too), so a
  pair found deeper costs no slot lookup on that read. One reader per source
  is unaffected: its edge is always the first subscriber.
- **Shape:** `miss` 421 bytes of bytecode (409 before, 428 with the decision
  inline), `begin` 58; under V8's 460-byte limit. Release 2162 → 2180
  bytes gzip.
- **Evidence:** tests 63/63; both earlier rules pass the suite too and are
  the probe's A/B (`reorderVariants`: `index-always` = release 59f7085,
  `mark-any` = release 7b14509); checksums equal on all 114 cells of
  `reorder`; same structural work as both. Mutants: 24 of 26 killed;
  `index-always` (now: `begin` always indexes) survives as a constant factor,
  `no-mark` is killed. Local indication (3 rounds, not evidence):
  shared-chaotic 0.94 of `mark-any` and 0.93 of `index-always`, single-reader
  reorders level with `mark-any`.
- **Status:** adopted, pending CI.

### 30. Code shape after LOG 27–29; the last survivors were a counting gap

- **Shape:** each fact is written once and used where it is needed.
  `read` is `peek` plus the tracking half (the pull check was written twice);
  one `claim(s, e)` puts an edge in a source's slot and keeps a displaced
  cell, for `index` and for a new edge of an indexed pass, so `link` loses
  its `indexed` flag; `update` is `set(source, untracked(...))`; `flush` ends
  in `drainNow` and tests the queue first, as `set` does; `get` and `peek`
  are kernel `read` and `peek` under the public type (two CI runs:
  −16 % on `get`, −26 % on read.signal, full paths unchanged). Bytecode:
  `read` 103 → 87, `miss` 421 → 417, `peek` 27, `claim` 57; no inlining
  refusal on duplicate, stable, signal read and write, local edit,
  long-reorder, shared-chaotic or effect workloads. Release 2180 → 2147 bytes
  gzip.
- **Review of "two survivors are constant factors only timing sees":** both
  save structural work that no counter recorded. `no-fresh-source` saves the
  failed scan comparisons and the subscriber lookup of a fresh source (LOG 22
  said "no comparison counter"); `index-always` saves the slot walks, but
  the mark walks were counted as `indexes` too. A `sweeps` counter separates
  them, and three structural tests pin the work: a fresh source in a long
  list is linked with no lookup (LOG 22), a single reader's reorder marks
  and never indexes (LOG 28), and over shared sources only the first reader
  marks (LOG 29). The count assertions of the 64-shared-sources exactness
  test move to that structural test, so the earlier rules (`index-always`,
  `mark-any`) still pass every semantic and differential test and fail only
  the structural ones.
- **Result:** tests 66/66; all 26 ablations are killed (19 semantic, 6
  structural, 1 convention); checksums equal on every suite and probe.
  Counters are compiled out of the release.

### 31. P5 in-pass invalidation: a repeated read keeps the first observation

- **Witness:** `c = () => { x = a; a := 2 (once); return x + a }` with `a = 1`:
  quant and Reflex answer 3, 3, 3 on three demands while `a = 2` and an
  execution now gives 4; alien-signals answers 3, 4, 4. The repeated read
  stored the new version on the relation, erasing a change the first read
  already fed into the result. With A→B→A between the reads the erased
  change is a P1 change. Found while timing track.duplicate-64, whose 63
  repeated reads per step each paid that store.
- **Contract (SPEC):** P5 in-pass invalidation, a new invariant; D6 states
  the divergence from the provenance spec, whose `track()` refreshes the
  version on every reread and whose validation cache stamps the revision
  after the execution. The second half matters on its own: the spec answers
  1, 1, 1 for the single-read form `x = a; a := 2; return x`, which quant's
  existing F1 test requires to converge. The contract spec now applies D6
  (`test/support/contract-spec.ts`); on the spec machines the witness gives
  3, 3, 3 (spec) and 3, 4, 4 (contract). The corpora cannot express a write
  inside a computation, so D6 changes no corpus verdict: quant equals the
  contract spec on 27,061 bounded, 18,660 recovery and 100,000 generated
  programs, as before.
- **Runtime:** the three paths that recognise a repeated read (the previous
  read, the prefix scan, `take` for a pair found through subscribers or a
  slot) no longer store; first observations (cursor hit, suffix scan, new
  edge, an unread edge taken) do. One rule, whatever the distance between
  the two reads.
- **Evidence:** tests 72/72. `semantics.test.ts` P5: changing write then
  reread (3, 4, 4), same-value write (no execution owed), a change before
  the pass's first observation (none owed), A→B→A (owed), and one program
  per repeat path; `structure.test.ts` pins that those programs reach the
  prefix-scan, subscriber and slot paths (`test/support/p5.ts`), so the
  semantic level does not depend on the representation. New mutant
  `repeat-refresh` (the stores put back) is killed by the three P5 witnesses;
  all 27 ablations are killed (20 semantic, 6 structural, 1 convention).
  `miss` 417 → 401 bytes of bytecode, `take` 45 → 42; release 2147 → 2131
  bytes gzip. Probe `reorder` carries `refresh-repeats` (the previous
  behaviour) to time the change on CI; a local indication on
  track.duplicate-64 is within noise.

### 32. W5 construction atomicity: an `effect()` that throws leaves nothing live

- **Witness:** `effect(() => { get(s); throw e })`. The call throws, so no
  handle is returned, but the watcher stays live: `fail` keeps the read of
  `s` as a wake edge (F3), so `set(s, 1)` runs it again, and nothing can
  dispose it. Found by `test/torture-semantics.test.ts`, which carried the
  lifecycle shape of alien-signals issue #118 over to quant. The two
  runtimes are built differently, yet both fail the same lifecycle class.
- **Contract (SPEC):** F3 was stated for every watcher. It now covers an
  established watcher, one whose handle `effect()` returned. The new
  invariant W5: a call that throws returns no handle and leaves no live
  watcher. The rule follows the call, not the watcher's own run. If the
  watcher's run succeeds and a sibling run in the drain that the call
  opened throws, the call still throws and still returns nothing, so the
  same zombie would remain.
- **Repair (surface):** `effect()` wraps `start` and, on a throw, runs the
  host's existing `stop` before rethrowing. No state is added. A failed run
  commits no cleanup (`exec` commits nothing on a throw), so the watcher's
  own failure runs nothing. In the sibling case `stop` consumes the cleanup
  of the successful run, and that run's writes stay committed.
- **Layer:** the kernel's `fail` is right for an established watcher; only
  the surface knows that the handle was never published.
- **Alternatives rejected:** detach in the kernel a watcher that has never
  succeeded (`gen === 0`). A first run deferred by a batch or an open drain
  fails after its handle is returned, and F3 must keep that watcher; `gen`
  cannot tell whether the handle was published. Returning the handle and
  swallowing the error breaks error delivery. Stopping only on the
  watcher's own failure leaves the zombie in the sibling case.
- **Evidence:** `semantics.test.ts` W5: the watcher's own failure leaves
  no relation and no rerun; a sibling's failure rolls the call back (the
  cleanup is consumed and the write stays); a deferred first run is
  established and its failure is F3. Mutant `construction-commits` is killed
  by three tests; `run-direct` is now also killed by the W5 tests. Cost: a
  try/catch around `start`, off every hot path; about +9 B gzip.

### 33. C1: a precondition, diagnosed by the development build (CHECKING)

- **Witnesses**, one root cause. The cycle is `a = cyclic ? b + 1 : 0`,
  `b = a + 1`, read once, then `cyclic := true`:
  - (a) `get(b)` gave 3. `verify(b)` ran `a`, and `a` read `b`, whose STALE
    bit the walk had cleared on entry. `b` looked clean, so its committed
    1 was used. This is a delay element that no one specified.
  - (b) The same cycle, but with `b` DIRTY (it also reads a signal that
    changed), throws `Cycle`. The answer depended on how the node was
    invalidated.
  - (c) `get(a)` gave 2, and then `get(b)` gave 1 at rest, forever. `a`
    ran and read `b`; `b`'s validation reached `a`. `a` was BUSY, but `exec`
    clears STALE|DIRTY when a run starts, and `verify` tested BUSY only
    under those bits. So it compared `a`'s committed version, found it
    equal, and cleared `b`. `a`'s commit pushes nothing, so the
    invalidation was lost.
  - (d) No cycle in the graph: `a` writes `x` at depth 0, so `set` drains.
    An effect reads `x`, then `b = a + 1` (validated, because it was read
    before). The effect saw `b`'s old 1 and stayed clean while `b` became
    11. The same effect reading `a` directly threw `Cycle`.
  - (e) `check`, the watcher's validation, has the same blind spot. It
    compared the committed version of a source under validation. With (a)
    diagnosed, the read in the run throws, but only after the cleanup was
    consumed (P4).
- **Root:** a node on a validation walk has STALE cleared and no other bit
  set, so `read`, `verify` and `check` see it as a clean node at rest; and
  a BUSY node that no push marked again looks clean to `verify` and
  `check`.
- **Structural check:** `checkGraph` now asserts freshness: a live node
  that is neither STALE nor DIRTY has clean sources, at their current
  versions. It holds after every operation of every differential program
  and in every existing test; (c) and (d) are its first violations.
- **Contract (SPEC):** C1 is a precondition, not an invariant. A program
  whose demand reaches an evaluation in progress is erroneous. The
  development build diagnoses it with a cycle error; the production build
  gives it no defined result beyond graph integrity and the structural
  bounds, and pays nothing for a diagnosis. It is a precondition because
  no type can rule such a program out (the demand is made through a
  closure and depends on the order of evaluation), and because the
  diagnosis would be C1's only production cost. The committed value was
  rejected as the development build's answer: (b) makes it depend on
  invalidation history, and (c) and (d) show it is not even stable. (d)
  has no data cycle, so the precondition also covers a write during an
  evaluation whose synchronous drain demands the node in progress. The
  provenance spec assumes acyclic evaluation, so C1 is no D-decision.
- **First repair, and why it was not minimal:** a new bit, `1 << 9`. The
  read mask became 519, which needs a wide operand, so `peek` grew from 27
  to 30 bytes of bytecode, past V8's threshold for always inlining a small
  function (`--max-inlined-bytecode-size-small=27`, TurboFan and Maglev).
  stable.wide-8 ran at 1.13× HEAD in every round of a local A/B (an
  indication, not evidence). A W3 guard in `exec` added 8 more bytes there.
- **Minimal repair:**
  - No new bit: CHECKING takes WOKEN's bit (32). WOKEN belongs to watchers
    and CHECKING to computeds, and no node is both: a walk visits sources,
    and a watcher is never a source. Every mask stays a byte.
  - CHECKING is set by the store that already clears STALE (the root and
    each descent). It is cleared by `exec`'s store that sets BUSY (the mask
    becomes ~35 instead of ~3, the same size), and by one store of its own
    only when the walk finds a node clean. If the read path inspects only
    `n.flags`, two writes per validated node are the floor: the state "in
    progress" must appear there and disappear again.
  - Under `__DEV__`: every write of CHECKING, and the BUSY extension of the
    source tests in `verify` and `check`. The CHECKING tests in the masks of
    `peek` and `pull` stay in both builds. Production never sets the bit on
    a computed, so they are inert there and cost nothing (the immediate is
    a byte either way).
- **Production equals HEAD on the hot path.** In the production build, the
  bytecode lengths of `peek` 27, `read` 87, `pull` 60, `exec` 244, `write`
  244, `mark` 162 and `check` 177 equal HEAD's. `verify` grows from 333 to
  371, all of it W3 (LOG 34). The development build has the same lengths,
  with `verify` at 394.
- **Build:** `scripts/build.mjs` also emits `dist/index.development.{js,cjs}`
  (`__DEV__` true, constants folded, names kept), which `package.json`
  selects through the `development` condition. The release check
  smoke-tests both builds and checks the split: on (a) the development
  build throws `Cycle detected` and the production build answers. It also
  checks that no artifact carries an unreplaced `__DEV__`. `npm test` runs
  the development build. `npm run test:production` (vitest
  `--mode production`, also run in CI) runs the suite against the
  production build and skips the seven tests of the diagnosis. vitest
  replaces quant's `__DEV__` file by file, because the Reflex runtime reads
  a global `__DEV__` of its own.
- **Alternatives rejected:**
  - C1 as an invariant in production. With the minimal layout its only
    production cost is one store per node a walk finds clean (a local
    indication on a chain of 100 clean nodes: 1.04× HEAD). The precondition
    makes the production build pay nothing.
  - Lazy marking: mark the walk only before it runs a node. It needs no
    store in a walk that runs nothing, but two per node in a walk with a
    run below them (a cutoff at the bottom of a chain), and more code.
  - BUSY meaning "run or validation on the stack". `write`'s BUSY branch
    (no DIRTY; versions decide) would apply to nodes under validation, and
    `dispose` would defer detaching to the end of a run that a validation
    never reaches, so the relations would leak.
  - Keeping STALE during the walk. A read would re-enter `verify` on the
    same node, and pushes during the walk must re-mark it (LOG 8).
  - Marking the path DIRTY. A read would run the node inside its own
    validation: two executions in one wave (P3).
  - Searching the work stack on reads. A node under validation and a clean
    node have identical flags, and the read path inspects only `n.flags`, so
    every read would have to search: S1.
- **Evidence:** `semantics.test.ts` "C1 evaluation in progress (development
  build)": (a), (b), (c), (d) with both reads, (e) through the cleanup
  count, and every ring of length 1 to 4, for every gate and demanded node,
  demanded directly or from a consumer above (60 programs). Seven
  diagnostic ablations run against the development build: `no-checking-read`,
  `no-checking-descent`, `checking-kept-when-clean`, `checking-kept-on-run`,
  `checking-kept-on-failure`, `verify-busy-blind` and `check-busy-blind`.
  All are killed. Only the "from above" programs kill
  `no-checking-descent`, because in a simple ring the walk always closes on
  its own root. `no-cycle-check` (BUSY on read, in both builds) is now
  killed by five tests instead of one.
- **Classification:** development diagnostic (SPEC). It is not counted in
  the mechanism basis.
- **Status:** adopted, pending CI.

### 34. W3: a computed disposed during its own validation is not run

- **Witness:** `a = () => { v = get(s); if (v === 1) dispose(b); return v }`,
  `b = a + 1`, then `s := 1` and `get(b)`. This threw
  `TypeError: n.fn is not a function`. `verify(b)` ran `a`; `a` disposed
  `b`, which was not BUSY, so it was detached at once; `a` changed, so
  `verify` ran `b` with `fn === null`. It was found while looking for (a)
  of LOG 33 and has the same root: an evaluation in progress was
  invisible. Unlike C1, it is a crash in a legal program, and nothing
  before production can rule it out, so the repair ships.
- **Contract (SPEC):** W3 now reads "safe inside the node's own pass and
  its own validation".
- **Repair (kernel):** `verify` does not run a node whose `fn` is null, at
  its two decisions to run one (a source changed, or the climb reaches a
  parent whose child changed). Its catch does not leave such a node DIRTY,
  which would otherwise make a later read or validation run it. `exec` is
  untouched, so a run that no validation decided pays nothing.
- **Alternatives rejected:** a guard in `exec` costs every run a compare
  and adds 5 bytes of bytecode there. Deferring disposal while the node is
  under validation, as for BUSY, would need a detach in the climb.
- **Residual:** the walk goes on over the disposed node's removed edges
  (the cut keeps their `next` chain) until the first changed source, so a
  source validated after the disposal can still throw into the demand in
  progress. Later reads return the frozen value.
- **Evidence:** `semantics.test.ts` "W3 disposal during validation": the
  disposed node's own source changed, the climb reaches it through `m`, and
  a later source throws in the same walk. Mutants `disposed-run`,
  `disposed-run-climb` and `disposed-left-dirty` are each killed by their
  program.
- **Cost:** production `verify` grows from 333 to 371 bytes of bytecode;
  no hot function changes. With W5 (about +9 B), the production release
  grows from 2131 to 2163 B gzip; the development build is 2962 B.

### 35. The work stack gives back what a deep walk grew (structural, retained memory)

The placement argument here is historical and incomplete; LOG 40 corrects
it for cold execution, direct watchers, failed validation and push-only work.

- **Witness:** read a chain of 2,000 computeds, then validate it once. The
  shared work stack keeps 1,999 slots for good: walks null the slots they
  pop but never shrank the array. Retained memory followed the deepest walk
  ever, not the live structure. The stack is not graph, so S4 does not name
  it; this is the same kind of repair as clearing the pointers of a
  detached edge.
- **Repair:** at the end of an outermost validation (base 0, so top 0), a
  stack longer than TRIM (512) is cut to KEEP (256) by setting its length.
  V8 right-trims the backing store in place. Checked with
  `--allow-natives-syntax`: the FixedArray at the same address went from
  capacity 22,583 to 256 and stayed PACKED_ELEMENTS, also when it grew
  again. The gap TRIM = 2 × KEEP keeps walks only a little deeper than KEEP
  from cutting and regrowing on every pass. A steady workload deeper than
  TRIM regrows on every pass, which copies O(depth), the same order as the
  walk.
- **Placement, the cheapest found:** only `verify`'s outermost exit. The
  guard tests the length first (one load and one compare, false in the
  common case), then the base. The same guard in `mark` cost 29 bytes of
  bytecode there (162 → 191), on the write path, and it is not needed. A
  deep mark runs through computeds that are STALE afterwards, so their next
  demand is an outermost validation, whose end cuts the stack whichever walk
  grew it (tested).
- **Alternatives rejected:**
  - a test at every push: a cost per element;
  - a new array: `stack` would change from const to let, and the warm
    buffer would be lost;
  - `splice`: it allocates;
  - the host's drain end: it misses reads that drain nothing, and the work
    stack is kernel state.
- **Cost:** in the production build, `verify` grows from 371 to 404 bytes
  of bytecode; `peek`, `read`, `pull`, `exec`, `write`, `mark` and `check`
  keep HEAD's lengths. The release grows from 2163 to 2193 B gzip.
  `stackHighWater` (research) keeps the peak `trim` cut, under `__STATS__`
  only.
- **Evidence:** `structure.test.ts` "work stack at rest": a deep validation
  cuts the stack back to KEEP; a stack a deep mark grew is cut by the next
  outermost validation; a validation no deeper than TRIM leaves the stack as
  it is. Mutant `no-trim` is killed by these tests only (structural).

### 36. SETTLE: a wrapped generation never makes a committed edge tentative

- **Witnesses** (`test/generations.test.ts`). A committed edge keeps its
  birth generation, because reuse never restamps it, and an edge counts as
  tentative while `e.gen === (node.gen + 1) & MASK`. After 2^30 - 1 commits
  of its node, an edge from the first run reads as tentative again. The
  tests forge only the counter (`gen = MASK`, as after 2^30 - 1 runs); one
  real successful run then wraps it to 0.
  - A watcher driven by a computed stops running, with no failure at all.
    The first loop of `check` skips the pull of a "tentative" source, sees
    the old version and owes nothing, so the watcher never commits again
    and its generation stays in the colliding state. It is a permanent
    stall after exactly 2^30 runs of the watcher: 207 days at 60 runs a
    second, 12 days at 1,000.
  - A failed watcher (F3) or computed (F1) loses a committed edge that its
    failed run did not read: `fail` drops it as a tentative edge left by an
    earlier failure. A write to that source no longer wakes the watcher.
  - An owed watcher skips the pull of a committed source (the second loop
    of `check`), so its cleanup runs before the validation failure (P4).
- **Contract:** none changes. F1, F3 and P4 were broken by a property of
  the construction (masked SMI generations and an equality test), so the
  repair is an implementation lemma.
- **Repair:** when a commit makes `gen & SETTLE` zero (SETTLE = 2^29 - 1),
  the node restamps all its edges with its generation (`settle`). At a
  commit every edge is committed, so this is exact. No committed edge is
  then more than 2^29 behind its node, while a collision needs 2^30 - 1.
  Once a cycle is not enough: an edge stamped at the restamp collides 2^30 -
  1 commits later, one commit before the next restamp, whatever the phase.
  The cost is one AND and one compare per successful run, plus O(d) once in
  2^29 runs.
- **Alternatives rejected:**
  - Restamp on every reuse: a store on every stable read (S1's path).
  - A per-edge tentative bit: it must be cleared at every commit, O(new
    edges) per run.
  - Unmasked generations: they become doubles past the SMI range, which
    generalises the field representation.
  - Without bounding the age of an edge, a finite counter cannot tell
    "born in the next run" from "2^30 - 1 runs old". Some bound has to be
    paid, either per read or per commit; per commit is cheaper.
- **Cost:** `exec` grows from 244 to 272 bytes of bytecode (production
  build); `peek`, `read`, `pull`, `write`, `mark` and `check` are
  unchanged. The release grows from 2193 to 2221 B gzip.
- **Evidence:** five tests in `generations.test.ts`: the stall (no
  failure), F3, F1, P4, and both restamp phases. Mutant `no-settle` is
  killed by all five. `settle-once-a-cycle` (restamp only at the wrap) is
  killed by the phase test.

### 37. Torture round 2 and two cost curves (no mechanism)

- **Lifecycle** (`test/torture-lifecycle.test.ts`, all green, no repair):
  - A throwing cleanup leaves the execution owed (F4), and the next delivery
    discharges it once.
  - A cleanup that writes a source of its own watcher and then throws: the
    write commits and delivers the watcher again in the same drain (W2), so
    each delivery is one cleanup and one run, and the error reaches the
    writer. At disposal the last cleanup runs after teardown, its write
    wakes nothing, and its error reaches the disposer.
  - A watcher disposed while queued stays inert.
  - A failing watcher does not stop later watchers from growing the queue.
  - A throwing `peek` inside a computation restores the context and
    records nothing.
  - Failures across a full reorder (committed A, failed B, failed C, failed
    reverse(A), A again) keep the committed frontier and only the last
    attempt's reads. The recovery reuses the very same relation objects,
    with no link.
- **Contract characterization:** a computed that fails during a watcher's
  validation surfaces to the writer, and the effect's own try/catch never
  sees it (P4). This is the point where a runtime that executes the effect
  first, and lets it catch the error, has a different contract.
- **Failed-computed fanout** (local, scratch script: one computed throwing
  on every run, N effects). Quant runs the getter exactly N times per
  update, at about 5 µs per watcher (each retry constructs a new exception).
  That is linear, and F1 with D2 forces it: every watcher's validation is a
  demand, and a failed computed executes on each demand, as the executable
  contract spec does. alien-signals 3.2.1 and Reflex run the getter at most
  once per step here, because their effects stop being delivered after the
  failure (Reflex by design, D5). A contract that caches a failure until a
  source changes would make this O(1) getter runs per wave; that changes F1
  and is not adopted here.
- **Identity curves** (`bench/scaling.mjs`; local, 3 rounds; CI times
  them):
  - `shuffle` (reorder all): quant runs at 0.11–0.48 of alien.
  - `replace-all` (every relation new, on private sources): quant runs at
    0.74–0.93 of alien and 0.80–0.90 of Reflex. The new relations are
    proven absent for free, because a source without subscribers needs no
    search (LOG 22).
  - `replace-all-shared` (the same sources are also read by another
    computed): quant runs at 1.16–1.43 of alien and about 1.37 of Reflex.
    The structural counters show the same links and unlinks as alien, plus
    exactly one subscriber lookup per new relation. That lookup is the
    price of exact identity when the identity really is new.

### 38. Edge-only work stack (optimization, no new mechanism)

- **Redundancy:** an occupied source slot satisfies `s.slot.from === s`.
  `index` calls `claim(e.from, e)`; the other caller claims the edge just
  created by `link(c, s, ...)`, whose `from` is `s`. Edge endpoints are
  readonly and no graph operation changes them. Clearing a slot preserves
  the invariant; restoring `cell.from.slot = cell` establishes it directly.
  The saved source in a `(source, cell)` pair therefore carries no fact
  that the saved cell does not already carry.
- **Change:** save just the displaced edge and restore through its `from`.
  Mark and validation already save only edges, so `WorkStack` narrows to
  `(Edge | null)[]`. Every walk still captures its own `base`, pops back to
  it, and clears every popped array slot. Success and failure still unindex
  before pruning edges; disposal of a running node still defers teardown
  until that node unwinds. No contract, mechanism, flag or persistent field
  changes. The displaced-cell mechanism remains necessary for T2/T3.
- **Bound:** for B suspended walker entries and P displaced cells, the
  active stack uses B + P entries instead of B + 2P. Work stays O(P), with
  one fewer push, pop and null store per displacement. The minimum retained
  length KEEP and the trim rule are unchanged; this is not a claim that
  total graph memory halves.
- **Regression evidence** (`test/work-stack.test.ts`): 16 representation
  tests cover three increasing widths, four nested indexed readers,
  identical-cell restoration, late repeated reads, caught/escaping failures,
  self/outer disposal with both normal return and throw, all those exits
  above 20 suspended validation frames, and pending mark siblings below an
  indexed run. Every completed operation checks graph integrity and idle
  state. The old representation passes the 15 restoration/walker tests and
  deliberately fails the new footprint assertion (1200 entries vs 600).
- **Differential evidence:** the added shrinkable generator uses 12–32
  shared sources, ten earlier subscribers and 2–5 nested readers, with
  reorders, repeated prefix reads after nesting, narrowed frontiers, failures
  at every depth, recovery, watcher cleanup and disposal. It checks the
  graph and idle state after every operation, requires an index to have
  occurred, and gates on equality with the frozen contract spec. Removing
  displacement save/restore kills this differential test and all 16 new
  representation tests (`no-displaced`: 18 failing tests including the
  existing nesting witness). All 41 mutation anchors and the cost bundles
  still build; both textual ablation anchors were updated.
- **Validation:** development seed 7: 133 passed; production seed 20261109:
  126 passed, seven development-only diagnostics skipped. Each full run
  includes 20,000 general and 1,000 wide nested generated programs, plus
  the historical, bounded-exhaustive and recovery-exhaustive corpora. The
  unchanged baseline (48f83b4) also passes the differential suite with
  4,000 general and 500 wide programs at seed 7, so both versions agree
  with the same contract oracle. Typecheck, lint, source formatting, build
  and release checks pass, including minified/unminified equality on 18
  scenarios / 5,400 steps.
- **Repeated local measurement** (Windows, Node 25.2.0, production flags;
  baseline 48f83b4 vs this change): four nested readers, ten earlier
  subscribers, all shared sources read forward/reverse on alternating
  ticks. At widths 128 / 256 / 512, observed peak array lengths are
  774 / 1542 / 3078 before and 387 / 771 / 1539 after, with equal values.
  At width 32, seven alternating A/B rounds of 20,000 updates after 5,000
  warmup updates give after/before time ratios 0.887–0.967 (median 0.916),
  all with checksum 40,920,000. This is a local nesting workload, not a
  general speed claim. A minified ESM probe without banner or source map
  shrinks from 5,832 to 5,805 bytes (gzip 2,194 to 2,185).

### 39. Final detach releases the dependency cursor (S4/resource correctness)

- **Witness:** read a computed with d private numeric sources, dispose it,
  and retain only its handle. Baseline 2d64f3c removes every subscription
  and clears `deps`, but leaves `last` pointing to the former tail edge.
  Its `from` retains a source; its `prev` chain reaches all d former edges
  and their sources. The handle therefore reaches 2d + 1 graph objects
  despite having no live upstream relations: 3 / 17 / 129 / 1025 objects
  at widths 1 / 8 / 64 / 512. A deps/subs-only graph checker misses this
  path, and functional observations alone cannot detect it.
- **Classification:** structural/resource-correctness repair under S4's
  retained-graph rationale. The reactive contract does not change; no new
  mechanism, field, flag or lifecycle policy is introduced.
- **Minimal repair:** after `cut(n, null)` in the shared final `detach`,
  clear `n.last`. This covers ordinary disposal and both successful and
  throwing exits after disposal during a run. An idle node disposed during
  validation detaches immediately; its cursor is not used by that walk.
  Clearing in `dispose` itself would be premature for a BUSY node: later
  reads still use its cursor, and indexed teardown must run before cutting
  its deps. Clearing every live pass's cursor adds unnecessary stores;
  clearing the cached value would break the disposed computed's freeze.
- **Structural evidence:** `checkGraph` now requires every non-null cursor
  to belong to its node's deps list. The new retention suite follows all
  graph pointer fields, including `last`, from the retained handle, so the
  witness is deterministic and does not rely on GC timing. It covers empty
  and wide graphs, repeated failed frontiers, indexed self-disposal and
  subsequent reads, watcher self-disposal, return/throw exits, cleanup
  ordering and cleanup failure, queued disposal, direct/indirect validation
  with a later failure, lazy disposal, downstream subscribers and cached
  object identity. There are 21 tests; the two zero-cursor boundary cases
  already pass on the old implementation.
- **Differential evidence:** the added shrinkable disposal corpus covers
  never-run, successful, first-failed and failed-rerun watchers, throwing
  disposal cleanups, branch changes, repeated attempts, shared sources,
  surviving watchers and idempotent disposal. Observations are gated on the
  frozen contract spec, and graph integrity is checked after every operation.
  The existing differential language disposes watchers only; computed
  disposal and in-pass/validation cases are checked through the public API,
  without extending that language or the frozen spec.
- **GC corroboration:** production bundles of baseline and repair, Node
  25.2.0 with `--expose-gc`; retained handles, primitive cached values, weak
  references to the former sources, eight full collections separated by
  event-loop jobs. All 1 / 64 / 512 sources remain alive before the repair;
  none remain alive afterwards. Frozen values are identical. These are
  local corroborating measurements, not GC-timing assertions in the suite.
  A cached object or a retained downstream relation can intentionally keep
  other objects alive; the repair removes the cursor's stale path only.
- **Validation:** development seed 7: 155 passed; production seed 20261109:
  148 passed and seven development-only diagnostics skipped. Per mode,
  QUANT_RUNS=20000, QUANT_SLOT_RUNS=1000 and QUANT_DISPOSE_RUNS=1000, plus
  historical, bounded-exhaustive and recovery-exhaustive corpora. Mutant
  `retain-disposed-cursor` is killed by 32 tests, including the new targeted
  differential case; all 42 mutation anchors validate. Typecheck, lint,
  source formatting, build and release checks pass. The production release
  grows from 2244 to 2245 bytes gzip; no per-read work is added.

### 40. Trim at stack-producer exits, without a depth register

- **Correction to LOG 35:** successful `verify` is not a reclamation boundary
  for all work. A cold DIRTY demand can grow the displaced-cell stack and
  finish through `exec` alone; a watcher can execute directly without an
  enclosing `pull`; failed validation unwinds without reaching its success
  exit; a deep push need never be followed by any demand. Baseline 0d6f201
  fails ten of the first thirteen focused capacity witnesses. The retained
  scratch-buffer requirement is the one already motivating LOG 35, not a
  new reactive semantic or a change to the frozen contract.
- **Why the pasted `outerDemand` equivalence is too strong:** `active` names
  the tracked consumer, not JS call depth. `untracked` temporarily sets it
  to null inside a still-running computation. Also, graph walkers can hold
  continuations in local variables without an occupied stack entry. Thus
  `top === 0 && active === null` does not prove that no user/graph call is
  suspended. The relevant safety fact is narrower: `top === 0` means the
  work buffer has no occupied entries to truncate.
- **Chosen repair:** put `stack.length > TRIM && top === 0` in the existing
  `trim` helper. Call it on mark's completed walk, verify's success exit,
  verify's fully unwound failure exit, and the end of unindex. These are the
  exits of the only three stack producers: sibling edges in mark, validation
  edges in verify, and cells claimed by an indexed pass. Both normal and
  failed indexed execution unindex before pruning/disposal, so they share
  one check. No work-depth register, active-context test, API export or host
  policy is added. `read`, `peek`, `pull`, `write`, `exec` and `fail` stay
  unchanged. The `idle` comment now describes its registers, not JS depth.
- **Safety and completeness:** every producer returns to its saved base
  and clears popped entries. A nonzero base prevents trimming while another
  owner still has buffered entries; the last releasing owner checks at zero.
  Local cursors, source slots and suspended callbacks do not occupy the
  buffer and are unaffected by its length. The length check comes first,
  so small buffers do not load `top`. KEEP=256, TRIM=512 and the same array
  identity remain. A large sibling run can regrow after an earlier sibling
  trimmed; each such regrowth is chargeable to the pushes it requires, so
  work remains amortized O(pushes). This is a capacity/code-cost choice,
  not a claim of universally fastest placement.
- **Compared candidates** (production minified ESM probe, no banner or map):

  | Placement | Bytes | Gzip | Coverage |
  | --- | ---: | ---: | --- |
  | baseline: successful verify only | 5817 | 2186 | incomplete |
  | pasted pull/finally only | 5837 | 2198 | misses push-only work and direct watcher runs |
  | shared guard at producer exits (chosen) | 5831 | 2193 | complete |
  | verify/finally + mark/unindex | 5834 | 2193 | complete |
  | duplicated inline guards at producer exits | 5886 | 2198 | complete |
  | guards at write, exec/fail and verify boundaries, with active test | 5958 | 2209 | complete |

  The pull/finally probe passes ten of the initial thirteen witnesses,
  failing push-only work and both direct-watcher exits. Moving that guard
  alone is insufficient; putting trim in public set/batch also misses
  effect construction and direct kernel execution, and needs care when
  drains throw. The producer-exit repair stays inside the kernel.
- **Bytecode cost** (Node 25.2.0, production kernel probe retaining names):
  shared trim changes mark 162→168, verify 405→388, unindex 79→85 and trim
  11→38 bytes: +22 total. Read/peek/pull/write/exec/fail remain
  88/27/61/240/260/182. Duplicated guards add 87 total; boundary guards add
  150. Pull/finally grows pull 61→128 despite its incomplete coverage.
  Verify/finally has the same gzip as the chosen repair, but verify is 410
  bytes instead of 388 and the minified probe is three bytes larger. This
  is the cheapest complete placement checked, not a universal lower bound.
- **Timing cross-check:** five rounds with rotated variant order, separate
  processes, production bundles, 180 ms/1,000-step warmup and seven samples
  per process. Seven existing cases cover clean reads, chain, widths 8/256,
  fanout, chaotic sharing and lifecycle; three additional cases cover
  1,200-deep validation, push+pull, and eight indexed sibling branches of
  width 600. Checksums agree. The chosen repair's median time ratios to the
  incomplete baseline range 0.984–1.062. Variants trade places by workload;
  there is no general speed win. In the sibling probe, after a full step the
  baseline retains 601 slots and all complete candidates retain 256.
- **Evidence:** `test/trim.test.ts` adds thirteen targeted cases and a
  shrinkable sum-model differential case (widths 257–1024, depth 2–5,
  changes, reversal, failure/recovery and tracked/untracked nesting). Tests
  cover both hysteresis boundaries, normal/throw/disposed cold execution,
  direct watcher execution, failed validation, no later demand after push,
  and live validation entries under untracked. Removing each producer-exit
  check is caught separately: no-trim-mark by 3 tests, no-trim-validation by
  5, no-trim-failed-validation by 1, no-trim-unindex by 9; disabling all
  trimming is caught by 17. These counts are representation evidence in
  this architecture, not proofs that no alternative placement can work.
- **Validation:** development seed 7: 169 passed; production seed 20261110:
  162 passed, seven development-only diagnostic tests skipped. Each mode
  runs 20,000 general, 1,000 nested-index, 1,000 disposal and 1,000 wide
  sum-model generated programs, plus the fixed/exhaustive corpora. All 46
  mutation anchors validate. Typecheck, lint, formatting, build and release
  checks pass, including 18 release scenarios / 5,400 steps. Published ESM
  grows from 2245 to 2252 bytes gzip, with zero new persistent state.

### 41. Verify inlining is profile- and tier-dependent

- **Question:** the bytecode sizes in LOG 40 do not establish whether
  `verify` is inlined. They measure code footprint, not a guaranteed call
  removal or a speed improvement.
- **Probe:** Node 25.2.0 / V8 14.1.146.11-node.13; production flags, both
  name-retaining and fully minified public API bundles. The new
  `bench/inlining.mjs` supplies cutoff and changing 3-link chains (400,000
  updates) and a changing 1,200-link chain (50,000 updates), all with an
  independently checked checksum. Trace with `--trace-opt`,
  `--trace-turbo-inlining` and `--trace-maglev-inlining`; the last flag
  disables concurrent Maglev for diagnostic output, so trace timings are
  not benchmark timings. No inlining limits or optimization intrinsics are
  changed. Generated minified function names are mapped from their AST.
- **Maglev:** explicitly refuses current `verify`: "big function, size
  (385) >= max-size (100)". The default single-function budget is 100.
  The actual public-bundle bytecodes of baseline/current/inline-guards/
  verify-finally are 402/385/435/407; the raw kernel probes in LOG 40 retain
  more exports and measure three bytes more. Both layouts give the same
  tier distinction.
- **TurboFan:** on the hot shallow profiles, traces explicitly inline
  `verify` into `pull` (and into callers after pull itself is inlined).
  On the 1,200-link profile no such inlining was observed; `verify` gets
  optimized as a separate function, including OSR. This holds for baseline,
  current shared guard, inline guards and verify-finally in these runs.
  Being below the default 460-byte single-function budget only permits
  consideration; frequency, total budget and the caller's profile matter.
- **The trim call is a separate question:** TurboFan explicitly inlines
  current `trim` into `verify`, `mark` and `unindex` in the corresponding
  hot validation, push and indexed-run probes, including when verify itself
  remains separate. The 38-byte helper is not an always-small function at
  the default 27-byte threshold. Cold/error sites are not promised inlined.
- **Consequence:** keep LOG 40's choice as the smallest checked complete
  code/state mechanism, not as a claim that 388 rather than 410 bytes makes
  verify inline. Both can inline in TurboFan; both exceed Maglev's budget.
  No runtime change follows from this audit. All three profile checksums
  agree between dist/index.js and the name-retaining production twin.

### 42. Engine feedback: literal masks help guards, but not every workload

`research/ENGINE-FEEDBACK.md` records the Node 25.2.0 / V8 14.1 audit, IR
and machine-code guard comparisons, warmup/steady deopts, field/element
transitions, and three rejected source reshapes. `bench/feedback.mjs`
provides reusable public-API workloads with a steady-state marker.

The concrete positive finding is that an emitted literal MASK (including
through a const enum) removes CheckedInt32Add, one integer conversion and
one field load from the observed write graph; the overflow deopt exit is
absent in final code. Merely `| 0` and a second mask through the existing
module binding do not. The const-enum prototype passes 64 tests, but its
five-round timing comparison includes a 1.057 ratio on wide indexed
siblings, so it remains a research candidate rather than a runtime change.

Local and explicitly guarded pop cursors do not remove the bounds checks.
The local-cursor candidate passes 49 tests but has no consistent material
timing gain. All six feedback profiles have zero post-warmup bailouts in
the observed runs; existing guards still execute and are not thereby free.
No new runtime mechanism, field, guard or type/range restriction is admitted.

### 43. Tracking phase facts need no persistent node state

- **Classification:** representation simplification / implementation lemmas;
  no new semantic or structural mechanism. The contract and kernel/host
  delivery protocol are unchanged.
- **Combined change:** remove `Node.last`, `Flag.Indexed` and `Flag.Marked`.
  A node now has nine fields instead of ten; tracking uses no persistent
  mode bits. `active` and `cursor` are execution registers saved/restored
  together on both exits from `exec`. Capture the pass's final cursor before
  restoring the enclosing registers, then use that edge for unindexing,
  successful suffix pruning or failed-attempt pruning. `untracked` clears
  only `active`, so nested untracked work cannot lose the enclosing cursor.
- **Indexed certificate:** after the first indexed miss is consumed, the
  cursor's source slot equals the cursor. Every subsequent accepted read in
  that pass also owns its source slot. A different consumer cannot install
  that edge (T2), and a nested indexed pass restores displaced cells before
  returning (T3). Thus `last !== null && last.from.slot === last` replaces
  the mode bit in lookup and on both execution exits. Direct representation
  tests force indexing only after a known accepted read (`indexAfter`), not
  before the first read; production tracking enters indexing and consumes
  the miss in the same operation.
- **Marked certificate:** unread edges form a continuous suffix, certified
  by `next !== null && next.ver === UNREAD`. A sequential read consumes its
  head; a move consumes a deeper unread edge and places it before the suffix;
  a link inserts an already observed edge before it. Failure deletes only
  unread tentative relations; retained committed relations stay in the suffix.
  Once it is empty, bounded scans/subscriber lookup remain bounded per miss,
  with indexing on budget exhaustion. An empty suffix needs no mark sweep.
- **Resource consequence:** the LOG 39 retention path through a retained
  node's `last` no longer exists. Final detach needs no cursor reset. A pass
  still retains its local edge until it restores displaced slots and unwinds;
  this preserves self-disposal followed by more reads, including throwing
  exits. Retention tests continue to walk every remaining graph pointer.
- **Existing reductions:** LOG 38 already made each displaced-slot record
  one edge (`edge.from` recovers its source) and reused the same stack for
  mark/pull continuations. LOG 25 already removed a separate retry flag.
  These changes share the lifetime principle; they are not new mechanisms.
- **Boundary:** generations and `SETTLE` remain. Committed/tentative evidence
  must survive failure; eliminating generations would move that information
  into another representation. If `ver` also encoded tentative state, the
  `UNREAD` certificate and linear retry bound would need to be re-established.
  `Woken + Queued -> Pending` is also excluded: it changes delivery-token
  ownership and requires a nonthrowing wake hook or acknowledgement protocol.
  `Stale`, `Dirty`, `Busy`, `slot`, relation versions, `lastSub` and host
  draining/batching state are not removed by these arguments.
- **Evidence:** all 169 existing development tests pass unchanged in count.
  Two added S3 witnesses exercise reverse retries at widths 64, 128 and 256,
  for private and shared sources, with mixed committed/tentative relations:
  no new relations, at most one mark/index walk, linear indexed work and
  lookups, then exact pruning on recovery. Production: 164 passed, seven C1
  diagnostics skipped (171 total). Typecheck, lint, formatting, build and
  release checks pass (ESM 2,262 B gzip; minified/unminified agree on 18
  scenarios and 5,400 steps). All 46 ablation anchors and the Reflex idle
  anchors validate;
  the obsolete `retain-disposed-cursor` edit is retired, and
  `no-cursor-restore` is killed by 64/171 tests, including differential tests.
  The retained certificates remain covered: `no-mark` fails 7/171 tests,
  `no-unread` 9/171 and `no-displaced` 25/171.
  This is evidence for this construction, not a universal minimality theorem.

### 44. Reuse graph evidence before chasing another object

- **Classification:** optimization; no contract, mechanism basis, object
  shape, persistent register or allocation-site change.
- **Change:** keep the previous source pointer across repeat/indexed tests;
  pass the already read subscriber head to pair lookup and mode selection;
  prove a fresh source absent before inspecting suffix mode; reuse occupied
  slot cells, propagation heads/siblings and host flags.
- **Lifetime:** snapshots stay inside regions that cannot invoke user code.
  Mutable fields are reloaded after execution, validation, wake and cleanup
  boundaries. Stable read and validation bodies are unchanged. Extra repeat checks before
  stable cursor hits were not introduced.
- **Audit:** [ACCESS-AUDIT.md](./ACCESS-AUDIT.md) records the exact access
  paths, compiler feedback and rejected flags/generation/expanded-loop/ascent
  candidates. Fewer accesses in TypeScript are not sufficient
  performance evidence; some are already eliminated by V8 and some reshapes
  regress a narrow hot path.
- **Evidence:** 172/172 development tests; 165 production tests pass and seven
  diagnosis tests skip. The added structural witness eliminates a lookup for
  a fresh source read inside an already marked pass. All 46 ablation anchors
  and Reflex idle anchors validate; cost-probe builds, typecheck, lint,
  formatting, build and release checks pass. `no-fresh-source`, `no-displaced`
  and `repeat-refresh` are killed by 2, 25 and 3 tests respectively.
  Reusing the settled node on ascent saved a LoadField but added a pointer
  check, with no established material timing gain, so the original comparison
  remains. The ESM bundle grows from 2,262 to 2,280 B gzip.
- **Timing:** the new `track.fresh-after-reorder-64` benchmark exercises
  fresh subscriptions inside a marked reverse pass. Seven local rounds:
  2,631.6 to 2,527.9 ns/step (0.961 ratio of medians, 0.952 median paired
  ratio). Broad screens cover 21 cases, with final and rejected variants
  recorded in the audit. Stable/lifecycle timing spread is explicit; this
  is not a blanket or portable speedup claim.

### 45. The host queue holds queued watchers, not deliveries (S8)

- **Classification:** structural bound, added to the contract as S8; no
  flag, node shape or surface change.
- **Defect (1.1.2 and earlier):** a watcher leaves QUEUED when `drain` takes
  it, so each delivery in one drain takes a new slot. After the drain, `size`
  returns to 0, but the backing array keeps its length. With W = 1, one
  self-invalidating watcher (W2) delivered 100,000 times in one drain left a
  100,000-slot queue, and the queue kept that length afterwards. Queue
  storage was O(deliveries), not O(pending obligations). That alone meets
  the inclusion criterion, with no engine failure needed.
- **Consequence under unbounded growth (not reproduced):** a dense queue
  that keeps growing will eventually reach an engine limit on the backing
  store or on allocation. This is an engine limit, not Array's 2^32 - 1
  length. If the indexed store in `wake` throws after `size++`, `size`
  counts a slot that was never written. The store sits inside `mark`, which
  has no unwind. The next take reads the hole outside the per-run `try`, and
  `draining` then stays true, so every later `flush` looks reentrant.
- **Repair:** at each take, the drain checks two conditions: at least TRIM
  slots are spent, and they make up at least half the queue. When both
  hold, it moves the live tail to the front (`copyWithin`) and nulls the
  duplicates the move leaves behind. The move costs O(live) <= O(spent),
  which is amortized O(1) per delivery. At rest, a queue longer than TRIM
  is cut back to KEEP, as the work stack is (LOG 40).
- **Bound:** let h be the spent slots and t <= W the live ones at a take,
  where W is the most watchers queued at once. Without a move, h < TRIM or
  h < t <= W. The run adds at most W - t + 1 slots, so size stays within
  max(TRIM + W, 2W). The contract states only the class: O(W) plus
  constant slack, with no storage for completed deliveries (S8). TRIM, KEEP
  and the way compaction is done can change without changing S8.
- **Not added:** a `try/finally` around drain bookkeeping. Once the queue is
  bounded, `wake` performs only flag operations and a store into an O(W)
  array, so the only thing left that can throw is engine OOM. A `finally`
  that reset `draining` would not repair a mark that `wake` interrupted, so
  it would hide the broken state rather than restore a correct one. Wake
  stays no-throw by construction, not by recovery.
- **Evidence:** the "S8 host queue capacity" witnesses in
  `test/structure.test.ts` cover W = 1 and W = 4 * TRIM. They are checked
  against max(TRIM + W, 2W), plus a burst retained after the drain. On the
  baseline, the first two report a 100,000-slot peak and 100,000 slots
  retained. The ablations `no-queue-compact` and `no-queue-trim` are killed.
  Five local rounds of `batch.writes-32`, `lifecycle.mount-100`,
  `diamond.8x8`, `static.chain-100` and `branch.switch-100` show no change
  beyond round-to-round spread.

### 46. First error at a batch end and in a rollback (F5)

- **Classification:** semantic contract change (F5 added); no new state.
- **Defect:** `drain` already rethrew the first error among siblings, but
  two error meetings outside it let a later error win:
  - a batch body throws A, and the deferred watcher run at the outermost
    batch end throws B. `finally { flush() }` replaced A with B, although W4
    says batching defers watcher execution only;
  - a first run, or a sibling in the drain the `effect()` call opened,
    throws A, and the W5 rollback's cleanup throws B. B reached the caller.
- **Choice:** the first error in causal order defines the failed operation.
  This is drain's existing rule, extended to the two remaining meetings.
  Later errors are dropped, as later sibling errors already were. Their
  watcher is cold (F3) and fails again on its next delivery, so nothing is
  lost that the contract preserves. `SuppressedError` or `AggregateError`
  would make every error observable, which would be a separate obligation;
  nothing in the contract requires it, so it is not added.
- **Repair:** `batch` catches the body's error, still flushes at the
  outermost end, swallows a flush error, and rethrows the body's error. A
  body that succeeds flushes as before. `effect` wraps the rollback `stop`
  the same way. `stop` detaches before it runs the cleanup, so a throwing
  cleanup still leaves no live watcher (W5).
- **Evidence:** the three "F5 first error" tests in `test/semantics.test.ts`
  fail on the baseline (they report "watcher", "watcher" and "cleanup") and
  pass after. The ablations `batch-error-replaces` and
  `rollback-error-replaces` are killed. `construction-commits` was
  re-anchored and is still killed. 178/178 development tests pass, and 171
  production tests pass with seven skipped. With LOG 45, the ESM bundle
  grows from 2,279 to 2,349 B gzip.

### 47. A skipped edge goes to the end of the list (optimization)

- **Classification:** optimization; same answers, no new state. One node
  field is exchanged for another (`lastSub` out, `lastDep` in).
- **Witness:** a read past `next` moved the found edge back to the cursor,
  so `next` stood before every following read. Rotation by one cost 255
  misses per pass on 256 sources (`reorder.rotate-256`); dropping one source
  mid-list cost a miss for every later read (`edit.insert-one-256`, 64 per
  step). Graph mutations grew with the list, not with the edit.
- **From Reflex:** its incoming list keeps its physical tail (`lastIn`) and
  tests it among the locality tiers. Its pass stamp, lockstep, finger and
  tape were not taken: quant's slot index already is the tape, its UNREAD
  sweep is a lazy stamp, and a stamp field would cost a store on every hit.
- **Change:** in `miss`, before the prefix scan: a scan of the last TAIL
  (2) edges of the list, then the forward scan of SCAN (8) edges past
  `next`. A forward match skips `next`: `skipDep` sends it to the end of the
  list and, unless the match was right behind it, moves the match to the
  cursor. Skipped edges reach the end in skip order, so a swap, a reversal
  and a source moved to the front find theirs at the very end; a deletion
  or rotation leaves every later read on the cursor. The prefix scan,
  subscriber lookup, mark and index are unchanged, and a reader list scanned
  completely now links at once. A skipped edge stays inside a marked suffix
  (a failed marked pass can leave one). The tail is `lastDep`; the
  subscriber tail it replaces is the first subscriber's `prevSub`, so a node
  keeps nine fields. That `prevSub` means the last subscriber on `firstSub`
  only: the list is circular backwards, so a backward walk must stop at
  `firstSub` (documented on both fields, and pinned by a ring test through
  head, middle and tail removals).
- **Bound:** misses per pass follow the edit: rotation 1, one dropped
  source 1, a dropped block of k sources k, one source moved later 2, an
  adjacent swap 2 (was 1), reversal one per read, each settled at the end.
  `miss` is 437 B of bytecode, under V8's 460, so it stays inlined into
  reads. (A split into `miss` and `near` kept it small but put a call on
  every absent source: +16 % on `track.link-shared-1`.)
- **Price:** every miss on a source that already has subscribers pays the
  tail's two comparisons, and relations pay `lastDep` upkeep. Four new
  mechanism probes measure it (local, 9 rounds): `track.link-shared-1`
  1.12, `track.replace-all-256` 1.10, `track.link-fanout-256` 1.03,
  `track.new-sources-64` 1.00 of the baseline. A build with a `lastSub`
  field instead of the circular subscriber list measured the same within
  spread, so the price is the dependency tail, not the ring. TAIL was 8 at
  first: 1.26 on `replace-all-256`.
- **Evidence:** six tests in `test/tracking.test.ts` pin the misses per
  edit, one the subscriber ring; five witnesses that used a reversal to
  reach the mark or index path now read the middle source first. Ablations
  `no-defer` and `no-tail-scan` are new and killed; `no-suffix-scan`,
  `no-absence-proof`, `repeat-refresh` and `prepend-subs` were re-anchored
  and are still killed. The site's reorder model (`site/src/scripts/
  reorder.ts`) now follows these tiers read by read (hit, repeat, new, move,
  defer, tail); `validate-reorder.mjs` checks each kind against its kernel
  counter on 4,800 passes, short lists and lists past the scan budget, and
  fails on `no-defer`, `no-tail-scan` and `no-suffix-scan`. Production tests
  pass (179, seven skipped).
- **Timing (CI run 43406089437 for the first form, against main):**
  quant/Reflex on rotate-256 1.17 -> 0.53, insert-one-256 1.09 -> 0.66,
  insert-one at every N 0.96–1.10 -> 0.70–0.76, reverse-8 1.22 -> 1.07.
  Local, final form: rotate 0.45, insert-one 0.65, reverse-8 0.88,
  replace-half 0.87 of the baseline. Not addressed: value-sort (its gap is
  the hit path) and long-reorder (a lookup per read is inherent).

### 48. The host queue is a ring (optimization; S8 kept)

- **Classification:** optimization of the host; same delivery order, same
  semantics. The S8 bound is kept; its witnesses are restated for the ring.
- **Witness:** `push.effects-1000` and `fan-out.effects-1000` were the
  largest gap in the suite: 1.65–2.1x Reflex in CI, 2.2x locally. Every
  wave grew the queue array from KEEP to 1,000 slots (reallocations and
  copies) and the drain cut it back to KEEP at its end, so a steady wave
  paid both on every write; `drain` also tested the compaction condition on
  every take.
- **Change:** the queue is a ring of a power-of-two size: `head`, `mask`,
  `size`. `wake` stores at `(head + size) & mask` and doubles a full ring,
  its watchers moved to the front in order. A take frees its slot at once,
  so deliveries take no storage and no compaction is needed. At rest a ring
  four times larger than the drain's deliveries (which bound the watchers
  queued at once) is cut back to KEEP or to the power of two above twice
  the deliveries, in place (`length` right-trims). A steady wave keeps its
  ring; a burst is given back by the next small drain.
- **Registers:** `depth` and `draining` become one `hold` (open batches,
  plus one while a drain is open): work waits exactly while `hold > 0`, so
  `set` tests `size !== 0 && hold === 0`. A batch inside a drain ends at
  `hold === 1` and leaves the work to the drain, as before.
- **Delivery:** `deliver(w, flags)` clears QUEUED in the store that clears
  WAKE (`run(w)` is `deliver(w, w.flags)`). WOKEN without STALE implies
  DIRTY (`write` sets both, nothing else sets WOKEN), so that path skips
  the reload after the check.
- **Bound (S8):** the ring doubles only when full, so it holds at most
  max(KEEP, 2W) slots for W watchers queued at once, during a drain and at
  rest; the old max(TRIM + W, 2W) is no longer needed. Retention after a
  burst lasts until the next drain with fewer than a quarter as many
  deliveries; the burst witness now says so.
- **Evidence:** production tests 172 passed, seven skipped. The S8
  witnesses were restated for the ring. `no-queue-compact` is retired with
  the compaction; `no-queue-trim` becomes `no-queue-shrink` and is killed;
  `start-outside-drain`, `run-direct`, `batch-error-replaces`,
  `rollback-error-replaces` and `no-retry` were re-anchored where needed
  and are killed. Bench checksums are equal on every suite and cost probe.
  ESM bundle 2,349 -> 2,468 B gzip on its own; 2,601 B with LOG 47.
- **Timing (local only, Node 25, 7 rounds, not evidence):**
  push.effects-1000 0.51 of the baseline (2.2x -> 1.14x Reflex),
  fan-out.effects-1000 0.51 (2.14x -> 1.09x), write.same-value 0.43; every
  other mechanism and graph scenario within round-to-round spread.

### 49. Absence from the source's side; the first relation and repeats in `read` (optimization)

- **Classification:** optimization; same answers, no new state or field.
- **Witnesses (CI run 43417637122, quant/Reflex):**
  `track.replace-all-256` 1.67 (a computed alternating between two sets of
  256 sources, each with one other reader), `track.duplicate-64` 1.55,
  `lifecycle.computed-create` 1.25. On `replace-all-256` every read was
  absent, yet paid the tail, forward and prefix scans and a subscriber
  lookup (about 20 comparisons) before the link; Reflex answers from the
  producer in O(1) (its sole outgoing edge goes to another consumer).
- **Change:**
  - `miss` proves a source absent from its own side before any scan: no
    subscribers (LOG 22), or its first and last subscribers, which the
    ring gives one load apart (LOG 47), are all it has and neither is the
    reader (`alien`). Taken from Reflex's producer-side probes.
  - `read` settles two more reads itself, as Reflex's resolver does: the
    cursor's own source again (a repeat, P5) and the first read of an
    empty list (links at once). The repeat check left `miss`, where it was
    now dead.
  - The forward and prefix scans move back out of `miss` into `near`; the
    tail scan stays in `miss`, so a reversal, a swap's second read and a
    source moved to the front pay no call (with it in `near` too, reverse
    at N = 64..1024 lost 10 %). `read` 146, `miss` 247, `near` 220 B of
    bytecode, well under V8's 460 (the single `miss` of LOG 47 was 437 B,
    and the suspect for `value-sort.256x32` going 1.10 -> 1.43 in CI,
    bimodal across rounds and not reproduced locally on Node 22 or 25).
- **Evidence:** the absence structure test now gives half its sources two
  other readers and requires no subscriber lookup and no sweep; the new
  ablation `no-source-absence` fails it. `no-fresh-source`,
  `no-repeat-check` and `repeat-refresh` were re-anchored and are killed.
  The first-relation tier saves calls, not structural work, so only timing
  sees it and it has no ablation. The site's reorder model needed no change
  (4,800 passes match per read kind). Production tests 179 passed, seven
  skipped; bench checksums equal. ESM bundle 2,601 -> 2,650 B gzip.
- **Timing:** CI run 43446903020 (with the tail scan in `near`) against
  main's 43417637122, quant/Reflex: replace-all-256 1.67 -> 0.88,
  value-sort 1.43 -> 1.09, duplicate-64 1.55 -> 1.36, computed-create
  1.25 -> 1.14, link-fanout-256 0.87 -> 0.91; shuffle@4096 1.26 -> 1.46 on
  the same CPU model, not reproduced locally (0.98 on Node 22). Final form,
  local Node 22, 9 rounds against main: replace-all 0.52, computed-create
  0.91, insert-one-256 0.88, reverse-8 1.00, reverse@1024 1.05, value-sort
  1.01, link-fanout-256 1.13 (an absent source with more than two
  subscribers: the source check proves nothing and the scans cost a call). Left: duplicate-64 stays about 1 ns per
  repeat behind Reflex, whose signal read skips the pull test and whose
  cursor is a consumer field (LOG 30 and LOG 43 chose otherwise);
  computed-create about 15 % behind on Node 22, all of it in the first read
  and link (a first run without reads is level).

### 50. Two costs that grew with load: swaps and the ring's give-back (optimization)

- **Classification:** optimization; same answers. One edge marker
  (`SKIPPED`, an edge version value like UNREAD) and two host registers.
- **Witnesses** (`research/TRADEOFFS.md`, `bench/tradeoffs.mjs`): of the
  costs LOG 47–49 accepted, two grew with load. `swaps@k` (k adjacent swaps
  per pass in 1,024 sources) went 1.08 -> 1.61 of the pre-LOG 47 kernel as k
  grew to 256: every swap was two misses, the first paying the failed tail
  scan, the call to `near` and the deferral. `burst-waves@W` (a wave of W
  effects, then four of one) paid 1.18–1.47 against a ring that keeps its
  size, growing with W: every small drain gave the ring back (LOG 48) and
  every burst grew it again, copying.
- **Change (tracking):** a read that finds its edge past `next` skips it
  (`skip`). The first time, the found edge moves to the cursor and `next`
  is marked SKIPPED: it is most likely read next (a swap, an earlier move),
  as before LOG 47. Only a marked edge skipped again goes to the end of the
  list (a rotation, a deletion, a later move). The one-past-`next` test
  moves into `miss`, before the tail scan, so a swap's single miss pays
  neither. SKIPPED, like UNREAD, stands only where the old version is never
  read: a read overwrites it, success cuts what is left unread, failure
  leaves the node DIRTY; a marking or indexing pass overwrites it with
  UNREAD.
- **Change (host):** a drain whose deliveries fill less than a quarter of
  the ring is small; the ring is given back once the small drains since the
  last large one have delivered as many watchers as it holds (`spare`),
  to KEEP or the power of two above twice the largest of them (`calm`).
  Growing back costs O(ring), so give-back plus regrowth is O(1) per
  delivery; bursts between small drains keep the ring, and a burst
  followed by small drains is still given back. S8 is unchanged:
  max(KEEP, 2W).
- **Bound:** misses per pass, now: adjacent swap 1 (was 2), move earlier 1
  (2), move later 3 (2), rotation and one deletion 2 (1), a deleted block of
  k 2k (k), reversal one per read. All still follow the edit, not the list.
  Nested skips read back oldest first mark the pass from k = 6, where LOG 47
  did from k = 3 and the pre-LOG 47 kernel from k = 9: one sweep per pass,
  bounded.
- **Evidence:** the edit-bound tests take the new counts and a move earlier
  by 6; the S8 witness now alternates bursts with small drains (the ring
  must stay) and then counts the small drains until it is given back (a
  ring's worth). Ablations `no-skip-marker` (LOG 47's rule) and
  `queue-shrink-eager` (LOG 48's rule) are new and killed; `no-defer`,
  `no-suffix-scan` and `no-queue-shrink` were re-anchored and are killed.
  The site's reorder model gains the `skip` kind and matches the kernel on
  4,800 passes per read kind. Production tests 180 passed, seven skipped;
  checksums equal on every suite.
- **Timing (local, Node 22, against the pre-LOG 47 kernel; not evidence):**
  swaps@1..256 0.97–1.04 (LOG 49: 1.08–1.61); burst-waves@1024..16384
  0.41–0.56 (LOG 49: 0.54–0.67; Reflex 0.42–0.56); swaps-nested@3 1.06
  (1.24). Kept: rotate-256 0.42, insert-one-256 0.64, reverse-8 0.88,
  replace-all-256 0.59, replace-half 0.87, push.effects-1000 0.49,
  computed-create 0.92; the rest within spread.

## Main backport: F3 body-attempt boundary (2026-11-16)

- **Witness:** a cleanup writes an observed source before the next body begins;
  that body reads it and throws. Production retained the pre-body WOKEN and
  executed the failed watcher again in the same drain, without a subsequent
  causal change. The public API regression observes three runs instead of two.
- **Classification/repair:** semantic F3 correction. Clear the existing
  PendingMarked mask at exec entry in both builds. The current attempt consumes
  earlier wakes; writes during its body still create fresh W2/F4 evidence. No
  field, bit, object shape or mechanism is added; the contract is unchanged.
- **Scope:** only this repair, its public API regression and this evidence are
  backported from the history research. The history-testing infrastructure stays
  on research/history-independence. The regression fails on the previous
  production code, then passes in both builds after the repair.

## Exact lookup of a skipped edge

- **Structural witness.** For eight nested swaps at fixed edit size, the
  former resolver visits an average of 380, 1,916 and 3,964 edges to mark
  the suffix at widths 1,024, 4,096 and 8,192. The visit count is zero
  when the resolver accepts the exact skipped edge directly.
- **Implementation.** `lookup` already found the live pair. `SKIPPED`
  certifies that this edge is outside the accepted prefix. Move it to the
  cursor and store the observed version, using the existing relation.
  [Implementation lemma](../CONTRACT.md#implementation-lemma-for-skipped)
- **Evidence.** The regression checks edge identity, read order and the
  work bound at all three widths. It also checks a tag left by a failed
  run, then a write and reread after acceptance (P5). The research A/B
  measured 0.839 and 0.896 of Quant for `swaps-nested@8` and met the
  1.03 local gate on both runners.
  [Research run](https://github.com/volynetstyle/reflex-quant/actions/runs/44412795005)
- **Rebase on RQ5 (2026-11-19).** The version wrap writes `EXPIRED` into
  an accepted prefix, so the lemma's former step "prefix versions stay
  nonnegative" no longer holds. The invariant it needs is weaker: no
  prefix edge carries `SKIPPED`. Expiry writes only over nonnegative
  versions, so it never writes the tag and never erases it; the lemma
  gains that premise. A new witness wraps an accepted source and a skipped
  one in the same pass: the prefix edge reads `EXPIRED` and reruns (P5),
  the skipped edge keeps its tag and is accepted with the wrapped version,
  with no mark and no index. The `next !== null` guard is dropped: a
  `SKIPPED` pair lies in a nonempty suffix.
- **Ablations.** `no-skipped-accept` fails the three width witnesses;
  `accept-any-found` (take any found pair as unread) fails P5 and repeat
  witnesses in `semantics`, `structure` and `disposal-differential`, so the
  tag test carries the soundness. 229 dev / 222 production tests; 2,866 B
  gzip (main 2,857).
- **CI against main 7c11e9d** (run 44602133669, 9 rounds). 101 paired
  rows, geomean 1.001; validation ablations pass on Node 22 and 25 in
  both builds. Highest: `mount-dispose@64` 1.047 [1.005, 1.256], a path
  that never reaches `lookup`; `fan-out.computeds-1000` 1.031. The target
  is not in the CI corpus. Locally (Node 25, 7 rounds) `swaps-nested@8`
  is 0.912; other `swaps`, `move-earlier` and `move-later` sizes stay
  within 0.964–1.066 with wide ranges.
- **Boundary.** From `swaps-nested@32` on, one mark per pass remains
  (761 edges): the forward scan runs out of budget and finds an untagged
  pair, which no field places (research/marked-escalation, LOG).

## Representation and edge removal note

Reactive kernel: nodes, edges, tracking, push, pull, failure.

A node is a signal (fn === null), a computed, or a watcher (WATCH). An edge
is one relation in two doubly linked lists: `to.deps` in the order `to`
last read its sources (prev/next) and `from.subs` in birth order
(prevSub/nextSub). Change is a version fact: a node bumps `ver` when its
value changes; an edge keeps the `ver` its reader saw.

Removal invariant: an edge taken out of a list must not keep a pointer into
either list, because garbage that points at live or younger edges is kept
alive by the scavenger once it is old (an old dead edge pins newer ones, and
through `to` their watchers and closures, until a major GC). Removal is
therefore two steps: unlink the neighbours, then clear the edge's own
links. `unsub` clears prevSub/nextSub; `cut` clears the head's `prev`, and
`fail` clears `prev`/`next`. In `cut` the interior of a removed run keeps
its `next` chain, which only reaches other garbage of the same cut and
is read by `unsub` while the run is walked. Any new removal path must
do the same.

The dependency cursor lives only in execution context, never in a node.
`exec` restores the enclosing cursor on success and failure before pruning
the completed pass. Its local final edge remains available until displaced
slot cells have been restored (LOG 43, superseding LOG 39's node-field reset).

Written for V8: one node shape and one edge shape, each built at a single
site; numeric fields are SMI counters (masked); conditions are explicit
comparisons, so no ToBoolean runs on mixed values; the graph walks avoid recursion and allocation per stable read.

## Failed validation and established execution (2026-11-19)

The original two-branch research witness asserted that every change to an
unvisited pending sibling must retry a watcher whose validation failed.
That requirement was labelled F4. The executable model instead preserves an
independent `executionPending` fact, which remains false if the first source
throws before any change is confirmed. A confirmed change or failed body can
establish an execution obligation that survives validation failure.

F4's wording now names the established obligation. D7 specifies that the
failed validation consumes its delivery, pending sibling changes may keep
coalescing, and a later delivered invalidation checks the full committed
frontier using the latest states. F1 still governs the next explicit demand
of a failed computed. A cutoff control verifies that failed validation alone
creates no execution obligation.

The stronger retry requirement is rejected. Its `Rewake` and `reopenPush`
prototype repaired notification history with a backward walk, a temporary
`Set` and changed push tests. It also retried the throwing source during a
sibling write. Those costs follow the stronger guarantee rather than F4.

`test/watcher-validation.test.ts` exercises the independent model and public
delivery behavior against `f9be2d0`. Representation assertions cover `DIRTY`
being false at failure, true before validation, and established during the
check before a later source throws. `research/watcher-validation.mjs` checks
the 64 delivery controls in DEV and PROD. The stack and rollover candidates
remain in `research/fault-recovery-candidate` for independent evaluation.

The D7-only branch uses the `f9be2d0` source tree. Validation on Node 25.2.0
and V8 14.1.146.11-node.13 passed 201 development tests and 194 production
tests with seven diagnostic cases skipped. The strict research runner passed
all 64 cases. The selected clarification requires zero runtime changes.

## Interrupted validation and pending delivery

The [consolidated audit](https://github.com/PeshoVurtoleta/reflex-quant/blob/research/audit-2026-11-19/research/audit-2026-11-19/README.md)
identifies three relevant transitions. RQ4's failed warm validation violates
D8 and S7. RQ3 violates P4 when a later source invalidates an earlier source
during a watcher check. RQ1b/c exposes a missing notification when an edge is
linked after its source was invalidated during the pull. D7 governs RQ1a.

**D8 unwind.** The shared stack identifies the interrupted validators.
The unwind clears their validation and active flags and preserves any
established `DIRTY`. Otherwise it sets `UNVERIFIED` in the existing flag word.
This marker asks the next demand to validate and leaves the path open to a
causal push. Only the interrupted path receives the marker. The kernel
already has the interrupted path and owns the evidence needed for this
transition.

With the RQ1b/c and RQ3 repairs enabled, changing just the D8 unwind store
produced the same result in DEV and PROD:

| Unwind with no execution owed | Leaf calls after explicit recovery | Parent calls | Watcher values after a later causal write |
|---|---:|---:|---|
| `UNVERIFIED` | 3 | 1 | `[0, 2]` |
| `STALE` | 3 | 1 | `[0]` |
| `DIRTY` | 3 | 2 | `[0, 2]` |
| Clear | 2 | 1 | `[0, 2]` |

The explicit demand scenario recovers a leaf to its previous value. The
watcher scenario stays linked through the interruption and recovers to a
changed value. `DIRTY | STALE` would inherit direct execution from `DIRTY`
and push suppression from `STALE`. The local walker state ends at unwind.
The new logical state is required by the current local decoding. The
physical bit is one encoding.

`UNVERIFIED` is consumed at validation or execution entry and cleared on
disposal. A second failed validation refreshes it if execution is still
unowed. A causal push can add `STALE`, and a direct write can add both
`STALE` and `DIRTY`. These combinations decode as pending validation and
owed execution, respectively, with the new push represented downstream.
Tests exercise both combinations and their consumption. Canonicalizing
these flags on push would require another mask operation in the ordinary
propagation store. The representation preserves the existing `STALE`
suppression test and consumes redundant flags in the existing clear step.

**RQ1b/c attachment.** Tracking calls `attach` after a successful `peek`.
It installs the observation in both lists. If the source is still
`STALE`, `attach` hands its pending validation to the new subscriber and any
downstream consumers. This check uses `STALE` because it represents a push
that preceded the new edge. `UNVERIFIED` concerns the source's own validation.
With `nextSub === null`, the mark starts with the appended edge alone. The
existing version check determines whether the reader executes again.

**RQ3 delivery.** The host consumes the delivery mark and passes its flag
snapshot to `check`. The kernel restarts validation if a fresh `STALE`
arrives before the committed frontier settles. It returns the final flags
or zero after disposal. The first phase compares versions and establishes
`DIRTY` before a later source can throw. This phase has only committed
edges, since a failed run with tentative edges already owes execution. Once
execution is owed, the second phase pulls remaining committed sources
without comparing versions. The host owns error delivery and lifecycle.

The DEV and PROD builds passed the audit's `ledger-b-link-to-pending`,
`ledger-b-recheck-skipped` and `neon-verify-dirty-recovery` scripts,
including their controls. Local tests additionally cover overlapping flags,
cutoff, disposal, established execution during validation and 100,000 warm
nodes. The D7 oracle passed all 64 cases.

### Watcher validation size and regression screen

Compared local `main` (`909c6af`), the previous candidate (`424096e`) and
kernel-owned validation (`2b29880`) on Windows, Intel i5-1235U, Node 22.23.4, V8
12.4.254.21-node.57 and esbuild 0.25.12. Both timing bundles use the same
Quant adapter and production defines. Measurements run the stock
`bench/worker.mjs` protocol in fresh processes pinned to one logical
processor. The 20-workload run alternates the variant order in successive
pairs. The 64-step checksums agree
for every measured workload. The table reports V8 Ignition bytecode for
the name-retaining inspection bundles and ESM size from identical builds.

| Metric | `909c6af` | `424096e` | Kernel-owned validation |
|---|---:|---:|---:|
| `check` bytecode (bytes) | 177 | 177 | 200 |
| `deliver` bytecode (bytes) | 143 | 181 | 134 |
| `check` + `deliver` (bytes) | 320 | 358 | 334 |
| `read` / `write` bytecode (bytes) | 146 / 226 | 146 / 226 | 146 / 226 |
| Minified ESM (bytes) | 7,455 | 7,599 | 7,577 |
| Minified ESM (gzip bytes) | 2,718 | 2,761 | 2,761 |

A single scan with one additional per-edge test for an established
obligation produced a smaller bundle. It cost +5.7% in both
`effect.through-computed` and the 256-source watcher cutoff probe in seven
pinned pairs. The retained two phases let the comparison loop assume
committed edges and let the remaining loop omit version comparisons.

The final candidate was screened against `main` over seven pairs for each
of 20 workloads. The watcher frontier probes share a watcher with 256
computed sources. A write through the first source either cuts off or
establishes execution before the remaining 255 are checked.

| Scenario | Median paired time delta | Pair range |
|---|---:|---:|
| `read.computed-clean` | +0.3% | -0.1% to +5.7% |
| `track.fresh-after-reorder-64` | +4.6% | +1.1% to +9.8% |
| `track.link-shared-1` | -1.6% | -6.0% to +3.9% |
| `track.replace-all-256` | +2.7% | -2.1% to +24.5% |
| `pull.validate-wide-256` | -1.5% | -4.7% to +2.8% |
| `effect.through-computed` | +3.0% | -1.5% to +34.6% |
| `effect.frontier-256-cutoff` | 0% | -2.4% to +4.2% |
| `effect.frontier-256-dirty` | -0.9% | -2.6% to +1.4% |
| `edit.insert-one-256` | -11.2% | -17.1% to -9.2% |

Two focused repeats gave +4.5% and +5.6% for
`track.fresh-after-reorder-64`. The identical-`main` control in the first
repeat was -0.3%. Passing the new edge directly to the slot claim still
gave +4.9%. A dedicated pending-read path gave -3.9% in the second repeat
and compiled to 7,693 bytes, 94 more than `424096e`. The retained candidate
has a repeatable regression on this fresh-relation workload. The same
repeats gave +0.5% and +0.7% for `effect.through-computed`.

The local runner and raw samples are in `.cache/validation-timing/`
(`final-vs-main.json`, `validation-pinned.json`, `attachment-vs-main.json`
and `pending-read-vs-main.json`). These timings apply to this machine
and engine.

### Disposal during watcher validation (Q1)

On `13b7c93`, a source can dispose its watcher during a pull. In both
validation phases the detached next source still runs and can throw:
`cutDeps` leaves the removed run's `nextDep` chain, and `check` follows
it. The changed, unchanged and already-owed witnesses each observe that
extra error. In the cleanup-throws and pull-throws controls the first
error already ends the walk.

An earlier candidate (`c793b49`) tested the `fn` tombstone after each pull
in both phases and kept the host from restoring STALE on a disposed
watcher. The host part had no observable witness: a disposed watcher has
no edges, and `deliver`, `stop` and `typeOf` read `fn` or WATCH, never its
pending bits. Only assertions on those bits killed it.

The repair moves to teardown. A watcher's `detach` clears each removed
edge's `nextDep` (and `prevDep`), so the walk in progress reaches the end
of its list after the pull that disposed it, and the existing tombstone
test at the end of `check` returns. `check` gains no test on its path;
the cost is paid once per disposed watcher. A computed keeps the chain:
its validation belongs to the demand in progress, and the pinned W3 tests
require that demand to go on and surface a later source's error
(`test/semantics.test.ts`, `test/disposal-retention.test.ts`). Clearing
the chain for every node broke exactly those three tests.

The ablation `watcher-detach-keeps-chain` restores the shared cut and
fails the changed witness in each mode. Node 25.2.0 passed 218
development tests and 211 production tests with seven diagnostics
skipped. The production bundle is 2,756 gzip bytes, as for `c793b49`.

### Interrupted-validation merge candidate

[Benchmark run 44552818253](https://github.com/volynetstyle/reflex-quant/actions/runs/44552818253)
passed at `985ff54`. It paired the production candidate with remote
`main` at `66ed54e` for nine rounds on Node 22.23.4. Median
candidate/main ratios and pair ranges were:

| Scenario | Median | Pair range |
|---|---:|---:|
| `read.computed-clean` | 1.000 | 0.970–1.003 |
| `track.fresh-after-reorder-64` | 1.010 | 0.940–1.124 |
| `effect.through-computed` | 1.007 | 0.942–1.020 |
| `effect.frontier-256-cutoff` | 0.983 | 0.830–1.214 |
| `effect.frontier-256-dirty` | 0.957 | 0.813–1.172 |

The CI median on fresh relations was +1.0%. The earlier Windows repeats
showed +4.5% and +5.6% on an earlier attachment shape. The CI pair spread
allows a regression on individual rounds.

The historical ablation runner now targets the current flag masks and
validation unwind. All 58 mutant anchors and the Reflex idle emulation
resolve against the candidate. The existing W3 witness now checks pending
state immediately after a failed demand disposes the validator, before a
later read could consume that state.

The candidate declares native stack exhaustion from synchronous user
callback nesting a resource limit. The RQ6 recovery study remains available
at `472a42b`. This decision changes the written boundary only. The runtime
matches `985ff54`, and the D8 cutoff witness now uses a user-thrown
`RangeError` with a stack-overflow message to exercise ordinary exception
recovery. Node 25.2.0 passed
213 development tests, 206 production tests with seven diagnostics skipped,
all 64 validation oracle cases across both modes, and all five named
ablations in each mode. The release package check passed.

## RQ6 commit points (2026-11-19)

The contract no longer calls the state after a caught native stack overflow
fail-stop. Quant keeps running and the program may observe what the overflow
left. F6 narrows that undefined state to one guarantee: Quant is not wedged.
This F6 replaces the recovery clause of the `472a42b` experiment, which is
still rejected.

**Witnesses.** `research/stack-commit-points.mjs` bundles the source with the
release options and runs each witness in its own process. A sweep exhausts
the stack and runs attempts in the eight frames above the limit, shifting each
sweep by one stack slot through the number of actual arguments. A whole
recursion frame is coarser than the windows. Vitest is not used for the
sweeps: its module wrappers turned an overflow inside a cross-module call
into `TypeError: … is not a function`, also inside the runtime. The suite
runs the script per witness and honours `QUANT_SRC`.

On `13b7c93` (Node 25.2.0, V8 14.1.146.11-node.13), in both builds:

| Witness | Window | `13b7c93` |
|---|---|---|
| `activation` | `exec` stores BUSY; `catch` calls `fail` | 67–68 of 512 computeds stay BUSY: `Cycle detected` |
| `drain` | `drain` takes a watcher off the ring; calls `deliver` | 63–64 of 512 watchers stay QUEUED and never run again |
| `enqueue` | `wake` stores QUEUED; calls `grow`. `batch` end calls `drainNow` → `drain` | `hold` stays 1: none of 512 targets runs again |
| `create` | `start` stores `hold`; calls `exec`, then `drain` | held |

**Change.** Every store that a refused call would strand now follows the
call, or the frame that made it undoes it without a call:

- `exec`'s `catch` ends the activation (BUSY off, DIRTY unless disposed)
  before calling `fail`. `fail` keeps the cleanup: slot restore, disposal,
  tentative edges. A refused `fail` loses that cleanup only.
- `wake` grows the ring first, then takes the slot and stores QUEUED.
- `drain` clears QUEUED as it takes the watcher off the ring, before
  `deliver`. A refused delivery keeps its wake flags, and the next push
  queues the watcher again. One extra flag store per delivery.
- `drainNow` closes the drain in `finally`. `drain` still closes it itself.
  This is the only one of the four repairs that is lexical rather than a
  store order, and the only one with a measured cost (below).

`start` is unchanged. Its `drain` call runs where `exec`'s frame was refused
or has returned, and `exec`'s interpreter frame is 104 bytes against
`drain`'s 40. The `create` witness held under default flags, `--jitless`,
`--no-opt --no-maglev`, `--always-sparkplug` and `--max-lazy` with the
pre-change `start`. This rests on V8's frame sizes, not on a guarantee.

**Ablations.** `busy-in-fail`, `queued-before-grow`, `queued-in-deliver` and
`hold-in-drain-now` restore one store order each. Each fails its named
witness in both builds (`mutants.mjs --validation`). `cut-on-failure`,
`idle-after-failure` and `no-cursor-restore` were re-anchored on the moved
stores; all 62 anchors resolve. Node 25.2.0 passed 217 development tests and
210 production tests with seven diagnostics skipped, and the 64-case D7
oracle. The release check passed; the production bundle stays 2,749 gzip bytes.

**Engines.** [Benchmark run 44572981025](https://github.com/volynetstyle/reflex-quant/actions/runs/44572981025)
ran the ablations on Node 22.23.4 (V8 12.4.254.21-node.57). There
`hold-in-drain-now` survived every witness, and so did `13b7c93`: the hold
window never opened on that engine. The other three windows wedge
`13b7c93` and are repaired on both engines. On Node 25.2.0 the `enqueue`
witness wedged `13b7c93` in 12 of 12 runs and this candidate in 0 of 12.

| Mechanism | Node 22.23.4 | Node 25.2.0 |
|---|---|---|
| `busy-in-fail` | killed | killed |
| `queued-in-deliver` | killed | killed |
| `queued-before-grow` | killed | killed |
| `hold-in-drain-now` | window absent | killed |

The ablation job now runs on both engines. A mechanism must be killed on
at least one supported engine that exposes its window; its ablation may
survive where the window is absent (ARCHITECTURE.md, admission rule). The
runner reports such a survivor as UNEXPOSED and fails only where the
mechanism declares its window exposed.

**Cheaper placements falsified (Node 25.2.0, `enqueue`).** `drain` storing
`hold = 1` itself, with `drainNow` storing nothing, still wedged.
`hold = 0` moved before `shrink` still wedged. `try`/`finally` around the
loop inside `drain` wedged 5 of 12 runs. With counters in that variant,
`drain` had stored `hold = 1` and its own `finally` never ran, while the
`RangeError` pointed at the loop header inside the `try`. The observation
disappeared with `--no-use-osr`, with `--no-maglev` and with `--no-opt`.
A standalone loop with the same shape outside Quant ran its `finally` in all
21,140 attempts on both engines. This is recorded as an engine observation
for V8 14.1, not as V8 semantics: an overflow while `drain` runs optimized
code entered by OSR can leave that frame without its `finally` observably
running. A `finally` in the caller's frame, which existed before the loop
was entered, recovered in every tested run. The repair stays there.

**Cost.** The same run paired the candidate with `13b7c93` over nine rounds:
geometric mean 1.003 over 101 timed rows. The only rows whose whole pair
range lies above 1 are `batch.writes-32` 1.036 [1.024, 1.042] and
`batch.coalesce-64` 1.027 [1.009, 1.050], the path that ends in
`drainNow`. `push.effects-1000` was 1.005 and `effect.rerun-1` 0.992.
If that cost shows up in real batched workloads, F6 is to be reconsidered
as a whole, not repaired with a narrower trick.

**Not covered.** The engine may also throw at loop stack checks, so code
without calls narrows the windows but does not make them atomic. `write` and
`mark` still publish STALE before marking below it. An overflow there leaves
a STALE node whose subscribers were never marked, and every later push stops
at it. F6 leaves that cone undefined. Certificate-last propagation (STALE
stored after the walk below the node) is the next study.

### Producer version rollover (RQ5)

The baseline `13b7c93` loses the watcher rerun and returns stale
computed data when the producer and an outstanding observation compare
equal across rollover. The witness advances only the producer clock
and uses real writes and computed commits to cross zero. The report
records the version argument and the O(out-degree) wrap cost.

An earlier candidate (`aa7209b`) repeated the zero test and the expiry
call at both commit sites, through a separate `expireObservations`, and
grew the production bundle from 2,749 to 2,822 gzip bytes. Both commits
now go through one `bump(n)`, which tests the next version for zero and
calls `expire` before publishing it. The mechanism is the same: one test
per changed commit and one subscriber scan per 2^30 changes. The bundle
is 2,800 gzip bytes. A first shape with the scan inside `bump` (2,782
bytes, `6b29014`) cost `write.no-subscribers` 1.140 [1.128, 1.152] in
[run 44581151614](https://github.com/volynetstyle/reflex-quant/actions/runs/44581151614):
the loop kept `bump` from being inlined into `write`. The scan stays out
of line.

The ablation `no-version-expiry` removes the call from `bump` and fails
both witnesses, the signal (P5) and the computed (P1) one, in each mode.
Node 25.2.0 passed 215 development tests and 208 production tests with
seven diagnostics skipped. Local timings of `aa7209b` showed
`write.no-subscribers` +3.6% (Node 25) and +10.2% (Node 24); CI run
44562854881 showed 1.000 for it against an older `main`. The paired CI
run against current `main` decides.

## RQ6 closed: contract reset (2026-11-19)

**Result.** Not wedging the runtime after native stack exhaustion is not a
portable property of this representation. The local store-order lemmas
survive as conventions. The global recovery guarantee does not.

- **Witness against F6 on `main`.** CI run 44597299506 on `7c11e9d`,
  macOS with Node 24, production build: `WEDGED create (production)
  {"overflows":456,"violations":2,"first":["hold 1","new watcher saw []"]}`.
  `start` sets `hold = 1`, and the native stack refused the `drain` call
  after `exec`. The RQ6 entry had left `start` without a commit point
  because the `exec` frame (104 B) is larger than the `drain` frame
  (40 B). That is an observation about one V8 build, and this
  configuration contradicts it. The `drainNow` window it did close was
  itself exposed only by OSR tiering on Node 25.
- **Why not close `start` as well.** `wake(w); drainNow()` would close this
  window for one queue-slot store per effect creation. F6 would still be a
  list of windows found on the engines tried, because any call between a
  store and its undo can be refused. Every closure so far has cost the
  normal path: `drainNow`'s `try/finally` measured batch.writes-32 +3.6%
  and batch.coalesce-64 +2.7% (CI #41).
- **Contract.** F6 is removed, not weakened. The failure preamble now ends
  the contract where synchronous callback nesting exhausts the native
  stack: a host resource failure, after which caught-and-continued state
  is outside the contract. The boundary is a condition on the program; an
  exception a callback throws, including a user-thrown `RangeError`, stays
  under F1–F5. S7 is unchanged: Quant's own walks stay stack-safe.
- **Kept, reclassified as conventions** (ARCHITECTURE, "Truthful transient
  state"): BUSY off and the owed run stored before `fail`; grow, slot, then
  QUEUED on enqueue; slot cleared, then QUEUED cleared, then deliver. They
  cost nothing and keep the flags true at every point of normal execution.
  Mutants `busy-in-fail`, `queued-before-grow` and `queued-in-deliver` stay
  as ablations. Without the stack witnesses no normative test kills them,
  which is consistent with their class.
- **Removed.** `drainNow`'s `try/finally` (back to `hold = 1; drain()`),
  the `hold-in-drain-now` mutant, `test/stack-commit-points.test.ts`, the
  stack witnesses and the UNEXPOSED verdict in `mutants.mjs --validation`,
  and the engine-window clause of the admission rule.
- **Kept as a probe.** `research/stack-commit-points.mjs` maps how the
  runtime degrades at the stack limit across engines. A wedge it observes
  is a finding, not a contract failure.
- **certificate-last rejected.** `research/certificate-last` (`11b5017`)
  published STALE postorder so that an interrupted mark leaves no false
  certificate. It removed the poisoned cone in its witness (95–99 of 512
  trials on Node 25 before, none after), at about +30% on ordinary push in
  chain workloads (CI #48). The poisoned cone is now a documented boundary
  after a resource failure, not a bug. It shows that STALE certifies a
  completed propagation and that prefix publication is not
  interruption-consistent. Open question, with no planned work: can
  propagation be made interruption-consistent without persistent state or
  O(depth) continuation storage?
- **Unchanged.** F3, D7, D8 (UNVERIFIED), RQ1b/c, RQ3, Q1, RQ5, SETTLE,
  slot/UNREAD/SKIPPED.

## Kernel code shape and edge layout (2026-11-20)

Four semantic-neutral optimizations, one commit each on
`research/kernel-layout`, classified as **optimization**: no field, flag,
phase or rule is added, and every contract test, the validation oracle and
every mutant keep their verdicts. Their mechanisms differ, so they are
recorded apart: merging any two back together would bring back the cost
of the other.

### Method and its boundary

Machine code read with `--print-opt-code` on Node 22.23.4 (V8 12.4) and
Node 25.2.0 (V8 14.1); hot code located with `--prof` / `--cpu-prof`.
Local timings are paired, fresh processes, pinned to one P-core
(i5-1235U); they choose among variants, CI decides. CI runs of each stage
against `main` 4c3851f: L 44628722802, L+E 44628728815, L+E+R3
44628733813, L+E+R3+W2 44732369336.

`effect.frontier-256-cutoff` is not a decision metric on CI: within one
run every runtime is bimodal there (Reflex 688 ns..1.31 µs, alien 568 ns..
1.26 µs, run 44628722802), and paired medians of the same build moved
0.86..1.34 between runs.

### Heap perturbation: why CI saw what the clean probe did not

On Node 22 the 256-source frontier cost `main` 675 ns in a standalone
harness and 1100 ns in `bench/worker.mjs`. The hot code (`deliver` with
`check` inlined) was byte-identical in both, apart from embedded
addresses. Importing `bench/suites.mjs` before building the graph moved
the standalone harness to 1100 ns as well (3 processes each, pinned);
Reflex moved 680 → 710 and alien did not move. A store-free scan loop
(the rejected `scan` variant) was as slow, so the loop's own stack traffic
was not the cause. The cause is data layout: without pointer compression
an Edge is 88 B and a Node 96 B, one check over 256 sources touches about
48 KB, the size of this core's L1D, and heap history decided how many of
those lines missed. Recorded so that a later "local probe disagrees with
CI" starts from layout, not from the code.

### L: hot traversal fields colocated in Edge (34511c7)

- **Mechanism.** The `attach` literal's order is the object layout. The
  dependency walks read `from`, `ver`, `nextDep` (formerly +0x18, +0x28,
  +0x40, 48 bytes apart, often two lines); they now lead the object,
  followed by the subscriber walk's `to`, `nextSub`.
- **Evidence.** Under the heap perturbation above: 1100 → 735 ns on
  Node 22 (Reflex 700) and 1175 → 545 ns on Node 25. CI L/main geomean
  0.999 over 46 rows; the effect does not show on the CI server CPUs.
  Kept for its causal witness at no measured cost.

### E: settled sources get their own back edge (fc309dc)

- **Mechanism.** In `verify` and both `check` phases the fast path
  ("source settled, version unchanged") shared the comparison block that
  follows a `pull` / `exec`. Live across that call, the walk's edge was
  kept in a stack slot and reloaded on every source:
  `[rbp-0x48] = e … rcx = [rbp-0x48]; rcx = [rcx+0x3f]` (V8 14) and
  `[rbp-0x30] = rbx … rax = [rbp-0x30]; rbx = [rax+0x3f]` (V8 12.4, in
  `deliver`). Store-forwarding then sat on the e → e.nextDep chain. With
  its own `continue`, the fast path keeps the edge in a register on both
  engines. Order of pulls and the read of `nextDep` after a pull (W3) are
  unchanged.
- **Principle.** A traversal's fast path must not share a continuation
  with a path that contains a call, if a loop-carried pointer is needed
  after that call. `write` / `mark` were audited for the same shape on
  V8 14: their edges stay in registers; after `grow()` inside an inlined
  `wake` only the woken watcher and its flags are reloaded (not
  loop-carried).
- **Evidence.** Local Node 25 E/main: validate-wide-256 0.71, frontier
  cutoff 0.84, chains 1.00..1.01. CI (L+E)/L: frontier-dirty 0.969,
  stable.wide-256 0.968, fresh-after-reorder-64 0.971; push.chain-cutoff
  1.044, fan-out.computeds 1.030; geomean about 0.997.

### R3: each read outcome returns its own value (08114f7)

- **Mechanism.** `read` held the value from the pull to the end of
  tracking, so it stayed live (in a stack slot) across `miss` / `attach`,
  and the hit path joined the post-pull block. Each outcome now returns,
  loading `n.value` at the return; tracking runs no user code, so the
  value cannot change in between. A repeat keeps its first observation
  (P5).
- **Principle.** Shorten live ranges: load a value where it is returned,
  not where it is first known.
- **Evidence.** CI (L+E+R3)/(L+E): value-sort.256x32 0.745, read.signal
  0.835, frontier-dirty 0.867, signal-create 0.883, static.read-clean
  0.894, read.computed-clean 0.904; geomean about 0.973. Highest:
  track.swap-1 1.057.

### W2: Object.is spelled out at the write site (6452235)

- **Mechanism.** `Object.is` on untyped values compiles to a SameValue
  builtin call (in `write`, in `exec`'s commit and wherever `exec` is
  inlined). `write` now spells the same relation with `===`, handling
  +0/-0 and NaN explicitly; the site keeps its own feedback and stays
  inline. The commit keeps `Object.is`.
- **Evidence.** Local pinned, W2/previous, Node 22 / 25: write.same-value
  0.81 / 0.90, batch.coalesce-64 0.91 / 0.89, batch.writes-32 0.93 / 0.90,
  track.stable-1 0.93 / 0.94. CI, full stack against main (run
  44732369336): batch.coalesce-64 0.845, batch.writes-32 0.859,
  write.no-subscribers 0.877, write.same-value 0.891, all with narrow
  ranges. The P1 test gains -0 → -0 and -0 → +0; it kills a variant that
  ignores the sign of zero.
- **EPYC 7763 observation.** fan-out.effects-1000 1.113 [1.084, 1.135]
  on a Zen 3 runner (run 44732369336); 1.002 for L+E on the same CPU
  model. Two reruns of the same commit landed on other CPUs: 1.008 on an
  EPYC 9V74 (44736090317) and 1.008 [1.005, 1.016] on a Xeon 6975P
  (44736095501); locally Node 22 1.005, Node 25 0.989. Not reproduced
  off that CPU model, which CI cannot select. A first explanation (W2
  makes V8 12.4 inline the host's `grow` into `set`) was wrong: that
  inlining varies run to run in both builds. What both builds share on
  V8 12.4 is E's pattern in `write`'s subscriber loop: the edge is
  reloaded from a stack slot before `e.nextSub`, because `mark` and the
  inlined `wake` contain calls. Zen 3 renames only rsp-relative stack
  accesses and V8 addresses slots from rbp, so that reload costs more
  there; this is a hypothesis for the CPU dependence, not a measured
  cause. Giving `wake`'s full-ring path its own exit did not remove the
  reload and was not kept.

### Rejected

- **`scan` pre-pass** (a call-free helper before the slow path): chains
  +7..13% (a pending source is tested twice; the unrolled scan's exits
  make V8 reload `e.from` and `flags`).
- **R1 / R1b** (`read`'s fast path split into its own function):
  diamond.8x8 +8%, long-reorder +13%: a stale computed's read pays an
  extra call.
- **W1** (one shared `===` helper for write and commit): write.same-value
  2.34x; the helper's feedback mixed Smis with `undefined`.
- **W3** (W2 plus a spelled-out commit): stable.wide-8 +7 / +16%,
  pull.diamond-1000 +8% on Node 25.
- **D2** (repeat tested before the next edge): duplicates 0.79..0.85, but
  every ordinary hit +4..9%.

### Full stack against main

CI run 44732369336 (Node 22, 9 rounds, 46 rows): geomean 0.952. Lowest:
read.signal 0.822, batch.coalesce-64 0.845, pull.validate-wide-256 0.853,
batch.writes-32 0.859, value-sort.256x32 0.872, write.no-subscribers
0.877, signal-create 0.885. Highest: fan-out.effects-1000 1.113 (above),
fan-out.computeds-1000 1.030 [0.80, 1.24], pull.diamond-1000 1.028.
Reruns of the same commit: geomean 0.948 (44736090317) and 0.951
(44736095501), no row above 1.04 in either.
225 dev / 218 production tests, 64 oracle cases, 65 mutant anchors;
2,908 B gzip (main 2,856; 2,871 before W2).

## Q4: a self-disposing computed commits its run's value (2026-11-20)

**Source.** The external audit's 2026-11-20 addendum (PeshoVurtoleta,
`research/audit-2026-11-19` at `5d29274`, item Q4, script
`ext-self-dispose-commit.mjs`). A computed that calls `dispose` on itself
in a run that returns: `exec` took `if (n.fn === null) return detach(n);`
before the value/version commit, so the run's value was dropped. The
demand that ran it answered the pre-run value (the initial value on a first
run), and that value stayed readable. Disposing the same computed from
outside after its run keeps that run's value. Re-run on `main` `e05a4ce`
(Node 25.2.0): the script exits 1 on both PROD and DEV with all controls
passing.

**Contract decision.** The contract did not decide Q4: W3 said only
"terminal and safe inside the node's own pass", and F1 covers only a run
that throws. The old outcome came from where the early return sat, not
from any rule. Success of the run and lifetime of the node are separate
axes:

| disposed during the run | callback | result |
|---|---|---|
| no | returns | normal commit |
| no | throws | F1: nothing committed, executes on next demand |
| yes | returns | value commit under P1/P2, no relations, terminal |
| yes | throws | nothing committed, terminal |

W3 was then worded clause by clause:

- "terminal: a disposed node never executes again, and a disposed
  computed's last committed value stays readable": "terminal" was
  undefined, and "stays readable" was promised only by the README, which
  has no authority. Pinned by the disposal tests already on `main`.
- "own execution" replaces "own pass": P5 and F1 say "execution".
- "by its own callback or by any callback that execution calls":
  `exec` tests `fn === null` after the callback, whoever disposed the node.
  A first draft said "disposes itself", which is narrower than the
  mechanism. New witness: a computed read inside `c`'s run disposes `c`.
- "If it returns": the first draft said "successful execution", a term the
  contract does not define.
- "committed as any returned value is (P1, P2)": `Object.is` decides the
  change, and an unchanged value cuts off (witness: outer computed not
  re-run).
- "the demand that started the execution reads that value": the
  observable consequence. The first draft said "before detaching", which
  is an internal order no program can observe.
- "no relation from that execution remains": the same term as "ghost
  relations" one sentence earlier, not "observations ... subscribed".
- "If it throws, it commits nothing (F1), and the computed still never
  executes again": the first draft said "F1 applies". F1 also says the
  computed "executes on its next demand", which contradicts terminal.
  Only the commit half of F1 applies.
- "A watcher disposed during its own execution never runs the cleanup that
  execution returns": already pinned ("dispose inside the callback: no
  relations, returned cleanup dropped") but not in the contract.

**Classification.** Semantic mechanism (W3) for the computed commit;
resource correctness for the watcher guard below.

**Repair.** `exec`'s disposal exit calls `disposed(n, value)` instead of
`detach(n)`: it detaches, then commits the value and version. The
relation commit (`cutDeps`, `gen`, `settleDeps`) stays on the live path
only: a terminal node's relations are detached, not committed. Apart from
that call target, `exec` is the same as on `main`.

A first shape (`373b698`, `research/q4-self-dispose`) did the same inside
`exec`: the disposal branch detached and fell through to the shared value
commit, with the relation commit in an `else`. CI Benchmark #62 (run
44753588453, Node 22.23.4, Xeon 6973P, 9 rounds): geomean 0.998 over 46
rows, but track.stable-64 1.061 [1.051, 1.064], 352 ns against 332 ns,
with every pair above 1.05. Locally (Node 22.23.4, same bundles) the row
was 1.004 [0.955, 1.048], so the cost depends on the CPU, like the write
loop in the previous entry. The out-of-line exit keeps the live path's
code identical to `main`.

Moving the whole commit above the early return was rejected: watchers go
through `exec` too, and their run's value is the returned cleanup. A
watcher disposed in its own run would keep that cleanup in `value`. It
would never run and would keep alive whatever it closes over (the pinned
"returned cleanup dropped" test only checks that the cleanup is never
called). The disposal path therefore returns for a watcher before the
commit.

**Witnesses** (`test/semantics.test.ts`, "W3 self-disposal in a computed's
own execution"): a first run that disposes itself; a re-run reached
through an outer computed's validation, whose demand must observe the new
value (`outer` = 11, not 1); a watcher reading the computed; cutoff (P2)
when the disposing run returns an unchanged value; the throw case, first
run and re-run (old value kept, detached, terminal); a self-disposing
watcher keeps no cleanup; a computed disposed by a computed it reads during
its run (same result). On the unchanged runtime the success-path tests
fail and the cutoff and throw tests pass.

**Ablations.** `self-dispose-drops-value` (the old early return): killed
by exactly the three success-path tests. `self-dispose-keeps-cleanup` (no
watcher return): killed by the watcher test. `eager-dispose` stays
killed.

**Numbers.** 232 dev / 225 production tests (+7), 67 mutant anchors.
Kernel bundle (esbuild, minified ESM, production defines) 8,039 → 8,118 B,
gzip 2,852 → 2,873 B (the inline shape: 8,058 B, 2,863 B). The audit's
script prints `not reproduced` and exits 0 on PROD and DEV.

CI Benchmark #63 (run 44757352869, out-of-line shape, Node 22.23.4, 9
rounds): geomean 1.000 over 46 rows; track.stable-64 1.000 [0.992, 1.005]
(inline shape: 1.061). Highest row effect.through-computed 1.049 [0.904,
1.099], within its pair range. Validation ablations killed in DEV and PROD
on Node 22 and 25. The out-of-line shape is merged.

**Rest of the addendum.** The relayed lost-update report (in-pass write on
a computed's first run, chain into an effect) is RQ1 shape b, already
closed on `main` by the `attach` handoff: `neon-inpass-write` and
`ledger-b-link-to-pending` exit 0 on PROD and DEV. The latter imports a
bare absolute path and fails on Windows (`ERR_UNSUPPORTED_ESM_URL_SCHEME`);
it was run through a `pathToFileURL` copy. `dispose(h)` inside an effect's
first run (`h` is still `undefined`, W5) and a cleanup that disposes its
own effect (W1 + W3) are not defects; not re-checked here beyond their
reasoning.

## Audit Q2 and Q3: contract boundaries (2026-11-20)

The external audit's two remaining questions (PeshoVurtoleta,
`research/audit-2026-11-19`) are decided before 1.3.0. Neither changes the
runtime. On `main` `907fc82` every other audit script either no longer
reproduces (RQ1b/c, RQ2, RQ3, RQ4, RQ5, Q1, Q4) or reproduces behaviour the
contract already places outside an obligation: RQ1a (D7) and RQ6 (native
stack exhaustion, outside the contract since F6 was removed).

### Q2: a failed `effect()` call running again in its own drain

`neon-w5-failed-effect-rerun.mjs` exits 1 on PROD and DEV: the first run
throws after writing its own source, or after a sibling writes it, and the
watcher runs a second time (`runs [0, 1]`) before `effect()` rethrows and
rolls back. Two of the three audit sessions read W5's last sentence and
F5 as allowing this; neon read "never runs again" as starting at the first
error.

**Decision: keep.** This makes the existing W5/F5 order explicit; it is
not a new choice. F5 says a failing operation still discharges its
remaining obligations, and W5 rolls back the whole call "whichever run in
the drain the call opened threw". W5 now says that the rollback happens
when that drain ends, not at the first error, so the new watcher may run
again before it, and "never runs again" counts from the rollback.

**Pin.** "a failed effect() call may run again in its own drain, then
rolls back (W5, F5)": self and sibling shapes, `runs [0, 1]`, the
successful second run's cleanup consumed by the rollback, no run after
later writes.

### Q3: a write during validation

`root = get(s) * 100 + get(a)`, where `a`'s run writes `s` after `s` was
checked: in one evaluation a reader sees `[P, x] = [0, 1]`. The lasting
consequence (frozen later subscribers, RQ1c) is fixed; the single
observation remains. One audit session cited D6; another called it a P3
glitch. The second reading is correct against P3's old wording, "no
inconsistent intermediate observation": `[0, 1]` is one, literally. So D6
alone does not decide the case; P3 and D6 conflicted.

**Two models.** (a) Restart until the current snapshot: a demand that sees
a write made during its own validation revalidates until no write
intervenes. That is snapshot isolation for the whole machine. Quant does
not promise it anywhere, and it needs a detection and restart on the
validation path. (b) Start snapshot plus later causal work: the pass in
progress is judged as of its start, and the write, a new causal change,
is handled by the work it makes owed.

**Decision: (b), the current behaviour.** The write comes from user code
during a validation already in progress. It is a change that did not exist
when the pass started, not a part of the wave being propagated. P3 now
covers propagation of an established change: no partially propagated graph
state, at most one execution per node per wave. A synchronous write by
user code during an execution or a validation is a new causal change: the
pass in progress stays judged as of its start (D6), and the write is
observed by the work it makes owed (P5, F4). D6 now says the same for a
validation, not only for an execution. Under this wording `[0, 1]` is a
temporal split caused by a reentrant write, not a glitch.

**Pin.** "a write during validation is a new change: the demand in
progress answers as of its start (P3, D6)": `[0, 1]` once, then
`get(p)` = 1 and `[1, 1]` on the next demand, and an effect created
afterwards sees `[1, 5]` after a later write.

234 dev / 227 production tests. No runtime change, no new ablation: both
pins fix behaviour the current mechanisms already produce.

### Audit corpus runner

`research/audit-corpus.mjs` keeps the audit as a regression corpus. Git
fetches the fork at `5d29274` by SHA; the 30 scripts go to
`.cache/audit-corpus/`, not into the repository. Each runs against PROD
and DEV bundles of `src/`. Verdicts: 19 fixed (exit 0); 5 contract
boundaries (exit 1): Q2 (W5), RQ1a x3 (D7), and `neon-verify-stale-glitch`,
whose glitch line is Q3 (P3/D6); 6 RQ6 scripts outside the contract (0 or 1
accepted). The only edit to the copies turns `import(build)` into a file
URL, so the `ledger-*` scripts also run on Windows.

On `main` (Node 25.2.0) all 30 agree. Teeth: with `--src` set to the 1.2.0
sources, all 19 fixed scripts disagree (the three RQ2 scripts in PROD
only, as the audit found), and the runner exits 1.

## Five CI losses, and the cursor's place (2026-11-20/21)

The losses of the 1.3.0 run (44764012976) against the better rival were
diagnosed on Node 22.23.4 (machine code with `--print-opt-code` on the real
bench closures, attribution variants, then CI paired with `main`). They are
three different kinds of cost, not one.

- **write.no-subscribers (1.63, alien): redundant work. Merged (W, 1016714).**
  A source without subscribers is observed by no edge, so its version is not
  observable; `write` now bumps only with a subscriber and reports whether it
  reached one, and `set` skips its host test when it did not (outside a batch
  or drain the queue is empty). CI 44814293665 / 44817297209:
  write.no-subscribers 0.711 / 0.722, write.same-value 0.501 / 0.742,
  geomean 0.990 / 0.995 over 101 rows, no row high in both runs.
- **track.duplicate-64 (1.42, Reflex): the unified read's JIT price.** The
  shared `read` carries a warm `pull` call (feedback from computed reads);
  inlined into every signal read in a user loop, it makes TurboFan spill the
  user's accumulator to a stack slot. A pull-free signal read (hypothesis
  only) gave 161 -> 126 ns. Tail-returning pull, inverted branch and a
  non-inlined pull all still spill. Under-API specializations were measured
  and rejected: node prototype split (S1) taxes the kernel with polymorphism
  up to 1.24; a `fn`-based thin dispatch (T) folds only until the first
  `dispose` in the process; a kind-carrying handle (H) costs allocation and
  an indirection (diamond 1.26, signal-create 1.17). No public signal read.
- **lifecycle.computed-create (1.26): a write barrier.** `cursor = e` stores
  a young edge into the old module context: one RecordWrite stub per new
  relation. See below.
- **long-reorder.256 (1.18): the model's price.** About a third is the
  UNREAD sweep per pass (a doubled sweep adds 295 ns); the rest is miss-path
  length. Local reshapes reach 0.95-0.97. Kept.
- **value-sort.256x32 (1.40): environment.** Both runtimes are bimodal per
  round on CI with near-equal minima; locally quant is 0.91 of Reflex.

### Where the cursor lives (research branches, not merged)

CI paired with `main` 1016714, by witness group (construction / steady /
mutation-tracking geomeans):

- `research/cursor-field-middle`, `-tail`: cursor as a Node field.
  0.92-0.93 / 0.98-0.99 / 1.00, but edit.insert-one-256 1.04-1.07 in all
  three runs and stable.wide-256 ~1.05 for the tail position.
- `research/node-pad`: one never-touched field, +8 B only: 1.001 / 1.004 /
  1.001. So the field's cost was its stores (`c.cursor = next` on every hit,
  clears on exit), not node density; compacting Node (`lastDep`, `slot`,
  `gen`) has no measured justification on this suite.
- `research/append-marker(-free)`: no field; an append stores the old,
  never-linked Edge-shaped `AT_END` (cursor = lastDep) instead of the young
  edge. Construction 0.93-0.95, steady 1.00, insert-one 0.96-0.99. But
  track.duplicate-64 1.05-1.08 in every run: first-run repeats are answered
  in `miss`, which warms its call site in `read`, and the steady loop then
  keeps a real call. Answering the tail repeat in `read` instead
  (`(next === null ? c.lastDep : last).from`) removed the call and cost
  more: duplicate-64 1.174 (an extra dependent load per repeat). The marker
  trades construction for repeat tracking; duplicate-64 is one of the five
  losses, so it is not merged. LOG 43 stands.
- Also measured: PACKED stack and ring (`new Array(n).fill` is born HOLEY
  in V8; hole checks leave mark/verify/drain) 0.998 / 0.997 / 1.002, neutral;
  marker placeholder with `value: undefined` generalized Node's `value`
  field from Smi to tagged (write.no-subscribers 1.086) - placeholders must
  keep field representations; per-site allocation sites cannot show on this
  suite (pretenuring decides once, at setup).

## Reorder learning and the indexed witness: results kept on branches (2026-11-18/19, indexed here 2026-11-29)

These studies never reached main, and this LOG did not name them. Their
reports, raw rounds and reproducible builds stay on the branches. The map of
what is settled and what is open is [OPEN.md](OPEN.md).

- **Observer** (`research/reorder-learning` 4d24fcd, CI 44387697094; Xeon
  6975P-C, EPYC 7763, Xeon 8573C, EPYC 9V74). The variant wraps `fn` after an
  expensive pass and counts three qualifying passes. The observer alone costs
  1.03–1.13, and learned reconstruction costs 1.06–1.31.
- **Selective witness** (same run). A retained vector of exact edges fills and
  clears slots. deep-shuffle@4096: 0.779 / 0.778, below the preregistered
  0.90. Private shuffle: 1.23 / 1.23. mixed@512: 1.23 / 1.14.
  deep-shuffle@1024: 1.04 / 1.16.
- **Indexed-only witness** (`research/reorder-indexed-witness`: code f9c1422,
  report caed0dd, CI 44396961622; Xeon 8573C, EPYC 9V45, EPYC 7763, EPYC
  9V74). Enrolment happens only on a slot-indexing pass. deep-shuffle@4096:
  0.905 / 0.737. The 0.85 threshold held on one runner of two. Private
  shuffle and mixed: about 1.0 with zero enrolment. All local controls are
  ≤1.05 except stable.wide-256 1.059 on EPYC 9V74, at A/A 0.998 and with zero
  training on that path. Rebuilt on 2026-11-29, the bundles hash to the CI
  bytes (Quant `3301958f`, first vector `691932f7`, indexed-only `49181df7`).
- **Exact boundary / resident slot** (`research/reorder-exact-witness`
  e3259cc) and the transaction slowdown, attributed to the miss guard
  (`research/reorder-code-shape` b02e02b): see REORDER-EXACT.md there.
  `SKIPPED` was merged (8953a19).
- **Repeat** of the indexed-only control is preregistered and running:
  `research/indexed-witness-repeat`, INDEXED-REPEAT.md, CI 46205288266.
  Production sources and the release check do not change there.
- **Repeat result** (CI 46205288266; INDEXED-REPEAT.md and raw rounds at
  `research/indexed-witness-repeat` 9b91186). The bundles were byte-identical
  to 44396961622. Four of the six preregistered conditions failed:
  - deep-shuffle@4096 came in at 0.811 (A/A 1.051, not counted), 0.926, 0.948
    and 0.843, so the gain is 5–26% depending on the runner.
  - Phase switching cost 1.085–1.146.
  - Admitted churn cost 1.071–1.313.
  - stable.wide-256 reproduced at 1.052–1.066 on EPYC 7763 with A/A ≤1.000,
    on a path with no training, and 1.005 on Intel.

  Private shuffle and mixed held at about 1.0 with zero enrolment. An
  admitted consumer retains 9–12.5 B per frontier edge, and none of it
  outlives disposal. The indexed-only witness is closed as a production
  candidate.

## Validation walk: physical evidence for H2 and H5 (2026-11-29)

`research/physical-validate` f334dae; PHYSICAL-VALIDATE.md; CI 46206822354
(Xeon 6975P-C ×2, EPYC 9V45, EPYC 9V74; A/A 0.991–1.035). Physical probes
only, with no kernel change. A consumer of n settled signals and a cut-off
gate is validated by the kernel `verify` and by replicas of its walk.

- The kernel's cost per edge equals the chain replica's (0.90–1.13). In ns
  per edge on the random layout (chain relinked, edges in place, as reordering
  leaves them):

| n | `verify` | dense Edge array | sources + `Int32Array` versions |
| ---: | --- | --- | --- |
| 1024 | 3.3–6.1 | 1.3–2.3 | 1.3–1.6 |
| 4096 | 4.8–9.0 | 1.5–3.2 | 0.9–1.8 |
| 16384 | 12.7–23.4 | 2.7–6.1 | 1.5–2.8 |

- The ordered layout narrows the dense array's gain to 0.72–0.83 at
  1024–4096, and it vanishes or reverses on small frontiers on EPYC 9V45.
- Not measured: keeping a dense order up to date as the chain changes. That
  is the cost which sank the tracking-side vectors (REORDER-LOCALITY §10,
  INDEXED-REPEAT). Nothing is integrated. The next probe is the k/v
  boundary, in OPEN.md.


## Split read: `readSignal` beside the universal `read` (2026-11-28/29)

- **Change.** Kernel `read` is cut into `read`, which pulls a stale computed
  and returns untracked reads at once, and `track`, which holds the tracking
  body. The public API keeps one universal entry and adds two narrowed ones:
  - `read` is kernel `read`, for signals and computeds. `get` is the same
    function (its 1.x name), so 1.x code keeps working.
  - `readSignal` is kernel `track` and takes signals only. Development builds
    throw on a computed. Production builds would return the computed's last
    value without bringing it up to date, which is why it is not the default.
  - `compute` is `read`, narrowed to computeds by type.
- **Why.** In a caller that inlines one entry for both kinds, the computed
  path's call to `pull` warmed in every signal read. On V8 12.4 that kept the
  caller's loop values in stack slots (`track.duplicate-64` 1.42 against the
  best runtime). Given a signal, `track` has no path into user code.
- **CI** (paired with main on one runner, 9 rounds, Node 22.23.4, 101 rows;
  the CPU is that of the job holding the row):

| Run | Commit | Form | Geomean | duplicate-64 | stable-64 | wide-8 / wide-256 | static.read-clean | read.computed-clean | validate-wide@16 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 44932199705 | c0d8d22 | read(signal) / compute(computed), `get` removed | 0.973 | 0.815 | 0.911 (6975P-C) | 0.764 / 0.865 | **1.216** (9V74) | **1.116** (6975P-C) | 0.958 (9V74) |
| 46189428810 | 1874a1f | + kernel `read` returns an untracked read before `track` | 0.974 | 0.888 | 0.876 (7763) | 0.901 / 0.910 | 0.999 (7763) | 1.000 (7763) | **1.056** (7763) |
| 46191716239 | 7659f68 | + development check | — | — | — | — | — | — | — |
| 46192828295 | 801840d | same production code as 1874a1f | 0.970 | 0.820 | 0.901 (6975P-C) | 0.875 / 0.895 | 0.999 (9V45) | 1.000 (9V74) | 0.958 (9V74) |
| 46204546471 | df1bf61 | universal `read` + `readSignal` + `compute`; bench reads signals with `readSignal` | 0.979 | 0.888 | 0.878 (7763) | 0.833 / 0.935 | 1.000 (9V74) | 0.991 (9V45) | **1.061** (7763) |

  - 46191716239 failed before timing: the cost probe's `get-function` anchor
    still named the old text of `read`.
  - The first run's two regressions came from `compute` reaching `track`
    before its `active === null` test. 1874a1f returns there, and both rows
    have been at 1.00 since.
  - Against the best other runtime, `track.duplicate-64` went from 1.42 to
    0.98–1.15.
- **validate-wide@16 depends on the CPU.** EPYC 7763 gave 1.056 and 1.061.
  EPYC 9V74 gave 0.958 twice, before and after 1874a1f. In absolute terms
  this is about 3 ns per step (64 against 61). The earlier reading of 1.056
  as runner noise was wrong: the row reproduces on one CPU type and reverses
  on another. The cause is not identified.
- **Not done here:** the 2.0.0 version, the site, and a release.

### Conflict: the compatible `read` costs 1.x code on this kernel

CI 46204549278 (`research/split-read-universal` fd779c0) uses the same
sources as df1bf61. Its bench adapter reads signals and computeds through the
universal `read`, the way 1.x code calls `get`. It is paired with main's
`get`:

| Geomean | duplicate-64 | stable-64 | wide-8 / wide-256 | static.read-clean | validate-wide@16 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1.013 | 1.076 (9V74) | **1.053 [1.046, 1.057]** (9V74) | 1.025 / 1.044 (6975P-C) | 0.998 (6975P-C) | 1.000 (6975P-C) |

- Compatibility keeps the gain where code adopts `readSignal`. Code that keeps
  calling `read` or `get` on signals pays 3–8% on signal-heavy loops,
  compared with the 1.x kernel. This is one run, on two CPU types.
- Probable cause, not isolated: on main the tracking body sits inline in the
  one kernel `read`. Here it is a call from `read` to `track`, and `track`
  tests `active` again.
- An untested resolution: keep main's single-function kernel `read` as the
  universal entry, and keep `track` as a second copy of the tracking body for
  `readSignal`. Two copies of one body cost bundle bytes and a maintenance
  obligation. This study did not reopen the split itself, so the option is
  recorded rather than tried.

### Resolution: a single-function `read` beside a copy for `readSignal` (merged)

- **Result.** A universal read does not have to cost more. The cost came from
  mixing two paths in one hot implementation body: the computed pull path
  and signal tracking. Kernel `read` keeps main's single-function form, byte
  for byte, as the universal entry (`read`, `get`, `compute`). `track` is a
  separate copy of the tracking body for signals only (`readSignal`). With
  this layout the JIT penalty disappears and the 1.x API loses nothing.
- **CI**, paired, Node 22.23.4. Pooled figures are the median of 18 paired
  rounds with a 95% order-statistic interval.
  - Universal `read`/`get` against main (46267361580 + 46269990918): geomean
    0.999 / 1.000.
    - track.stable-64: 1.000 [0.999, 1.000].
    - duplicate-64: 1.000.
    - stable.wide-8 / 256: 0.999 / 0.996.
    - static.read-clean 1.000, read.computed-clean 0.999.
    - signal-create 1.001, computed-create 1.004.
    - No row has a pooled lower bound above 1.02.
  - `readSignal` against main (46267357583): geomean 0.966.
    - track.stable-64 0.881, duplicate-64 0.878.
    - stable.wide-8 0.762, stable.wide-256 0.877.
  - Against the split kernel's `readSignal` (46267365046, paired on one
    runner): 0.996, so the gain is the same.
- **Scar.** diamond@1024 pools to 1.022 [1.013, 1.037], both times on EPYC
  9V74. Without the `readSignal` export, so with `track` tree-shaken
  (46272051850, `research/split-read-mono-noexport`), it was 1.001, but on
  EPYC 7763. CPU and bundle layout are therefore confounded. The read path
  itself is unchanged.
- branch-switch@256 pools to 1.014–1.019 in every variant, including the one
  without `track`. That is ≤2% and common to the surface changes, not the copy.
- **Maintenance.** The differential suite reads producers through `track` and
  computeds through `read`. A mutant in only one copy is killed by 4 and 3
  tests respectively. Mutant anchors in both copies carry an explicit count.
  64 mutants are killed, and the 3 convention mutants survive, as on main.
- **Bundle.** Production gzip is 2975 B, against 2936 on main (+39 B).
- R0 is closed.

## Benchmark verification and comparison protocol (2026-12-01)

- **Classification.** Benchmark methodology and harness optimization; CI repair.
  No core mechanism, invariant, bound or mechanism-basis claim changes.
- **Witnesses.** CI 46662051920 failed in the release check with
  `TypeError: api.compute is not a function`; Pages 46662052064 failed with
  `TypeError: order.get is not a function`. Both consumers still expected
  per-handle wrappers after the neutral benchmark API switched to native
  operations. Both failures reproduced locally. Release scenarios now consume
  the native API directly, and the reorder validator uses `readSignal`, `set`
  and `compute` on both instrumented runtimes.
- **Verification.** The old 64-step integer fold missed fractions, signed zero,
  later differences and skipped callbacks with constant outputs. The new
  preflight hashes complete numeric results and per-step callback counts over
  at least 512 steps, with two cycles for wide source-index workloads. A
  mismatch stops the runner before timing. This is evidence for these finite
  workloads, not equivalence between runtime contracts.
- **Measurement.** `isolated-blocks-v2` groups a scenario's fresh processes
  together, balances runtime positions, records the seed/order and retains all
  process and batch samples. Reports use median within-round ratios, with a
  whole-round bootstrap interval. Historical ratio-of-medians fields remain
  identifiable for old readers. Bundles and harness files carry verified hashes.
  Scaling fits cannot combine a family's sizes from different files/runners.
  Cost probes retain raw measurements; GC share uses total sampled elapsed time.
- **Optimization.** Warm-up checks the clock per 64 steps, outside timing.
  Leaf write inputs stay bounded so calibration throughput does not select a
  different numeric representation. Compatibility CI reuses the already-built
  release and benchmark bundles for site checks. Timing jobs require passing
  release, development, production and benchmark-protocol checks first.
  The scaling matrix now includes `replace-all` and `replace-all-shared`,
  previously omitted despite belonging to the suite. A coverage guard checks
  that CI selects every public workload exactly once.
- **Evidence.** Local Node 25.2.0: development 238 passed; production 228 passed
  and 10 development-only diagnostics skipped. The 111 public suite scenarios
  and 406 cost cells passed verification on all selected builds. Protocol tests
  cover checksum blind spots, skipped work, abort-before-timing, raw output,
  bundle mutation, pairing and invalid scaling merges. The site models matched
  4,800 reorder passes and 272,115 tracked reads; the release check passed.
- **Publication boundary.** The site's old 1.2.0 point estimates remain a dated
  snapshot without uncertainty intervals. They were not replaced by local
  timings or presented as measurements of the current release. Workload scope,
  adapter/build differences, statistical limits and reproduction are documented
  in `bench/README.md`. No runtime speedup is claimed by this harness change.

## Work stack and validation scheduling: WS1–WS4, V1–V3 (2026-12-02)

A review of the work stack as transient storage shared by `mark`, `verify`
and `claim`/`unindex`, plus one scheduling probe of the validation walk. No
change is merged. Every timing here is local: i5-1235U, Node 25.2.0
(V8 14.1), Windows. They are diagnostics, not CI evidence.

### V1: early `nextDep` load and 2× unroll (closed, negative)

Branch `research/v1-early-next` b0155b7 (from `research/physical-validate` f334dae;
V1-EARLY-NEXT.md there) adds two walks to `bench/cost/physical.mjs`. `early`
loads `e.nextDep` before checking the source. `unroll2` checks two edges per
iteration and loads both `nextDep` values up front. Checksums match the chain
walk on every fixture. Five rounds; A/A 0.973 and 0.975. Ratios to `chain`:

| layout@n | chain ns/edge | early | unroll2 | vector |
| --- | ---: | ---: | ---: | ---: |
| ordered@1024 | 1.90 | 0.935 | 0.919 | 0.849 |
| ordered@4096 | 2.53 | 0.914 | 0.885 | 0.579 |
| random@1024 | 4.16 | 0.952 | 0.979 | 0.406 |
| random@4096 | 5.65 | 0.966 | 0.752 | 0.283 |
| random@16384 | 14.70 | 0.977 | 0.972 | 0.332 |

unroll2 at random@4096 is bimodal: its rounds take 2.7 or 5.6 ns/edge, and
`chain` shows the same two modes. That is H6, not the transformation.

- **Result.** Scheduling transformations that keep the linked representation
  leave the measured gap in place. The chain of `nextDep` loads is the
  critical path. Out-of-order execution already overlaps the source check
  through branch prediction, so loading `nextDep` earlier does not shorten
  the chain, and unrolling does not break it. Dense addressing is still the
  only tested mechanism that removes the dependency chain. This strengthens
  the H2 reading: the gap comes from representation, not from missing
  memory-level parallelism.

### WS1: a claim journal for index transactions (conditional, suspended)

Branch `research/ws1-claim-journal` 2ad890d (WS1-CLAIM-JOURNAL.md there).

- **Change.** If the source's slot is free, `claim` pushes the claiming edge;
  otherwise it pushes the displaced cell, as before. `unindex` pops back to
  `base` and sets `cell.from.slot = cell.to === n ? null : cell`, so the walk
  over `n`'s `nextDep` list is gone.
- **Equivalence.** The edge's owner tells which action it needs. A displaced
  cell with `to === n` would be a second edge for the pair (excluded by T2)
  or a nested pass of `n` (excluded by C1). After `index`, every miss goes
  through `slot`, which does `attach` and then `claim`, so the edges in the
  list at exit are exactly the claimed ones. No edge leaves the list before
  `unindex`: pruning and failure cleanup run after it, and disposal of a
  running node is deferred.
- **Correctness.** All semantic, differential, torture, failure and disposal
  tests pass in development and production. Two representation tests fail,
  both on purpose: `work-stack.test.ts` "one stack slot per displaced edge"
  (900 slots against 600) and `trim.test.ts` on the hysteresis boundary. The
  bound grows from B + P to B + d entries, where d is the indexed pass's
  claims.
- **Timing.** The only public scenario that indexes is
  `shared-chaotic.64x32`: about 31 indexed passes per step and about 67
  claims per pass (`bench/structure.mjs`). On it the journal measures
  **1.096 [1.002, 1.128]** against main. Controls: stable.wide-256 0.952
  [0.918, 1.103], insert-one-256 1.016, track.stable-1 1.029,
  track.duplicate-64 1.015, all with intervals that include 1.
- **Status.** Correctness is established on the current kernel, but the one
  public indexed workload regressed. Production candidacy is suspended until
  there is a wide indexed workload, and it must then be studied together with
  a capacity policy (WS7). Without one, d > TRIM makes every pass that ends
  at `top === 0` regrow the stack after `trim` cut it.

### Assessed without timing

- **WS2: a self-delimiting index frame in place of `exec`'s `base`.** This
  is a compiler question: does `base` stay live across the callback in a way
  that costs a spill or register pressure? It goes to disassembly. If the
  disassembly shows no physical cost, close it without a benchmark suite.
- **WS3: an expanded verify frame, `(edge, nextDep)` and similar (closed).**
  The lemma holds: a suspended computed does not run (C1), and its disposal
  keeps the chain (`cutDeps`, W3). But nothing is saved. `from`, `ver`,
  `nextDep` and `to` sit together in the Edge, and the ascent loads `up.ver`,
  `up.from` and `up.to` anyway. The one unavoidable dependent load,
  `up.from.ver`, stays. Snapshotting `ver` would be wrong, because `expire`
  can change it during the callback.
- **WS4: register window (closed).** Every descent still spills the previous
  pending edge, and every ascent still pops one. The saving is one push and
  one pop per walk, not per level, which does not pay for a more complex
  unwind path.
- **V2/V3: carrying a mark witness to verify (closed as optimization).**
  `mark` knows what caused the propagation, but that does not rule out an
  earlier D1 cause. Turning it into a certificate needs persistent state
  between operations. The exact certificate for a clean prefix is the
  observed-version check, which is the validation of that prefix. The
  witness is provenance, not proof.
- **Value history as an execution cutoff (out of contract).** Under P1/P5 a
  committed A→B→A is a causal change. Only a separate pure/memo semantics
  could use it.

## H7, phase 1: the cost of last-value evidence (2026-12-02/03)

`research/h7-callback-evidence` 83a82f5, H7-CALLBACK-EVIDENCE.md; CI
46896791745 on 8f7ec1f (2× EPYC 9V74, 2× EPYC 9V45, Node 22.23.4, 20 paired
rounds per cell). It follows the trace bound (A1–A3, 7492290), which counts
calls, by measuring what the evidence costs.

- **Design.** alien-signals `next` at d5e5541, held attached without an
  effect, against a force-run control (`checkDirty` removed from `pull`)
  and Quant. The getter reads all d signals and then runs payload q. Each
  case is a change at the first, middle or last position, or an A→B→A
  revert. Before timing, every cell checked equal results and the exact
  call and edge counts the mechanisms predict. A public-effect control gave
  the same calls.
- **Result.** ρ = next/force on a revert is ≈ 0.22 for a cheap wide getter
  on both CPUs. κ = force/Quant is 1.5–2.0, almost entirely in demand.
  - next/force on a change ≈ 1 + ρx, where x is the first-mismatch position.
  - Break-even of the evidence inside Alien is about 22% reverts in the worst
    position.
  - Break-even against Quant is about 58–65%.
  - At d = 1 with a cheap getter there is none: κρ = 2.2, so Alien is slower
    than Quant even if every event is a revert.
  - With an expensive getter (q = 16384) a few percent suffice up to
    d = 256, but about 49% at d = 4096, where reads with tracking compete
    with the payload.
  - The CPU moved κ (1.51 against 1.99 at d = 4096), not ρ.
- **Reading.** Two statements separate. Alien's last-value optimization pays
  for itself inside Alien at modest revert rates. Being faster than causal
  execution additionally needs κ overcome. The model is fitted on the same
  data (d ≥ 64: median error 1.3–1.4%, max 8–9%), so it is a compression of
  the matrix, not an independent validation.
- **Not measured yet.** Computed-source frontiers and detached/unobserved
  computeds.

## H7, phase 2: last-value evidence on a computed-source frontier (2026-12-02)

- **Question.** On a frontier of computeds both runtimes must validate
  before they skip the parent: Alien by last values, Quant by versions. Is
  λ = value proof / version proof ≈ 1?
- **Setup.** d signals, each with a child `c_i = s_i & 1`, under one parent
  with payload q. Cases: change at first/middle/last, cutoff (`s := 2t`), and
  revert A→B→A. Variants: alien-next, alien-force-parent (only the parent
  skips `checkDirty`), and Quant.
- **Evidence.** Branch `research/h7-callback-evidence`,
  `research/H7-COMPUTED-FRONTIER.md`; CI 46913721662 (3× EPYC 9V74,
  1× EPYC 7763, 20 paired rounds per cell). Every cell's parent calls, child
  calls and edges matched the mechanisms' predictions before timing.
- **Run cost.** The first attempt (d = 256 and q = 16384 included) was
  cancelled after hours. q = 16384 only shows payload dominance, and neither
  value enters λ. The bounded grid ran in about 10 minutes per runner.
- **Result.**
  - λ is 1.2–3.3 and does not depend on q, as the counts require: the
    median change across q is 2%.
  - λ is lowest at d = 64 (about 1.4), about 3 at d ≤ 8, and 1.8–3.0 at
    d ≥ 1024. At large d the excess is 2–7 ns per edge.
  - On revert Alien skips the child that Quant runs and is still slower.
  - Inside Alien, next/force ≈ 1 + ρ_c·x with ρ_c ≈ 0.4–0.5, about twice
    phase 1's ρ, because each edge refreshes a child. On revert the evidence
    pays for itself from q = 0 upward.
  - κ_c = force-parent/Quant on change is 1.1–2.7.
  - Alien-next is faster than Quant in none of the 276 cells.
- **Reading.** Phase 1's break-even against Quant (58–65% reverts) existed
  only because Quant's direct-signal path executes without validation. On a
  computed frontier Quant's version proof is cheaper than Alien's value
  proof, so no mix of reverts breaks even. The only lever left is the
  child's own payload, which Quant pays on a revert: by estimate, above
  about 75–160 ns per lane at d ≤ 64. That is not measured.
- **Child-cost probe** (CI 46919206809, 3× EPYC 7763 and 1× EPYC 9V74).
  - Setup: revert only, child payload qc ∈ {0, 64, 128, 256, 1024, 4096},
    d ∈ {8, 64, 1024}.
  - Alien wins a revert when the child costs more than G*(d): about
    120–220 ns at d = 8, 190–500 ns at d = 64 and 3–6.5 µs at d = 1024.
  - G* equals the same runner's excess at zero child cost. A skipped child
    returns its cost one to one, so the threshold is exactly the price of
    the value proof.
  - G* grows linearly in d, at about 3–6 ns per frontier edge, while the
    saving stays one child. The CPU moves G* by 2–2.5×.
  - With that, the computed-frontier row of H7 is closed.
- **Next.** Detached/unobserved computeds as two quantities first: retained
  bytes M_Q(d) − M_A(d), and Alien's revalidation cost C_A(d) per unrelated
  write. Then H6 → V4 → V5 → V6.

## Causal certificate: validation from the cause (2026-12-03/04)

This reopens V2/V3. Their closure was right about a mark witness taken as
provenance. It was wrong in assuming that the exact certificate must be
the validation of the prefix. An exact singleton certificate exists, and
its persistent state is one Node field. Measured alone, that field is free.

- **Statement.** Causal evidence is not merely provenance. It is a
  certificate that narrows the ordered validation interval. Independent
  earlier obligations invalidate it.
- **Mechanism, first form** (`Node.cause`; the current form is in
  "Certificate on demand" below):
  - **`mark`.** The first mark of a computed records the edge it came
    through. A mark through another edge drops it, and a repeat through the
    same edge keeps it.
  - **Busy write.** A direct write to a running computed drops it, because
    the write is an obligation of its own (P5).
  - **`unlinkSub`.** Unlinking the edge drops it, so nothing is retained.
  - **`start`.** A validation starts at the cause when the node is STALE
    and not UNVERIFIED. Otherwise it starts at `firstDep` and drops the
    cause.
  - **`past`.** When the cause resolves unchanged, the walk of its node
    ends, unless the resolution marked the node again. At the last
    dependency the walk ends anyway.
- **Why it is exact.** While the certificate holds, every other dependency
  is settled at its observed version:
  - another mark would have dropped it;
  - a write to a direct signal source marks the node DIRTY, so `pull` runs
    it without a walk;
  - a write while the node runs drops it;
  - an interrupted validation leaves UNVERIFIED, which `start` refuses.
- **Asymptotics.**
  - A cut-off cause among d settled sources turns from Θ(d) into O(1). In
    this form not when another demand had already settled the cause: the
    sources after it were still compared, Θ(d).
  - validate-wide@4096: 0.514 with the start only, 0.002 with the exit.
  - pull.validate-wide-256: 0.027.
  - frontier@4096: 0.068. Each of N subscribers skips its 15 settled
    sources.
- **Retract.** A push-side clearing of STALE below a node proved
  unchanged; it is not in the candidate.
  - **Naive version.** It froze nodes (ABA of the STALE bit across a write
    during a walk), and all 229 production tests passed anyway.
  - **Bit variant.** It needed CHECKING in production and a busy-write
    ambiguity.
  - **Pointer variant.** It needs identity and `e.ver === e.from.ver`.
  - **Cost and value.** It cost frontier-one 2.2× and chain-cutoff up to
    +45%, in builds that also carried dead code. Its remaining value is
    not established: frontier@4096 is bimodal without it (0.07 or 0.15).
    It is postponed.
  - **Contract question.** Retract also lets later marks reach watchers
    whose validation failed: 9 of 30k fuzz programs ran extra D7 retries.
    D7 retry precision is a contract decision, not an optimization, and it
    is not decided.
- **Pins** (test/evidence-lifetime.test.ts, 8). Each passes on main
  before the certificate existed. Each is killed only by its own mutant,
  in both modes:
  - `retract-foreign-cause`, `retract-same-cause-moved` and
    `confirm-as-dirty` are additive gates for any future push-side use;
  - `busy-write-keeps-cause`, `exit-ignores-mark` (run and climb paths)
    and `exit-keeps-old-cause` are ablations of the mechanism.
  - **The suite missed the busy write.** The pin with a source read before
    the cause came from the fuzzer. Without the busy write's null, a lazy
    start skips that source: 2041 of 60k programs diverge. The older P5 pin
    put the source after the cause, where any walk reaches it.
- **Fuzz.** A differential fuzz against main ran 60k programs: dynamic
  reads, cutoffs, writes inside computeds, failures, effects. The candidate
  diverges in none.
- **Measurement contamination.** The variant runs before 2026-12-04 that
  carried research knobs (CI 47176279553 through 47215074431) measured code
  shape together with the mechanism.
  - **Cause.** esbuild keeps research knobs declared as
    `const RETRACT: number = 0` (also LAZY, EXIT) as variables. The retract
    hooks and the LAZY ternaries stayed in the bundle, and `verify` grew to
    533–607 bytes of bytecode, past V8's `--max-inlined-bytecode-size`
    (460; main 383). That lost inlining caused the slowdown is a
    hypothesis: the traces are from Node 25 and the timings from Node 22.
  - **Taxes measured in those builds.** chain-cutoff 1.1–1.45,
    frontier-narrow 1.3–1.5, stable.wide-256 1.13. Clean builds were
    lower but still above main, so part of them is the mechanism's.
  - **Clean runs.** With the dead code physically removed:

    | run | geomean | frontier-narrow | chain-cutoff | validate-wide@4096 |
    | --- | --- | --- | --- | --- |
    | `research/cs-lazy-clean` (start only, CI 47217553041) | 0.925 | 1.13–1.16 | 1.05–1.13 | 0.519 |
    | `research/cs-exit-clean` (start and exit, CI 47217547003) | 0.808 | 1.04–1.07 | 0.97–1.11 | 0.002 |

  - **Field alone.** `research/cs-field-only` (CI 47215150915) carries the
    field and never writes it. Geomean 1.009, frontier-narrow 0.99–1.02.
  - **Noise.** A rerun of the same variant moved frontier-narrow by 0.1.
    diamonds@4096 is bimodal even with field-only (1.45), so it is not
    evidence.
  - **Rule.** Research knobs must be compile-time defines or removed
    before timing.
- **Code-shape guard.** `bench/inlining.test.mjs`, run by `test:bench`,
  fails when `verify` exceeds 420 bytes of bytecode or V8 refuses to
  consider it for inlining. The candidate's `verify` is 399 bytes: the
  exit lives in `past` and the start in `start`, both inlined into
  `verify`.
- **Candidate.** Branch `perf/causal-validation`.
- **Candidate runs.** CI 47224010530 is green on Node 22.23.4 and 24 on
  three operating systems, including the bytecode guard. The paired
  benchmarks against main are 47224005079 and 47227472976 for
  `perf/causal-validation`, and 47217547003 and 47227477750 for
  `research/cs-exit-clean`:

  | | candidate | exit-clean |
  | --- | --- | --- |
  | geomean | 0.829, 0.823 | 0.808, 0.826 |
  | old suite only | 0.839, 0.842 | 0.825, 0.831 |
  | validate-wide@4096 | 0.003, 0.003 | 0.002, 0.002 |
  | pull.validate-wide-256 | 0.027, 0.035 | 0.027, 0.041 |
  | frontier-changed@4096 | 0.78, 0.76 | 0.76, 0.88 |
  | frontier@4096 | 0.151, 0.074 | 0.068, 0.153 |
  | frontier-narrow | 1.14–1.17, 1.05–1.09 | 1.04–1.07, 1.16–1.18 |

  - **The two shapes are one.** The candidate (`start`/`past` helpers,
    verify 399) and exit-clean (verify 457) swap places between runs. The
    lower frontier-narrow of the first exit-clean run was a lucky run.
    frontier@4096 is bimodal at 0.07 or 0.15.
- **Price on the controls.** It appears in all four runs.
  - **Negative control.** frontier-narrow, one edge and nothing to skip:
    1.05–1.18, about +12%.
  - **Ambiguity control.** diamonds@16–256, a second cause per join:
    1.08–1.16.
  - **Single-dependency chains.** push.chain-cutoff-100 1.10–1.14,
    chain-cutoff@64 1.09–1.12.
  - **Allocation.** mount-dispose@4096 1.05–1.12, diamond.8x8 1.05.
    diamonds@4096 (1.27–1.45) is excluded: it is just as high with the
    unwritten field.
  - **Source.** The work on these paths is the store `n.cause = e` per
    first mark, the compare and drop per second mark, and the check in
    `start`, against nodes whose whole validation is one edge. The field
    itself costs no time (field-only geomean 1.009). It does cost 8 bytes
    per Node, 96 → 104 on x64 without pointer compression, and every Node
    pays it, though only a computed is ever given a cause.
- **Representation.** `firstDep.prevDep` was checked as a field-free place
  for the cause and rejected.
  - **During a run.** `mark` reaches a computed during its own run (P5).
    There `near`'s backward prefix scan would follow the borrowed pointer
    and treat an unread edge as a repeat. `cutDeps` would then cut that
    edge, a lost dependency. `fail` finds the head by `prevDep === null`,
    so it would splice the cause's list.
  - **Between runs.** A clean validation and every `exec` would also have
    to clear the pointer, which the field never needs.
  - **No other free pointer.** `slot` is in use while an indexing reader
    demands a STALE source. `lastDep.nextDep` ends every walk, and
    `firstSub.prevSub` is the subscriber tail.
  - **The real question.** Not where to hide the pointer, but the 8 bytes
    every signal and watcher carries for nothing.
- **Slot and cause in one field** (`research/cs-witness`, on top of the
  candidate). Node.slot and Node.cause are both exact edge certificates,
  with opposite orientation:
  - a slot is an indexing reader's outward edge (`from === node`);
  - a cause is the inward edge whose mark alone made the node STALE
    (`to === node`).

  The immutable ends tell them apart, so one field, `Node.witness`, holds
  either.
  - **Priority.** A slot is tracking state, a cause an optimization. A
    mark, a busy write or `start` never overwrites a slot, and `claim`
    drops a cause instead of giving it back.
  - **Overlap.** The bench corpus never makes them overlap: no cause is
    displaced, because its only indexed workload reads signals. A wide
    fuzz does: readers over 12–40 computed sources, read order driven by
    values, writes inside computeds. Per 1000 programs it indexes 5809
    times and displaces 18030 STALE causes. It diverges from main in none
    of 3000 programs, and each of the five new mutants makes it diverge.
  - **Pins.** test/witness.test.ts, one per mutant, killed in both modes.
  - **Memory and code.** Node is main's size again (102.4 against
    110.4 B/node measured on x64). verify stays 399 bytes.
  - **Bench and CI.** Bench 47234365169: geomean 0.829, old suite 0.839,
    the same as the candidate.
    - The candidate's allocation tax is gone: mount-dispose@4096 1.00
      (candidate 1.06/1.12), replace-all@1024 1.01 (1.05).
    - The negative controls are unchanged: frontier-narrow 1.11–1.15,
      diamonds@16–256 1.10–1.16, push.chain-cutoff-100 1.15.
    - CI 47234359671 is green (macOS dropped from the matrix).

### Certificate on demand (2026-12-04)

The first form sent every validation through `start` and every resolved
source through `past`, so nodes with nothing to skip paid too. The walk is
now main's ordered walk. The certificate is consulted only past a settled,
unchanged source that has more sources after it (`advance`).

- **Model.**
  - `witness` is exact edge evidence. It may stay in place after losing its
    authority.
  - `Ambiguous` says it is not the only cause: a second edge marked the
    node, or a direct write reached it while it ran (P5). The next first
    mark clears it.
  - `Unverified` says the ordered proof was interrupted (D8). That also
    drops the cause, and the next mark records none.
  - `advance` gives the next edge that can still matter. With an
    unambiguous cause that is the cause, or nothing once it is settled.
    Otherwise it is the next pending or changed source.
- **Closed gap.** A cause settled by another demand: 1025 checks became 2 at
  d = 1024 (`settled-cause`).
- **Two CI runs each against main** (PR form: 47334773755, 47341569105; this
  form: 47344369919, 47347767135):

  | | PR form | on demand |
  | --- | --- | --- |
  | geomean without settled-cause | 0.840, 0.837 | 0.825, 0.837 |
  | push.chain-cutoff-100 | 1.18, 1.17 | 1.02, 1.03 |
  | chain-cutoff@16–64 | 1.10–1.20 | 1.02–1.06 |
  | frontier-narrow | 1.09–1.18 | 0.97–1.10 |
  | diamonds@16–256 | 1.12–1.25 | 1.05–1.17 |
  | two-causes | 1.00–1.06 | 0.98–1.12 |
  | frontier-changed | 0.75–0.84 | 0.63–0.85 |
  | settled-cause@4096 | 0.99, 0.99 | 0.004, 0.003 |

  The geomean gain of the first run did not repeat.
- **Where the remaining price is.** `research/cs-mark-ablation`
  (CI 47348188336) removes the cause bookkeeping from `mark` alone. `advance`
  and `verify` are unchanged, and no certificate ever holds. frontier-narrow,
  diamonds and chain-cutoff return to 0.99–1.02. So the price is the
  bookkeeping in `mark`, not `advance` or layout.
- **Rejected.** One comparison path in `verify` for settled and executed
  sources: two-causes 1.21–1.44. Dropping the last-dependency test in the
  old `past`: no gain.
- **Pins.** The old pins no longer reached the certificate, and five mutants
  survived until a settled source was added to them. Two pins are new.
- **Principle.** ARCHITECTURE.md, "Who pays for an asymptotic mechanism".

## T1: `mark` skips the cause of a single-dependency node (2026-12-05)

The application traces (APP-TRACES.md) mark 90–100% of their computeds at
d = 1. Such a node never consults a cause: `advance` runs only past a
settled source with sources after it. T1 skips the cause bookkeeping in
`mark` for these nodes, and changes nothing else.

- **Hypothesis corrected before timing.** The tax was thought to be the
  store. Counted on all bench workloads, `mark` stores a cause 11 times per
  step in total but looks at one 52,146 times, because a repeated cause is
  never stored again. The guard therefore goes ahead of the look.
- **Soundness.** The marking edge `e` is in the node's dependency list, and
  unlinking an edge clears `witness`. So an old cause on a d = 1 node is
  null, a slot, or `e` itself. Dependencies that a running node adds later
  find null or `e`.
- **Counts** (`research/t1-counts.mjs` against main, 173 workloads):
  - result, runs, marks, checks and reads are identical (0 differences);
  - cause looks fall from 52,146 to 22,857 per step (−56%);
  - chain-cutoff@1024 and frontier-narrow@1024 fall from 1024 to 0,
    viewport and clock from 500 to 0, diamonds from 768 to 256;
  - strength rows are unchanged.
- **Three spellings of the guard.** Branches `perf/t1-unary-{a,b,c}` are
  kept as history.
  - A `n.firstDep !== n.lastDep`
  - B `n.firstDep!.nextDep !== null`
  - C `e.nextDep !== null || e.prevDep !== null`

  A and B ask the node and C asks the edge already in hand. The `mark`
  bytecode grows from 259 to 274–277 bytes; the inlining limit is 460.
- **Validation witnesses.** Three witnesses pinned cause mechanisms on a
  d = 1 node: P1 retract, slot displacement and claim give-back. A node
  that records no cause gives a mutant nothing to break, so they survived.
  These nodes now have a second source. Two mutant anchors follow the new
  indentation. All 20 witnesses are killed in both modes.
- **Two full CI runs per variant against main 5c9bb74**
  (run 1: 47560626708 / 47560629889 / 47560633750;
  run 2: 47565241679 / 47565244861 / 47565248356). Each cell is the paired
  quant / main geomean, run 1 → run 2.

  | | A | B | C |
  | --- | --- | --- | --- |
  | all 200 rows | 1.004 → 1.004 | 0.997 → 1.000 | 0.999 → 0.998 |
  | topologies A/A (T1 against itself) | 1.001 → 0.999 | 0.997 → 0.994 | 1.007 → 1.000 |
  | topologies, causal axes | 1.015 → 0.995 | 0.984 → 0.999 | 0.992 → 0.985 |
  | topologies, applications | 0.998 → 1.007 | 0.992 → 0.999 | 0.999 → 0.996 |
  | topo.diamonds-256 | 1.006 → 0.956 | 0.987 → 0.945 | 0.975 → 0.929 |
  | topo.viewport-resize | 0.996 → 1.003 | 0.959 → 0.983 | 0.994 → 0.990 |
  | scaling-diamonds | 1.011 → 1.018 | 1.005 → 0.996 | 0.950 → 0.984 |
  | frontier-narrow | 0.994 → 1.010 | 0.982 → 0.974 | 0.980 → 0.970 |
  | chain-cutoff | 1.009 → 1.022 | 1.013 → 1.022 | 0.979 → 1.009 |
  | scaling-frontier (guard always true) | **1.038 → 1.044** | 1.019 → 1.031 | 1.013 → 1.012 |
  | validate-wide | 1.017 → 1.014 | 1.013 → 1.018 | 1.003 → 0.994 |

  - **Noise.** A single row in the A/A reaches 0.92–1.08, sometimes with an
    interval that excludes 1 (C's A/A: kd.cutoff-k2 0.923 [0.738, 0.977]).
    Only aggregates and repeats are read.
  - **A is rejected.** On scaling-frontier it costs about 4% in both runs
    (frontier@4096 1.082 [1.06, 1.12] in run 2), and its targets do not
    move. Comparing first with last is two loads from the node on every
    first mark.
  - **B is rejected.** It has the same profile, weaker: scaling-frontier
    1.019 → 1.031 (frontier@4096 1.045), validate-wide 1.013 → 1.018.
  - **C is merged.**
    - Its targets move in both runs: frontier-narrow 0.98 → 0.97,
      scaling-diamonds 0.95 → 0.98, topo.diamonds-256 0.975 → 0.929
      [0.908, 0.978]. The causal-axes geomean is 0.985 against an A/A of
      1.000.
    - The strength rows keep their gain: form-typing 0.992,
      status-dashboard 0.983, funnel-w64 0.987, kd.cutoff-k1 0.986.
    - On scaling-frontier, where the guard is always true, no single size
      repeats (C at 16–1024: 1.000–1.033 in run 1, 1.004–1.026 in run 2),
      but the geomean is +1.2% in both runs. That is the most the guard
      can cost on the always-true path. It is within the per-row A/A
      spread, and it is a third of B's and a quarter of A's cost.
- **chain-cutoff is not recovered.** C gave 0.979 in run 1 and 1.009 in
  run 2 (chain-cutoff@4096 1.050). T1 does not return the whole 2.6–3% tax
  measured in T2. It removes 56% of the cause looks, and the time follows
  on diamonds, frontier-narrow and the application topologies.
- **Why C.** C was chosen on its balance across the positive and negative
  controls in two runs, not on its best row.

## Cause bookkeeping after T1: T1b, dropped AMBIGUOUS, a degree threshold, T1c (2026-12-05/06)

After T1, the next question was which nodes should enter the causal
subsystem at all. There were four experiments, each on its own branch.
The kernel stays at T1. What the series established about the mechanism
is below; AMBIGUOUS is renamed UNCERTIFIED.

- **Instruments** (on the branches):
  - `research/cause-counts.mjs` counts witness looks, cause stores and
    UNCERTIFIED stores in `mark`.
  - `cause-threshold.mjs` keeps a cause only at d ≥ K; with `--degree` it
    times one node at a time by d and cause position.
  - `cause-eligibility.mjs` compares eligibility policies. It also counts
    causes kept and used by in-degree, and classifies what each kept cause
    stores.

  Results, runs, marks, checks and reads are identical in every variant
  (0 differences, 173 workloads).

- **T1b** (`research/t1b`, f9c558b). Two states that do causal work with
  no possible use:
  - a DIRTY node gets a cause on its first mark, although it runs without
    a validation;
  - a second mark of a d = 1 node, whose cause T1 never kept, sets
    AMBIGUOUS.

  T1b removes both. No bench workload visits either state: the counts
  equal main's, and only a hand-built scene shows the difference. CI
  47572921013 has an overall geomean of 0.999, with positive controls
  ≈ 1.0. It is not merged: no material gain, and more code.

- **AMBIGUOUS replaced by dropping the cause** (`research/drop-ambiguous`,
  b07d721). A second cause or a busy write nulls an inward witness, and
  `advance` tests PENDING alone. Semantically this is equivalent: all
  validation witnesses kill the mutants that keep the cause, and 60k
  differential programs pass. But cause stores go from 11 to 6001 per step
  and looks rise 34%, because a join stores its first cause again on every
  wave. CI 47572927055: 1.005 overall, diamonds and frontier-one +3–7%.
  - **What this shows.** A null witness and a set bit are not two codes
    for one fact. The pair means "the last kept cause, without authority
    in this wave".
  - **Why one bit is needed.** Consider two states with the same pointer,
    topology and STALE: the cause is the only one, or a second cause has
    already arrived. `advance` must tell them apart. If the identity is to
    outlive the wave, that takes one more bit or an equivalent epoch.
  - **Rename.** AMBIGUOUS was the wrong name even before this series, since
    a busy write sets it with no second cause. It is now UNCERTIFIED.
  - **Measured lifetime.** At d = 5 (`topo.store-selectors`), all 200 first
    marks per step that keep a cause find their own edge already in place
    and store nothing. Stores happen only where the cause moves between
    waves: validate-wide, form, status and sheet, about one per step each.
    No witness is lost between waves, and none is displaced by a slot.

- **Degree threshold.** One cut-off cause; checks per validation,
  certificate / ordered walk:

  | d | pending cause | cause already settled |
  | --- | --- | --- |
  | 2 | 2 / 2 in every position | 3 / 3 |
  | 3 | 3 / 3 first or middle, 2 / 3 last | 3 / 4 |
  | 4–16 | 2–4 / d | 3 / d + 1 |

  - Below three dependencies, a certificate cannot shorten a validation.
    At three it can (the cause last, or already settled). From four on,
    it shortens every position.
  - The worst case is a pending cause in the middle: it is checked twice,
    one check more than at the ends. The supposed bound of d ≥ 6 does not
    hold.
  - Bench: checks are equal for every K from 2 to 16, since no workload
    saves anything at d = 2–15. d = 2 nodes (diamond joins) carry a third
    of all cause looks. No marked node has d = 3 or 4, so d ≥ 3, d ≥ 4 and
    "d ≥ 4, or d = 3 with the cause last" are indistinguishable on the
    bench.
  - Causes are used by `advance` only at d ≥ 16. The d = 5 causes
    (store-selectors) are kept but never used: that cone's selectors go
    pending in one wave.

- **T1c** (`research/t1c`, 1776df9), rejected.
  - **The change.**
    - Keep a cause only at d ≥ 3, read off the marking edge's
      neighbours.
    - Any other first mark of a node that can validate sets UNCERTIFIED,
      so its soundness at d ≤ 2 no longer rests on old witnesses.
    - `reopen` clears UNCERTIFIED.
  - **Correctness.**
    - Six validation witnesses needed a third source.
    - A new mutant, `narrow-mark-keeps-cause`, is killed.
    - The arity fuzz passes 20k programs.
  - **Counts.** Cause looks fall from 34,298 to 16,824 per step, a 51%
    cut beyond T1.
  - **Time is worse, and the repeat agrees row for row.** Two runs
    (47572933141, 47576053890) against main cb635de:

    | | run 1 | run 2 |
    | --- | --- | --- |
    | scaling-frontier | 1.099 | 1.095 |
    | frontier@4096 | 1.295 | 1.363 |
    | validate-wide | 1.060 | 1.066 |
    | validate-wide@16–1024 | 1.06–1.09 | 1.07–1.10 |
    | targets: diamonds | 0.99 | 0.99 |
    | targets: frontier-narrow | 1.026 | 1.011 |
    | overall | 1.0065 | 1.0059 |

  - **Why.** The guard is a branch on the edge's position, plus a
    dependent `before.prevDep` when the cause is last. There is also a
    separate PENDING branch, and `mark` grows from 259 to 321 bytes. The
    loads it saves read `witness` on a node that is already hot. frontier-
    narrow (d = 1) slowed in run 1 too, although its guard is the same two
    loads as T1's; so shape (code size, branches, layout) costs as well as
    loads.
  - **Lesson.** A more selective predicate is not a cheaper one. What has
    to be minimized is the machine cost of keeping and reading the
    evidence. A spare read of a hot `witness` can be cheaper than proving
    it unnecessary.

- **Arity transitions** (`test/arity-transitions.test.ts`, merged).
  - In-degree is state that successful runs, failed runs and cut
    dependencies change between waves, while a cause is an identity kept
    across them.
  - Generated 1 → 2 → wide → 1 programs are compared with the contract
    spec. Five pins check values and cutoffs:
    - a mark during a run that has read one edge;
    - narrowing;
    - a failed widening run;
    - a cause left from a wider wave, with the next wave through another
      edge;
    - the next wave through the same edge.
  - The generator alone kills second-cause-keeps-certificate,
    settled-cause-unversioned, and a cause kept across waves without
    being overwritten.
  - Mutants that need writes during a run, indexing or an interrupted
    validation stay with their own pins: the program language has none of
    them.
- **Witness lifetime is not certificate soundness.** *Wrong; corrected in
  "Certificate soundness and contract wording" below.* Remove the witness clearing in `unlinkSub`,
  and only `disposal-retention` fails: 4 of 258 tests. Certificate
  soundness does not rely on that store. It serves S4 (retention), and
  graph.ts now says so.
- **Kept on branches only:**
  - the T1b and T1c kernels;
  - `narrow-mark-keeps-cause`;
  - witnesses widened to three sources;
  - the counting and threshold scripts.

  The degree bounds are properties of the mechanism, not something this
  kernel uses: it keeps causes from d ≥ 2 (T1).

## Certificate soundness and contract wording (2026-12-06)

A review of the certificate and the in-pass rules against `f8da929`. The
runtime is unchanged: comments in `src/`, new pins, one new mutant, and
contract and architecture wording.

- **Witness lifetime is certificate soundness, not only S4.** This
  corrects "Cause bookkeeping after T1".
  - `advance` trusts an inward `witness` without asking whether the edge is
    still a dependency. `unlinkSub` dropping the cause is what makes every
    cause one. Without it, a cut cause keeps its authority and the next
    validation pulls a former source (T1, D1).
  - The earlier ablation saw 4 failures because no test cut a cause and
    validated afterwards, not because soundness was independent.
  - Two programs show it. In the first, a run records a cause through a
    mark it makes itself (three sources), then leaves that edge unread, so
    the commit cuts it; the degree guard plays no part, and a kernel without
    the guard fails as well. In the second, a run cuts the cause, and a
    later first mark at one dependency stores nothing.
  - Both are pins in `test/evidence-lifetime.test.ts` ("a cause its own run
    cuts does not certify a later validation (T1, D1)" and "a cause a run
    cut is not left for a later single-dependency mark (T1, D1)"). The new
    mutant `unlink-keeps-cause` has both as validation witnesses, and both
    kill it in both modes. `graph.ts` now says so.
- **D6 states the ordered walk.** D6 said a write during a validation
  "does not change the answer of the demand in progress". The run-path pin
  "a write during the resolution of a cause outlives the cause's proof"
  requires the opposite when the written source comes after the walk's
  position, and that is what the ordered D1 walk does: it judges each source
  when it reaches it. Model (b) of Q3 stands; only its wording was too
  strong.
  - D6 now says that a validation does not reopen a source it has already
    passed, and that a source it reaches after the write is judged at its
    version then. P3 says the same for both kinds of pass: the pass keeps
    what it already observed and sees a write only through a source it
    reaches afterwards. README follows.
  - No behaviour, pin or spec program changes: the executable spec has no
    writes inside a computation.
  - The Q3 pin is renamed to match: "a write during validation is a new
    change: the walk does not reopen a source it has passed (P3, D6)". Its
    old name ("the demand in progress answers as of its start") described a
    snapshot. Its body is unchanged, and `research/mutants.json` carries the
    new name.
- **`settled-cause-unversioned` has a named witness.** "a cause another
  demand resolved as changed still makes its node run (P1)": a sibling's
  demand runs the cause's source, which changes, so the cause is settled
  again at a version its node has not observed. Before this only the
  generators killed the mutant.
- **The wake hook is not reentrant.** ARCHITECTURE (host policy) and
  `onWake` now state it as a host precondition. The kernel's arguments
  treat `mark` as one step user code cannot interleave. The public API
  installs only the reference host, which only queues.
- **The certificate is admitted on asymptotic separation, not on S1–S8.**
  No structural bound names validation cost, and the kernel is correct
  without the certificate. So it is no consequence of an existing bound,
  and its record no longer reads as one.
  - ARCHITECTURE has a second admission ground, "Admission on asymptotic
    separation". A mechanism with no obligation may enter only if, on a
    semantically admissible family of graphs it is meant for, the runtime
    evidence it keeps avoids repeated search or validation, and baseline
    and candidate differ in proved asymptotic cost. A measured advantage at
    fixed sizes is not enough. Benchmarks then check that constants did not
    eat the separation.
  - Certificate: on nodes whose STALE comes from one marked edge, the
    ordered walk checks Θ(d) edges. A validator that knows only "STALE" and
    learns about a source only by inspecting its edge needs d inspections
    in the worst case: an adversary can keep the one changed source among
    the edges not yet inspected. With the certificate the node's walk does
    O(1) checks (at most 4 as `stats.checks` counts them).
  - The chain this sets: semantic necessity → runtime evidence → asymptotic
    separation → empirical viability.
- **Validation witnesses:** 23/23 KILLED in both modes on Node 25.2.0 (20
  before, plus `settled-cause-unversioned` and two for
  `unlink-keeps-cause`).
- **`research/mutants.json` regenerated:** 80 mutants against 263 tests, 77
  KILLED. The three survivors are the truthful-state conventions
  (`busy-in-fail`, `queued-before-grow`, `queued-in-deliver`), which
  survived before as well and have no contract witness by design
  (ARCHITECTURE, "Truthful transient state").

## Test layers: normalization without loss of evidence (2026-12-07)

**Question:** can the suite be grouped by what each test is evidence of,
and its overlapping cases removed, without weakening what the suite
detects?

- **Layers.** Tests live in `test/contract`, `test/witness`,
  `test/structural`, `test/adversarial` and `test/build`. `test/README.md`
  states what each layer answers. Witness titles are unchanged: the
  validation list in `research/mutants.mjs` and this log name them.
- **Removal rule.** A test goes only when another dominates it. Its
  assertions include the old one's, it kills every mutant the old one
  kills, and the old one is not the only case of an exit path, a topology
  class or a complexity boundary. Equal mutant signatures alone are not
  enough; same-signature cases on different paths stay, parameterized
  with `it.each` where that removes code.
- **Removed or merged (4 cases):**
  - torture "a failed run does not commit prev": `surface` "a failed run
    commits nothing (F1)" runs the same program with the same assertions
    and also checks `idle()`.
  - torture "failed initial effect construction leaves no unreachable live
    watcher": dominated by `semantics` "a failed first run leaves no live
    watcher and no relation".
  - torture "disposing a queued watcher makes its queued entry inert":
    merged into `disposal-retention` "releases a watcher while it is queued
    without delivering it again", which now also asserts that a later write
    does not revive the watcher and that the source has no subscriber.
  - `structure` "nested swaps … at width 4096": the kernel's constants
    (SCAN 8, TAIL 2, KEEP 256, TRIM 512) put no boundary between 1024 and
    8192, so the middle sample adds no class. 1024 and 8192 stay, as one
    `it.each`.
  - The layered 8×8 diamond moved from `contract` to `adversarial`; the
    minimal diamond stays the contract case for P3.
- **Result.** The suite went from 263 to 259 cases without changing the
  set of killed mutants: 77/80 before and after, with the same three
  truthful-state survivors. All 23 validation witnesses still kill their
  designated mutants in development and production builds (Node 25.2.0).
  Per-mutant failure counts drop only where a removed case failed:
  `no-suffix-scan` 7→6, `no-defer` 7→6, `no-skip-marker` 11→10,
  `no-skipped-accept` 5→4 (the width-4096 sample), `construction-commits`
  5→4. `research/mutants.json` is regenerated against 259 tests.

## Bench layers: one program, one definition (2026-12-07)

**Question:** can the benchmark workloads be grouped by what each is
evidence of, their duplicates removed and the harness made faster, without
changing any measured program?

- **Layers.** `bench/README.md` now names the layer of every suite: gate,
  comparison, growth, mechanism, cost model, trade-off, application,
  isolated probe, tools. Diagnostic programs that produce no evidence of
  their own (`feedback`, `inlining`, `shape`, `sub-churn`, `history`,
  `adapter-ab`) moved to `bench/tools/`. The README also states when a
  workload may go: the same program with the same parameters (equal
  verification traces, not only equal counters), timed in CI against the
  same runtimes, not a same-runner reference, not a published series.
- **Signatures.** Every scenario of every suite (262) was run once for its
  verification trace on quant, Reflex and alien-signals and once for
  Quant's structural counters. Equal counters were common and mostly not
  duplicates: `settled-cause@N` and the `move-*` plateaus are equal across
  sizes because that is their evidence, `chain-cutoff@4N` and
  `diamonds@N` differ in causes per join, `track.swap-1` and
  `track.link-shared-1` in subscriber position.
- **Removed (2 mechanisms).**
  - `push.effects-1000`: the same program as `scenarios`
    `fan-out.effects-1000`, with the same trace on every runtime. The
    surface A/B probe now times `fan-out.effects-1000` in its place.
  - `pull.validate-wide-256`: the same program as `scaling`
    `validate-wide@256` (same callback work and counters); its result also
    added the run counter, which the trace already counts.
- **Shared, not copied.** `track.link-fanout-256` and
  `track.replace-all-256` take the `tradeoffs` builders (`link-fanout`,
  `replace-all-k1` at 256); their traces are byte-identical. `range`,
  `permutation` and `SMI` have one definition (`scaling.mjs`).
- **Gap closed.** The `tradeoffs` suite (50 cells, the basis of
  `research/TRADEOFFS.md`) was verified by no check; `check:bench` now
  verifies it, and a gate test requires the preflight to cover every suite.
- **Faster preflight.** Verification runs each runtime/scenario pair in its
  own fresh process as before, but `--jobs` of them at a time (default:
  available parallelism); it finishes before the first timed process, and
  timing still runs one process at a time. `check:bench` on a 12-thread
  laptop: 98 s before, 33 s after, now including `tradeoffs`.
- **Result.** Of 786 verification traces, the 780 of kept ids are
  byte-identical before and after on all three runtimes, and the
  structural counters of all 260 kept ids are identical. The suites hold
  262 → 260 workloads.

## W6: the construction boundary outside batching (2026-12-20)

**Classification:** semantic contract decision, a breaking change for a major
version. It is not derived: no invariant and no bound fails without it.

**Question:** may `effect()` return a handle before the watcher's first run
was attempted, only because another watcher is being delivered?

- **Before.** Two unrelated facts deferred a first run: an explicit `batch`,
  and a drain that happened to be open. At top level `effect()` returned a
  watcher that had run. The same call inside a delivery returned one that had
  not, and its failure was F3 instead of an error of the call.
- **Decision (W6).** With no batch open, `effect()` attempts the first run
  before it returns. `batch` stays the only exception, because the program
  opened it (W4).
- **Claim, and its limit.** Internal drain state no longer permits
  publication before the first run was attempted. It still determines whether
  the obligations that run creates are discharged before `effect()` returns:
  a call that opens the drain waits for them, a call inside an open drain does
  not. Construction is not phase-independent. A first run that writes its own
  source and throws runs `[0, 1]` before the rollback at top level and `[0]`
  when nested.
- **Why not "first runs are always synchronous".** Under
  `batch(() => { set(x, 1); effect(() => log(read(x))); set(x, 2); })` the
  effect sees `2`. Ignoring the batch would give `1, 2`, a different meaning
  of batching.
- **Why not a rule for nested effects.** An effect can be created from a
  watcher's body, from its cleanup, or from a computed that a validation runs.
  Naming one of them "nested" would need a host phase no other rule needs.
  "No batch is open" is stated by a public operation.
- **Ownership stays outside.** W6 orders execution. A child outlives a
  creator that fails or is disposed, as before. Lifetime layers were already
  expressible without W6, by forcing the first run through a computed and
  `peek`; W6 spares them that node outside a batch. A layer that needs the
  first run inside a batch too still has to force it.

**Consequences, accepted with the decision:**

- *Execution history, not only order.*
  `effect(() => { effect(() => log(read(x))); set(x, 1); })` logged `1` and
  now logs `0, 1`.
- *Error path.* A nested first run that throws leaves through `effect()` into
  its creator, which can catch it; the unpublished watcher is rolled back.
  Uncaught, it interrupts the creator. Before, the creator had returned and
  the child was an established watcher that failed cold (F3).
- *C1 is not widened, but more programs reach it.* A watcher created while a
  computed is evaluated may demand that computed, or an ancestor still being
  validated. The deferred first run used to come after the evaluation. C1
  already excluded a demand on an evaluation in progress, and the same
  program already broke it outside a drain. Development builds throw; a
  production build may give the child the old committed value and leave it
  there until the next change.
- *Stack.* A chain of effects that create effects was iterative and is now
  native recursion. The contract already ends where nested user callbacks
  exhaust the native stack; S7 named only callbacks that demand computations
  and now says the same thing. No depth is stated: it depends on the engine
  and the frames.

**Supersedes** part of entries 11 and 24. Entry 11's counterexample stands:
a first run outside a drain loses the redelivery its own write establishes.
What it requires is an open drain around the run, not a pass through the
queue. Its sentence "Effects created inside a batch or another effect run
after it" now holds for a batch only.

**Implementation.** `hold` is 1 for an open drain plus 2 per open batch, so
`hold === 1` says "a drain is open and no batch is" without a second
register. `start` runs the watcher directly in that state. No field, flag or
kernel change. The callable entry wraps core's `effect()` and needs no code.

**Evidence.** This entry was ported from `feat/w6-construction-boundary`,
which is based on a later `main`.

- There: CI run 50643845727 (Ubuntu and Windows, Node 22 and 24, both modes)
  and run 50642493586 (validation witnesses, audit corpus, full ablation:
  79 of 82 mutants killed, none lost). `src/host.ts` is identical here.
- Here, callable handles and W6 together: CI run 50645606456 on f838681
  (Ubuntu and Windows, Node 22 and 24: both test modes, release check, bench
  verification, site check). The W6 cases were red before the runtime change,
  and one case goes through the callable entry.
- Run 50645219696 on fdcec2f, with the same `src`, `test` and mutants: the
  validation witnesses in both modes, the audit corpus and the full ablation.
  78 of 81 mutants are killed, with the same three truthful-state survivors.
  No mutant killed in the previous `mutants.json` of this branch (67) or on
  the W6 branch survives. `unlink-keeps-cause` is absent: it belongs to T1,
  which this branch does not have. The run is marked failed because its last
  gate also rejects a changed number of mutants.
- `run-direct` and `start-outside-drain` fail "a nested first run that
  invalidates itself is delivered again after the active callback (W2)", the
  form entry 11's counterexample takes when the run is nested.
- The first CI run of this branch (50645210600) failed in `check:bench`, for
  a reason older than W6: the cost variants still edited `index.ts`. The site
  validators read node fields off callable handles. Both now use `core.ts`.
- Timing was not measured here. It waited for the merge with `main`, so that
  the comparison does not mix in harness changes; see "Benchmark" below.

**Merge with `main`.** Callable handles and W6 were merged with `main`
dbe8ef5 in 084792a. Both runs are on that tree:

- CI 50647990066: Ubuntu and Windows, Node 22 and 24, both test modes,
  release check, bench verification and site check.
- Research gates 50647998120: validation witnesses in both modes, audit
  corpus, full ablation.
- The mutant set is the union of both parents: 80 from `main` and 81 from
  80d1ef7 give 82, with `unlink-keeps-cause` (T1) beside the two W6 mutants.
  79 are killed, with the same three survivors. None killed on either parent
  survives.
- Killing tests, per mutant. Against `main` + W6 none is lost. Against `main`
  two are, both the retired order test for nested effects (`run-direct`,
  `start-outside-drain`). Against 80d1ef7 twelve are: eleven name cases that
  `main` had removed, renamed or moved ("Test layers", "Certificate
  soundness"), and `retract-same-cause-moved` is no longer killed by the
  generated programs, as in `main`'s own ablation; its witness still kills it.

**Benchmark.** `benchmark.yml` against `main` dbe8ef5, built on the same
runner, twice per tree, 51 of 51 jobs in each run. It measures `core`; the
callable layer is not in it. Ratios are quant / main over 171 paired rows, A/A
rows excluded.

| tree | run | geomean | `batch.empty` | CPU of that row |
| --- | --- | --- | --- | --- |
| de38b51 | 50650328997 | 1.004 | 1.177 [1.175, 1.178] | EPYC 7763 |
| de38b51 | 50650332000 | 1.002 | 1.177 [1.174, 1.179] | EPYC 7763 |
| b3c6f4a | 50653722296 | 1.001 | 1.000 [0.999, 1.001] | EPYC 9V74 |
| b3c6f4a | 50653724783 | 1.004 | 1.000 [0.999, 1.001] | Xeon 6975P-C |

- *The regression.* On de38b51 `batch.empty` was the only row whose interval
  excluded 1 on the same side in both runs: 2.93 to 3.45 us per 1000 batches.
  The two parts of `hold` were module constants, and the minified bundle kept
  them as variables, so every use was a load.
- *The fix.* b3c6f4a names them in a `const enum`, which leaves literals. The
  bytecode of `batch` goes from 101 to 90 bytes (`main`: 87). No row repeats
  on b3c6f4a.
- *Limit.* Neither run of b3c6f4a put `batch.empty` on an EPYC 7763, the only
  CPU the regression was seen on, and de38b51 was not measured on the other
  two. That the enum closed the gap rests on the bytecode and on parity on two
  other CPUs, not on a comparison on one CPU.
- *Construction.* No repeated difference in the rows W6 touches.
  `mount-dispose` at five sizes is 0.974 to 1.013 on b3c6f4a (0.991 to 1.009
  on de38b51), `effect-mount-dispose` 0.974 and 0.989, `mount-100` 0.994 and
  0.996. This is no evidence of a gain.
- *Noise.* A/A rows span 0.943 to 1.084 in the first pair and 0.850 to 1.078
  in the second. `topo.form-autofill` is 1.052 and 1.099 on b3c6f4a, with 1
  inside both intervals.
- CI 50653719637 on b3c6f4a is green. The full ablation was not repeated for
  it: the anchors of all 82 mutants validate, and the four mutants of W2, W4
  and W6 are still killed by the contract tests.

**Callable handles withdrawn from `main` (2026-12-20).** The merge released in
1.5.0 also brought the callable main entry and `reflex-quant/core`, which were
meant for 2.0. 1.5.1 removes both. `src/index.ts` is the entry of 1.4.0 again,
apart from the comment on `effect()`; W6 and the research gates stay. Where
this entry speaks of the callable entry, `core.ts` or a test through them, it
describes `feat/callable-handles` and 1.5.0. No mutant was killed by a
callable test alone, so the ablation still reads 79 of 82.

## Demand: L1-L3 (2026-12-25)

**Classification:** semantic contract, stating what the kernel already does.
No runtime change.

**Question:** may a runtime run a computed that nobody asked for? Until now
nothing forbade it. "Lazy validation and recomputation" stood only in
ARCHITECTURE.md, and the executable spec does not compare runs of computeds.

- **Witness.** Four copies of the kernel compute ahead: at creation, after a
  write, before the validation of a computed, and after a write but only for
  computeds with two sources and a reader. The first three fail 13, 30 and 20
  of the 270 tests, for reasons next to the point: counted runs of failing
  bodies, C1, a swallowed error. The fourth passes all 270.
- **Decision.** L1 says where demand starts, L2 that the runtime adds none, L3
  that a source whose need depends on an earlier one waits for it. "Runs only
  when demanded" alone would not do: a runtime could make demands of its own.
- **Why the values are not enough.** All four copies return the right values.
  A body can write, throw, dispose and count, so its run is observable.
- **Do they fix the history?** Given the order in which watchers are
  delivered, and with no write or disposal inside a computed, the next run is
  a function of what the program read: the first source in read order that
  does not resolve unchanged. `test/support/demand.ts` computes it from the
  public API alone. The order of watchers stays a convention
  (ARCHITECTURE.md). One more choice turned up and is open: a written signal
  behind a failing source (REPORT, "Demand").
- **Evidence.** Nine cases and 4000 generated programs in
  `test/contract/demand.test.ts`, in both test modes; 750,000 more programs
  in three seeds with no difference. All four speculative copies fail there.
  Every check fails on at least one of them, but for the P2 case, which fails
  on a copy that reruns a pending computed instead of validating it.
- **Limits.** The model has no write, disposal or creation inside a computed,
  because D6 and W3 need the state of a walk in progress. The full mutant
  ablation was not repeated.

## D1: a write waits its turn (2026-12-25)

**Classification:** kernel defect against D1. The contract was clarified, not
changed.

**Question:** a computed has read `bad` and then `x`. If the runtime already
knows that `x` changed, is the run established, so that `bad` need not be
resolved first?

- **Witness.** `n` reads a computed `bad`, catching its error, and then a
  signal `x`. Write `x`, let `bad` throw, demand `n`. The kernel ran `n`,
  which caught the error. D1 and the executable spec resolve `bad` first, and
  its error is the answer. The kernel agreed with them when `x` was a computed,
  resolved or not, when the write came during `n`'s own run, and when `n` was
  a watcher (P4). What it did, exactly: a signal written after the end of the
  reader's last run decided at once.
- **Cause.** O2 (item 13): a write marks its direct readers DIRTY, and DIRTY
  skips the walk. O2 was admitted as an optimization because the mutant
  without it survived every semantic test. Those tests had no body that
  catches an error, and no source whose run writes or disposes.
- **Is the run established?** No. If `bad` throws, the demand ends without
  one. The change of `x` makes the run necessary only if everything read
  before `x` resolves unchanged. D1's order is that condition.
- **Alternatives.** (1) Give D1 a clause for written signals. The clause that
  fits the kernel is "written after the end of the last run", which describes
  when a bit is set and not the program; reading `x` through a computed then
  changes the answer. (2) Let any source with a newer committed version
  decide. The answer then depends on whether somebody else has resolved that
  source, and finding out costs a scan of every source or a push on every
  commit. (3) Count a source that throws as changed. This needs the error to
  be kept, or `bad` runs twice in one demand (P3), and it changes D7 and D8.
  (4) Drop O2. Correct, but every write then pays a walk that can only
  confirm it.
- **Repair.** DIRTY by a write stays while the write is the only cause, which
  is when the walk could decide nothing else. No new field or bit: on a DIRTY
  computed UNCERTIFIED, which had no meaning there, tells a write from a
  failure. (a) A write beside a marked source, or behind an interrupted
  validation, only drops the certificate. (b) A mark that reaches a node due
  by a write takes DIRTY back. (c) An interrupted validation takes it back as
  well. (d) A failed run clears UNCERTIFIED: that run is owed, whatever was
  written (F1).
- **Why this is D1.** Claim: while a computed is DIRTY and UNCERTIFIED, every
  source it committed is settled, and the only changed ones are written
  signals. A source that is not settled left STALE or UNVERIFIED on its
  reader, and (a) sets DIRTY only without them; a source marked later reaches
  the node through its edge, which is (b); a walk that stops early is (c). So
  the skipped walk would have passed settled sources only and ended at a
  written signal.
- **Cost.** A walk that ends in a run checks at most the relations of the last
  committed run, and each committed run pays for one such walk. So the change
  is a constant factor, and only where a written signal meets a pending
  computed under one reader. The step counters of all 299 benchmark scenarios
  that execute Quant are unchanged: none of them has that shape.
- **Code shape.** The first version of the repair (311b748) added 48 bytes of
  bytecode to `write` and `mark`. V8 inlines both into the caller of `set`,
  up to 920 bytes there in all, and a step that writes and then demands had 20
  to 40 left: `pull` stayed out of line in every trace of validate-wide. Two
  CI runs of that version had 2 to 3 ns more a step there, 6 to 9 % at N = 16
  to 1024; a laptop showed no difference. A running computed and one at rest
  now share a branch of `write`, since both take the same flags once something
  else is pending. `write` and `mark` are 553 bytes together, 559 before this
  entry; `pull` is inlined again, and `bench/inlining.test.mjs` keeps the pair
  within 560.
- **Timing** (CI, 9 rounds, Quant against main). First version: 171 rows,
  geometric means 1.0005 and 1.0050. Final version (6b137fd): 1.0007;
  validate-wide at N = 16 to 1024 is 0.996, 1.000, 0.991 and 1.001 on the same
  CPU model.
- **Open.** The branch of `mark` for a node already STALE tests one more mask.
  two-causes at 1024 and 4096 and join-w2 had medians 2 to 40 % above main in
  all three runs, but were slower in only 5 to 7 rounds of 9, over rounds that
  spread by half. Pinned on a laptop these and join-w64 are 1 to 3 % above
  main, with main against itself at 0.97 to 1.03. two-causes shows no
  difference at N = 16 to 256.
- **Evidence.** `test/adversarial/read-order.test.ts` compares answers and the
  order of runs with a runtime made of the contract alone, on programs whose
  bodies catch, throw, write and dispose: 12,000 programs a run, 30,000 more
  in other seeds with no difference. `test/contract/demand.test.ts` now allows
  one next run instead of two. Contract cases cover each way `x` can change.
  The kernel before this entry fails eleven of these tests. Five mutants, one for
  each edit and one for O2 at an interrupted validation, are killed by named
  witnesses in both modes.
- **Tests that changed.** Two in `interrupted-validation` pinned the old flags.
  The W3 case "a callback the execution calls disposes it" relied on O2 to
  start the execution; it now reads the signal first, and a second case pins
  the other order: a source resolved before the signal disposes the computed
  during its validation, and it never runs again.
- **One witness moved.** `exit-ignores-mark` had two witnesses with a direct
  write during the walk. UNCERTIFIED now covers that case as well, so the
  mutant has a new one: a mark through a computed the walk has passed (D6).

## P4 after a failed run: a known defect, not repaired (2026-12-26)

**Status:** repaired in 1.6.0, see "What 1.x takes from the kernel without
versions" below. The test now demands both histories, without `it.fails` and
without QUANT_REQUIRE_P4. The rest of this entry is as it was written before.

**Classification:** a violation of the present contract (P4). No runtime
change: the kernel stays as it is, as the baseline of a comparison in
progress. A repair can ship on its own if a release needs it.

- **Two histories.** A watcher has committed a signal `a` and a computed `c`.
  Its delivery validates both, and the cleanup then writes a source of `c`.
  (1) The body fails before it reads `c`. (2) The body reads `c` and gets its
  error. Next `a` is written. P4 wants the committed set validated before
  anything runs, so `c` is asked and its error ends the delivery. The kernel
  starts the body, which asks `c` itself. In development and production builds.
- **What a program sees.** Everything the body does before it reads `c`
  happens once more. If `a` and the source of `c` are written in one batch, the
  kernel validates `c` first, as it should: the outcome depends on which write
  came with the wake.
- **Cause.** `write` wakes a watcher with DIRTY and WOKEN and without STALE,
  and `deliver` then skips `check`: only signals woke it, so every computed
  source is taken to be settled. After a failed run that does not follow. In
  (1) `exec` clears the STALE the cleanup left, on purpose (F3, no hot retry),
  and with it the only record that `c` is pending. In (2) `c` itself failed and
  is DIRTY; its reader has no mark for that.
- **Why the suite missed it.** The generated programs have no body that fails
  right after its cleanup wrote a source of a committed computed.
- **Evidence.** `test/contract/failed-delivery.test.ts`, as `it.fails`: it
  turns red when the kernel is repaired. Any other kernel has to pass with
  QUANT_REQUIRE_P4=1.
- **Not a matter of** when a failed watcher is retried (D7): in both histories
  the wake itself is right, and only what it does first is wrong.

## What 1.x takes from the kernel without versions (branch `release/1.6.0`)

`research/noesis` rebuilt the kernel without versions. Some of what it found does
not depend on that construction. This branch starts at v1.5.1 and takes those
parts alone. The contract does not change.

Every step was measured alone: counters and contract tests, then instructions,
loads and stores a step (`bench/tools/counted.mjs`), then nine paired rounds
against 1.5.1 and against the step before it. Ratios below are instructions a
step on Node 22 unless they say "time".

### Accepted

**An edge comes from a constructor.** V8 keeps the class of the objects a field
has held if a constructor stores them; an object literal forgets it at its second
allocation. `from` and `to` hold nothing but nodes, and every walk steps through
one of them, with a map check that was never needed. Alone: stable-64 0.936,
two-causes@1024 0.927, cutoff-k256 0.963. The same for `Node` changed no count
(branch `exp/1.6-node`): its fields start as null, so there is no class to keep.

**P4 after a failed run.** Repair of a contract violation in 1.5.1.

- *Two histories.* A watcher has committed a signal `a` and a computed `c`. Its
  cleanup writes a source of `c`. (1) The body then fails before it reads `c`.
  (2) The body reads `c` and gets its error. Next `a` is written. P4 wants the
  committed set validated before anything runs; the kernel started the body.
- *Cause.* A watcher that only signals have woken skips `check` (WOKEN), because
  every computed source is taken to be settled. After a failed run that does not
  follow: `exec` clears the STALE its cleanup left (F3, no hot retry), and a
  computed that failed itself leaves no mark on its reader.
- *Change.* FELL, one bit: the last run failed. `deliver` validates if it finds
  it. It is no reason to run or to be delivered, so F3 and D7 are as before.
  Leaving STALE on the watcher instead would make a plain `run` retry it.
- *Witness.* `test/contract/failed-delivery.test.ts`; `fell-unchecked`.
- *Price.* None that can be measured: with the constructor, against 1.5.1 on the
  same runner, the medians are 0.957, 0.993, 0.962 and 0.967 and no row is worse.

**Births without generations.** `Node.gen`, `Edge.gen`, SETTLE and the restamping
walk are gone; a node has 8 fields and an edge 7. The argument LOG 43 asked for is
in CONTRACT.md, "Implementation lemma for births": only a failure asks which
edges are tentative, so only a failure keeps account of them.

- *First form, replaced.* A phase bit on the node and a birth mark in two bits of
  `edge.ver`. It made the usual read load the version it had only stored before
  and compare it, and gave back most of what the constructor had won
  (two-causes@1024 0.927 to 1.034, validations mask the mark at every edge).
- *Now.* One bit, `NEW`. A read stores a plain version and asks nothing. A
  failure looks at the list of tentative edges and at what the run has read,
  never at the rest of a wide reader.
- *Price.* A failed run that finds a new source allocated 337 bytes instead of
  193, for a list and a map that found it. Both are gone, and it is 185: see
  "Tentative edges on the work stack".

**The cursor is the first unread edge.** It was the last read one, so every read
in order went through a null test and one more pointer. stable-64 0.933 to 0.807.

**A read in order takes the source from its edge.** `next.from` is the same node
as the argument, and V8 knows its shape from the field, so the checks of the
argument go. With the cursor above it is 0.713 of the time of the step before in
duplicate-64, 0.779 in stable.wide-8 and 0.838 in swap-32.

**Markers and limits are enums.** esbuild inlines them, a module constant it
does not. Read below why that matters.

**A validation leaves NEW out by a mask.** `s.ver === (e.ver & Seen.Version)`
instead of a call that also knew the markers: they equal no version anyway.
two-causes@1024 1.034 to 0.998.

**The host loads the ring's registers once.** `queue`, `head` and `size` are
module variables, and V8 never merges two loads of one. effects-1000 0.968 to
0.920.

**Bindings that nothing assigns are constants in the bundle.** esbuild turns
every `const`, class and function at the top of a bundle into `var`. V8 12.4
folds a constant binding and does not fold a variable: each use loads it, and
each call compares the callee before the body that has been inlined, about three
instructions. `scripts/bundle.mjs` joins the modules, turns the bindings back
where nothing assigns or needs them earlier, and minifies then. two-causes@1024
0.999 to 0.853, form-autofill 0.992 to 0.874, chain-cutoff-100 0.971 to 0.905,
stable-1 0.927 to 0.859. An application that bundles Quant with esbuild again
gets variables again, which is what every user of 1.5.1 has.

**INDEXED is a flag.** The end of a run asked `last.from.witness === last`: two
dependent loads. LOG 43 removed the flag because the fact can be recovered. New
premise: `exec` tests one mask anyway for a node disposed in its run and for
tentative edges, and the flag costs one bit of it. stable-1 0.859 to 0.810,
effect.rerun-1 0.924 to 0.897.

**A failed run's marks hold.** Marked edges stand together at the end of the
list, so a marking walk ends at the first one it meets. A reader of n sources
that fails early in every attempt pays for what it reads; it paid for n
(`mark-again`). Growth, not a constant.

**A write has one branch for computeds.** The same stores in the same cases, 42
bytes of bytecode less: with constant bindings `write` and `mark` were over their
budget of 560, and were 530 then (540 with D1's repair, below).

### Rejected

| what | why |
|---|---|
| the first source is looked at before `verify` (`exp/1.6-first-source`) | validate-wide@64 1.092 of the time in nine rounds of nine |
| all settled sources in front are, in a loop of its own (`-walk`) | validate-wide 1.066 to 1.155 in nine rounds of nine; `advance` answers already where it helps |
| the climb compares the node at hand (`-climb2`) | one load less in the source, 1.037 of the instructions in chain-cutoff-100 and 1.030 in diamonds-256; ACCESS-AUDIT.md has the same result |
| the top of the work stack in a local (`-top`, `-verify-top`) | nothing in `mark`; in `verify` it is spilled (513 stack loads instead of 211 in chain-cutoff-100), and with constants the counts go both ways: chain-cutoff-100 0.904 with it and 0.934 without, through-computed 0.903 and 0.882, diamond.8x8 0.836 and 0.820 |
| `Object.is` named in `exec` (`-object-is`) | medians of the time 0.996 to 1.000; constant bindings fold `compare` now |
| a bit for each phase, so that a read needs no comparison (`-one-hot`), and a store without one (`-one-hot-store`) | stable-64 1.072 and 1.246 against 1.5.1: the usual read still pays for births |
| a class for `Node` (`-node`) | no count moves |
| two flags on one bit | saves bytes of bytecode, no instruction |

### What the kernel without versions has found, and where it stands here

| finding | here |
|---|---|
| the constructor of an edge | taken |
| `from` is known on the hit path (R5, R5b) | taken: the source comes from its edge |
| the usual read makes no call (E3, E3b, E3c) | was so |
| no store where nothing changes (E3b) | rejected here: the first form of births did that, and loading and testing cost more than the store (stable-64 1.073) |
| one question at the end of a run (S7) | taken: the mask `After` |
| a watcher that only signals have woken runs without a check (S1) | was so (WOKEN); repaired after a failed run |
| one comparison instead of a wide mask (S4) | does not apply: the pull mask fits into a byte |
| a run after a failed one walks through nothing (S2) | taken: `fail` and the marks |
| a failed run that has read everything walks its list once | does not apply: there is one walk, over what was read |
| a read out of order fits into one function's budget (S2, R5b) | was so; its budget of 880 is tested (729 at most) |
| a source without readers needs no lookup, in any order | was so (`miss`) |
| the way back up of a validation is in the nodes (S6) | does not apply: `witness` holds the cause, and the stack holds one edge a level |
| one validation loop down and up (S6r) | was so (`verify`) |
| one cause: no walk, no look for a next one (E1, E4, S3) | was so: the certificate and `advance` |
| a cause that has settled needs no walk (S6r) | rejected here: `walk`, `first-source` |
| a first source that has changed needs no walk (P1) | does not apply: a changed source ends the walk at that edge |
| a few causes are put in order by hand (N1) | does not apply: no list of causes |
| a count at the source and on the edge (E2b) | this kernel is that variant |
| a flag at the source (E2a) | rejected there, and nothing here asks for it |
| places on demand, shut edges, news on the edge | belong to the other construction |
| the rules of D7 and F3 for a failure | a contract decision, not taken |
| a delivery that never ended | does not apply: a read here moves the cursor last |
| counting instructions, the verdict on every row, factorial runs | taken: the tools |

### Result

Against 1.5.1, nine paired rounds on Node 22 (CI run 52159957699), each version
bundled as its release is:

| suite | rows | median | geometric mean | over 3 % faster in every round |
|---|---:|---:|---:|---:|
| scenarios | 18 | 0.858 | 0.845 | 14 |
| mechanisms | 26 | 0.874 | 0.844 | 21 |
| scaling | 20 | 0.876 | 0.914 | 12 |
| applications and causal axes | 27 | 0.889 | 0.878 | 15 |

No row is a regression or a likely one there. Two were unclear, frontier-one@4096
(0.79 to 2.17) and form-autofill (0.84 to 1.31), and were measured again with the
rows of earlier steps (CI run 52161002979). form-autofill is 0.892 and still
spread, 0.78 to 1.38. The rest is at parity or faster, except one row.

**One row is slower: frontier-one@4096.** With both runs, 15 rounds of 18 are
more than 3 % slower, which is a confirmed regression by the rule. It executes
0.93 of the instructions of 1.5.1. With the constructor alone, and the objects of
1.5.1 in their old sizes, the row was 0.832 in nine rounds of nine, so it came
with the smaller node and edge. Its neighbours say that it is not growth
(CI runs 52162658272 and 52162662277, against 1.5.1):

| readers | 2048 | 3072 | 3584 | 4096 | 4608 | 5120 | 6144 | 8192 | 12288 | 16384 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| time | 0.855 | 0.932 | 0.959 | 1.142 | 0.867 | 0.876 | 0.907 | 1.042 | 0.869 | 0.909 |

| sources of a reader, 4096 readers | 12 | 14 | 15 | 17 | 18 | 20 | 24 |
|---|---:|---:|---:|---:|---:|---:|---:|
| time | 0.820 | 0.845 | 0.849 | 0.843 | 0.817 | 0.794 | 0.810 |

Only 4096 readers of 16 sources are slower in every round; 8192 is unclear. On one
kind of processor the row is either faster than 1.5.1 or twice as slow, and a
process keeps what it got. That points to where the objects land in the caches.
No counter of cache misses has confirmed it. Nothing in the kernel is changed for
it: a size chosen for this row would move the coincidence to another one.

Memory (CI run 52160602953): a signal 96 bytes instead of 104, a computed 152
instead of 160, a relation 80 instead of 88. A run in order and a run in another
order allocate nothing, as before. The bundle is 3,168 bytes gzipped against
2,975: P4 after a failed run, and `const` where `var` could be joined.

**Left for later.** An indexed run can mark its place on the work stack itself, so
that `exec` need not keep it while the body runs (`exp/1.6-frame2`): 0 to 2.5 %
fewer instructions, in no row more. It has not been timed.

**Flags after this.** Bits 0 to 7 are what a pull, a mark or a delivery tests, so
their masks stay within a byte. FELL is 8. BARE, GONE and INDEXED, 9 to 11, are
the mask `After` and exist only for the end of a run. CHECKING shares WOKEN's bit
and UNCERTIFIED shares AUTO's, because no node is both a watcher and a computed.

### D1's repair in this kernel

A computed validates its sources in read order, also when a signal it has read
was written ("D1: a write waits its turn"). The repair is the one of `main`; no
field and no bit came with it.

- *Budget.* With its cases for computeds, `write` and `mark` were 563 bytes of
  bytecode together, three over what V8 inlines into the caller of `set`. The two
  cases of a watcher in `write` became one store and one call: a running watcher
  that is STALE already is announced again, which `mark` has always done and the
  host deduplicates by contract. 540 now.
- *Price.* None that can be measured: nine rounds against the branch without it
  have medians 0.997, 1.001, 0.997 and 1.005 (CI run 52166110678), and none of the
  unclear rows was slower when measured again (52167256567).

### Tentative edges on the work stack

**Question.** Births without generations kept the tentative edges of a failed node
in an array, found through a WeakMap. That was right, but it is a second
structure beside the graph: 82 bytes for a failed computed, 11 for each of its
relations, and work for the collector. Can the graph itself say it?

**Now.** At rest the edges say it: a tentative one is tagged `TENTATIVE` in `ver`,
the last one in read order `LAST_TENTATIVE`. A read stores its version over the
tag, so a run after a failure first puts the tagged edges on the work stack the
kernel has anyway, and its end takes them off again. A node that has not failed
pays for one more bit in the mask that `exec` tests. No field was added.

**Why it is bounded.** The walk that finds them ends at the last one, and the last
failed run has read everything up to there. So each walk is paid for by the reads
of the failure before it. One new source among 32,768 committed ones, read alone,
costs five visits a retry; read last, behind all the others, 32,768, which is
what that run has read. A failure visits at most three edges for each read.

**Four properties**, each with tests in `test/structural/held-edges.test.ts`:

1. Nothing is retained: after a success, a failure that reads none of them, and a
   disposal within the run or between two runs, the sources are collected, and
   every slot of the stack is null.
2. Runs do not mix: generated programs of two to four nested readers that fail,
   catch and succeed agree with a model of every reader's relations.
3. The walk is paid for, as above, in counters.
4. The capacity goes back after every wide failure, also when one ends inside
   another.

**Memory** (bytes; CI run 52170554864):

| | 1.5.1 | with the map | now |
|---|---:|---:|---:|
| a failed computed with its one relation | 248 | 314 | 232 |
| a relation of a wide reader that failed | 88.4 | 90.9 | 80.2 |
| allocated: a failed run finds a new source | 193 | 337 | 185 |
| allocated: a failure with 64 new sources, then a success | 2,882 | 3,282 | 2,625 |
| allocated: a failed run reads 4,096 new sources again | 277 | 277 | 127,872 |
| left after 20,000 failures with a new source each | 16,776 | 17,312 | 23,080 |
| left after 200,000 | 13,664 | 14,688 | 20,288 |

A graph in which nothing has failed weighs what it did. The fifth line is the
stack itself: a run that holds more than 512 edges grows it, and gives it back at
its end, so 31 bytes an edge become garbage in every such run. It is bounded by
what the run before has read, and nothing of it stays. The last two lines do not
grow with the number of failures.

**Time of normal execution.** D1's repair and this step together,
against `release/1.6.0` as it was with the map (CI run 52170265290): a read costs
nothing more, in order or not, and no row has a load more a read, a write or a
run. A run costs three instructions more, a write to a signal with readers two,
a delivered effect four and a store. Rows of nothing but short runs show it:
stable-1 takes 0.818 of the instructions of 1.5.1 instead of 0.810, diamond-1000
0.791 instead of 0.780, fan-out.effects-1000 0.894 instead of 0.879. In time it
does not show. Nine paired rounds against that
branch (CI run 52170557778) have medians 1.003, 1.002, 1.002 and 1.007 and no
regression.
Ten rows were unclear and were measured again with another seed (52172898112):
eight are at parity or faster, and track.swap-1 and effect.frontier-256-cutoff are
slower in 10 rounds of 18, which confirms nothing; both execute the instructions
they did. Against 1.5.1 the medians are 0.879, 0.894, 0.847 and 0.886
(CI run 52167645722), with the one slower row that was known, frontier-one@4096: 1.091 when measured
again (52170551428), and 0.952 against the branch, so it is not from here.

**Time of repeated failures.** Slower than 1.5.1, which compared generations and
kept no account of births, and this is the price of the smaller graph. Against
1.5.1 (CI run 52170551428):

| every retry reads | N = 16 | 256 | 4,096 | 32,768 |
|---|---:|---:|---:|---:|
| the N sources of the last success | 1.04 | 1.17 | 1.34 | |
| N new ones | 1.14 | 1.79 | 2.71 (24 to 66 us) | |
| the N of the last success and a new one | 1.05 | 1.37 | 1.99 | 1.58 |
| other N new ones than the retry before | 1.13 | 1.21 | 1.22 | |
| one source, the last success N | 1.03 | 0.54 | 0.097 | 0.011 (88 to 1 us) |

The first four grow in proportion to what a retry reads, as in 1.5.1. The last one
grew with a list the retry never reads, and no longer does.

**Rejected: edges held in rows** (`f358f88`). While a run reads in the order of its
list, the first and the last edge of every group of neighbours say it all; the
first read out of order writes the rest out one by one. A wide failure repeated in
the same order kept two slots instead of 4,096 and made no garbage. In time it
won little: 4,096 new sources took 2.67 of the time of 1.5.1 (CI run 52168879804),
and with one slot an edge 2.71 and 3.24 on two other runners. It cost a flag, a
second walk and a rule for the first read out of order, in a path nobody lives
on. One permutation ends the row for everything behind it, so the gain is
gone in the case where orders change. Nothing is wrong without it.

**Policy.** Exceptional paths must be right and free of pathological complexity,
but they do not dictate the design of the hot path (ARCHITECTURE.md, "Exceptional
paths"). The rows `retry-*` are shown with their absolute cost and have no
threshold; the counters of property 3 hold the growth.

### 1.6.0 against 1.5.1, Noesis, Reflex and alien-signals (2026-12-27)

The code is `d3d6010`; the release commit changes the version and a check of the
site. Two full runs on Node 22, nine rounds each, four runtimes next to each other
on one runner: 52174148103 with 1.5.1 (seed 101) and 52174151397 with Noesis at
`56ea322` (seed 202). Reflex is the frozen `bf71877`, alien-signals 3.2.1; both were
in each run, so they have 18 rounds. Every ratio is 1.6.0 over the other within one
round, below 1 is faster, and the verdicts are those of `bench/protocol.mjs`.
Every row was verified on all runtimes before it was timed: the same values and the
same number of callback runs.

| 1.6.0 against | suite | rows | median | geometric mean | faster in every round | slower in every round |
|---|---|---:|---:|---:|---:|---:|
| 1.5.1 | graph shapes | 18 | 0.812 | 0.833 | 16 | 0 |
| 1.5.1 | one mechanism at a time | 26 | 0.882 | 0.857 | 21 | 0 |
| 1.5.1 | growth, N = 16 to 4,096 | 100 | 0.855 | 0.856 | 71 | 0 |
| 1.5.1 | applications and causal axes | 27 | 0.886 | 0.876 | 15 | 0 |
| **1.5.1** | all | 171 | **0.858** | 0.857 | 123 | 0 |
| Noesis | graph shapes | 18 | 0.813 | 0.818 | 15 | 0 |
| Noesis | one mechanism at a time | 26 | 0.862 | 0.934 | 19 | 2 |
| Noesis | growth, N = 16 to 4,096 | 100 | 0.852 | 1.097 | 62 | 14 |
| Noesis | applications and causal axes | 27 | 0.920 | 1.482 | 11 | 5 |
| **Noesis** | all | 171 | **0.859** | 1.088 | 107 | 21 |
| Reflex | graph shapes | 18 | 0.733 | 0.687 | 16 | 0 |
| Reflex | one mechanism at a time | 26 | 0.693 | 0.617 | 22 | 0 |
| Reflex | growth, N = 16 to 4,096 | 100 | 0.753 | 0.539 | 69 | 0 |
| Reflex | applications and causal axes | 27 | 0.919 | 0.536 | 12 | 0 |
| **Reflex** | all | 171 | **0.752** | 0.564 | 119 | 0 |
| alien-signals | graph shapes | 18 | 0.391 | 0.334 | 16 | 1 |
| alien-signals | one mechanism at a time | 26 | 0.765 | 0.654 | 20 | 1 |
| alien-signals | growth, N = 16 to 4,096 | 100 | 0.567 | 0.370 | 79 | 0 |
| alien-signals | applications and causal axes | 27 | 0.701 | 0.441 | 15 | 0 |
| **alien-signals** | all | 171 | **0.619** | 0.410 | 130 | 2 |

A geometric mean over rows says how these rows went, not how an application will:
the suites hold families that differ by growth, and one of them can move it alone.

**Where 1.6.0 is slower.** Rows that are slower in at least 7 rounds of 9:

- *1.5.1:* one of 171, frontier-one@4096, 1.148 here. It is the row described above;
  no other size of the family is slower.
- *Noesis:* 21, and they are no constants. One write reaches a few sources out of
  many, or many readers of which one is asked, and nothing changes in the end.
  frontier-one is 1.2 at 16 readers, 24 at 256 and 370 at 4,096 (58 ns against 21 us):
  Noesis does not grow there, 1.6.0 does. two-causes 1.4 at 64 and 77 at 4,096,
  cutoff-k2 77, join-w2 80, frontier-256-cutoff 15, form-autofill 4.6. Where all
  readers are asked (`frontier`) it is 1.14 to 1.30. This is the causal frontier with
  its places and shut edges, another construction with contract decisions of its
  own, and it was left out of 1.x on purpose. It also makes the geometric mean 1.088
  while the median is 0.859: the ordinary paths of 1.6.0 are the faster ones.
- *Reflex:* none in all 18 rounds. Likely ones: two-causes@1024 1.312 and @256 1.056,
  diamonds@1024 1.102, topo.diamonds-256 1.092, frontier-narrow@4096 1.050 and @256
  1.043. All of them have two causes at a join, or one source and nothing to skip.
- *alien-signals:* lifecycle.mount-100 1.152 and lifecycle.computed-create 1.084 in all
  18 rounds; likely ones: read.signal 1.118, frontier-one 1.13 to 1.27 from 256 readers
  on, mount-dispose@256 1.049. Making nodes and an untracked read are what
  alien-signals does cheaper.

**Memory** (bytes; CI run 52174158135):

| | 1.6.0 | 1.5.1 | Noesis | Reflex | alien |
|---|---:|---:|---:|---:|---:|
| a signal | 96 | 104 | 104 | 96 | 120 |
| a computed that has read nothing | 152 | 160 | 160 | 152 | 192 |
| a computed with its one relation | 232 | 248 | 240 | 232 | 272 |
| a relation of a wide reader | 80.2 | 88.4 | 80.6 | 80.3 | 80.3 |
| allocated: 64 reads in another order | 9 | 9 | 9 | 9 | 4,910 |
| allocated: an effect runs again | 9 | 9 | 9 | 161 | 9 |
| allocated: a cut-off chain of 100 | 9 | 9 | 9 | 9 | 4,009 |

**Repeated failures against Noesis** (CI run 52174154969, not judged): 23 rows of
26 are between 0.79 and 1.10. The others read what only failed runs have read, which
1.6.0 holds in a slot an edge: retry-new 1.16 at 256 and 1.49 at 4,096, retry-one-new
1.19 at 4,096.

## A read and a write leave room (2026-12-28)

**Found in Stellune's production build.** On some fresh pages `read()` of a signal
takes two to three times as long for as long as the page lives: 0.82 against 2.65 ns
on a Xeon, 2.12 against 4.47 ns on ARM. 1.5.1 and 1.6.0 both do it.

**Cause.** V8 inlines a call only while

    (bytecode of the callee + bytecode its own optimized code has inlined) x 1.2
      + what the caller has inlined already  <=  920

(`JSInliningHeuristic::Finalize`; V8 16.0 applies the same rule in the Maglev
inliner). What `read` has inlined depends on what the application has done before
`read` itself was optimized. If it has linked, moved and brought computeds up to
date, that is `pull`, `miss`, `attach` and the run, and every function compiled later
calls `read`. Nothing undoes it. An empty caller has room for 766 bytes.

A suite that runs one workload in a process of its own does not show this: the kernel
has done nothing else there, and V8 has inlined what this workload needs. So the
question became a count. `bench/tools/fresh.mjs` starts 120 processes a build. Each is
a small application that mounts, reorders, batches and disposes in an order of its own,
and then runs loops nothing has called before. A process is slow in a loop if its
median is above 1.35 times the fast ones (`benchmark.yml`, input `fresh`).

**Slow processes of 720** (CI run 52315335278: x64 and ARM, Node 22, 24 and 26; in
brackets the fewest and the most of 120 on one machine) and the mean time of all
processes over that of 1.6.0:

| | 1.5.1 | 1.6.0 | now | 1.5.1 / 1.6.0 | now / 1.6.0 |
|---|---:|---:|---:|---:|---:|
| `read` in a loop | 183 (17-46) | 314 (20-112) | 2 (0-2) | 0.863 | **0.617** |
| four `read`s in a loop | 316 (49-56) | 629 (97-120) | 1 (0-1) | 0.666 | **0.313** |
| `readSignal` | 1 | 0 | 0 | 1.004 | 0.984 |
| `set` without readers | 712 (117-120) | 712 (117-120) | 4 (0-3) | 1.031 | **0.544** |
| `read` and `set` | 497 (33-120) | 572 (49-120) | 18 (0-18) | 0.928 | **0.512** |
| `read` runs a computed | 128 (3-39) | 78 (1-27) | 15 (0-8) | 1.017 | 0.986 |
| reads in another order | 392 (24-115) | 59 (0-32) | 2 (0-1) | 1.222 | 0.994 |
| `set` runs an effect | 11 | 2 | 1 | 1.064 | 0.903 |
| a computed made and read | 62 (3-23) | 8 (0-4) | 11 (0-9) | 1.093 | 1.004 |
| an effect made and disposed | 11 | 2 | 4 | 1.098 | 1.047 |

The 18 are all on one machine, a Xeon 8573C, where `set` has two speeds, 3.2 and
4.1 ns. It is not what V8 compiled: with 160 processes on the same model, the same
optimized code, equal but for its addresses, ran at both speeds (run 52316615850). The
other five machines have none.

**Sizes** (own bytecode + the most that was inlined, 24 processes a machine; Node 22
and 24, then 26; room for 766):

| | 1.5.1 | 1.6.0 | now |
|---|---:|---:|---:|
| `read` | 171 + 907, 174 + 867 | 181 + 859, 184 + 903 | 116 + 0, 119 + 0 |
| `readSignal` | 149 + 0, 151 + 0 | 157 + 0, 159 + 0 | 92 + 0, 94 + 0 |
| `set` | 37 + 890, 39 + 903 | 41 + 895, 43 + 901 | 44 + 375, 46 + 388 |

One function has room for six reads. A second `set` in one function is still a call.

**Change.** V8 never inlines a function of more than 460 bytes. What is rare in a read
and in a write is now four functions, each larger than that on purpose, and each one
call:

- `miss`, a read out of order (`near`, `skip`, `lookup`, `settle` and `alien` are part
  of it),
- `pull`, the demand of a computed that is not settled (with `verify` and `advance`),
- `mark`, what is below a written signal, with the direct readers left to tell,
- `drain`, the delivery (with `start`, `run`, `deliver` and `shrink`).

`write` tells the readers that pass nothing on, watchers and computeds without
readers, and hands the list to `mark` at the first other one. `check` runs a dirty
source itself: a delivery has paid for a call already. No answer, no order and no
counter changes. `miss` returns the source's value, though its caller has the source:
a value that is used after a call in a loop is written to the stack on every
iteration, hit or not, which cost a read about one cycle on three x64 machines. The bundle is
3,317 bytes gzip, 1.6.0 is 3,199.

**In Stellune's pages** (production build in Chrome, 240 fresh pages a version on
eight machines, x64 and ARM; Stellune's CI run 52320667279): a signal read outside a
computation is slow in 18 pages with 1.6.0 and in none now, a signal written without
readers in 30 and in none. Medians, now over 1.6.0: read 0.80-1.00, write 0.51-1.00,
100 effects woken 0.84-0.93, one of 64 under a sum 0.88-0.98, an effect with a memo
and a cleanup made and released 1.05-1.08. The form before its last change, one load
in a marked pass, had 15 and 2 slow pages for the read, 119 and 1 for the write (run
52314187262).

**The suite** (91 rows on Node 22, nine rounds, against 1.6.0; runs 52313722454, of
the form before its last change, and 52315621549): median 1.001 and 1.004, geometric mean 1.002 and 1.013. It is level as a
whole and not in every row. Both runs agree on these:

| slower | | faster | |
|---|---:|---|---:|
| reorder.reverse-8 | 1.29 | lifecycle.mount-100 | 0.79 |
| long-reorder.256 | 1.16 | track.duplicate-64 | 0.79 |
| pull.diamond-1000 | 1.15 | track.stable-1 | 0.88 |
| replace-half.256 | 1.14 | effect.rerun-1 | 0.89 |
| shared-chaotic.64x32 | 1.12 | topo.form-typing | 0.89 |
| topo.sheet-absorbed, viewport-resize | 1.10 | track.swap-1 | 0.90 |
| lifecycle.computed-create | 1.10 | effect.frontier-256-dirty | 0.92 |
| topo.clock-frame | 1.08 | batch.writes-32 | 0.93 |
| track.replace-all-256 | 1.07 | track.link-shared-1 | 0.94 |
| settled-cause, link-fanout-256 | 1.06 | batch.coalesce-64, theme-toggle | 0.96 |

The slower ones read out of order, or ask for computeds that are not settled. Each such
read or demand is one call, about 40 instructions. In a process that runs nothing
else V8 had inlined it; in a process that has done other things it was a call before
as well, and there these cases are level (0.994, 0.986 and 1.004 above).

Against 1.5.1 (run 52317367080) the median is 0.887 and the geometric mean 0.876; over
the same 91 rows 1.6.0 had 0.871 and 0.865. Every row of the left column is still
faster than 1.5.1, 0.85 to 0.99. Three rows of 91 are above 1.01:
topo.form-autofill 1.07, two-causes@1024 1.06 and frontier-one@4096 1.91. The last one
has rounds from 0.79 to 2.28 here and from 0.37 to 2.62 against 1.6.0, so the three
were timed again with four builds next to each other, 16 rounds on three machines (run
52320698226). The new code is there twice, for the noise:

| over 1.5.1 | 1.6.0 | now | now, again |
|---|---:|---:|---:|
| frontier-one@4096 | 1.11, 1.11, 1.11 | 1.18, 1.14, 1.16 | 1.11, 1.16, 1.12 |
| topo.form-autofill | 1.00, 0.93, 0.94 | 0.94, 0.96, 0.96 | 1.02, 0.94, 1.00 |
| two-causes@1024 | 0.84, 0.94, 0.80 | 0.86, 0.97, 0.85 | 0.84, 0.92, 0.79 |

frontier-one@4096 is what it was in 1.6.0 or a few percent more, and the other two are
no slower than 1.5.1.

**Rejected.**

- *`miss` stays inlinable, its search a call* (`exp/1.6-bound-f`). The suite is level
  (1.001), and `read` then weighs up to 705 bytes, so a function has room for one:
  four reads stay slow in 52 to 118 processes of 120, and the mean of all loops is
  0.80 of 1.6.0 where the kept form has 0.74. It is the better one for reads out of
  order (0.81).
- *`exec` a call as well.* batch.writes-32 1.37, coalesce-64 1.31, diamond 1.24: a run
  is what those steps consist of.
- *`miss` takes the cursor and the last edge as arguments.* They are live across the
  call then, see above.

**Guard.** `bench/inlining.test.mjs` asks V8 instead of adding up sizes: the four
functions stay above 470 bytes, and over eight seeds of the application no entry
weighs more than its share of the room, a sixth for a read. It replaces the budgets of
`verify`, of `write` with `mark`, and of a read out of order. One mutant that survived
before, `queued-in-deliver`, is killed by a new test of the delivery;
`research/mutants.json` is from run 52314572503.

## A context for an effect (2026-12-31)

**Surface API and optimization.** `effect(fn, context)` is `effect(() => fn(context))`
without the closure. No new field, and nothing new in the documented contract.

**One observable change, for the release notes.** A callback without a context is given
undefined on every run. Until now it was given what its last run had returned, if that
was no function. This was never documented, but a program could have relied on it.

**Where the context lives.** Nothing subscribes to a watcher, so its `firstSub` was
always null. It holds the context now, and null again once the watcher is stopped, so
a kept handle does not keep the context. `exec` chooses what the body is given by
`Watch`, which it has loaded already.

**No walk takes it for an edge.** `Watch(n)` implies that `firstSub(n)` is the context, or
null once stopped; otherwise it is an `Edge` or null. The places that load `firstSub`:

- `write` and `mark` test `Watch` first and load it only of a computed;
- `attach`, `miss` and `unlinkSub` load it of a source, and a source is what was read. A
  watcher is not `Readable`;
- `expire` could reach a watcher: a run that returns another cleanup changes its value
  and so its version, and after 2^29 such runs the version wraps. It leaves watchers
  alone now. Nothing observes their version.

The differential machine gives every watcher a context that throws when it is looked
into (`SEALED`), and `checkGraph` holds the invariant and that no edge starts at a watcher.

**Measured in Stellune's production build** (Chrome, ARM and x64, eight runs each,
against 1.7.0). Its JSX core keeps an owner object for each effect, and the closure did
nothing but carry it. The build measured stored the context only where there was one; this one
always makes that store.

| | 1.7.0 | a ninth field in every node | `firstSub` |
|---|---:|---:|---:|
| an effect of the JSX core, bytes | 168 | 124 | 120 |
| a signal, bytes | 48 | 52 | 48 |
| a computed, bytes | 88 | 92 | 88 |
| an effect made and released | 1 | 0.94, 0.95 | 0.93, 0.94 |
| a signal made | 1 | 1.05, 1.03 | 1.00, 1.01 |

The other rows, reads, writes and whole panels, are within the noise. One effect waking
among 100 has a spread of -8 to +16 % there and decides nothing.

**Rejected.** *The same for `computed`.* It has subscribers, so it would need the ninth
field, and every signal would pay for it.

## What an application's minifier does to a write (2027-01-01)

**The question.** The shape 1.6.1 gave the kernel is that of the published file. An
application minifies that file again. 1.8.0 was put through esbuild (Vite up to 7),
terser (webpack), swc (Next.js, Rspack) and rolldown (Vite 8), and each build ran in 60
to 100 fresh processes (`fresh.mjs`; branch `research/engines-jsc`, runs 53043979321,
53042587254 and 53044931690).

**Reads keep what 1.6.1 gave them, a `set` does not.** `set` of a signal without
readers, median in ns, and in brackets the processes of 60 above 1.35 times the fast
ones. Every column is one machine, so compare down and not across:

| 1.8.0 | Node 22 | Node 24 | Node 26 | JavaScriptCore |
|---|---:|---:|---:|---:|
| as published | 3.75 (0) | 2.23 (0) | 2.16 (0) | 5.50 (1) |
| terser | 7.74 (60) | 3.89 (60) | 3.69 (60) | 8.09 (57) |
| swc | 5.30 (60) | 3.02 (57) | 2.91 (60) | 5.31 (0) |
| rolldown | 6.87 (42) | 2.23 (6) | 2.17 (1) | 5.30 (1) |

esbuild is level with the published file. **Three causes**, each found by taking it away
(terser without two of its options is level again: 3.75, 2.23, 2.17 and 5.30):

1. *A function made at every call.* terser moves a function with one caller into it, as
   `(function (s, value) {...})(s, value)`, if the function is declared before that
   caller. This hit `write` in `set`, `watcher` in `effect` and `skipDep` in `miss`: 64
   bytes more for every `set`, every effect made, and every read that skips the same
   edge again. Both engines pay.
2. *A looser comparison.* `old !== old`, the test for NaN, becomes `old != old`. After
   values of several types V8 has no short form for it: 0.7 to 1.6 ns a `set`, and
   nothing in JavaScriptCore.
3. *`mark` small enough to inline.* `(flags & 16) !== 0` becomes `flags & 16`, and the
   bytecode of `mark` falls from 474 to 442 (terser) and 436 (rolldown), below V8's 460.
   `set` has no room left then.

**Change.** None of the three is a mechanism, and no answer, order or counter changes.

- *`set` and `write` stand in `src/write.ts`*, above the host, `set` first. A minifier
  cannot move a constant into a function that names it before it exists. `effect` is
  `start` in the host, before `watcher`, and `skipDep` is in the kernel, after `miss`,
  for the same reason.
- *Only numbers are asked whether they are NaN.* `typeof value === "number"` comes
  first, so the comparison sees numbers alone and costs the same strict or loose.
- *`mark` spells out `bump` and `trim`*, as it did `woken` and `written`. 521 bytes now,
  and 483 to 530 after the four tools. V8 offers no way but its size to keep a function
  a call, so this one still leans on 460; what it leans with is its own code.

**Result.** `set` without readers, median ns of 40 processes that had the same past
(run 53143549870; compare within a column, 1.8.0 / this change):

| build | Node 22 | Node 24 | Node 26 | JavaScriptCore | M1, Node 22 | M1, Node 24 | M1, JavaScriptCore |
|---|---:|---:|---:|---:|---:|---:|---:|
| as published | 3.43 / 3.43 | 1.65 / 1.61 | 2.47 / 2.46 | 2.98 / 2.98 | 3.19 / 3.08 | 3.37 / 3.20 | 5.35 / 5.39 |
| esbuild | 4.06 / 3.43 | 2.03 / 1.78 | 3.28 / 2.74 | 2.98 / 2.98 | 3.17 / 3.09 | 3.38 / 3.43 | 5.31 / 5.39 |
| terser | 7.55 / 3.43 | 3.45 / 1.62 | 4.98 / 2.46 | 7.80 / 3.24 | 6.17 / 3.05 | 6.03 / 3.20 | 9.04 / 5.77 |
| swc | 5.30 / 3.43 | 2.82 / 1.88 | 4.11 / 2.74 | 3.24 / 3.24 | 3.68 / 3.14 | 3.77 / 3.35 | 6.05 / 5.92 |
| rolldown | 6.86 / 3.43 | 1.66 / 1.63 | 2.47 / 2.46 | 3.00 / 3.00 | 5.29 / 3.06 | 3.44 / 3.23 | 5.39 / 5.33 |

The 92 rows, every build after the same steps, steady, geomean against 1.8.0: 1.001 in
V8 and 1.000 in JavaScriptCore on x64, 1.005 and 1.028 on M1. The 1.028 is one row,
`write.no-subscribers`, which has two modes (700 and 3000 ns) in every build, 1.8.0 too;
the second copy of the same build gives 1.011. M1 runners are too noisy for single rows.

**Two other forms**, measured against this one (branch `research/minified-parts`). Both
let the kernel call the host through a second hook. With `set` in the kernel in front of
`write` (`allwrap`), `batch.writes-32` costs 3 to 8 % more in four drivers and
`track.stable-1` 14 % more on a Xeon 6975P-C (3 % on most others). With `set` and `write` merged, seven
rows moved by up to 24 %, and **not because merging costs anything.** The harness has two
loops around a step in one function, and V8 inlines at most 920 bytes of bytecode into
it: one whole write. In 1.8.0 the loop that is timed got it, in the merged form the
other. With one loop in the driver, or with a larger budget, the difference is gone in
all those rows, the gain of `effect.rerun-1` as well (run 53147399484). Other orders of
the functions in the file, other addresses of the code and other addresses of the
objects change nothing (16 of each, run 53143817988). Compiled in the program's thread
1.8.0 gets the slow loop itself (13.2 for 9.3 ns); this change does not.

`value-sort.256x32`, 6 % in the first run, is not a loss: 1.000 on ten machines with
three builds of each version (0.988 to 1.009, run 53143554625).

**`diamonds@1024` in JavaScriptCore, on EPYC 9V74 only, is an accident of an address**
(branch `research/placement`, `bench/engines/modes.mjs`). About 40 % of the processes
were 10 to 15 % slower than the others for good, 5 % with 1.8.0, and it took the larger
`mark` and the moved `effect` together. Five other processors and M1 do not show it.

- *What decides it is where the data lies in physical memory.* In a running process
  pages got other frames under the same addresses (`frames.c`). Other frames for the
  code: the mode stays. For the data: it is drawn again, and changed in 71 of 164 tries.
  The same frames after the TLB was emptied, the caches filled or other branches taken: 2
  changes in 492 tries (runs 53155149930 and 53157109322).
- *Two words are enough.* `pull` writes the `flags` of a node next to loading and storing
  `top`, a variable of the module. It is slow if one node on the walk has its `flags` at
  an address like that of `top`: the low 12 bits equal, and the bits 12 to 15 of the
  physical address xor the bits 16 to 19 equal too. Of 1379 phases with such a pair
  1345 were slow, of 1585 without one 115 (runs 53155766399 and 53157633019).
- *1.8.0 is fast by luck.* Nodes stand 80 bytes apart in blocks of 16 KB, so `flags` can
  be at four of the five places that are a multiple of 16. `top` is at `0x290` of its
  page in 1.8.0, the fifth; the two parts together move it to `0x2a0`.
- *The proof.* Variables that nobody uses, put before the bundle, move `top`. The rule
  named the slow builds beforehand, and all 20 came out so: where `flags` can be, 81 of
  144 processes were slow, elsewhere 33 of 216. 1.8.0 with three, five or seven more
  variables is slow (32 of 54), and this change with two, four, six or eight is not
  (run 53159790371).

That the processor takes the load for one that depends on the store is the likely
mechanism, and not shown: these machines do not let a process switch that guess off.
No repair: where a bundler leaves `top` in an application is not ours to choose, so an
offset that is good here promises nothing there, in 1.8.0 no more than now. Keeping
`top` in a local of `pull` does not help, not even if it is stored only before a run
(`research/pull-local`: 37 of 90 slow); `mark` touches the same words.

**Open.**

- `chain-cutoff@1024` in V8 on x64: 1.1 to 1.5 ms more, once, within the first 63 steps.
  It comes with the larger `mark`, and is not there when V8 compiles in the program's
  thread. Steady times are level.
- Constants that a minifier makes variables. A read that runs a computed takes 22.2 to
  22.5 ns in Node 26 in every build that keeps `const`, and 24.8 to 25.8 in esbuild's and
  swc's, before this change and after it. In Node 22 and 24 the difference is about 5 %.

**Guard** (`npm run test:bench`). `consumers.test.mjs` minifies `dist/index.js`, all of
it and what is left for an application that imports seven names, with the four tools:
the same answers over the scenarios, no function inside another, and no operation that
allocates two bytes more, counted in the interpreter. `inlining.test.mjs` asks V8 for
the sizes and the room after each tool. On the sources of 1.8.0 both fail in Node 22, 24
and 26, with the three closures, the 64 bytes and `mark` by name (run 53051376758).

## How long V8's code for edges lives (2027-01-01, `research/jit-lifetime`)

**The question.** `cellx30` of js-reactivity-benchmark showed that an application which
disposes its whole graph can lose all optimized code of Quant. How much of that is
Quant, what would prevent it, and does it happen when nobody calls `gc()`? Nothing in
the kernel was changed for this. `bench/lifetime`, runs 53173484366 and 53175664427,
Node 22.23.4, 24.24.0 and 26.15.1, two machines each.

**It is V8, not Quant.** In `minimal.mjs`, a class with three fields and a loop, the loop
is 9 to 18 times slower if all instances die before each `gc()`. Seven variants without
Quant, us for the same walk on Node 24 (the first machine):

| | collected | code thrown away |
|---|---:|---:|
| class | 212 | 94 |
| class, an instance is kept | 20 | 0 |
| class, an instance with one more field is kept | 20 | 0 |
| class, an object of the same form made without the constructor is kept | 94 | 101 |
| class, an instance with half of the fields is kept | 204 | 127 |
| literal | 20 | 0 |
| literal with `__proto__` | 19 | 63 |

Optimized code holds the hidden class of `Edge` weakly. When the last edge is gone, the
hidden class goes, and every function that embeds it goes too. What keeps it is an
object whose hidden class is this one or comes after it. The names and the prototype
are not enough. The literal with `__proto__` loses its code as often and is fast all the
same; why was not looked into.

How much it costs depends on how soon V8 optimizes the function again. `example.mjs`, in
about thirty lines, loses its code 180 to 197 times in every version (run 53176812337),
but the loop goes from 13 to 95 us only on Node 26. Node 24 goes from 16 to 20, Node 22
from 9 to 11 in one part and 24 in the other. And the work must not stand in the frame
that calls `gc()`: in `example-one-frame.mjs` the slowdown on Node 26 is gone and 15 to
17 discards are left on Node 24 and 26, probably because a temporary keeps the last
instance.

**What keeps Quant's code.** us a write, graph disposed and collected every round, Node
24, first machine. The other five tables agree:

| | us | thrown away |
|---|---:|---:|
| as it is | 76.1 | 72 |
| one edge, `null` at both ends | 26.8 | 0 |
| one edge, two real nodes | 26.3 | 0 |
| a live graph | 26.4 | 0 |
| two nodes without an edge | 76.6 | 55 |
| an object of the same form without the constructor | 76.1 | 64 |
| edges as literals, or a class that returns a literal | 26.3, 26.4 | 0 |
| a class with declared fields | 71.0 | 69 |

Real nodes are not needed. On a standing graph every variant is within 3 % of today's
kernel in this one workload, which is not the suite. Lost are the functions that touch
edges: `read`, `exec`, `attach`, `detach`, `unlinkSub`, `cutDeps`, `mark`, `check`,
`pull`, `miss`, `drain`, `dispose` and the constructor, all for the same reason.

**Without `gc()`** V8 has a grace period: a dead hidden class is kept for two more full
collections (`--retain-maps-for-n-gc`), but not in a collection meant to save memory, as
in a quiet process, and evidently not under `gc()`.

- *Graphs one after another*, 30 to 44 full collections in 6 s: nothing lost in any
  version.
- *A pause without a graph while the application works*, 300 requests after it, ms:

| full collections in the pause | Node 22 | Node 24 | Node 26 | Node 26, one edge kept |
|---|---:|---:|---:|---:|
| 2 | 18.3, 18.3 | 13.7, 13.1 | 20.2, 14.6 | 18.7, 13.8 |
| 3 | 18.2, 18.4 | 13.9, 13.1 | 44.4, 32.4 | 18.7, 13.6 |
| 8 | 17.6, 17.6 | 13.3, 12.8 | 39.7, 30.9 | 16.6, 13.0 |

- *A quiet process* (12 and 30 s): Node 24 and 26 throw the code away, Node 22 does
  not. What it costs cannot be read from three pauses a process.

So on Node 26 a pause with three full collections costs 18 to 26 ms once, until the code
is optimized again. Later requests are level.

**Why Node 26.** Until then V8 did not age a hidden class whose prototype was alive, so
the class kept it. V8 commit 497c2e6a2434, "Always decrement age in RetainMaps()",
ended that because it could keep maps for ever. It is in Node from 26.14.0. Node 24.24.0
does not have it.

**Not decided.** An edge kept in the kernel stays an experimental control. Semantics do
not ask for it, and the cost is bounded: once a pause, not for every write. Not measured:
browsers, JavaScriptCore, and literals over the whole suite with this in mind.
