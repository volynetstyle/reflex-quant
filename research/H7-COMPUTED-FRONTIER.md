# H7, phase 2: last-value evidence on a computed-source frontier

**Question.** Phase 1 measured a frontier of signals. There Quant does no
validation at all: a direct write marks the consumer DIRTY. On a frontier of
computeds both runtimes must prove something before skipping the parent.
Alien compares the last values it read (a value proof). Quant compares
versions (a version proof). Is the price of the two proofs the same (λ ≈ 1)?
If it is, Alien's extra skips come almost for free here.

**Subject.** The same as phase 1. alien-signals `next/index.ts` is at
d5e55416566b9fcd6b7a029d1fd2b2160ee8cdff (source SHA-256 `1487a833…acaa9`).
Quant is at this branch's base, main 26d1714. Bundle hashes are in
`research/h7/manifest-computed.json`. The phase-1 bundles there are byte for
byte the ones phase 1 measured.

**Evidence.** CI run 46913721662 on commit 9c9cbf1, all four jobs green.
Three runners were EPYC 9V74 and one was EPYC 7763; Node 22.23.4; five rounds
per runner, so 20 paired rounds per cell, with one fresh process per runtime,
cell and round. Raw samples are in `research/h7/computed-{1..4}.json`, and
`node bench/h7/analyze-computed.mjs` reproduces every number below.

## Setup

**Topology.** Each lane has d signals `s_i`, and each signal has its own child
`c_i = s_i & 1` with no payload. One parent reads every `c_i` in order, then
runs q iterations of the phase-1 payload. ⌊4096/d⌋ lanes per batch.

**Runtimes.**

- **Alien-next:** unmodified and held by `hold`.
- **Alien-force-parent:** the parent alone runs without `checkDirty`; the
  children keep their real semantics.
- **Quant:** the public API.

**Cases.**

- **change-first/middle/last:** `s[p] := t`. The parity flips, so the parent
  must run.
- **cutoff:** `s[d-1] := 2t`. A causal change whose child value stays 0, so
  the parent must not run.
- **revert:** `s[d-1] := t; s[d-1] := 0`.

**Grid.** d ∈ {1, 8, 64, 1024, 4096}; q ∈ {0, 64, 1024}. The first CI attempt
also had d = 256 and q = 16384. It was cut short: at q = 16384 the payload
dominates every ratio, as phase 1 showed, and one run took hours. Neither
value enters λ.

**Checked before timing, in every cell and on every runner.** The results are
equal on all three runtimes. The counts per lane and step are exactly the
ones each mechanism predicts:

| case | Alien-next | force-parent | Quant |
| --- | --- | --- | --- |
| change at p | 1 / 1 / p+2 | 1 / 1 / 1 | 1 / 1 / p+1 |
| cutoff | 0 / 1 / d+1 | 1 / 1 / 1 | 0 / 1 / d |
| revert | 0 / 0 / d+1 | 1 / 0 / 1 | 0 / 1 / d |

Each cell is parent calls / child calls / validation edges.

