# Callable handles: cost of each surface (2.0 question)

Preregistered on 2026-11-29 on main 2ed9bae, as a research branch only. All
variants run on the real kernel, and the semantics are those of main.

| Variant | Handle | Heap objects per signal |
| --- | --- | --- |
| A `plain` | the Node, read with `readSignal(h)` / `read(h)` (main) | 1 |
| B `fnnode` | the Node is a function and `h()` reads it. Its fields sit in a `PropertyArray` | 2 |
| C `bound` | `track.bind(node)` / `read.bind(node)`, with the Node unchanged | 2 |
| D `split` | as C, but a signal's state drops `firstDep`, `lastDep` and `gen` | 2 (a smaller state) |

The full suite passes on the B and D source copies (237 tests). D needs the
graph checker in `test/support` to read a missing field as `null`: the
kernel never reads those fields on a signal. Each cell is a fresh process,
with 7 rounds × 4 jobs on Node 22.23.4. A ratio is the median of paired
rounds against A.

- **Memory**: heap bytes per node over 100k nodes, counting the handle.
- **Creation**: 64 signals per step, or 16 signal + computed pairs that are
  evaluated. Handles escape into a ring, so escape analysis cannot remove
  them.
- **Hot paths**: a computed reading 1, 64 or 256 signals through handles,
  with each read doubled for duplicate-64. There is also `verify` over 4096
  shuffled signal edges and a gate. In B, `e.from` is the function, so the
  walk's loads go through its `PropertyArray` (H2).

Gate, as stated: no second heap object per signal merely for the call
syntax. The probe prices each variant, so the cost of that object is known.

## Results: CI 46274696101 and 46276880133 (EPYC 7763 ×6, EPYC 9V74 ×2)

46276880133 added three handles over an unchanged Node: `closure`
(`() => track(node)`), `selfprop` (a function whose one property is the
node) and `selfsplit` (selfprop over the split signal state). It also added
two layout controls: `plain-pad` (a retained object after each node) and
`bound-late` (bound handles made after all nodes). The ranges below are
ratios to plain across runners. Raw data is in
[CALLABLE-RESULTS.json](./CALLABLE-RESULTS.json).

| | fnnode | bound | split | closure | selfprop | selfsplit |
| --- | --- | --- | --- | --- | --- | --- |
| read.stable-64 | 1.06–1.12 | 1.94–2.11 | 1.89–2.06 | 1.23 | 1.05–1.12 | 1.05–1.12 |
| read.duplicate-64 | 1.00–1.04 | 1.95–2.00 | 1.94–1.99 | 1.20–1.25 | 1.07–1.10 | 1.13–1.15 |
| read.wide-256 | 1.08–1.10 | 2.05–2.11 | 2.00–2.05 | 1.32–1.33 | 1.16–1.22 | 1.15–1.19 |
| mem.signal | 1.53 | 1.46 | 1.23 | 1.91 | 1.99 | 1.76 |
| mem.computed | 1.26 | 1.23 | 1.17 | 1.45 | 1.49 | 1.43 |
| create.signal | 1.86–1.98 | 1.69–1.75 | 1.60–1.64 | 1.56–1.66 | 1.65–1.80 | 1.53–1.65 |
| create.computed | 1.53–1.60 | 1.25–1.29 | 1.17–1.26 | 1.31–1.32 | 1.26–1.34 | 1.23–1.31 |

**Verdict (closed).** On current V8, no callable signal representation meets
the read, memory and creation targets at once: reads ≤1.10, memory
≤1.25–1.30 and creation ≤1.5.

- A direct callable (fnnode, selfprop) shows that the function call itself
  fits the target read cost. The trade-off comes from representation
  overhead: a function object plus its properties or environment, plus the
  Node.
- `bind` adds about 2× to stable, duplicate and wide reads.
- Function-as-Node remains the best callable point for read performance,
  but it fails the memory (1.53) and creation (1.9) targets.
- Splitting the signal's state recovers memory (1.46 → 1.23 bound, 1.99 →
  1.76 selfprop) but does not reach the target.

This is not a proof that a callable API is impossible. It holds within the
explored space of ordinary V8 JS representations, under the current 2.0
targets. Further permutations of callable representations are closed until
a new representation mechanism appears.

**verify is excluded from the decision.** `validate.random@4096` ranged from
0.30 to 1.27 across variants, and `plain-pad` alone ranged from 0.30 to 1.20.
Unrelated allocations reproduce the spread, and its direction is unstable.
Heap placement dominates the representation effect, so this cell cannot
decide between representations. That question is OPEN.md H6. `plain-pad`'s
create and memory figures are an artifact, because its pads are never
released.
