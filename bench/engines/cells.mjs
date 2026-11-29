// What the cross-engine runner measures. The first set is the split read's
// evidence (LOG, "Split read"): the rows it moved on V8 12.4 and its
// controls. Extend here, not in the runner.
export const runtimes = ["quant", "quant-main", "alien"];

/** [suite, scenario id] */
export const cells = [
  ["mechanisms", "track.duplicate-64"],
  ["mechanisms", "track.stable-64"],
  ["mechanisms", "read.computed-clean"],
  ["mechanisms", "push.effects-1000"],
  ["mechanisms", "write.no-subscribers"],
  ["mechanisms", "lifecycle.computed-create"],
  ["scenarios", "static.read-clean"],
  ["scenarios", "stable.wide-8"],
  ["scenarios", "stable.wide-256"],
  ["scaling", "validate-wide@16"],
];
