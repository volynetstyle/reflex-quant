# H7, phase 1: the cost of last-value evidence on a direct-signal frontier

**Question.** alien-signals `next` avoids a getter call when every value its
last run read is unchanged (A1–A3, `research/alien-trace-bound` 7492290).
To find out, it validates the frontier in read order before deciding. When
does that proof cost less than the work it avoids? And when does it beat
Quant, which marks a direct-signal consumer DIRTY on write and executes
without validation?

**Subject.** alien-signals `next/index.ts` at
d5e55416566b9fcd6b7a029d1fd2b2160ee8cdff (source SHA-256
`1487a833…acaa9`, `research/h7/manifest.json`), Quant at this branch's base,
main 26d1714.

**Evidence.** CI run 46896791745 on commit 8f7ec1f, all four jobs green.
Two runners were EPYC 9V74 and two EPYC 9V45; Node 22.23.4; five rounds per
runner. That gives 20 paired rounds per cell, with one fresh process per
runtime, cell and round. Raw samples are in `research/h7/results-{1..4}.json`,
and `node bench/h7/analyze.mjs` reproduces every number below.

## Setup

Three variants are compared:

- **Alien-next:** the unmodified algorithm. Each computed is held attached by
  an inert subscriber (`hold`) instead of an effect, so neither effect
  scheduling nor the queue enters the timed region.
- **Alien-force:** the same build, with `checkDirty` removed from `pull`. A
  pending computed runs its getter at once. This is the control: the same
  runtime with the evidence switched off.
- **Quant:** the public API.

The getter reads all d signals in order, then runs q iterations of a fixed
integer mix (the payload). Each case is either a **change** at the first,
middle or last position (`s[p] := t`) or a **revert** A→B→A (`s[p] := t;
s[p] := 0`), followed by one demand. Each batch covers ⌊4096/d⌋ lanes, so
every d works on 4096 signals. Mutation, demand and end-to-end are timed
separately.

**Checked before timing, in every cell and on every runner.**
- Results are identical across the three variants.
- Calls and edges per demand match the mechanisms exactly:
  - change: Alien-next makes 1 call and validates p + 1 edges;
  - revert: Alien-next makes 0 calls and validates d edges;
  - Alien-force and Quant always make 1 call and validate 0 edges.
- Alien-next through a public effect, with the revert inside one batch,
  makes as many calls as under `hold`.

Alien-force is a control for direct demand only. Through an effect it still
validates, because the effect path (`run` → `checkDirty`) is not patched.

## Model

Two dimensionless costs, per (d, q) and runner:

- **ρ = T(next, revert) / T(force, revert):** proving the whole frontier
  unchanged, relative to re-executing it on the same runtime.
- **κ = T(force) / T(Quant):** Alien's execution path relative to Quant's.
  The split by phase puts κ almost entirely in demand, i.e. execution and
  tracking. For example, at d = 4096 and q = 0, mutation is ≤ 20 ns against
  a demand of 17–44 µs.

With x the position of the first mismatch as a fraction of the frontier
(first ≈ 0, middle ≈ ½, last = 1):

    next/force (change) ≈ 1 + ρx        next/force (revert) = ρ
    next/Quant (change) ≈ κ(1 + ρx)     next/Quant (revert) = κρ

For a mix of a fraction r of reverts and 1 − r of real changes at x:

    next/Quant = κ[(1 − r)(1 + ρx) + rρ]
    r*(vs Quant)  = (1 + ρx − 1/κ) / (1 + ρx − ρ)
    r*(vs force)  = ρx / (1 + ρx − ρ)

The second break-even is where the evidence pays for itself inside Alien.
The first is where Alien-next overtakes Quant.

**Fit, for d ≥ 64.** Over all q, positions and runners (192 cells), next/force
is predicted to a median of 1.39 points (max 9.3), and next/Quant to a
median relative error of 1.31% (max 8.2). The largest miss is runner 3
(9V45), d = 64, q = 0, change-last: 1.219 measured against 1.312 predicted,
because that runner's revert cell put ρ at 0.31.

ρ and κ are calibrated on the same data, so this compresses the matrix; it
does not validate the model independently.

## Results (medians of the four runners)

### q = 0 (cheap getter)

