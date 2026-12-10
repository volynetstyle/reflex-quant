// Scenario suites shared by run.mjs, worker.mjs and structure.mjs.
//
//   scenarios   graph shapes: mixed workloads (scenarios.mjs)
//   mechanisms  one mechanism per scenario: read, write, track, push, pull,
//               effect, batch, lifecycle (mechanisms.mjs)
//   scaling     the same families at N = 16..4096 (scaling.mjs)
//   cost        cost-model probes, per bundle (cost/scenarios.mjs, cost/run.mjs)
//   tradeoffs   the costs LOG 47-49 accepted, along their load axes (tradeoffs.mjs)
//   topologies  application shapes against the causal certificate (topologies.mjs)
//   alien-rs    scenarios + the alien-signals-rs propagate grid, for the
//               native Rust comparison (alien-rs/scenarios.mjs, alien-rs/run.mjs)
//   repair      GRF-T6 repair cost, Quant against its baseline only (repair.mjs)
import { scenarios as graph } from "./scenarios.mjs";
import { scenarios as mechanisms } from "./mechanisms.mjs";
import { scenarios as scaling } from "./scaling.mjs";
import { scenarios as cost } from "./cost/scenarios.mjs";
import { scenarios as tradeoffs } from "./tradeoffs.mjs";
import { scenarios as topologies } from "./topologies.mjs";
import { scenarios as alienRs } from "./alien-rs/scenarios.mjs";
import { scenarios as repair } from "./repair.mjs";

export const suites = { scenarios: graph, mechanisms, scaling, cost, tradeoffs, topologies, "alien-rs": alienRs, repair };
/** Suites timed on Quant bundles only: their programs include failing watchers. */
const quantOnly = new Set(["repair"]);

export function suiteOf(argv) {
  const i = argv.indexOf("--suite");
  const name = i < 0 ? "scenarios" : argv[i + 1];
  const list = suites[name];
  if (list === undefined) throw new Error(`unknown suite ${name}; expected one of ${Object.keys(suites).join(", ")}`);
  return { name, scenarios: list, quantOnly: quantOnly.has(name) };
}
