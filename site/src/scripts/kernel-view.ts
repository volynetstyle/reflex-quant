// Reading versions out of the kernel's own nodes. Kernel 1.6 keeps an edge's birth in the two low
// bits of `edge.ver` and counts versions above them; 1.5 counted runs in `gen` fields instead. The
// labs run on the kernel the site ships and are checked against the one in src, so both are read.
interface Counted { ver: number; gen?: number }

/** What an edge observed: a version, or a marker (UNREAD, SKIPPED, EXPIRED: -1, -2, -3). */
export const observed = (e: Counted): number => (e.gen === undefined ? e.ver >> 2 : e.ver);

/** A source's version. */
export const version = (n: Counted): number => (n.gen === undefined ? n.ver >> 2 : n.ver);

/** Whether only runs that failed, or the one on the stack, have read `e`, an edge of `c`. */
export const tentative = (e: Counted, c: Counted & { flags: number }): boolean =>
  c.gen === undefined ? (e.ver & 3) === ((c.flags >> 9) & 3) : e.gen === ((c.gen + 1) & 0x3fffffff);
