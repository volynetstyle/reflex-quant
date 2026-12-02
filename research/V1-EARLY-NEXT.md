# V1: early `nextDep` load and 2× unroll in the validation walk

Two walks added to the physical probe (`bench/cost/physical.mjs`):

- `early` loads `e.nextDep` before checking the source.
- `unroll2` checks two edges per iteration, with both `nextDep` loads up
  front.

Checksums match the chain walk on every fixture. The runner accepts
`ONLY=<regex>` to select cells.

Reproduce:

    node bench/build.mjs && node bench/cost/build.mjs
    ONLY='\.(chain|early|unroll2|vector)\.' node bench/cost/physical-run.mjs 5

Local run: i5-1235U, Node 25.2.0 (V8 14.1), Windows, five rounds, A/A 0.973
and 0.975. Raw samples are in `V1-EARLY-NEXT-RESULTS.json`. Ratios to `chain`:

| layout@n | chain ns/edge | early | unroll2 | vector |
| --- | ---: | ---: | ---: | ---: |
| ordered@256 | 1.73 | 0.941 | 0.846 | 0.897 |
| ordered@1024 | 1.90 | 0.935 | 0.919 | 0.849 |
| ordered@4096 | 2.53 | 0.914 | 0.885 | 0.579 |
| ordered@16384 | 3.65 | 0.966 | 0.997 | 0.934 |
| random@256 | 1.67 | 0.968 | 0.928 | 0.938 |
| random@1024 | 4.16 | 0.952 | 0.979 | 0.406 |
| random@4096 | 5.65 | 0.966 | 0.752 | 0.283 |
| random@16384 | 14.70 | 0.977 | 0.972 | 0.332 |

unroll2 at random@4096 is bimodal: its rounds take 2.7 or 5.6 ns/edge, and
`chain` shows the same two modes (H6).

Result: scheduling transformations that keep the linked representation leave
the gap to the dense array in place. The chain of `nextDep` loads is the
critical path. Interpretation: research/LOG.md on main, "Work stack and
validation scheduling".
