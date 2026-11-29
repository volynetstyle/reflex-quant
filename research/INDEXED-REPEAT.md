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
