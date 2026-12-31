# The same programs in V8 and in JavaScriptCore

Quant's code has been shaped by what V8 does: which functions it inlines, which
fields it knows the class of, which bindings it folds. This directory asks which of
that helps every engine, which helps V8 alone, and which costs JavaScriptCore.

Every step from release to release gets a class for every row, from the verdicts in
both engines (`report.mjs`): *universal*, *V8 only*, *JSC only*, *antagonistic*,
*loss*, *even*, or *open* if too few rounds agree. The rule of a verdict is that of
[bench/README.md](../README.md): 3 % in at least 7 rounds of 9.

| file | what it does |
|---|---|
| `build.mjs` | bundles every version as its release is, and the last one twice for the noise |
| `run.mjs` | verifies results and callback runs over all builds and engines, then times; one fresh process a cell |
| `shell.mjs` | one measurement: the setup and the steps from the first one on, then the protocol of `bench/worker.mjs` |
| `parts.mjs` | takes a change apart: each part alone, beside the others, and whether they add up |
| `report.mjs` | `cold` (setup and 63 steps), `early` (setup and 1,023 steps), `steady`; classes and rows |
| `probe.mjs` | refuses an engine that does not compile, and prints the limits it inlines by |
| `consumer.mjs` | each version's published file after esbuild, terser, swc and rolldown, and with variables for constants |
| `jsc.sh` | the engine for a CI job |

What a call costs after different pasts is counted by `bench/tools/fresh.mjs`, with
`--shell` in JavaScriptCore and with `--wide` after a harder past.

**Which JavaScriptCore.** On macOS it is the shell of the system's own framework, on
ARM: the engine of the Safari of that system, and the nearest a CI machine comes to an
iPhone. On Linux it is a build of WebKit's port maintainers, pinned, on x64. Neither
says anything about a phone's heat, memory or small cores.

**A run** is `plan.json`: a push to the branch that changes it starts
`.github/workflows/engines.yml`.
