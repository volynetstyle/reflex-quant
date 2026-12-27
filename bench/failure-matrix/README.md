# Failure matrix

What alien-signals, Vue, Preact Signals and Quant do after a callback throws,
and in a long cascade of effects. Versions are pinned in `package.json` and
printed by the script. Every cell is observed at run time.

```sh
npm ci
node repro.mjs    # the dead effect, alien-signals only
node matrix.mjs   # all checks, and the link counts for alien-signals
```

Needs Node 20 or newer. The cascade rows depend on the stack size; the others
do not. The checks record behaviour, not intent: whether a library means to
behave this way is a question for its maintainers.

`matrix.mjs` counts links for alien-signals only: Quant's counters are not in
the published package. To count both, from the repository root:

```sh
npm ci && node bench/build.mjs
node bench/failure-matrix/links.mjs
```
