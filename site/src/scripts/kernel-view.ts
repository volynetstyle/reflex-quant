// Reading versions out of the kernel's own nodes. In kernel 1.6 a version is even, and the low bit of
// `edge.ver` says that the run which observed it made the edge; 1.5 counted runs in `gen` fields. The
// labs run on the kernel the site ships and are checked against the one in src, so both are read.
interface Counted { ver: number; gen?: number }

/** What an edge observed: a version, or a marker as 1.5 numbers them (UNREAD -1, SKIPPED -2, others less). */
export const observed = (e: Counted): number =>
  e.gen !== undefined ? e.ver : e.ver >= 0 ? e.ver >> 1 : e.ver === -4 ? -1 : e.ver === -6 ? -2 : -3;

/**
 * Whether the marks of a run that failed hold for the next one (1.6): a marking walk then ends at the
 * first edge already marked. In 1.5 it goes to the end of the list.
 */
export const marksHold = (e: Counted): boolean => e.gen === undefined;

/** A source's version. */
export const version = (n: Counted): number => (n.gen === undefined ? n.ver >> 1 : n.ver);

/** Whether only runs that failed, or the one on the stack, have read `e`, an edge of `c`. */
export const tentative = (e: Counted, c: Counted, running: boolean): boolean =>
  c.gen === undefined ? e.ver === -8 || (running && (e.ver & 1) !== 0) : e.gen === ((c.gen + 1) & 0x3fffffff);
