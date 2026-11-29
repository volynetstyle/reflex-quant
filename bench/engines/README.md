# Cross-engine measurement environment

The same bench bundles that Node measures (`.cache/bench/<runtime>/index.mjs`,
byte-identical), run in V8 (Node 22.23.4), SpiderMonkey and JavaScriptCore
shells. Each measurement is one fresh shell process using the protocol of
`bench/worker.mjs`: a checksum of steps 1..64, a warm-up of at least 300 ms and
2,000 steps, a batch calibrated to about 10 ms, a full GC where the shell has
one, and 21 batches with the median taken.

```sh
npx --yes jsvu@3.0.6 --os=linux64 spidermonkey@162.0b3    # pinned: CI 46205752117 resolved these
npx --yes jsvu@3.0.6 --os=linux64 javascriptcore@327978   # (--os=win64: JSC there needs WebKitRequirements)
export SM=~/.jsvu/bin/spidermonkey-162.0b3 JSC=~/.jsvu/bin/javascriptcore-327978
node bench/build.mjs --main <main checkout>
node bench/engines/build.mjs
node bench/engines/run.mjs --rounds 0          # same checksums on every engine and runtime
node bench/engines/run.mjs --rounds 7          # timing; .cache/engines/results.json
```

jsvu downloads only from URLs controlled by the engines' creators. For
JavaScriptCore on Linux, the source is the port maintainers. Engine versions
come from `~/.jsvu/status.json` and are stored in `results.json`. `SM=...` and
`JSC=...` select a pinned binary, for example one installed with
`jsvu spidermonkey@<version>`. The cells are listed in `cells.mjs`. Their
first set is the split read's evidence.

Locally (Windows, SpiderMonkey 162.0b3): 60 cells verified with the same
checksums as Node. CI: `.github/workflows/engines.yml`.