| d | n/f first | n/f middle | n/f last | ρ | κ | r* vs force (last) | r* vs Quant (last) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1.014 | — | — | 0.595 | 3.733 | 59.5% | none (κρ = 2.2) |
| 8 | 1.027 | 1.075 | 1.149 | 0.450 | 1.966 | 45.0% | 94.1% |
| 64 | 1.006 | 1.156 | 1.244 | 0.291 | 1.578 | 29.1% | 65.7% |
| 256 | 1.001 | 1.115 | 1.225 | 0.237 | 1.567 | 23.7% | 59.9% |
| 1024 | 1.011 | 1.128 | 1.221 | 0.215 | 1.570 | 21.5% | 57.8% |
| 4096 | 1.000 | 1.129 | 1.218 | 0.219 | 1.749 | 21.9% | 64.8% |

### q = 16384 (expensive getter)

| d | ρ | κ | r* vs force (last) | r* vs Quant (last) |
| ---: | ---: | ---: | ---: | ---: |
| 64 | 0.005 | 1.008 | 0.5% | 1.3% |
| 256 | 0.014 | 1.020 | 1.4% | 3.3% |
| 1024 | 0.048 | 1.066 | 4.8% | 11.0% |
| 4096 | 0.107 | 1.615 | 10.7% | 48.7% |

q = 64 and q = 1024 lie between these two (`bench/h7/analyze.mjs`).

### CPU, d = 4096, q = 0

| runner | ρ | κ | r* vs Quant (last) | ns/edge: proof / Alien exec / Quant exec |
| --- | ---: | ---: | ---: | --- |
| 9V74 #1 | 0.217 | 1.986 | 71.3% | 2.39 / 10.43 / 5.26 |
| 9V74 #2 | 0.224 | 1.987 | 72.1% | 2.48 / 11.06 / 5.55 |
| 9V45 #1 | 0.211 | 1.511 | 54.9% | 1.45 / 6.91 / 4.56 |
| 9V45 #2 | 0.222 | 1.507 | 55.9% | 1.48 / 6.61 / 4.37 |

## Findings

1. **Alien-next behaves as its algorithm says.** The validation overhead
   grows with the share of the frontier before the first mismatch: about
   1.00, 1.13 and 1.22 at first, middle and last for a cheap wide getter.
   A revert costs ρ ≈ 0.22 of a re-execution.
2. **The evidence pays for itself early inside Alien.** In the worst case
   (mismatch last, cheap wide getter) it breaks even at about 22% reverts.
   With a mismatch in the middle it needs about 12–14%, at the first
   position about 0, and with an expensive getter a few percent.
3. **Beating Quant is a different and much harder condition.** Quant's
   execution path is 1.5–2.0× cheaper (κ), so Alien-next overtakes Quant on
   a cheap wide getter only at about 58–65% reverts in the worst position.
   On a cheap narrow getter (d = 1) it never does: κρ = 2.2 > 1, so even an
   all-revert history is slower than Quant re-executing. "The optimization
   is profitable" and "it is faster than causal execution" are separate
   claims.
4. **An expensive getter helps Alien only while the frontier is narrow.**
   At q = 16384, a few percent of reverts suffice up to d = 256. At
   d = 4096, κ is still ≈ 1.6, and break-even stays near 49%: 4096 reactive
   reads with tracking compete with the payload itself.
5. **The CPU moves κ, not ρ.** At d = 4096 and q = 0, ρ is 0.21–0.22 on
   both CPUs. κ is 1.51 on 9V45 and 1.99 on 9V74, which moves break-even
   from about 55% to about 72%. The evidence economy inside Alien is stable
   across these runners; the CPU sensitivity (H6) sits in the execution
   ratio.
6. **Small d is dominated by fixed per-demand costs.** At d ≤ 8, ρ and κ
   are large (0.45–0.6 and 2–3.7 at q = 0), and the per-edge picture does
   not apply.

## Limits

- **Frontier type.** Only direct-signal frontiers are measured.
  Computed-source frontiers (both runtimes walk a chain; value against
  version evidence) and detached/unobserved computeds (retention against
  revalidation after unrelated writes) are the next H7 rows.
- **Event mix.** The r* figures assume one demand per event, with change and
  revert weighted per demand. A revert costs two writes in every variant,
  and mutation is at most tens of ns here.
- **Runners.** Two AMD server CPUs on hosted runners, Node 22.23.4. Absolute
  ns/edge values are runner-specific; ρ was the stable quantity in this run.
- **Scope of the comparison.** Quant's re-execution on A→B→A is required by
  its contract (P1/P5). This compares costs, not which semantics is right.
