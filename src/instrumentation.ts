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
  /** First marks of a computed: the cause is recorded. */
  firstCauses: 0,
  /** A second mark through the same edge: the certificate stays. */
  sameCause: 0,
  /** A second cause, or a direct write while running: the certificate drops. */
  ambiguous: 0,
  /** Validations started at the cause instead of the first dependency. */
  causalStarts: 0,
  /** Validations a cause proved unchanged ended before later dependencies. */
  causalExits: 0,
  /** Causes an indexing reader's slot displaced while STALE (lost, not wrong). */
  causesClaimed: 0,
};
