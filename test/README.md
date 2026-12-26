# Tests

The suite is organised by what each test is evidence of, not by when it was
written. `npm test` runs every layer; `npm run test:production` runs them
against the machine the release ships.

| layer | question it answers | files |
|---|---|---|
| `contract/` | What must a user of the public API observe? Minimal canonical cases of the invariants in [CONTRACT.md](../CONTRACT.md); `demand` also runs generated programs against a model of L1–L3; `ground` has a history for each row of D7, and `failed-delivery` the two in which 1.5.1 breaks P4. | `semantics`, `surface`, `demand`, `ground`, `failed-delivery` |
| `witness/` | Does this one obligation hold? Minimal counterexamples: removing the mechanism behind an obligation fails the named test. Most are validation witnesses in `research/mutants.mjs --validation`. | `evidence-lifetime`, `interrupted-validation`, `validation-delivery`, `watcher-validation`, `news`, `places`, `bare-edges`, `witness`, `failure-boundary` |
| `structural/` | Does the representation keep its bounds? Allocation, passes, relation uniqueness, stack and trimming, retention, indexing. Values stay correct without the mechanism; the counters or the graph shape fail. | `structure`, `tracking`, `trim`, `work-stack`, `disposal-retention`, `arity-transitions` |
| `adversarial/` | Does anything break at scale or under combinations? Generated programs, exhaustive languages, differential runs against the executable spec, torture cases. Not minimal by design. | `differential`, `read-order`, `disposal-differential`, `torture-lifecycle`, `torture-semantics`, `torture-structure` |
| `build/` | Is the shipped bundle what the tests ran? Orthogonal to the layers above. | `build-mangling` |

`support/` holds the executable spec, the demand model, a runtime made of the contract alone
(`read-order`), generators and graph checks. `tools/`
holds opt-in research tools (`QUANT_TOOLS=1`).

## Removing or merging a test

A test may go only when another test dominates it:

- its semantic assertions include every assertion of the old one;
- it kills every mutant the old one kills (`research/mutants.json`);
- the old one is not the only case of a control-flow path (an exit or
  unwind path, a failure mode), a topology class, or a complexity boundary.

Equal mutant signatures alone do not make two tests duplicates: the
mutant set is a model, and a separate exit path or topology is coverage a
future mutant may need. Reduce code with a shared fixture and `it.each`
instead of dropping the case. After a batch of removals, run
`node research/mutants.mjs` and check that the killed set is unchanged.

## Names

The witness tests are named in `research/mutants.mjs` (the validation list)
and in `research/LOG.md`. Keep their titles stable; move a file only
together with the path in `mutants.mjs`.
