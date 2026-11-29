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
