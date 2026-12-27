// The causal certificate, on a fan of sensors under one alarm. `visits` replays `verify` and
// `advance` of src/kernel.ts on the runtime's own nodes, just before a demand, and lists the edges
// the validation will look at. site/scripts/validate-anatomy.mjs compares it with the kernel's counter.
import { observed, version } from "./kernel-view.ts";
interface QEdge { from: QNode; to: QNode; ver: number; nextDep: QEdge | null }
interface QNode { flags: number; ver: number; firstDep: QEdge | null; witness: QEdge | null }
const STALE = 1, DIRTY = 2, UNVERIFIED = 8, UNCERTIFIED = 64, PENDING = STALE | DIRTY | UNVERIFIED;

export interface Api { signal<T>(v: T): any; computed<T>(fn: () => T): any; read(x: any): any; peek(x: any): any; set(x: any, v: any): void; batch(fn: () => void): void }

/** Positions looked at, in order, by a validation of `n` whose pending sources all cut off. */
export function visits(n: QNode): number[] {
  const edges: QEdge[] = [];
  for (let e = n.firstDep; e; e = e.nextDep) edges.push(e);
  const at = new Map(edges.map((e, k) => [e, k]));
  const fresh = new Set<QEdge>();                       // pending sources this walk has already run
  const settled = (e: QEdge) => fresh.has(e) || ((e.from.flags & PENDING) === 0 && version(e.from) === observed(e));
  const out: number[] = [];
  for (let e: QEdge | null = edges[0] ?? null; e;) {
    out.push(at.get(e)!);
    const was = settled(e);
    fresh.add(e);
    e = e.nextDep;
    if (!was || !e) continue;                           // ran a source: the plain ordered walk goes on
    const w = n.witness;
    if (w && w.to === n && (n.flags & UNCERTIFIED) === 0) {
      if (!settled(w)) e = w;
      else { out.push(at.get(w)!); e = null; }
    } else while (e && settled(e)) { out.push(at.get(e)!); e = e.nextDep; }
  }
  return out;
}

export const LIMIT = 90;
export function fan(q: Api, size: number) {
  const base = Array.from({ length: size }, (_, i) => 18 + ((i * 7) % 9));
  const temps = base.map((t) => q.signal(t));
  const hot = temps.map((t) => q.computed(() => q.read(t) > LIMIT));
  let runs = 0;
  const alarm = q.computed(() => { runs++; let n = 0; for (const h of hot) if (q.read(h)) n++; return n; });
  q.peek(alarm);
  return {
    /** Move these sensors by one degree, up or back, then demand the alarm. */
    move(ids: number[]) {
      q.batch(() => { for (const i of ids) q.set(temps[i], q.peek(temps[i]) === base[i] ? base[i] + 1 : base[i]); });
      const seen = visits(alarm);
      const before = runs;
      q.peek(alarm);
      return { seen, ran: runs - before };
    },
  };
}
