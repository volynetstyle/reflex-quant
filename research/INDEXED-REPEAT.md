# Indexed-only witness: repeat

Preregistered on 2026-11-29, before CI, on top of `caed0dd`. The bundles are
the ones of CI [44396961622](https://github.com/volynetstyle/reflex-quant/actions/runs/44396961622):
rebuilt locally from this branch, they hash to the same bytes (Quant
`3301958f`, first vector `691932f7`, indexed-only `49181df7`). No source of
`src/`, no production bundle and no release check changes on this branch.

## Why repeat

CI 44396961622 measured the indexed-only witness in two jobs per group:

- `deep-shuffle@4096` 0.905 (Xeon 8573C) and 0.737 (EPYC 9V45). The ≤0.85
  threshold held on one runner only.
- `stable.wide-256` 1.059 on EPYC 9V74 at A/A 0.998, with zero training on
  that path. The same CPU type showed a similar slowdown in CI 44387697094.
- Not measured: consumers that are admitted and then disposed, a consumer
  whose specialization switches on and off, and the memory an admitted
  consumer retains.

## Groups (`bench/cost/locality-run.mjs`)

| Group | Jobs × rounds | Cells | Labels |
| --- | --- | --- | --- |
| `indexed-repeat` | 4 × 7 | `deep-shuffle@1024`, `deep-shuffle@4096`, `lb.shuffle@4096`, `mixed@512`, `shared-chaotic.64x32`, `deep-phases@4096`, `deep-churn@1024`, `deep-churn@4096` | Quant, A/A, first vector, indexed-only |
| `indexed-wide` | 6 × 11 | `stable.wide-256`, `stable.wide-8`, `track.stable-64`, `track.stable-1` | Quant, A/A, indexed-only |
| `indexed-local` | 2 × 7 | unchanged from 44396961622 | Quant, A/A, indexed-only |

The new scenarios are in `bench/cost/learning.mjs`. Before timing, each
cell's checksum is checked against Quant's, and its structural counters are
recorded. Locally, with zero rounds:

- `deep-phases@4096` cycles every 32 steps. Each cycle has one enrolment, one
  promotion, 13 witness passes, one demotion and one wrapper removal.
- `deep-churn@N` has, per step, one effect created, run nine times and
  disposed. That is one enrolment, one promotion, a vector of `N + 1` cells,
  four witness passes and N + 1 links and unlinks.

`research/indexed-retained.mjs` (two jobs, seven repeats, fresh process per
measurement) uses 16 or 64 effects over shared sources. It reads the heap
after a full GC before the effects are created, after eight shuffled passes,
and after disposal once the handles are dropped.

## Predictions and admission conditions

Ratios are medians of paired rounds within a job, against Quant on the same
runner, with the CPU of each job reported. A/A is reported per job. A job
whose A/A leaves [0.97, 1.03] is reported but not counted.

1. `deep-shuffle@4096`: indexed-only ≤0.85 in at least three of the four
   repeats. Otherwise the gain is recorded as runner-dependent, with its range
   per CPU.
2. `lb.shuffle@4096` and `mixed@512`: ≤1.05 in every repeat, with zero
   enrolment.
3. `deep-phases@4096`: ≤1.05 in every repeat. Switching on and off costs no
   more than it saves.
4. `deep-churn@1024` and `deep-churn@4096`: ≤1.05 in every repeat. Admitting
   a consumer that is disposed soon after does not cost more than 5%.
5. `stable.wide-256`: ≤1.05 in each of the six repeats. A repeat above 1.05
   with A/A in range is a reproduced deviation and is reported with its CPU.
   Every other local cell is ≤1.05.
6. Retained memory: the extra heap per admitted consumer, against Quant, is
   at most 12 bytes per frontier edge (an 8-byte reference plus array
   growth). After disposal, the extra heap does not scale with the number of
   consumers. The total at 64 consumers is at most 1.5 times the total at 16.

Local readings, Node 25.2 on Windows. They are not CI evidence and serve
only as a sanity bound:

| n | k | extra trained / consumer | extra after dispose, total |
| ---: | ---: | ---: | ---: |
| 1024 | 16 | 13.9 KB | 50 KB |
| 1024 | 64 | 11.1 KB | 43 KB |
| 4096 | 16 | 38.4 KB | 87 KB |

If any condition fails, indexed-only stays a research build and the failure
is recorded with its data. Production integration is not part of this repeat
in any case.

## Results: CI [46205288266](https://github.com/volynetstyle/reflex-quant/actions/runs/46205288266)

The contract job passed. The bundles hash to the bytes of 44396961622.
Each cell is the median of paired rounds against Quant within one job.
Raw rounds, GC counts, structural counters and heap readings are in
[INDEXED-REPEAT-RESULTS.json](./INDEXED-REPEAT-RESULTS.json).

### Target group (`indexed-repeat`, 4 × 7 rounds)

| Cell | 9V45 (A/A) | Xeon 8573C (A/A) | EPYC 7763 (A/A) | EPYC 9V74 (A/A) |
| --- | ---: | ---: | ---: | ---: |
| deep-shuffle@4096, indexed-only | 0.811 (*1.051*) | 0.926 (1.023) | 0.948 (1.016) | 0.843 (1.002) |
| deep-shuffle@4096, first vector | 0.842 | 0.857 | 0.780 | 0.838 |
| deep-shuffle@1024, indexed-only | 0.855 | 0.914 | 1.033 | 0.975 |
| lb.shuffle@4096, indexed-only | 1.001 | 0.990 | 0.996 | 0.995 |
| mixed@512, indexed-only | 1.006 | 0.995 | 0.996 | 1.007 |
| shared-chaotic.64x32, indexed-only | 0.977 | 0.912 | 1.024 | 0.957 |
| deep-phases@4096, indexed-only | 1.140 | 1.124 | 1.146 | 1.085 |
| deep-phases@4096, first vector | 1.054 | 1.068 | 1.003 | 1.054 |
| deep-churn@1024, indexed-only | 1.313 | 1.182 | 1.071 | 1.190 |
| deep-churn@4096, indexed-only | 1.185 | 1.163 | 1.096 | 1.152 |

Italic A/A is outside [0.97, 1.03], so that cell does not count.
lb.shuffle@4096 and mixed@512 had zero enrolments, promotions and witness
passes.

### Stable paths (`indexed-wide`, 6 × 11 rounds; `indexed-local`, 2 × 7)

| Cell | EPYC 7763 | EPYC 7763 | EPYC 7763 | Xeon 6975P-C | EPYC 9V74 | EPYC 9V74 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| stable.wide-256 (A/A) | 1.052 (0.994) | 1.066 (1.000) | 1.064 (0.988) | 1.005 (1.007) | *1.046 (1.042)* | 1.045 (0.998) |
| stable.wide-8 | 1.000 | 1.000 | 1.000 | 1.004 | 1.033 | 0.998 |
| track.stable-64 | 1.001 | 1.001 | 1.002 | 0.996 | 1.000 | 0.999 |
| track.stable-1 | 1.001 | 1.001 | 0.999 | 1.000 | 1.000 | 1.001 |

In `indexed-local`, stable.wide-256 was 1.051 on EPYC 9V74 and 1.005 on Xeon
8573C. edit.insert-one-256 was 1.068 on Xeon 8573C (A/A 0.995) and 1.004 on
9V74. swaps-nested@8 was 1.042 on 8573C, but its A/A of 0.972 falls outside
the window. Every other local cell was within 0.98–1.03.

### Retained memory (2 × 7 repeats, both on EPYC 7763)

| n | k | extra / admitted consumer | per frontier edge | extra after dispose, total |
| ---: | ---: | ---: | ---: | ---: |
| 1024 | 16 | 11.9 / 12.8 KB | 11.6 / 12.5 B | 29 / 32 KB |
| 1024 | 64 | 11.3 / 11.1 KB | 11.0 / 10.8 B | 35 / 37 KB |
| 4096 | 16 | 37.8 / 37.8 KB | 9.2 / 9.2 B | 33 / 32 KB |

### Against the predictions

1. deep-shuffle@4096 ≤0.85 in at least three of four repeats: **failed**.
   The counted repeats gave 0.926, 0.948 and 0.843, and the uncounted one
   gave 0.811. Together with 44396961622 (0.905 on 8573C, 0.737 on 9V45), the
   gain on this cell ranges from 5% (EPYC 7763) to 26% (9V45). It depends on
   the runner.
2. Private shuffle and mixed graph ≤1.05 with zero enrolment: **held**.
3. Phase switching ≤1.05: **failed**, at 1.085–1.146 on four CPUs. In the
   same cell the first vector lands at 1.003–1.068. The narrower variant pays
   more for each re-enrolment.
4. Admitted churn ≤1.05: **failed**, at 1.071–1.313. Admitting a consumer
   costs its vector, the wrapper, the width walk and about three times
   Quant's GC events at 4096. A consumer that lives nine runs does not
   recover that cost.
5. stable.wide-256 ≤1.05 on six runners: **failed**. It reproduces on EPYC
   7763, at 1.052, 1.064 and 1.066 with A/A ≤1.000. On EPYC 9V74 it is
   borderline, at 1.045 and 1.051, and on both Intel types it is 1.005. The
   path trains nothing and its source is byte-identical, so the bundle's
   other code changes the machine code. That is the same open observation as
   in 44387697094. edit.insert-one-256 at 1.068 on 8573C also exceeds the
   local gate.
6. Retained memory: the bound of at most 12 bytes per edge is met at 4096
   and at k = 64. It is just exceeded once at 1024 with 16 consumers (12.5 B),
   where the fixed per-consumer state is a larger share. After disposal,
   the extra does not grow with the number of consumers (29–37 KB in total
   at both k): **held**. No per-consumer retention outlives disposal.

**Verdict.** The indexed-only witness stays a research build. Its gain is
real for one regime: a dense permutation by a consumer that indexes slots
because its sources are widely shared. The gain varies by runner from 5% to
26%. Switching the specialization on and off, or admitting short-lived
consumers, costs more than it saves. The bundle also slows a path it never
trains on AMD CPUs. Production sources and the release check were not
changed.
