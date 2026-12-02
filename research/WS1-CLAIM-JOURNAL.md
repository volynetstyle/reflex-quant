# WS1: a claim journal for index transactions

Change (`src/kernel.ts`): if the source's slot is free, `claim` pushes the
claiming edge; otherwise it pushes the displaced cell, as before. `unindex`
pops back to `base` and sets `cell.from.slot = cell.to === n ? null : cell`.
The walk over the consumer's `nextDep` list is gone.

## Correctness

All semantic, differential, torture, failure and disposal tests pass. In
development, 236 of 238 pass. In production, 226 pass and 10 development-only
diagnostics are skipped. Two representation tests fail, both on purpose,
because they pin the old space bound (B + P entries; the journal uses B + d):

- `test/work-stack.test.ts` "uses one stack slot per displaced edge at three
  increasing widths": expected 600, got 900.
- `test/trim.test.ts` "keeps the hysteresis boundary: TRIM stays, TRIM + 1
  shrinks": expected 257, got 256.

## Timing

Local run: i5-1235U, Node 25.2.0, Windows, `isolated-blocks-v2`, 9 rounds,
seed 625341585, against main ea6e25f (`node bench/build.mjs --main <main>`).
Raw reports: `WS1-CLAIM-JOURNAL-SCENARIOS.json` and
`WS1-CLAIM-JOURNAL-MECHANISMS.json`.

| scenario | WS1 / main (paired, 95% interval) |
| --- | --- |
| shared-chaotic.64x32 | 1.096 [1.002, 1.128] |
| stable.wide-256 | 0.952 [0.918, 1.103] |
| edit.insert-one-256 | 1.016 [0.930, 1.066] |
| track.stable-1 | 1.029 [0.981, 1.116] |
| track.duplicate-64 | 1.015 [0.949, 1.040] |

`shared-chaotic.64x32` is the only public scenario that indexes: about 31
indexed passes per step and about 67 claims per pass (`bench/structure.mjs`).

Status: suspended. Retry it only with a wide indexed workload, together with
a work-stack capacity policy (WS7). Interpretation: research/LOG.md on main,
"Work stack and validation scheduling".
