// What is measured in every engine: the rows a step of an A/B series is judged by
// (bench/README.md). The growing families have one size here.
import { suites } from "../suites.mjs";

export const rows = [
  ...suites.scenarios.map(({ id }) => ["scenarios", id]),
  ...suites.mechanisms.map(({ id }) => ["mechanisms", id]),
  ...suites.topologies.map(({ id }) => ["topologies", id]),
  ...suites.scaling.filter(({ id }) => id.endsWith("@1024")).map(({ id }) => ["scaling", id]),
];
