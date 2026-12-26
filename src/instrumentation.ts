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
  /** Walks that give a pass's unread edges new places. */
  sweeps: 0,
  /** Edges walked by either, or given a new place among a few neighbours. */
  indexed: 0,
  runs: 0,
  marks: 0,
  /** Shut edges a push has passed by among the open ones. */
  passed: 0,
  checks: 0,
  /** Edges moved between the open and the shut part of a subscriber list. */
  moved: 0,
  /** Shut edges opened for a watcher or computed that failed before its first read (D7). */
  rearmed: 0,
  /** Edges told by the next news that their source had changed before it. */
  touched: 0,
};
