// Scenario suites shared by run.mjs, worker.mjs and structure.mjs.
//
//   scenarios   graph shapes: mixed workloads (scenarios.mjs)
//   mechanisms  one mechanism per scenario: read, write, track, push, pull,
//               effect, batch, lifecycle (mechanisms.mjs)
//   scaling     the same families at N = 16..4096 (scaling.mjs)
//   cost        cost-model probes, per bundle (cost/scenarios.mjs, cost/run.mjs)
//   tradeoffs   the costs LOG 47-49 accepted, along their load axes (tradeoffs.mjs)
//   physical    validation-walk probes on raw handles (cost/physical.mjs; research)
import { scenarios as graph } from "./scenarios.mjs";
import { scenarios as mechanisms } from "./mechanisms.mjs";
import { scenarios as scaling } from "./scaling.mjs";
import { scenarios as cost } from "./cost/scenarios.mjs";
import { scenarios as tradeoffs } from "./tradeoffs.mjs";
import { scenarios as physical } from "./cost/physical.mjs";

export const suites = { scenarios: graph, mechanisms, scaling, cost, tradeoffs, physical };

export function suiteOf(argv) {
  const i = argv.indexOf("--suite");
  const name = i < 0 ? "scenarios" : argv[i + 1];
  const list = suites[name];
  if (list === undefined) throw new Error(`unknown suite ${name}; expected one of ${Object.keys(suites).join(", ")}`);
  return { name, scenarios: list };
}
