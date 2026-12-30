// Reading versions out of the kernel's own nodes (src/graph.ts, `Seen`). A version is even; the low
// bit of `edge.ver` says that the run which observed it made the edge; a negative number is a marker.
interface Counted { ver: number }

/** Markers of an edge the running pass has not read: marked, and skipped once. */
export const UNREAD = -4, SKIPPED = -6;
/** At rest, an edge that only failed runs have read; the last one of a list is tagged lower. */
const TENTATIVE = -8;

/** What an edge observed: a version, or a marker, which is negative. */
export const observed = (e: Counted): number => (e.ver >= 0 ? e.ver >> 1 : e.ver & ~1);

/** A source's version. */
export const version = (n: Counted): number => n.ver >> 1;

/**
 * Whether only failed runs, or the one on the stack, have read `e`. The low bit stays on after a run
 * that succeeds, so it tells only about an edge that the running pass has `read`.
 */
export const tentative = (e: Counted, read: boolean): boolean => e.ver <= TENTATIVE || (read && (e.ver & 1) !== 0);
