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
