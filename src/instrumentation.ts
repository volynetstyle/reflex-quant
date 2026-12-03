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
  /** Causal STALE (research/causal-stale): first marks of a computed. */
  firstCauses: 0,
  /** Marks that reached an already STALE computed (or a running one directly): ambiguous. */
  ambiguous: 0,
  /** Subscribers a retract looked at. */
  retractVisits: 0,
  /** STALE marks a retract cleared. */
  retracts: 0,
  /** Retract visits stopped by a node on the walk or running. */
  blockedActive: 0,
  /** Retract visits stopped by an execution debt (DIRTY) or an interrupted validation. */
  blockedDebt: 0,
  /** Retract visits stopped by an ambiguous STALE. */
  blockedAmbiguous: 0,
  /** Highest work-stack use of one retract: a bound on its cascade (pending siblings included). */
  retractDepth: 0,
};
