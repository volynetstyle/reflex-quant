// Dependency links created and removed by one change of the read order, for
// alien-signals and Quant. Both sides are counted inside the kernels, so this
// needs the instrumented bundles. From the repository root:
//
//   npm ci && node bench/build.mjs && node bench/failure-matrix/links.mjs
import { N, reorders } from "./reorders.mjs";

const load = (name) =>
  import(new URL(`../../.cache/bench/${name}/index.mjs`, import.meta.url).href);
const alien = await load("alien-stats");
const quant = await load("quant-stats");

function count(api, created, removed, change) {
  const read = api.readSignal;
  const rows = Array.from({ length: N }, (_, i) => api.signal(i));
  const list = api.signal(rows);
  api.effect(() => {
    for (const row of read(list)) read(row);
  });
  const before = { ...api.stats };
  api.set(list, change(rows));
  const delta = (key) => api.stats[key] - before[key];
  return `${delta(created)} / ${delta(removed)}`;
}

console.log("Links created / removed\n");
console.log("| Change | alien-signals | Quant |\n| --- | ---: | ---: |");
for (const [label, change] of Object.entries(reorders)) {
  const a = count(alien, "linksCreated", "linksUnlinked", change);
  const q = count(quant, "links", "unlinks", change);
  console.log(`| ${label} | ${a} | ${q} |`);
}
