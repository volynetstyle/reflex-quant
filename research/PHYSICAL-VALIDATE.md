# Validation walk: dependent addressing (H2) and the part of an edge it needs (H5)

Preregistered on 2026-11-29, before CI, on main 4ee9584. Physical probes only:
no kernel source changes on this branch. The only edit to the research
adapter is an exported constant, `PENDING_FLAGS`. See OPEN.md, rows H2, H3
and H5.

## Question

`verify` walks a pending consumer's frontier along `nextDep`. Each next
address is known only after the previous edge has loaded. For a settled
signal source, the walk loads `e.from`, its flags and its version, and
compares that version with `e.ver`. H3 reduces to this walk (OPEN.md).

The probe asks three things:

- **H2.** Does a dense array of the same edges, which makes the addresses
  independent, lower the cost per edge?
- **H5.** Do the source references plus the observed versions alone (an
  `Int32Array`, with no Edge touched) lower it further?
- **Floor.** What is the cost of the comparison on numbers alone? This is a
  bound, not a representation.

## Cells (`bench/cost/physical.mjs`, runner `bench/cost/physical-run.mjs`)

The fixture is a consumer of n settled signals followed by a cut-off
computed gate. The cells cover n ∈ {256, 1024, 4096, 16384} and two layouts:

- *ordered*: the chain follows allocation order.
- *random*: the chain is relinked in a random order. Birth rank is a
  placement proxy.

The variants are `kernel` (write the gate's source, read the consumer:
kernel `verify` itself), `chain`, `vector`, `split` and `floor`. All of
them walk the same n + 1 edges and return the same checksum.
`validate.kernel.ordered@16` is the kernel's fixed part. A/A is taken on
kernel@4096, chain@4096 and chain@16384, all random. Each cell runs in a
fresh process with the bench worker protocol, under 4 jobs × 7 rounds on
Node 22.23.4.

Local single readings (Node 25, Windows) are a sanity check, not evidence.
In ns per edge, random layout:

| n | chain | vector | split | floor |
| ---: | ---: | ---: | ---: | ---: |
| 256 | 1.63 | 1.48 | 1.56 | 1.66 |
| 4096 | 3.01 | 1.65 | 1.28 | 1.04 |
| 16384 | 13.45 | 4.61 | 1.80 | 0.51 |

## Predictions and admission conditions

Ratios are medians of paired rounds within one job. A cell whose A/A
leaves [0.97, 1.03] is reported and not counted.

1. **H2.** vector/chain on the random layout is ≤0.85 at 4096 and ≤0.70 at
   16384, in at least three of four jobs. On ordered layouts and at 256 it
   is ≥0.95: no gain where addresses are already sequential or cached.
2. **H5.** split/vector on the random layout is ≤0.85 at 16384 in at least
   three of four jobs.
3. **Fidelity.** The kernel's cost per edge,
   (kernel@n − kernel.ordered@16) / (n − 16), is within [0.7, 1.3] of
   chain@n / (n + 1) at n ≥ 1024. This holds on both layouts, so the replica
   stands for `verify`.

A representation study is justified only if 1 and 3 hold. Even then it
must weigh the cost of maintaining a dense order. That cost was measured
for tracking in REORDER-LOCALITY.md §10 and in INDEXED-REPEAT.md, and it
weighs most on reordering consumers. Those are the consumers that produce
the random layout. If 1 fails, H2 for validation is closed, and with it H3.

## Results: CI [46206822354](https://github.com/volynetstyle/reflex-quant/actions/runs/46206822354)

Four jobs, 7 rounds each, on Node 22.23.4. Every job used the same
quant-internals bundle (`672f53b8`). All A/A values fell within 0.991–1.035.
Raw rounds are in [PHYSICAL-VALIDATE-RESULTS.json](./PHYSICAL-VALIDATE-RESULTS.json).

### Cost per edge (ns), random layout

