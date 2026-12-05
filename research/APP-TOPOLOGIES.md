# Application topologies and the causal certificate

Question: which graph shapes that applications actually build reach the 1.4
causal certificate's strength (validation Θ(d) → O(1)), which pay for it
without return, and what a wave costs, asymptotically, in each.

Counting, not timing. `node research/app-topologies.mjs` builds two kernels
with `__STATS__` and runs every scenario on both:

- `cert`: this tree (1.4, certificate, PR #4);
- `base`: 25fbaa3, main just before PR #4.

Per interaction: `runs`, `marks` (edges visited by push), `checks` (edges
compared by validation). `runs` agree between the kernels in all 59 cells:
the certificate changes how a node is proved, never whether it runs. The
`cert` build also counts first marks of a computed with one dependency
(`d=1`) or several (`d≥2`), and second causes (`Ambiguous`). Raw rows:
`research/app-topologies.json`.

## 1. Cost of one wave, from the code

For a write (or a batch) W:

```
T(W) = M + V + X
M = edges reached by `mark` from W          push: the whole reachable cone
V = Σ over demanded STALE computeds n of v(n)
X = Σ over runs of their reads
```

with, for a computed n of in-degree d_n:

| state of n in this wave | v(n) |
| --- | --- |
| one cause, cut off (value unchanged) | O(1) after the first settled source (`advance`) |
| one cause, changed | O(1), then n runs: Θ(d_n) reads in X |
| ≥ 2 distinct causes, all cut off | d_n + 1: the ordered walk to the end |
| ≥ 2 causes, first change at read position p | p, then the run: Θ(d_n) in X |

Three facts follow from the code and are confirmed by the counts:

1. **Ambiguity is local.** `Ambiguous` is set only on a node that a second
   distinct edge marked. A node proved unchanged certifies its consumers
   again: below a reconvergence point that funnels into one edge, the
   certificate holds (`join.funnel`: 4162 → 67 checks).
2. **The certificate pays only under cutoff.** If its cause changed, n runs
   and reads all d_n sources anyway; the certificate saves at most the
   prefix walk before the cause (`kd.one-changes k=1`: 2050 → 3 checks,
   next to 4098 reads).
3. **Push does not see cutoff.** `mark` reaches every edge below W before
   any value is compared. Cutoff narrows X, not M, and every woken watcher
   in the cone still validates.

## 2. Synthetic axes

### k causal paths at fixed d (all causes cut off)

| d | k = 1 | k = 2 | k = 4 … 4096 |
| ---: | ---: | ---: | ---: |
| 256 | 3–5 | 257 | 257 |
| 4096 | 3–5 | 4097 | 4097 |

T(d, k) is a **step**, not a curve in k: O(1) at k = 1, d + 1 checks at any
k ≥ 2, plus k cause runs. Spread and tail positions of the causes give the
same counts once k ≥ 2, because the walk ends only at the last source.

### Reconvergence

| shape | checks base → cert | note |
| --- | ---: | --- |
| diamonds, join in-degree 2, h = 256 | 1025 → 1025 | every join ambiguous; loss per join is d = 2 |
| wide join, w cut-off branches + 4096 settled | 4099–4161 → same | the real adversary: Θ(d) at one join |
| same branches merged first (funnel) | 4162 → 67 | ambiguity does not propagate |

Repeated narrow diamonds are not the certificate's adversarial family: a
join of in-degree 2 loses 2 checks. The adversary is a **wide join reached
by ≥ 2 distinct cut-off causes**; its excess is d_n − k_n per join.

### Why k ≥ 2 has no O(k) form in this representation

D1 validates in read order and stops at the first changed source, and the
runs a validation causes are observable. So k recorded causes must be visited
in read order. Dependencies are a linked list without ranks: ordering two
arbitrary edges of it takes a walk between them, Θ(d) in the worst case. A
cause set (k pointers, or one bit per edge) therefore buys nothing in the
worst case without an order index. A cause counter in place of the
`Ambiguous` bit (stop after k pending sources) would give Θ(position of the
last cause): position-dependent, unchanged in the worst case, so it does not
meet the inclusion criterion. The k ≥ 2 cliff is a property of the linked
order and belongs to V6 (authoritative dense order), not to the certificate.

## 3. What is known about real topologies

- **No published measurement of UI reactive graphs** (signals, MobX, Vue,
  Solid) was found. Statements about "typical apps" are models, including
  the ones below.
- **Spreadsheets** are measured (Tang et al., TACO, ICDE 2023, arXiv
  2302.05482; 2,831 large Enron and GitHub workbooks, 203M edges). The
  compressed graph keeps 5% (Enron) and 1.9% (GitHub) of the edges. Of the
  edges compressed: RR (row i reads its own row, narrow local fan-in) about
  80%, FF (many formulas reading one fixed cell or range: wide fan-out)
  14–18%, RR-chain (running totals) under 3%. One cell can have 300K
  dependents; a path can be 200K edges long.
- **Incremental** (Jane Street) defaults to a maximum height of 128 and
  advises keeping heights small: an engineering bound, not a measurement.

Push and validation walk TACO's 200K-edge chains on Quant's explicit work
stack; a first evaluation of such a chain still nests through user callbacks. The FF share is exactly the "absorbed above a broad cone" shape
below.

## 4. Catalogue of application shapes

Per interaction, `cert` kernel; checks `base → cert`.

| shape | interaction | runs | marks | checks | class |
| --- | --- | ---: | ---: | ---: | --- |
| form, F = 500 fields, `formValid = all(valid_i)` | typing, field stays valid | 1.7 | 5 | 861 → 6.9 | **strength** |
| same | autofill 4 fields in a batch | 4 | 9 | 501 → 501 | k = 4: cliff |
| status dashboard, 1000 metrics → status → alert count | metric moves, status holds | 1.0 | 2.9 | 970 → 4.8 | **strength** |
| spreadsheet R = 2000 (RR, ΣC, FF, chain) | edit a row | 5067 | 5068 | 8002 → 7067 | real work dominates |
| same | edit absorbed by a zero (C_i cuts off) | 1 | 4975 | 9943 → 7946 | cone-bound |
| viewport: width → isMobile → 500 layouts | resize | 1 | 1001 | 1000 → 1000 | cone-bound |
| clock: now → minute → 500 labels | frame | 1 | 1001 | 1000 → 1000 | cone-bound |
| coarse store, 200 selectors, 200 views × 5 | one field | 210 | 1400 | 1190 → 1190 | selector runs dominate |
| fine-grained store, same app | one field | 10 | 10 | 5 → 5 | already minimal |
| list selection, naive, n = 1000 | select a row | 1002 | 2000 | 1000 → 1000 | broadcast: Θ(n) runs |
| list selection, keyed (userland) | select a row | 2 | 2 | 0 | O(1) |
| dashboard sum, n = 1000 | metric changes | 3 | 3 | 2 → 2 | the run is Θ(n) anyway |
| filter → sort → page pipeline | query keystroke | 5 | 6 | 5 → 5 | chain, no cutoff |
| theme broadcast, n = 500 | toggle | 1000 | 1000 | 1000 → 1000 | broadcast, real changes |
| profile chain (name → fullName → header) | edit | 4 | 5 | 3 → 3 | narrow, nothing to skip |

Four classes:

- **Strength: a wide aggregate of predicates over a fine-grained input.**
  `all`/`some`/count over per-item derived booleans or statuses, where one
  input moves and its predicate holds (form validity, alerting, "any
  loading", "all loaded", permissions). Θ(d) → O(1) per interaction. This
  is the only class in the catalogue where the certificate changes the
  order of the bill.
- **Neutral: narrow or genuinely changing.** Chains, pipelines, narrow
  diamonds, aggregates whose value changes. Validation is already O(1) per
  node, or the run dominates.
- **Broadcast: a fan-out with per-subscriber cutoff** (selection, theme).
  Θ(n) runs is the floor for any runtime that treats each subscriber as a
  black box; the keyed selector (userland, no kernel change) is O(1).
- **Cone-bound: a high-frequency input absorbed at the first level above a
  broad cone** (resize → isMobile, now → minute, a spreadsheet's fixed
  cell). One useful run, Θ(cone) marks and Θ(watchers) checks. This is the
  largest asymptotic excess in the catalogue, and the certificate does not
  touch it: push marks before any value is known.

## 5. Who pays the certificate's tax

The remaining price of the certificate is the cause bookkeeping in `mark`
(LOG "Certificate on demand": diamonds +5–17%, frontier-narrow up to +10%,
chain-cutoff +2–6%). It is paid per first mark of a computed reached through
`mark`. The counts show where that lands:

- **Broadcast shapes pay nothing**: their computeds sit directly on the
  written signal, so `write` marks them DIRTY without `mark` (select-row,
  theme: 0 / 0).
- **Cone-bound shapes pay it on d = 1 nodes**, where `advance` is never
  consulted: viewport and clock, 500 cause checks per interaction (a load of
  `witness` and its comparisons), all on single-dependency computeds. Narrow diamonds: 2 of 3 first marks are
  d = 1.
- **Strength shapes pay one check** per interaction (form, status: ~1–2).
- **Correction (T1 counts):** the work is the check, not the store. A
  repeated wave through the same edge finds `witness === e` and stores
  nothing: over all 173 bench workloads `mark` stores 11 causes per step
  in total, but looks at 52,146. T1 therefore moves the guard ahead of the
  look, not after it.

## 6. Corrections to the working thesis

The thesis "validation cost depends on the number of active causal paths,
not on the frontier" holds in this form:

> Validation loads per wave are O(1) for every demanded computed with a
> single distinct marking edge, and d_n for every demanded join with two or
> more cut-off causes. k enters only through k_n ≥ 2, per join; ambiguity
> does not propagate.

Against the earlier statements:

- Cost does not grow with causal multiplicity k; it steps once at k = 2.
- Repeated narrow diamonds are not adversarial (loss d = 2 per join). Wide
  joins with ≥ 2 cut-off causes are.
- The "active causal cone" that push pays for is the whole reachable cone,
  not the part that survives cutoff. Cutoff shortens runs, not marks.
- "fan-in 100, one active cause" saves work only if that cause is cut off.
  If it changed, the node runs and reads all 100.

## 7. Open, preregistered before any timing

| id | hypothesis | falsified by |
| --- | --- | --- |
| T1 | Skip the cause check (and so the store) in `mark` when the node has one dependency. Removes the tax on cone-bound shapes and diamonds' d = 1 nodes. | No gain on chain-cutoff, diamonds and frontier-narrow beyond A/A, or any loss on validate-wide / frontier. The extra load and compare may cost what the store cost. |
| T2 | **Held, with one exception (§8).** Suite `bench/topologies.mjs` (27 workloads, verified on four runtimes), benchmark job `topologies` paired with 25fbaa3, plus `topologies-aa`. Counts transfer to time: the strength rows gain ≥ 10× at F, n ≥ 500, cone-bound and broadcast rows stay within A/A. | Timing ratios inconsistent with the count ratios on CI. |
| T3 | **Done:** APP-TRACES.md. In the example apps, 96–100% of demanded STALE computeds are (d, k) = (1, 1), max d = 5, and the certificate saves 0 loads. Data scale grows only fan-out (keyed-projection hubs). | — |
| T4 | Cone-bound excess (Θ(cone) per absorbed write). Removing it needs value knowledge before the push (height-ordered evaluation of the first level), which changes the scheduling model. A contract question, not a mechanism; recorded so it is not mistaken for a certificate problem. | — |

## 8. T2: the catalogue in time (CI run 47557695153)

Node 22.23.4 (V8 12.4), 9 rounds, fresh process per cell, paired medians
against 25fbaa3 (the kernel before the certificate) on the same runner.
The timing jobs ran on Xeon 6975P-C. The A/A job (both sides this commit)
landed on an EPYC 7763, so its spread describes runner noise in general,
not the exact cells. Tables: `research/topologies-ci/`.

| workload | cert / base [95%] | A/A [95%] | counts predicted |
| --- | ---: | ---: | --- |
| kd.cutoff k = 1, d = 4096 | **0.006** [0.006, 0.007] | 1.000 | 3 vs 4097 checks |
| status dashboard, n = 1000 | **0.020** [0.019, 0.021] | 0.960 | 4.8 vs 970 |
| form typing, F = 500 | **0.054** [0.044, 0.059] | 1.001 | 6.9 vs 861 |
| funnel w = 64 + 4096 settled | **0.070** [0.056, 0.092] | 1.008 | 67 vs 4162 |
| kd.one-changes k = 1 | **0.760** [0.711, 0.788] | 0.986 | prefix walk saved; the run's 4098 reads stay |
| sheet, absorbed edit | **0.916** [0.870, 0.921] | 0.991 | checks 0.80; marks unchanged |
| kd.cutoff k = 2 … 256 | 0.98–1.04, intervals cover 1 | 0.84–1.10, wide | the cliff: no gain from k = 2 |
| kd.cutoff k = 4096 | 1.030 [1.017, 1.036] | 1.008 | no gain; 8193 marks pay the tax |
| diamonds-256 | 1.026 [1.015, 1.036] | 1.009 | no gain; 768 first marks |
| viewport resize (500 d = 1 marks) | 1.028 [1.022, 1.042] | 1.017 | no gain; 500 d = 1 marks |
| every other application row | 0.990–1.019 | 0.96–1.04 | no certificate work |

- **The counts transfer to time.** Every row that the counts called a
  strength gains 14–170×. Every row that the counts called neutral,
  broadcast or cone-bound is within about 3% of the old kernel.
- **The cliff at k = 2 is in time too.** k = 1 is 0.006; k = 2, 16 and 256
  are 0.98–1.04. The certificate gives nothing past one cause, and costs
  nothing measurable there either.
- **Partial savings are bounded as predicted.** When the cause changes
  (one-changes k = 1), only the prefix walk goes away: 0.76, not 0.006.
  When marks dominate (sheet, absorbed), 0.92.
- **The exception: a 2–3% tax where marks dominate and nothing is saved.**
  diamonds-256, viewport resize and kd k = 4096 sit at 1.026–1.030 with
  intervals above 1. These are the shapes whose first marks fall on
  d = 1 computeds (viewport: all 500) or that mark thousands of nodes.
  That is the bookkeeping in `mark`, now measured outside the scaling
  suite, and the target of T1. It is smaller than the LOG's diamonds
  +5–17% (other runners, other run).
- **The traced apps** (APP-TRACES.md) are made almost entirely of
  (1, 1) nodes. Their expected effect from the certificate is the tax
  rows above, not the strength rows.

Next: T1 (skip the cause store when `firstDep === lastDep`), judged on
diamonds-256, viewport-resize, clock-frame, chain-cutoff and frontier-narrow
against A/A, with the strength rows (kd k = 1, form, status, funnel) as
the guard that nothing is lost.