Alien-next behind a public effect makes the same calls as under `hold` (in
`--effect` mode the revert's two writes are batched).

## λ: the value proof against the version proof

In cutoff and revert neither Alien-next nor Quant runs the parent, as the
counts confirm. So the end-to-end ratio measures only the proof.

λ = next/Quant at q = 0, range over the four runners:

| d | cutoff | revert | cutoff excess, ns per lane | revert excess, ns per lane |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 3.24–3.29 | 2.50–2.57 | 96–124 | 73–105 |
| 8 | 2.88–3.23 | 2.42–3.01 | 138–197 | 109–192 |
| 64 | 1.38–1.94 | 1.24–1.84 | 195–528 | 142–492 |
| 1024 | 1.81–2.39 | 1.85–2.39 | 3115–5957 | 3232–6177 |
| 4096 | 1.70–2.96 | 1.86–2.96 | 9254–29545 | 10996–27642 |

The excess columns are Alien-next minus Quant.

**λ ≠ 1.** On this frontier the value proof costs 1.2 to 3.3 times the
version proof. Its lowest point is d = 64 (about 1.4 on the 9V74 runners).
For d ≤ 8 it is about 2.5–3.3, and for d ≥ 1024 about 1.8–3.0.

**Revert.** Here Alien-next does not run the child at all, while Quant does.
Alien is still slower by λ_revert ≥ 1.24.

**The proof alone.** At d ≥ 1024 the excess grows about linearly with d:
2–7 ns per edge more for Alien. That is the price of the value proof itself,
independent of the getters.

**The 7763 runner is consistently higher at d ≥ 64** (1.8–3.0 against
1.2–2.1). The overhead depends on the CPU, as κ did in phase 1.

**Independence of q.** As the counts require, λ does not depend on q. The
median change from q = 0 to q > 0 in one runner is 2%. The largest, 21%, is
on d = 4096, where a batch is a single lane. The deviations have no direction
in q.

**The split.** In mutation, Alien-next is 2–4× Quant, because propagate marks
Pending through the child into the parent. Demand dominates the end-to-end
cost for d ≥ 8, and the demand ratio follows λ.

## Change: κ_c and the cost of evidence inside Alien

At q = 0, range over runners:

| d | case | κ_c = force/Quant | next/force | next/Quant |
| ---: | --- | ---: | ---: | ---: |
| 1 | change-first | 2.44–2.68 | 1.01–1.08 | 2.57–2.75 |
| 8 | change-first | 2.19–2.39 | 0.93–0.96 | 2.03–2.23 |
| 64 | change-first | 1.72–1.77 | 0.99–1.01 | 1.75–1.80 |
| 1024 | change-first | 1.86–1.94 | 0.97–1.04 | 1.84–1.94 |
| 4096 | change-first | 1.98–2.16 | 1.00–1.03 | 1.99–2.19 |
| 8 | change-middle | 1.83–1.94 | 1.10–1.15 | 2.09–2.15 |
| 64 | change-middle | 1.30–1.41 | 1.19–1.23 | 1.59–1.70 |
| 1024 | change-middle | 1.47–1.64 | 1.20–1.27 | 1.79–1.91 |
| 4096 | change-middle | 1.63–1.84 | 1.17–1.26 | 1.91–2.32 |
| 8 | change-last | 1.88–2.05 | 1.15–1.24 | 2.32–2.39 |
| 64 | change-last | 1.14–1.28 | 1.39–1.47 | 1.69–1.79 |
| 1024 | change-last | 1.30–1.39 | 1.43–1.45 | 1.90–1.97 |
| 4096 | change-last | 1.38–1.60 | 1.38–1.46 | 2.02–2.37 |

- **next/force follows the phase-1 form 1 + ρ_c·x**, where x is the position
  of the first mismatch. For d ≥ 64 it is 1.17–1.27 at x = ½ and 1.38–1.47
  at x = 1, so ρ_c ≈ 0.4–0.5. That is about twice phase 1's ρ ≈ 0.22,
  because each validated edge now also refreshes a child (pull into `c_i`)
  before comparing.
- **κ_c is 1.1–2.7.** It is largest at small d, where a lane's fixed costs
  dominate: the parent run and the Pending mark through two levels. κ_c falls
  as the position moves later. Quant validates p + 1 edges before it runs the
  parent; the control validates none. So κ_c is not a pure constant: later
  positions put Quant's own walk into the denominator.

## Revert inside Alien

next/force-parent, range over runners:

| d | q = 0 | q = 64 | q = 1024 |
| ---: | ---: | ---: | ---: |
| 1 | 0.66–0.70 | 0.48–0.54 | 0.06–0.07 |
| 8 | 0.72–0.76 | 0.54–0.63 | 0.10–0.13 |
| 64 | 0.54–0.75 | 0.53–0.65 | 0.22–0.31 |
| 1024 | 0.46–0.58 | 0.45–0.57 | 0.39–0.53 |
| 4096 | 0.41–0.53 | 0.42–0.57 | 0.37–0.54 |

Inside Alien, the evidence pays for itself on a revert from q = 0 upward. It
skips both the child and the parent, and the gain grows with q. This is the
side of the trade A1–A3 describe.

## Answer

1. **λ ≈ 1 is rejected.** Over the same d computed sources, Alien's value
   proof costs 1.2–3.3× Quant's version proof. Revert is no exception:
   Alien skips the child that Quant runs, and is still slower.
2. **Alien-next is faster than Quant in none of the 276 cells** (4 runners ×
   69 cells). Change, cutoff and revert all lose, so no revert or cutoff
   share gives a break-even against Quant on this frontier. Phase 1 had a
   break-even at 58–65% reverts; that one existed because Quant's
   direct-signal path executes without validating, which a computed frontier
   does not allow.
3. **The only free variable left in Alien's favour is the child's payload.**
   Quant runs the child on a revert and Alien does not. On the 9V74 runners
   Alien's revert excess is about 75–160 ns per lane at d ≤ 64. At q = 64
   the payload costs about 95–123 ns, so that is a q_child of roughly 40–110
   payload iterations. It grows to 3–6 µs at d = 1024. A child heavier than
   that would turn reverts in Alien's favour. That was an estimate. The
   child-cost probe below measures it, and the estimate holds in form: the
   threshold equals the excess at q_child = 0.
4. **Mechanism, open.** The measurements show where the cost is, not why.
   Per edge, Alien's `checkDirty` does a refresh of `c_i` and a value
   comparison; Quant does a version comparison after settling the child.
   Telling apart the walk's memory traffic, the Pending mark in mutation and
   the comparison would need a per-phase profile. Nothing here needs it to
   stand.

## Limits

- **Frontier shape.** One parent over d independent children, each one level
  above its signal. Deeper computed chains under the frontier are not
  measured.
- **q_child = 0 in the main grid.** The probe below covers revert only.
- **d = 4096 has one lane per batch**, which makes the mutation timing
  coarse. The end-to-end and demand numbers are unaffected in ordering.
- **CPU coverage.** In the main grid three runners were 9V74 and one was
  7763. In the probe it was the reverse, three 7763 and one 9V74. No 9V45.

## Child-cost probe: where the revert turns

**Question.** On a revert Alien skips one child, which Quant runs. How
expensive must that child be before the skip pays for the dearer value proof?

**Grid.** Revert only, with parent payload 0. Every child gets a payload of qc
iterations: qc ∈ {0, 64, 128, 256, 1024, 4096}, d ∈ {8, 64, 1024}. qc = 0
is the main grid's getter, with byte-identical bundles. All 18 cells were
verified on every runner before timing; the counts do not depend on qc.

**Evidence.** CI run 46919206809 on commit 3254f91, all four jobs green. The
runners were three EPYC 7763 and one EPYC 9V74 (runner 2), five rounds each.
Raw samples are in `research/h7/child-{1..4}.json`, and the last section of
`node bench/h7/analyze-computed.mjs` reproduces the table.

**Result.** The cells give next/Quant end to end, range over runners. G* is
the child cost per lane at which both are equal, interpolated between the two
grid points where the sign changes, per runner (7763 / 9V74 / 7763 / 7763):

| d | qc = 0 | 64 | 128 | 256 | 1024 | 4096 | G*, ns |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | 2.40–3.11 | 1.14–1.53 | 0.71–0.94 | 0.38–0.53 | 0.10–0.14 | 0.03–0.04 | 197 / 119 / 207 / 216 |
| 64 | 1.37–1.95 | 1.15–1.61 | 0.98–1.41 | 0.74–1.04 | 0.29–0.44 | 0.08–0.13 | 489 / 191 / 505 / 495 |
| 1024 | 1.91–2.46 | 2.29–2.70 | 1.72–2.55 | 2.05–2.46 | 1.25–1.68 | 0.66–0.93 | 6057 / 3000 / 5821 / 6435 |

One payload iteration costs about 1.85 ns on the 7763 and 1.6 ns on the 9V74.

**Reading.**

1. **The threshold is the price of the proof.** G* on each runner almost
   equals that runner's excess at qc = 0. On the 7763 that is 193–203,
   484–495 and 5783–6109 ns; on the 9V74, 109, 155 and 2829 ns. A skipped
   child returns its cost about one to one, so Alien wins a revert exactly
   when the child costs more than Alien's extra proof work.
2. **G* grows linearly in d.** At large d it is about 6 ns per frontier edge
   on the 7763 and 3 ns on the 9V74, plus a fixed part per lane that
   dominates at d = 8. The saving does not grow with d: it is always one
   child. So the wider the frontier, the heavier the child must be.
3. **The CPU moves G* by a factor of 2–2.5** (7763 against 9V74), as κ and λ
   moved before. The form G* ≈ E(d) is the same on both.
4. **Phase diagram for a revert on this frontier, Alien against Quant:**
   Alien wins when G_child > G*(d), with G*(d) ≈ 120–220 ns at d = 8,
   190–500 ns at d = 64 and 3–6.5 µs at d = 1024. Below it Quant wins. The
   phase-2 estimate (75–160 ns at d ≤ 64 on the 9V74) was of the right
   form; measured on the 9V74 it is 119–191 ns.
5. **Change and cutoff are unaffected by the child payload in Alien's
   favour.** On a change both runtimes run the changed child. On a cutoff
   both run it too (Alien-next 0/1 against Quant 0/1). So above G* only the
   revert share moves the mix, and the break-even revert share against Quant
   is r* = E_change / (E_change + (G_child − G*)), with E_change the excess on
   a change. This is not measured as a mix.

