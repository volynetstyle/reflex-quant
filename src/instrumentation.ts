// Research counters, eliminated from production bundles.
export const stats = {
  reads: 0,
  hits: 0,
  repeats: 0,
  scans: 0,
  tails: 0,
  lookups: 0,
  dups: 0,
  moves: 0,
  links: 0,
  unlinks: 0,
  /** Walks that fill the slot index. */
  indexes: 0,
  /** Walks that mark a pass's unread suffix (LOG 28). */
  sweeps: 0,
  /** Edges walked by either. */
  indexed: 0,
  runs: 0,
  marks: 0,
  checks: 0,
  /** research/cs-pointer: first marks of a computed (cause recorded). */
  firstCauses: 0,
  /** A second mark through the same edge: the cause stays exact. */
  sameCause: 0,
  /** A second cause, or a direct write while running: cause dropped. */
  ambiguous: 0,
  /** Subscribers a retract looked at. */
  retractVisits: 0,
  /** STALE marks a retract cleared. */
  retracts: 0,
  /** Visits stopped: another cause, none, or an observation the cause has moved past. */
  blockedCause: 0,
  /** Visits stopped: running, DIRTY or interrupted validation. */
  blockedDebt: 0,
  /** Retracts the ascent guard or the budget did not start or cut short. */
  retractsSkipped: 0,
  /** Validations started at the cause instead of the first dependency. */
  lazyStarts: 0,
};