| n | CPU | chain | kernel | vector | split | floor |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1024 | Xeon 6975P-C | 4.44 | 4.48 | 1.66 | 1.33 | 1.18 |
| 1024 | EPYC 9V45 | 3.36 | 3.33 | 1.29 | 1.60 | 1.05 |
| 1024 | EPYC 9V74 | 5.94 | 6.13 | 2.33 | 1.61 | 1.65 |
| 4096 | Xeon 6975P-C | 5.53 | 5.54 | 1.90 | 1.31 | 1.17 |
| 4096 | EPYC 9V45 | 4.56 | 4.84 | 1.54 | 0.93 | 0.49 |
| 4096 | EPYC 9V74 | 8.96 | 9.03 | 3.24 | 1.80 | 1.07 |
| 16384 | Xeon 6975P-C | 23.79 | 23.42 | 6.14 | 2.36 | 0.78 |
| 16384 | EPYC 9V45 | 12.88 | 12.66 | 2.66 | 1.53 | 0.48 |
| 16384 | EPYC 9V74 | 19.87 | 19.90 | 5.02 | 2.84 | 1.06 |

The second 6975P-C job agrees with the first to within 2%. `kernel` is
(kernel@n − kernel.ordered@16) / (n − 16), i.e. `verify` itself.

### Paired ratios (four jobs: 6975P-C, 9V45, 6975P-C, 9V74)

| Cell | vector / chain | split / vector |
| --- | --- | --- |
| random@256 | 0.874, 1.126, 0.864, 0.511 | 0.91, 0.84, 0.91, 0.75 |
| random@1024 | 0.371, 0.445, 0.375, 0.410 | 0.80, 1.21, 0.80, 0.71 |
| random@4096 | 0.344, 0.332, 0.345, 0.358 | 0.69, 0.61, 0.69, 0.56 |
| random@16384 | 0.262, 0.206, 0.259, 0.253 | 0.37, 0.57, 0.38, 0.57 |
| ordered@256 | 0.919, 1.330, 0.918, 1.020 | 0.91, 0.86, 0.91, 0.81 |
| ordered@1024 | 0.723, 1.103, 0.757, 0.975 | 0.82, 0.82, 0.82, 0.64 |
| ordered@4096 | 0.775, 0.810, 0.788, 0.834 | 0.81, 0.80, 0.81, 0.63 |
| ordered@16384 | 0.964, 0.935, 0.943, 0.851 | 0.31, 0.57, 0.33, 0.67 |

### Against the predictions

1. **H2 holds** at the thresholds. vector/chain on the random layout was
   0.33–0.36 at 4096 and 0.21–0.26 at 16384, on all four jobs and three CPU
   types. The null half of the prediction failed in the other direction:
   - The gain also appears on ordered layouts: 0.72–0.83 at 1024–4096 on
     Intel and at 4096 on AMD.
   - It appears at random@256 on EPYC 9V74 (0.511).
   - On EPYC 9V45 it reverses on small, ordered frontiers (1.10–1.33).
2. **H5 holds.** split/vector at random@16384 was 0.37–0.57 on all four.
   Not touching the edge pays further once the frontier leaves the cache.
   On ordered layouts at 16384, split/vector is 0.31–0.67 even where
   vector/chain is near 1.
3. **Fidelity holds.** kernel/chain was 0.90–1.13 at n ≥ 1024 on both
   layouts. The walk replica costs what `verify` costs.

### What this establishes, and what it does not

- `verify` on a frontier whose chain order differs from memory order costs
  3.4–9 ns per edge at 1024–4096 and 13–24 ns at 16384. The same comparison
  over dense source references and versions costs 0.9–2.8 ns. That is
  physical evidence of a 3–10× gap in the validation walk. It comes from the
  dependent `nextDep` load and from touching the Edge.
- The random layout is a proxy. It is what reordering produces: `moveDep`
  relinks the chain while the edges stay where they were allocated. A
  consumer whose edges were born in read order is near the ordered rows,
  where the gap is 1.2–1.6× at 1024–4096.
- A dense representation would have to be maintained wherever the chain
  changes. That cost was measured on the tracking side (REORDER-LOCALITY
  §10, INDEXED-REPEAT) and weighs most on exactly those reordering
  consumers. This probe does not measure it.
- Nothing is integrated. The next question is a lower bound with a
  maintenance cost. For one consumer whose order changes every k runs and
  that validates v times in between, compare a dense validation array kept
  beside the chain (rebuilt when the order changes, used only by `verify`)
  against the chain. Measure the k/v boundary where it pays, before any
  kernel design.
