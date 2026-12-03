# Interpreter levers

Research harness, not a release check. Question: which bytecode-level edits of
Quant are cheaper in every engine's interpreter and baseline tiers, and what do
they cost in the optimizing tiers?

`variants.mjs` edits a copy of `src/` per lever; `plan.json` says which cells
time which variants against `base` (`aa` is a byte-identical copy of `base`
in every cell: the noise floor). The levers:

| variant | edit | mechanism it targets |
|---|---|---|
| `lit` | module constants of graph.ts become literals | constant loads; SpiderMonkey `StrictConstantEq` |
| `catch` | `untracked` restores with try/catch + normal path | try/finally continuation protocol |
| `call` | `update` calls `untrackedCall(fn, value)` | closure + context allocation, one call |
| `fin` | `catch` + `call` | both |
| `is` | the commit's `Object.is` spelled with `===` | builtin call against more bytecodes |
| `flat` | `bump`, `trim`, `pull` inlined at call sites | interpreter frames against JIT inlining budgets |
| `max` | `flat` + `lit` + `fin` + `is` | all of them |
| `data`, `frozen` | CommonJS build exports plain (frozen) properties | esbuild's getter-over-getter exports |

```sh
node bench/interp/build.mjs                              # .cache/interp/
node bench/interp/run.mjs --mode v8-ignition --rounds 5  # one tier per run
ENGINE_BIN=~/.jsvu/bin/spidermonkey-162.0b3 node bench/interp/run.mjs --mode sm-interp
node bench/interp/analyze.mjs                            # .cache/interp/results
```

Modes: `v8-ignition`, `v8-sparkplug`, `v8-maglev`, `v8-full`, `sm-interp`,
`sm-blinterp`, `sm-baseline`, `sm-full`, `jsc-llint`, `jsc-baseline`,
`jsc-dfg`, `jsc-full`, `qjs`, `hermes`, `xs`. CI:
`.github/workflows/interp-levers.yml`, one job per mode.

Protocol: `shell.mjs` (the engines-env protocol in ES2017 syntax). Cells are
ES modules where the engine has them, scripts for Hermes and XS; the CommonJS
cells are scripts everywhere. Checksums are the 64-step fold of that protocol,
weaker than the release preflight: the edits are equivalences by construction,
and the fold only guards the build.
